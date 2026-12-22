// heating-engine.mjs — Industry & Theme RRG Rotation Maps + "Heating Up" / "Cooling Down" Finder.
// Pure, framework-free (zero Node imports, zero external deps). Shared by Worker, Express, and tests.
//
// Heat Score Formula (heat-v2-accel, 0-100, neutral professional wording):
//   Incorporates acceleration-first scoring, relative market $ volume share (not raw beta),
//   layered leader confirmation + EW/CW divergence, crowding veto, small-group damping,
//   and honest down-day resilience status. Missing signals are re-weighted honestly across
//   available inputs — never fabricated or silently zero-filled.
//
//   Raw Heat Score (0-100):
//     1. RS Acceleration & Velocity (25%): RRG rsMomentum above 100 + Improving bonus
//        + 5D vs 21D return acceleration (+ archived RRG velocity when >= 2 days exist).
//     2. Breadth Acceleration (25%): 3-session EMA10/EMA20 slope thrust (% ema10 > ema10Lag3
//        and % ema20 > ema20Lag3) + 5d Δbreadth when archived history exists (>= 5d) + Adv% level.
//        (For single-ETF Themes: ETF EMA10/EMA20 slope & >20E proxy, labeled explicitly.)
//     3. Relative $ Volume Share (20%): (group $ vol / total market $ vol) ÷ (group 20d avg share)
//        — isolates money ROTATING IN rather than beta-wide volume surges.
//     4. New-High Expansion (15%): share & count of members near/at 20d & 52w highs.
//     5. Layered Leader Confirmation (15%): RS 90+ leaders near highs AND next tier (RS 75-89
//        near 20d/52w highs), plus EW vs CW divergence bonus when small/mid members lead flagship.
//
//   Small-Group Guard (never hides small groups):
//     sizeFactor = count >= 12 ? 1.0 : Math.sqrt(count / 12)   (for stocks industries; themes = 1.0)
//     heatScore = round(50 + (rawHeat - 50) * sizeFactor)
//     Small 3-4 stock groups are damped toward neutral 50 so they cannot fake extreme breadth scores.
//
//   Crowding Veto:
//     If >= 20 archived daily snapshots exist AND group $ vol share is > 90th pct of its own
//     history -> crowdedVeto = true, label = "Already crowded" (demoted from Heating Up).
//     Until >= 20 days exist, crowdingStatus = 'history_pending'; extreme current share spike
//     (>= 3.0x vs 20d share) shows an honest warning chip without claiming a historical percentile.
//
//   Down-Day Resilience:
//     Requires last 3 SPY/QQQ down-day per-stock bars (not stored in single EOD snapshot).
//     When today itself is a red index session (SPY or QQQ <= -0.3%), scores today's resilience
//     honestly ("Held up today vs SPY"); otherwise marks pending with exact reason.
//
//   Up/Down Volume Ratio (for RRG bubble size):
//     upDownVolRatio = sum(vol where chg > 0) / sum(vol where chg < 0) (null if no down volume).

import { buildUniverseRsMap } from './rs-rating.mjs';
import { resolveIndustry, industryOverrideSource } from './industry-overrides.mjs';
import { DEFAULT_CURATED_THEMES } from './themes-engine.mjs';
import {
  SECTOR_ROT_DOC,
  median,
  rankScores1to99,
  computeRankMap,
  computeRrgPoint,
} from './rotation-engine.mjs';

export const HEAT_FORMULA_DOC = Object.freeze({
  version: 'heat-v2-accel',
  weights: {
    rsAcceleration: 0.25,
    breadthAcceleration: 0.25,
    relVolShare: 0.20,
    newHighExpansion: 0.15,
    leaderConfirmation: 0.15,
  },
  smallGroupPivot: 12,
  crowdingPctThreshold: 90,
  crowdingMinHistoryDays: 20,
  description: 'Acceleration-first 0-100 score: RS velocity, breadth slope/Δ, $ volume share rotation vs market, 20d/52w highs, layered RS90+/RS75-89 leaders + EW/CW divergence, with sqrt(n/12) small-group guard and crowding veto.',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? +v.toFixed(2) : null);
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

function weightedScore(parts) {
  let num = 0, den = 0;
  for (const [val, w] of parts) {
    if (isNum(val) && w > 0) {
      num += clamp(val) * w;
      den += w;
    }
  }
  return den > 0 ? Math.round(num / den) : null;
}

function getFeat(snap, sym) {
  return snap?.feats?.[sym] || snap?.etfFeats?.[sym] || null;
}

export function computeSizeFactor(count, kind = 'industry') {
  if (kind === 'theme') return 1;
  const n = Math.max(1, Number(count) || 1);
  return n >= HEAT_FORMULA_DOC.smallGroupPivot
    ? 1
    : +Math.sqrt(n / HEAT_FORMULA_DOC.smallGroupPivot).toFixed(3);
}

// Compute total market $ volume (current + 20d avg) across all stocks in snapshot.
export function computeMarketDollarVolTotals(snap) {
  let cur = 0, avg20 = 0;
  for (const f of Object.values(snap?.feats || {})) {
    if (isNum(f?.vol) && isNum(f?.price) && f.vol > 0 && f.price > 0) cur += f.vol * f.price;
    if (isNum(f?.dvol20) && f.dvol20 > 0) avg20 += f.dvol20;
  }
  return { cur, avg20 };
}

function readHistoryLookup(rotationHistory, bucketKey, todayStr) {
  const histDays = Array.isArray(rotationHistory?.days)
    ? [...rotationHistory.days]
        .filter((d) => d?.date && Array.isArray(d[bucketKey]))
        .sort((a, b) => (a.date < b.date ? -1 : 1))
    : [];
  const priorDays = histDays.filter((d) => !todayStr || d.date < todayStr);
  const yestDay = priorDays.length >= 1 ? priorDays[priorDays.length - 1] : null;
  const w1Day = priorDays.length >= 5 ? priorDays[priorDays.length - 5] : null;
  const yestMap = new Map((yestDay?.[bucketKey] || []).map((x) => [x.name || x.symbol, x]));
  const w1Map = new Map((w1Day?.[bucketKey] || []).map((x) => [x.name || x.symbol, x]));
  const allDaysCount = Array.isArray(rotationHistory?.days) ? rotationHistory.days.length : 0;
  const status = priorDays.length >= 1
    ? {
        available: true,
        days: histDays.length,
        bucketDays: histDays.length,
        priorDate: yestDay?.date || null,
        has1w: Boolean(w1Day),
        w1Date: w1Day?.date || null,
        hasCrowdingHistory: histDays.length >= HEAT_FORMULA_DOC.crowdingMinHistoryDays,
      }
    : {
        available: false,
        days: Math.max(histDays.length, allDaysCount ? 1 : 0),
        bucketDays: histDays.length,
        priorDate: null,
        has1w: false,
        hasCrowdingHistory: false,
        reason: `History building (${histDays.length}/2 ${bucketKey} snapshots) — 5d Δbreadth, RRG velocity, and crowding percentile activate as daily refreshes accumulate.`,
      };
  return { priorDays, yestMap, w1Map, status };
}

function computeHistoricalPct(val, historyArr) {
  const clean = (historyArr || []).filter(isNum).sort((a, b) => a - b);
  if (!isNum(val) || clean.length < HEAT_FORMULA_DOC.crowdingMinHistoryDays) return null;
  let below = 0;
  for (const x of clean) if (x < val) below++;
  return Math.round((below / clean.length) * 100);
}

// Pure Heat v2 Score (0-100) + Cooling Score (0-100) + Crowding Veto + plain-English driver chips.
export function computeHeatAndDrivers(item, kind = 'industry') {
  const isTheme = kind === 'theme';
  const w = HEAT_FORMULA_DOC.weights;

  // 1. RS Acceleration & Migration Velocity (25%)
  let rsAccelScore = null;
  if (isNum(item.rsMomentum)) {
    let base = clamp(50 + (item.rsMomentum - 100) * 6.25);
    // Favor Improving turning toward Leading (early rotation) over exhausted levels
    if (item.quadrant === 'Improving') base = clamp(base + 14);
    else if (item.quadrant === 'Leading') base = clamp(base + 5);
    else if (item.quadrant === 'Weakening') base = clamp(base - 10);
    else if (item.quadrant === 'Lagging') base = clamp(base - 14);
    if (isNum(item.perf5) && isNum(item.perf21)) {
      const accel = item.perf5 - item.perf21 / 4;
      base = clamp(base + clamp(accel * 2.4, -16, 16));
    }
    if (isNum(item.rrgVelocity)) {
      base = clamp(base + clamp(item.rrgVelocity * 4, -12, 12));
    }
    rsAccelScore = base;
  }

  // 2. Breadth Acceleration (25%) — weights slope / Δ over level!
  let breadthScore = null;
  if (isTheme) {
    const bParts = [];
    if (item.ema10Rising === true) bParts.push([85, 0.35]);
    else if (item.ema10Rising === false) bParts.push([20, 0.35]);
    if (item.ema20Rising === true) bParts.push([82, 0.35]);
    else if (item.ema20Rising === false) bParts.push([20, 0.35]);
    if (item.above20E === true) bParts.push([72, 0.20]);
    else if (item.above20E === false) bParts.push([25, 0.20]);
    if (isNum(item.chg)) bParts.push([clamp(50 + item.chg * 14), 0.10]);
    breadthScore = bParts.length ? weightedScore(bParts) : null;
  } else {
    const bParts = [];
    // True 5d Δbreadth takes top weight once >= 5 daily history snapshots exist
    if (isNum(item.deltaBreadth20_5d)) {
      bParts.push([clamp(50 + item.deltaBreadth20_5d * 3.0), 0.40]);
    }
    // Real 3-session EMA10/EMA20 slope acceleration from current EOD snapshot
    if (isNum(item.ema10RisingPct)) bParts.push([item.ema10RisingPct, 0.30]);
    if (isNum(item.ema20RisingPct)) bParts.push([item.ema20RisingPct, 0.25]);
    // Lower weight on raw breadth level (per team review: acceleration > level)
    if (isNum(item.aboveEma20Pct)) bParts.push([item.aboveEma20Pct, 0.15]);
    if (isNum(item.advPct)) bParts.push([item.advPct, 0.15]);
    breadthScore = bParts.length ? weightedScore(bParts) : null;
  }

  // 3. Relative $ Volume Share Rotation (20%) — money rotating IN vs market
  // Fallback to volRatio50 only if share ratio unavailable.
  let volScore = null;
  const volMetric = isNum(item.relVolShareRatio) ? item.relVolShareRatio : item.volRatio50;
  if (isNum(volMetric) && volMetric > 0) {
    // 0.6x -> 10, 1.0x -> 35, 1.4x -> 61, 2.0x+ -> 100
    volScore = clamp((volMetric - 0.45) * 64.5);
  }

  // 4. New-High Expansion (15%) — 20d & 52w highs
  let nhScore = null;
  if (isTheme) {
    if (isNum(item.offHigh52Pct)) {
      nhScore = item.atHigh52 ? 100 : clamp(100 + item.offHigh52Pct * 4.2);
    }
  } else if (isNum(item.nearHigh52Pct) || isNum(item.atHigh20Pct)) {
    const h20 = isNum(item.atHigh20Pct) ? item.atHigh20Pct * 2.6 : 0;
    const h52 = isNum(item.nearHigh52Pct) ? item.nearHigh52Pct * 2.0 : 0;
    const countBoost = Math.min(22, Math.log2(1 + (item.atHigh52Count || 0) * 2) * 8);
    nhScore = clamp(0.55 * h20 + 0.45 * h52 + countBoost);
  }

  // 5. Layered Leader Confirmation (15%) + EW vs CW divergence bonus
  let ldrScore = null;
  if (isTheme) {
    if (isNum(item.rsRating)) {
      ldrScore = clamp(item.rsRating + (isNum(item.offHigh52Pct) && item.offHigh52Pct >= -6 ? 10 : 0));
    }
  } else if (isNum(item.count) && item.count > 0) {
    const t1Share = ((item.rs90Count || 0) / item.count) * 100;
    const t2Share = ((item.tier2ConfirmCount || 0) / item.count) * 100;
    const brkBoost = Math.min(25, (item.rs90Breakouts || 0) * 8);
    const ewBonus = (isNum(item.ewCwSpread21) && item.ewCwSpread21 >= 3) ? Math.min(14, item.ewCwSpread21 * 1.4) : 0;
    ldrScore = clamp(t1Share * 3.5 + t2Share * 2.0 + brkBoost + ewBonus);
  }

  const rawHeat = weightedScore([
    [rsAccelScore, w.rsAcceleration],
    [breadthScore, w.breadthAcceleration],
    [volScore, w.relVolShare],
    [nhScore, w.newHighExpansion],
    [ldrScore, w.leaderConfirmation],
  ]);

  // 6. Small-group damping (never hides small groups; prevents 3-4 stock breadth fakes!)
  const sizeFactor = computeSizeFactor(item.count, kind);
  const heatScore = isNum(rawHeat) ? Math.round(50 + (rawHeat - 50) * sizeFactor) : null;

  // 7. Crowding veto (strictly from real share history when >= 20d exist)
  const sharePctHist = isNum(item.dvolSharePctHist) ? item.dvolSharePctHist : null;
  const crowdedVeto = sharePctHist != null && sharePctHist >= HEAT_FORMULA_DOC.crowdingPctThreshold;
  const shareSpikeWarn = !crowdedVeto && isNum(item.relVolShareRatio) && item.relVolShareRatio >= 3.0;
  const heatStatus = crowdedVeto ? 'Already crowded' : (heatScore != null && heatScore >= 65 ? 'Heating up' : 'Neutral');

  // Cooling mirror score (0-100)
  const coolMom = isNum(item.rsMomentum)
    ? clamp(50 + (100 - item.rsMomentum) * 6.25 + (item.quadrant === 'Weakening' ? 12 : item.quadrant === 'Lagging' ? 16 : item.quadrant === 'Leading' ? -14 : -8))
    : null;
  const coolBreadth = isNum(breadthScore) ? clamp(100 - breadthScore) : null;
  const coolNh = isNum(nhScore) ? clamp(100 - nhScore) : null;
  const coolLdr = isNum(ldrScore) ? clamp(100 - ldrScore) : null;
  const rawCool = weightedScore([[coolMom, 0.35], [coolBreadth, 0.35], [coolNh, 0.15], [coolLdr, 0.15]]);
  const coolingScore = isNum(rawCool) ? Math.round(50 + (rawCool - 50) * sizeFactor) : null;

  // Plain-English Driver Chips (max 3 — acceleration, share, resilience, EW/CW, layered leaders, crowding)
  const drivers = [];
  if (crowdedVeto) {
    drivers.push({ label: `Already crowded (${sharePctHist}th pct)`, tone: 'warn' });
  } else if (shareSpikeWarn) {
    drivers.push({ label: `Share spike ${item.relVolShareRatio.toFixed(1)}x`, tone: 'warn' });
  }
  if (item.heldUpOnDownDay) {
    drivers.push({ label: 'Held up on down day', tone: 'accent' });
  }
  if (item.quadrant === 'Improving' && isNum(item.rsMomentum) && item.rsMomentum >= 100) {
    drivers.push({ label: `Improving (${item.rsMomentum.toFixed(1)})`, tone: 'accent' });
  } else if (isNum(item.deltaBreadth20_5d) && item.deltaBreadth20_5d >= 8) {
    drivers.push({ label: `ΔBreadth +${Math.round(item.deltaBreadth20_5d)}pp 5d`, tone: 'up' });
  } else if (!isTheme && isNum(item.ema10RisingPct) && item.ema10RisingPct >= 60) {
    drivers.push({ label: `10E rising ${Math.round(item.ema10RisingPct)}%`, tone: 'up' });
  } else if (isTheme && item.ema10Rising && item.ema20Rising) {
    drivers.push({ label: '10E/20E rising', tone: 'up' });
  }
  if (isNum(item.relVolShareRatio) && item.relVolShareRatio >= 1.2 && !shareSpikeWarn) {
    drivers.push({ label: `Share ${item.relVolShareRatio.toFixed(1)}x vs 20d`, tone: item.relVolShareRatio >= 1.6 ? 'accent' : 'up' });
  }
  if (!isTheme && isNum(item.ewCwSpread21) && item.ewCwSpread21 >= 3) {
    drivers.push({ label: `Small/mid +${item.ewCwSpread21.toFixed(0)}pp vs cap`, tone: 'accent' });
  }
  if (!isTheme && (item.rs90Breakouts || 0) >= 1 && (item.tier2ConfirmCount || 0) >= 1) {
    drivers.push({ label: `${item.rs90Breakouts} RS90+ & ${item.tier2ConfirmCount} T2`, tone: 'up' });
  } else if (!isTheme && (item.atHigh52Count || 0) >= 2) {
    drivers.push({ label: `${item.atHigh52Count} at 52wH`, tone: 'up' });
  } else if (isTheme && isNum(item.offHigh52Pct) && item.offHigh52Pct >= -5) {
    drivers.push({ label: item.offHigh52Pct >= -1 ? 'At 52wH' : `${item.offHigh52Pct.toFixed(1)}% off 52wH`, tone: 'up' });
  }
  if (!isTheme && item.count < HEAT_FORMULA_DOC.smallGroupPivot && drivers.length < 3) {
    drivers.push({ label: `Small grp (n=${item.count})`, tone: 'neutral' });
  }

  // Cooling chips
  const coolingDrivers = [];
  if (item.quadrant === 'Weakening') coolingDrivers.push({ label: 'Weakening Q', tone: 'warn' });
  else if (item.quadrant === 'Lagging') coolingDrivers.push({ label: 'Lagging Q', tone: 'dn' });
  if (!isTheme && isNum(item.ema10RisingPct) && item.ema10RisingPct <= 35) {
    coolingDrivers.push({ label: `10E rising ${Math.round(item.ema10RisingPct)}%`, tone: 'dn' });
  } else if (isTheme && item.above20E === false) {
    coolingDrivers.push({ label: 'Below 20E', tone: 'dn' });
  }
  if (isNum(item.rsMomentum) && item.rsMomentum < 99) {
    coolingDrivers.push({ label: `Mom ${item.rsMomentum.toFixed(1)}`, tone: 'dn' });
  }

  return {
    rawHeatScore: rawHeat,
    sizeFactor,
    heatScore,
    heatStatus,
    crowdedVeto,
    shareSpikeWarn,
    coolingScore,
    heatComponents: {
      rsAcceleration: rsAccelScore != null ? Math.round(rsAccelScore) : null,
      breadthAcceleration: breadthScore != null ? Math.round(breadthScore) : null,
      relVolShare: volScore != null ? Math.round(volScore) : null,
      newHighExpansion: nhScore != null ? Math.round(nhScore) : null,
      leaderConfirmation: ldrScore != null ? Math.round(ldrScore) : null,
    },
    drivers: drivers.slice(0, 3),
    coolingDrivers: coolingDrivers.slice(0, 3),
  };
}

// ── 1) Industry Rotation Board (143 industries >= 3 stocks, toggleable to 152) ──
const _indRsCache = new WeakMap();

export function buildIndustryRotation(snap, opts = {}) {
  const feats = snap?.feats || {};
  const stockKeys = Object.keys(feats);
  const benchMode = String(opts.benchmark || 'ind_avg').toLowerCase() === 'spy' ? 'spy' : 'ind_avg';
  const minMembers = opts.minMembers != null ? Math.max(1, Number(opts.minMembers) || 1) : 3;
  const topN = opts.topN != null && Number(opts.topN) > 0 ? Number(opts.topN) : 0;
  const keyMode = Boolean(opts.keyMode); // Top 10 RS + Top 10 Heating union
  const quadrantFilter = String(opts.quadrant || 'all');
  const q = String(opts.q || '').trim().toUpperCase();

  let stockRsMap = _indRsCache.get(snap);
  if (!stockRsMap) {
    stockRsMap = buildUniverseRsMap(feats);
    _indRsCache.set(snap, stockRsMap);
  }

  const mktVol = computeMarketDollarVolTotals(snap);
  const spy = getFeat(snap, 'SPY');
  const qqq = getFeat(snap, 'QQQ');
  const isRedIndexDay = (isNum(spy?.chg) && spy.chg <= -0.3) || (isNum(qqq?.chg) && qqq.chg <= -0.3);
  const todayStr = snap?.asOf ? String(snap.asOf).slice(0, 10) : null;
  const hist = readHistoryLookup(opts.rotationHistory || null, 'industries', todayStr);

  const buckets = new Map();
  let classifiedCount = 0;
  for (const sym of stockKeys) {
    const f = feats[sym];
    const ind = resolveIndustry(sym, f?.industry, f?.name);
    if (!ind) continue;
    classifiedCount++;
    if (!buckets.has(ind)) buckets.set(ind, []);
    buckets.get(ind).push({ f, rs: stockRsMap.get(sym) ?? null });
  }

  const totalAllIndustries = buckets.size;
  const rawRows = [];
  const compositeMap = new Map();

  for (const [industry, list] of buckets.entries()) {
    if (list.length < minMembers) continue;
    const p1d = [], p5 = [], p21 = [], p63 = [], rsArr = [];
    let above20E = 0, tot20E = 0, above50 = 0, tot50 = 0, above200 = 0, tot200 = 0;
    let ema10Rising = 0, tot10Slope = 0, ema20Rising = 0, tot20Slope = 0;
    let adv = 0, dec = 0;
    let sumDvol = 0, sumDvol20 = 0, sumDvol50 = 0, upVol = 0, dnVol = 0;
    let capWNum = 0, capWDen = 0;
    let atHigh20Count = 0, nearHigh52Count = 0, atHigh52Count = 0;
    let rs90Count = 0, rs90Breakouts = 0, tier2ConfirmCount = 0;
    const sectorCounts = new Map();

    for (const { f, rs } of list) {
      if (f.sector) sectorCounts.set(f.sector, (sectorCounts.get(f.sector) || 0) + 1);
      const dv = isNum(f.vol) && isNum(f.price) ? f.vol * f.price : 0;
      if (dv > 0) {
        sumDvol += dv;
        if (isNum(f.chg)) {
          if (f.chg > 0) upVol += dv;
          else if (f.chg < 0) dnVol += dv;
        }
      }
      if (isNum(f.dvol20) && f.dvol20 > 0) sumDvol20 += f.dvol20;
      if (isNum(f.dvol50) && f.dvol50 > 0) sumDvol50 += f.dvol50;
      if (isNum(f.mcap) && f.mcap > 0 && isNum(f.perf21)) {
        capWNum += f.mcap * f.perf21;
        capWDen += f.mcap;
      }
      if (isNum(f.chg)) { p1d.push(f.chg); if (f.chg > 0) adv++; else if (f.chg < 0) dec++; }
      if (isNum(f.perf5)) p5.push(f.perf5);
      if (isNum(f.perf21)) p21.push(f.perf21);
      if (isNum(f.perf63)) p63.push(f.perf63);
      if (isNum(rs)) rsArr.push(rs);
      if (isNum(f.ema20) && isNum(f.price)) { tot20E++; if (f.price > f.ema20) above20E++; }
      if (isNum(f.ema10) && isNum(f.ema10Lag3)) { tot10Slope++; if (f.ema10 > f.ema10Lag3) ema10Rising++; }
      if (isNum(f.ema20) && isNum(f.ema20Lag3)) { tot20Slope++; if (f.ema20 > f.ema20Lag3) ema20Rising++; }
      if (isNum(f.sma50) && isNum(f.price)) { tot50++; if (f.price > f.sma50) above50++; }
      if (isNum(f.sma200) && isNum(f.price)) { tot200++; if (f.price > f.sma200) above200++; }

      const atH20 = isNum(f.hi20) && f.hi20 > 0 && isNum(f.price) && f.price >= f.hi20 * 0.97;
      const nearH52 = isNum(f.hi52) && f.hi52 > 0 && isNum(f.price) && f.price >= f.hi52 * 0.95;
      const atH52 = isNum(f.hi52) && f.hi52 > 0 && ((isNum(f.dayHigh) && f.dayHigh >= f.hi52 * 0.995) || (isNum(f.price) && f.price >= f.hi52 * 0.99));
      if (atH20) atHigh20Count++;
      if (nearH52) nearHigh52Count++;
      if (atH52) atHigh52Count++;
      if (isNum(rs) && rs >= 90) {
        rs90Count++;
        if (nearH52 || f.rsNewHigh252 === true) rs90Breakouts++;
      } else if (isNum(rs) && rs >= 75 && (atH20 || nearH52)) {
        tier2ConfirmCount++;
      }
    }

    const med1d = median(p1d), med5 = median(p5), med21 = median(p21), med63 = median(p63);
    const b20 = tot20E > 0 ? (above20E / tot20E) * 100 : null;
    const b50 = tot50 > 0 ? (above50 / tot50) * 100 : null;
    const b200 = tot200 > 0 ? (above200 / tot200) * 100 : null;
    const ema10RisingPct = tot10Slope > 0 ? (ema10Rising / tot10Slope) * 100 : null;
    const ema20RisingPct = tot20Slope > 0 ? (ema20Rising / tot20Slope) * 100 : null;
    const advPct = (adv + dec) > 0 ? (adv / (adv + dec)) * 100 : null;
    const volRatio50 = sumDvol50 > 0 ? sumDvol / sumDvol50 : null;
    const dvolShareNow = mktVol.cur > 0 ? (sumDvol / mktVol.cur) * 100 : null;
    const dvolShare20d = mktVol.avg20 > 0 ? (sumDvol20 / mktVol.avg20) * 100 : null;
    const relVolShareRatio = (isNum(dvolShareNow) && isNum(dvolShare20d) && dvolShare20d > 0) ? dvolShareNow / dvolShare20d : null;
    const upDownVolRatio = dnVol > 0 ? upVol / dnVol : (upVol > 0 ? 4.0 : null);
    const cwPerf21 = capWDen > 0 ? capWNum / capWDen : null;
    const ewCwSpread21 = (isNum(med21) && isNum(cwPerf21)) ? med21 - cwPerf21 : null;
    const atHigh20Pct = list.length ? (atHigh20Count / list.length) * 100 : 0;
    const nearHigh52Pct = list.length ? (nearHigh52Count / list.length) * 100 : 0;
    const comp = (isNum(med21) && isNum(med63))
      ? 0.35 * med21 + 0.35 * med63 + 0.15 * ((b20 ?? 50) - 50) + 0.15 * ((b50 ?? 50) - 50)
      : null;
    compositeMap.set(industry, comp);

    const parentSector = [...sectorCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const leaders = [...list]
      .sort((a, b) => ((b.rs ?? -1) - (a.rs ?? -1)) || ((b.f.perf63 ?? -999) - (a.f.perf63 ?? -999)))
      .slice(0, 3)
      .map(({ f, rs }) => ({ symbol: f.s, name: f.name || f.s, chg: r2(f.chg), rsRating: rs }));

    const heldUpOnDownDay = Boolean(isRedIndexDay && ((isNum(med1d) && med1d > 0) || (isNum(b20) && b20 >= 60)));

    rawRows.push({
      id: industry,
      kind: 'industry',
      name: industry,
      sector: parentSector,
      count: list.length,
      avgStockRs: rsArr.length ? +mean(rsArr).toFixed(1) : null,
      chg: r2(med1d),
      perf5: r2(med5),
      perf21: r2(med21),
      perf63: r2(med63),
      cwPerf21: r2(cwPerf21),
      ewCwSpread21: r2(ewCwSpread21),
      aboveEma20Pct: r2(b20),
      aboveSma50Pct: r2(b50),
      aboveSma200Pct: r2(b200),
      ema10RisingPct: r2(ema10RisingPct),
      ema20RisingPct: r2(ema20RisingPct),
      advancers: adv,
      decliners: dec,
      advPct: r2(advPct),
      volRatio50: r2(volRatio50),
      dvolShareNow: dvolShareNow != null ? +dvolShareNow.toFixed(3) : null,
      dvolShare20d: dvolShare20d != null ? +dvolShare20d.toFixed(3) : null,
      relVolShareRatio: r2(relVolShareRatio),
      upDownVolRatio: r2(upDownVolRatio),
      atHigh20Count,
      atHigh20Pct: r2(atHigh20Pct),
      nearHigh52Count,
      nearHigh52Pct: r2(nearHigh52Pct),
      atHigh52Count,
      rs90Count,
      rs90Breakouts,
      tier2ConfirmCount,
      heldUpOnDownDay,
      leaders,
    });
  }

  const rsPctMap = rankScores1to99(compositeMap);
  const rankToday = computeRankMap(compositeMap);

  const bench = benchMode === 'spy'
    ? { symbol: 'SPY', perf5: spy?.perf5 ?? 0, perf21: spy?.perf21 ?? 0, perf63: spy?.perf63 ?? 0 }
    : {
        symbol: 'Ind Avg',
        perf5: mean(rawRows.map((r) => r.perf5).filter(isNum)) ?? 0,
        perf21: mean(rawRows.map((r) => r.perf21).filter(isNum)) ?? 0,
        perf63: mean(rawRows.map((r) => r.perf63).filter(isNum)) ?? 0,
      };

  for (const row of rawRows) {
    row.rsRating = rsPctMap.get(row.name) ?? null;
    row.rank = rankToday.get(row.name) ?? null;
    const rrg = computeRrgPoint(row.perf5, row.perf21, row.perf63, bench);
    row.rsRatio = rrg.rsRatio;
    row.rsMomentum = rrg.rsMomentum;
    row.quadrant = rrg.quadrant;

    const y = hist.yestMap.get(row.name) || null;
    const w1 = hist.w1Map.get(row.name) || null;
    row.rankYesterday = y?.rank ?? null;
    row.rankChange1d = (row.rank != null && y?.rank != null) ? (y.rank - row.rank) : null;
    row.rank1wAgo = w1?.rank ?? null;
    row.rankChange1w = (row.rank != null && w1?.rank != null) ? (w1.rank - row.rank) : null;
    row.deltaBreadth20_5d = (isNum(row.aboveEma20Pct) && isNum(w1?.b20)) ? r2(row.aboveEma20Pct - w1.b20) : null;
    row.rrgVelocity = (isNum(row.rsMomentum) && isNum(y?.rsMomentum)) ? r2(row.rsMomentum - y.rsMomentum) : null;
    row.trail = hist.priorDays.slice(-5).map((d) => {
      const s = (d.industries || []).find((x) => x.name === row.name);
      return s && isNum(s.rsRatio) && isNum(s.rsMomentum)
        ? { date: d.date, rsRatio: s.rsRatio, rsMomentum: s.rsMomentum, rank: s.rank }
        : null;
    }).filter(Boolean);
    const shareHistArr = hist.priorDays.map((d) => (d.industries || []).find((x) => x.name === row.name)?.share).filter(isNum);
    row.dvolSharePctHist = computeHistoricalPct(row.dvolShareNow, shareHistArr);

    Object.assign(row, computeHeatAndDrivers(row, 'industry'));
  }

  rawRows.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));
  const quadrantCounts = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0, pending: 0 };
  for (const r of rawRows) quadrantCounts[r.quadrant] = (quadrantCounts[r.quadrant] || 0) + 1;

  // Apply explicit visible filters AFTER computing full-universe counts & ranks
  let visible = rawRows;
  if (quadrantFilter && quadrantFilter !== 'all') visible = visible.filter((r) => r.quadrant === quadrantFilter);
  if (q) {
    visible = visible.filter((r) =>
      r.name.toUpperCase().includes(q)
      || (r.sector && r.sector.toUpperCase().includes(q))
      || (r.leaders || []).some((l) => l.symbol.includes(q))
    );
  }
  const matchedBeforeTopN = visible.length;
  let rowsOut = visible;
  if (keyMode && !q && quadrantFilter === 'all') {
    const topRsIds = new Set([...visible].sort((a, b) => (b.rsRating ?? -1) - (a.rsRating ?? -1)).slice(0, 10).map((r) => r.id));
    const topHeatIds = new Set([...visible].filter((r) => !r.crowdedVeto).sort((a, b) => (b.heatScore ?? -1) - (a.heatScore ?? -1)).slice(0, 10).map((r) => r.id));
    rowsOut = visible.filter((r) => topRsIds.has(r.id) || topHeatIds.has(r.id));
  } else if (topN > 0) {
    rowsOut = visible.slice(0, topN);
  }

  const topTwo = rawRows.slice(0, 2).map((r) => r.name).join(' & ');
  const hottest = [...rawRows].filter((r) => !r.crowdedVeto).sort((a, b) => (b.heatScore ?? -1) - (a.heatScore ?? -1))[0];
  const verdict = `${topTwo} lead ${rawRows.length} industries by median 1M/3M + breadth; hottest (accel): ${hottest?.name || '—'} (Heat ${hottest?.heatScore ?? '—'}). ${quadrantCounts.Leading} Leading · ${quadrantCounts.Improving} Improving vs ${bench.symbol}.`;

  return {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: SECTOR_ROT_DOC.version,
    heatVersion: HEAT_FORMULA_DOC.version,
    benchmarkMode: benchMode,
    benchmark: { symbol: bench.symbol, perf5: r2(bench.perf5), perf21: r2(bench.perf21), perf63: r2(bench.perf63) },
    minMembers,
    topN,
    keyMode,
    quadrant: quadrantFilter,
    q,
    totalAllIndustries,
    totalCount: rawRows.length,
    matchedCount: matchedBeforeTopN,
    classifiedCount,
    totalStocks: stockKeys.length,
    coveragePct: stockKeys.length ? r2((classifiedCount / stockKeys.length) * 100) : 0,
    quadrantCounts,
    downDayStatus: isRedIndexDay
      ? { evaluated: 'today_only', spyChg: r2(spy?.chg), qqqChg: r2(qqq?.chg), note: 'Today is a red index session — showing groups that held up today.' }
      : { evaluated: 'pending_history', spyChg: r2(spy?.chg), qqqChg: r2(qqq?.chg), note: '3d down-day resilience pending multi-session history (last session was green).' },
    historyStatus: hist.status,
    verdict,
    rows: rowsOut,
  };
}

// ── 2) Theme Basket Rotation Board (32 curated ETFs) ────────────────────────
export function buildThemeRotation(snap, opts = {}) {
  const benchMode = String(opts.benchmark || 'theme_avg').toLowerCase() === 'spy' ? 'spy' : 'theme_avg';
  const quadrantFilter = String(opts.quadrant || 'all');
  const q = String(opts.q || '').trim().toUpperCase();
  const custom = Array.isArray(opts.customThemes) ? opts.customThemes : [];
  const baseIds = new Set(DEFAULT_CURATED_THEMES.map((t) => t.symbol));
  const themes = [
    ...DEFAULT_CURATED_THEMES,
    ...custom.filter((c) => c?.symbol && !baseIds.has(c.symbol)).map((c) => ({
      id: `custom-${c.symbol}`, name: c.name || c.symbol, symbol: c.symbol, category: 'Custom', custom: true,
    })),
  ];

  const mktVol = computeMarketDollarVolTotals(snap);
  const spy = getFeat(snap, 'SPY');
  const qqq = getFeat(snap, 'QQQ');
  const isRedIndexDay = (isNum(spy?.chg) && spy.chg <= -0.3) || (isNum(qqq?.chg) && qqq.chg <= -0.3);
  const todayStr = snap?.asOf ? String(snap.asOf).slice(0, 10) : null;
  const hist = readHistoryLookup(opts.rotationHistory || null, 'themes', todayStr);

  const rawRows = [];
  const compMap = new Map();

  for (const t of themes) {
    const f = getFeat(snap, t.symbol);
    const dv = (f && isNum(f.vol) && isNum(f.price)) ? f.vol * f.price : null;
    const volRatio50 = (dv != null && isNum(f?.dvol50) && f.dvol50 > 0) ? dv / f.dvol50 : null;
    const dvolShareNow = (dv != null && mktVol.cur > 0) ? (dv / mktVol.cur) * 100 : null;
    const dvolShare20d = (f && isNum(f.dvol20) && mktVol.avg20 > 0) ? (f.dvol20 / mktVol.avg20) * 100 : null;
    const relVolShareRatio = (isNum(dvolShareNow) && isNum(dvolShare20d) && dvolShare20d > 0) ? dvolShareNow / dvolShare20d : null;
    const offHigh52 = (f && isNum(f.hi52) && f.hi52 > 0 && isNum(f.price)) ? ((f.price / f.hi52 - 1) * 100) : null;
    const atHigh52 = Boolean(f && isNum(f.hi52) && f.hi52 > 0 && ((isNum(f.dayHigh) && f.dayHigh >= f.hi52 * 0.995) || (isNum(f.price) && f.price >= f.hi52 * 0.99)));
    const above20E = (f && isNum(f.ema20) && isNum(f.price)) ? f.price > f.ema20 : null;
    const above50D = (f && isNum(f.sma50) && isNum(f.price)) ? f.price > f.sma50 : null;
    const ema10Rising = (f && isNum(f.ema10) && isNum(f.ema10Lag3)) ? f.ema10 > f.ema10Lag3 : null;
    const ema20Rising = (f && isNum(f.ema20) && isNum(f.ema20Lag3)) ? f.ema20 > f.ema20Lag3 : null;
    const comp = (f && isNum(f.perf21) && isNum(f.perf63)) ? 0.40 * f.perf21 + 0.60 * f.perf63 : null;
    compMap.set(t.symbol, comp);

    rawRows.push({
      id: t.id || t.symbol,
      kind: 'theme',
      symbol: t.symbol,
      name: t.name || t.symbol,
      category: t.category || 'Custom',
      count: 1,
      custom: Boolean(t.custom),
      available: Boolean(f),
      price: r2(f?.price),
      chg: r2(f?.chg),
      perf5: r2(f?.perf5),
      perf21: r2(f?.perf21),
      perf63: r2(f?.perf63),
      perf252: r2(f?.perf252),
      above20E,
      above50D,
      ema10Rising,
      ema20Rising,
      volRatio50: r2(volRatio50),
      dvolShareNow: dvolShareNow != null ? +dvolShareNow.toFixed(3) : null,
      dvolShare20d: dvolShare20d != null ? +dvolShare20d.toFixed(3) : null,
      relVolShareRatio: r2(relVolShareRatio),
      upDownVolRatio: r2(relVolShareRatio),
      offHigh52Pct: r2(offHigh52),
      atHigh52,
      heldUpOnDownDay: Boolean(isRedIndexDay && f && ((isNum(f.chg) && f.chg > 0) || above20E === true)),
      dollarVolume: dv != null ? Math.round(dv) : null,
      leaders: f ? [{ symbol: t.symbol, name: t.name, chg: r2(f.chg), rsRating: null }] : [],
    });
  }

  const rsPctMap = rankScores1to99(compMap);
  const rankToday = computeRankMap(compMap);

  const avail = rawRows.filter((r) => r.available);
  const bench = benchMode === 'spy'
    ? { symbol: 'SPY', perf5: spy?.perf5 ?? 0, perf21: spy?.perf21 ?? 0, perf63: spy?.perf63 ?? 0 }
    : {
        symbol: 'Theme Avg',
        perf5: mean(avail.map((r) => r.perf5).filter(isNum)) ?? 0,
        perf21: mean(avail.map((r) => r.perf21).filter(isNum)) ?? 0,
        perf63: mean(avail.map((r) => r.perf63).filter(isNum)) ?? 0,
      };

  for (const row of rawRows) {
    row.rsRating = rsPctMap.get(row.symbol) ?? null;
    row.rank = rankToday.get(row.symbol) ?? null;
    if (row.leaders[0]) row.leaders[0].rsRating = row.rsRating;
    const rrg = computeRrgPoint(row.perf5, row.perf21, row.perf63, bench);
    row.rsRatio = rrg.rsRatio;
    row.rsMomentum = rrg.rsMomentum;
    row.quadrant = rrg.quadrant;

    const y = hist.yestMap.get(row.symbol) || null;
    const w1 = hist.w1Map.get(row.symbol) || null;
    row.rankYesterday = y?.rank ?? null;
    row.rankChange1d = (row.rank != null && y?.rank != null) ? (y.rank - row.rank) : null;
    row.rank1wAgo = w1?.rank ?? null;
    row.rankChange1w = (row.rank != null && w1?.rank != null) ? (w1.rank - row.rank) : null;
    row.rrgVelocity = (isNum(row.rsMomentum) && isNum(y?.rsMomentum)) ? r2(row.rsMomentum - y.rsMomentum) : null;
    row.trail = hist.priorDays.slice(-5).map((d) => {
      const s = (d.themes || []).find((x) => x.symbol === row.symbol || x.name === row.name);
      return s && isNum(s.rsRatio) && isNum(s.rsMomentum)
        ? { date: d.date, rsRatio: s.rsRatio, rsMomentum: s.rsMomentum, rank: s.rank }
        : null;
    }).filter(Boolean);
    const shareHistArr = hist.priorDays.map((d) => (d.themes || []).find((x) => x.symbol === row.symbol)?.share).filter(isNum);
    row.dvolSharePctHist = computeHistoricalPct(row.dvolShareNow, shareHistArr);

    Object.assign(row, computeHeatAndDrivers(row, 'theme'));
  }

  rawRows.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));

  const quadrantCounts = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0, pending: 0 };
  for (const r of rawRows) quadrantCounts[r.quadrant] = (quadrantCounts[r.quadrant] || 0) + 1;

  let visible = rawRows;
  if (quadrantFilter && quadrantFilter !== 'all') visible = visible.filter((r) => r.quadrant === quadrantFilter);
  if (q) {
    visible = visible.filter((r) =>
      r.name.toUpperCase().includes(q) || r.symbol.toUpperCase().includes(q) || r.category.toUpperCase().includes(q)
    );
  }

  const topTwo = rawRows.slice(0, 2).map((r) => `${r.name} (${r.symbol})`).join(' & ');
  const hottest = [...rawRows].filter((r) => !r.crowdedVeto).sort((a, b) => (b.heatScore ?? -1) - (a.heatScore ?? -1))[0];
  const verdict = `${topTwo} lead ${rawRows.length} curated ETF baskets; hottest (accel): ${hottest?.name || '—'} (Heat ${hottest?.heatScore ?? '—'}). ${quadrantCounts.Leading} Leading · ${quadrantCounts.Improving} Improving vs ${bench.symbol}.`;

  return {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: 'theme-rot-v1-etf-21-63',
    heatVersion: HEAT_FORMULA_DOC.version,
    benchmarkMode: benchMode,
    benchmark: { symbol: bench.symbol, perf5: r2(bench.perf5), perf21: r2(bench.perf21), perf63: r2(bench.perf63) },
    quadrant: quadrantFilter,
    q,
    totalCount: rawRows.length,
    matchedCount: visible.length,
    quadrantCounts,
    downDayStatus: isRedIndexDay
      ? { evaluated: 'today_only', spyChg: r2(spy?.chg), qqqChg: r2(qqq?.chg) }
      : { evaluated: 'pending_history', spyChg: r2(spy?.chg), qqqChg: r2(qqq?.chg), note: '3d down-day resilience pending history.' },
    historyStatus: hist.status,
    verdict,
    rows: visible,
  };
}

// ── 3) "Heating Up" & "Cooling Down" Finder ─────────────────────────────────
export function buildHeatingUpBoard(snap, opts = {}) {
  const scope = ['all', 'industry', 'theme'].includes(String(opts.scope || 'all')) ? String(opts.scope || 'all') : 'all';
  const limit = Math.max(5, Math.min(50, Number(opts.limit) || 15));
  const minMembers = opts.minMembers != null ? Math.max(1, Number(opts.minMembers) || 1) : 3;

  const ind = buildIndustryRotation(snap, { benchmark: 'ind_avg', minMembers, rotationHistory: opts.rotationHistory || null });
  const thm = buildThemeRotation(snap, { benchmark: 'theme_avg', rotationHistory: opts.rotationHistory || null });

  const combined = scope === 'industry' ? ind.rows : scope === 'theme' ? thm.rows : [...ind.rows, ...thm.rows];

  // Demote crowded-veto items out of the primary "Heating Up" list into their own honest badge/list.
  const heating = [...combined]
    .filter((r) => isNum(r.heatScore) && !r.crowdedVeto)
    .sort((a, b) => (b.heatScore - a.heatScore) || ((b.rsMomentum ?? -999) - (a.rsMomentum ?? -999)))
    .slice(0, limit);

  const crowded = [...combined].filter((r) => r.crowdedVeto);

  const cooling = [...combined]
    .filter((r) => isNum(r.coolingScore) && (r.quadrant === 'Weakening' || r.quadrant === 'Lagging' || r.coolingScore >= 55))
    .sort((a, b) => (b.coolingScore - a.coolingScore) || ((a.rsMomentum ?? 999) - (b.rsMomentum ?? 999)))
    .slice(0, 8);

  const improvingHeat = heating.filter((r) => r.quadrant === 'Improving').slice(0, 2);
  const leadName = heating[0] ? `${heating[0].name} (Heat ${heating[0].heatScore})` : '—';
  const verdict = improvingHeat.length
    ? `Hottest (accel): ${leadName}. Early turns (Improving Q): ${improvingHeat.map((x) => x.name).join(' & ')}.`
    : `Hottest (accel): ${leadName} across ${combined.length} tracked industries & theme baskets.`;

  return {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    heatVersion: HEAT_FORMULA_DOC.version,
    formula: HEAT_FORMULA_DOC,
    scope,
    minMembers,
    totalTracked: combined.length,
    industryCount: ind.totalCount,
    themeCount: thm.totalCount,
    downDayStatus: ind.downDayStatus,
    historyStatus: ind.historyStatus,
    verdict,
    heating,
    crowded,
    cooling,
  };
}

// ── 4) On-Demand Member List for Detail Drawer (sorted by RS desc) ──────────
export function getRotationMembers(snap, kind, name, limit = 120) {
  if (!snap || !name) return null;
  if (kind === 'theme') {
    const t = DEFAULT_CURATED_THEMES.find((x) => x.symbol === name || x.name === name);
    const sym = t?.symbol || String(name).toUpperCase();
    const f = getFeat(snap, sym);
    if (!f) return null;
    return {
      kind: 'theme',
      name: t?.name || sym,
      symbol: sym,
      asOf: snap.asOf,
      count: 1,
      members: [{
        symbol: sym,
        name: f.name || sym,
        price: r2(f.price),
        chg: r2(f.chg),
        perf5: r2(f.perf5),
        perf21: r2(f.perf21),
        perf63: r2(f.perf63),
        rsRating: null,
        rvol50: r2(f.rvol50),
        offHigh52Pct: (isNum(f.hi52) && f.hi52 > 0 && isNum(f.price)) ? r2((f.price / f.hi52 - 1) * 100) : null,
        atHigh52: Boolean(isNum(f.hi52) && f.hi52 > 0 && isNum(f.price) && f.price >= f.hi52 * 0.99),
      }],
    };
  }

  const feats = snap.feats || {};
  let rsMap = _indRsCache.get(snap);
  if (!rsMap) {
    rsMap = buildUniverseRsMap(feats);
    _indRsCache.set(snap, rsMap);
  }
  const field = kind === 'sector' ? 'sector' : 'industry';
  const members = [];
  for (const sym of Object.keys(feats)) {
    const f = feats[sym];
    const grp = field === 'industry' ? resolveIndustry(sym, f?.industry, f?.name) : f?.[field];
    if (grp !== name) continue;
    const offHigh52 = (isNum(f.hi52) && f.hi52 > 0 && isNum(f.price)) ? ((f.price / f.hi52 - 1) * 100) : null;
    members.push({
      symbol: f.s,
      name: f.name || f.s,
      price: r2(f.price),
      chg: r2(f.chg),
      perf5: r2(f.perf5),
      perf21: r2(f.perf21),
      perf63: r2(f.perf63),
      rsRating: rsMap.get(sym) ?? null,
      relVol: r2(f.relVol),
      rvol50: r2(f.rvol50),
      atrPct: r2(f.atrPct),
      adrPct: r2(f.adr20),
      volume: f.vol ?? null,
      marketCap: isNum(f.mcap) && f.mcap > 0 ? f.mcap : null,
      chgFromOpenPct: (isNum(f.dayOpen) && f.dayOpen > 0 && isNum(f.price)) ? r2((f.price / f.dayOpen - 1) * 100) : null,
      dollarVolume: (isNum(f.vol) && isNum(f.price)) ? Math.round(f.vol * f.price) : null,
      offHigh52Pct: r2(offHigh52),
      atHigh52: Boolean(isNum(f.hi52) && f.hi52 > 0 && isNum(f.price) && f.price >= f.hi52 * 0.99),
    });
  }
  members.sort((a, b) => ((b.rsRating ?? -1) - (a.rsRating ?? -1)) || ((b.perf63 ?? -999) - (a.perf63 ?? -999)));
  return {
    kind: field,
    name,
    asOf: snap.asOf,
    count: members.length,
    members: members.slice(0, limit),
  };
}

// ── 5) Industry Peers for Right Panel (Ticket 12) ────────────────────────────
export const PEER_SORTS = Object.freeze(['rs', 'chg', 'fromOpen', 'atr', 'adr', 'relVol', 'volume', 'dollarVol', 'mcap', 'perf5', 'dist52w', 'price']);
export function sortPeersList(rows, sort = 'rs', dir = 'desc') {
  const key = { chg: 'chg', fromOpen: 'chgFromOpenPct', atr: 'atrPct', adr: 'adrPct', perf5: 'perf5', relVol: 'relVol', volume: 'volume', dollarVol: 'dollarVolume', mcap: 'marketCap', dist52w: 'offHigh52Pct', price: 'price' }[sort] || 'rsRating';
  const sign = dir === 'asc' ? 1 : -1; // desc = high->low (default), asc = low->high
  return [...(rows || [])].sort((a, b) => {
    const av = a[key], bv = b[key];
    const aOk = isNum(av), bOk = isNum(bv);
    if (!aOk && !bOk) return (b.rsRating ?? -1) - (a.rsRating ?? -1);
    if (!aOk) return 1; // nulls last in both directions
    if (!bOk) return -1;
    if (av !== bv) return sign * (av - bv);
    return (b.rsRating ?? -1) - (a.rsRating ?? -1) || (b.chg ?? -999) - (a.chg ?? -999);
  });
}

export function getIndustryPeers(snap, rawSymbol, opts = {}) {
  const sym = String(rawSymbol || '').trim().toUpperCase();
  if (!snap || !sym) return null;
  const feats = snap.feats || {};
  const sort = PEER_SORTS.includes(String(opts.sort || 'rs'))
    ? String(opts.sort || 'rs')
    : 'rs';
  const dir = opts.dir === 'asc' ? 'asc' : 'desc';
  const limit = Math.max(10, Math.min(300, Number(opts.limit) || 120));
  const f = feats[sym] || null;
  const industry = resolveIndustry(sym, f?.industry, f?.name);

  if (!industry) {
    return {
      symbol: sym,
      available: false,
      inSnapshot: Boolean(f),
      industry: null,
      sector: f?.sector || null,
      symbolRank: null,
      symbolRs: null,
      totalCount: 0,
      peerCount: 0,
      sort,
      asOf: snap.asOf || null,
      source: snap.metadataSource ? `EOD Snapshot + ${snap.metadataSource}` : 'EOD Snapshot',
      reason: f ? `Industry classification pending for ${sym}.` : `${sym} is not in the EOD stock snapshot (ETF or outside universe).`,
      peers: [],
    };
  }

  let rsMap = _indRsCache.get(snap);
  if (!rsMap) {
    rsMap = buildUniverseRsMap(feats);
    _indRsCache.set(snap, rsMap);
  }

  const all = [];
  for (const s of Object.keys(feats)) {
    const row = feats[s];
    if (resolveIndustry(s, row?.industry, row?.name) !== industry) continue;
    all.push({
      symbol: row.s || s,
      name: row.name || s,
      price: r2(row.price),
      chg: r2(row.chg),
      perf5: r2(row.perf5),
      perf21: r2(row.perf21),
      perf63: r2(row.perf63),
      rsRating: rsMap.get(s) ?? null,
      relVol: r2(row.relVol),
      atrPct: r2(row.atrPct),
      adrPct: r2(row.adr20),
      volume: row.vol ?? null,
      chgFromOpenPct: (isNum(row.dayOpen) && row.dayOpen > 0 && isNum(row.price)) ? r2((row.price / row.dayOpen - 1) * 100) : null,
      dollarVolume: (isNum(row.vol) && isNum(row.price)) ? Math.round(row.vol * row.price) : null,
      marketCap: isNum(row.mcap) ? row.mcap : null,
      offHigh52Pct: (isNum(row.hi52) && row.hi52 > 0 && isNum(row.price)) ? r2((row.price / row.hi52 - 1) * 100) : null,
    });
  }

  // Always compute the selected symbol's strength rank (RS desc, tie-break perf63 desc)
  const rankedByRs = [...all].sort((a, b) =>
    ((b.rsRating ?? -1) - (a.rsRating ?? -1)) || ((b.perf63 ?? -999) - (a.perf63 ?? -999)),
  );
  const rankIdx = rankedByRs.findIndex((r) => r.symbol === sym);
  const symbolRank = rankIdx >= 0 ? rankIdx + 1 : null;
  const symbolRs = rankIdx >= 0 ? rankedByRs[rankIdx].rsRating : null;

  const others = sortPeersList(all.filter((r) => r.symbol !== sym), sort, dir);
  return {
    symbol: sym,
    available: true,
    inSnapshot: true,
    industry,
    sector: f?.sector || null,
    symbolRank,
    symbolRs,
    symbolChg: r2(f?.chg),
    symbolPerf5: r2(f?.perf5),
    totalCount: all.length,
    peerCount: others.length,
    sort,
    dir,
    asOf: snap.asOf || null,
    source: industryOverrideSource(sym, f?.name) || (snap.metadataSource ? `EOD Snapshot + ${snap.metadataSource}` : 'EOD Snapshot'),
    peers: others.slice(0, limit),
  };
}

