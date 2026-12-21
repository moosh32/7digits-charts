// rotation-engine.mjs — Pure Sector Rotation (median+breadth, RRG-style, honest daily history)
// & Full-Universe ETF Strength Engine (etf-rs-v1-spy-21-63, lev/inv grouped by underlying).
// Zero Node imports, zero new dependencies, tiny optional daily rotation-history JSON.
//
// Formulas (explicitly documented & unit-tested):
//   1. ETF RS (etf-rs-v1-spy-21-63):
//          rel21 = etf.perf21 - spy.perf21
//          rel63 = etf.perf63 - spy.perf63
//          composite = 0.40 * rel21 + 0.60 * rel63
//        Ranked 1-99 percentile within two separate cohorts:
//          - normal: non-leveraged, non-inverse ETFs
//          - lev_inv: leveraged/inverse ETFs (same 21/63-vs-SPY formula; daily-reset distortion labeled as context)
//        Primary reference windows for leveraged/inverse = 1D and 5D (1W); 1M*/3M* labeled daily-reset distorted.
//
//   2. Sector Rotation Rank (sector-rot-v1-median-breadth):
//        Uses MEDIAN member returns (immune to single-stock penny/split outliers like +40.99% 1D!)
//        plus internal breadth (% > 20E & % > 50D). Sector SPDR ETF shown strictly as reference.
//          score = 0.35 * medianPerf21 + 0.35 * medianPerf63 + 0.15 * (above20E - 50) + 0.15 * (above50D - 50)
//        Yesterday / 1W rank changes come ONLY from archived data/rotation-history.json snapshots.
//        When fewer than 2 daily records exist, rankYesterday = null & UI shows "history building".
//
//   3. RRG-style Quadrant (100-centered, computed from MEDIAN sector returns):
//        rsRatio    = 100 + 0.6 * (med63 - bench63) + 0.4 * (med21 - bench21)
//        rsMomentum = 100 + (med21 - bench21) - 0.35 * (med63 - bench63) + 0.45 * (med5 - bench5)

import { buildUniverseRsMap } from './rs-rating.mjs';
import { classifyEtf, mapEtfUnderlying, lookupSymbolMove } from './etf-classifier.mjs';

export const ETF_RS_DOC = Object.freeze({
  version: 'etf-rs-v1-spy-21-63',
  weights: { rel21: 0.40, rel63: 0.60 },
  benchmark: 'SPY',
  cohort: 'Normal ETFs ranked 1–99 vs normal cohort; Leveraged/Inverse ETFs ranked 1–99 vs lev/inv cohort (same 21/63 vs SPY formula)',
});

export const SECTOR_ROT_DOC = Object.freeze({
  version: 'sector-rot-v1-median-breadth',
  description: 'Median member 1M/3M returns + breadth (% > 20E / 50D); Sector SPDR ETF shown as reference.',
});

export const SECTOR_ETF_REF = Object.freeze({
  Technology: 'XLK',
  Energy: 'XLE',
  Finance: 'XLF',
  Utilities: 'XLU',
  'Health Care': 'XLV',
  Industrials: 'XLI',
  'Consumer Staples': 'XLP',
  'Consumer Discretionary': 'XLY',
  'Basic Materials': 'XLB',
  'Real Estate': 'XLRE',
  Telecommunications: 'XLC',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? +v.toFixed(2) : null);
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

export function median(arr) {
  const clean = (arr || []).filter(isNum).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = clean.length >> 1;
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

// Compute 1-99 percentile map over numeric scores (ties preserve identical rating).
export function rankScores1to99(scoresByKey) {
  const vals = [];
  for (const v of scoresByKey.values()) if (isNum(v)) vals.push(v);
  vals.sort((a, b) => a - b);
  const n = vals.length;
  const out = new Map();
  for (const [k, v] of scoresByKey.entries()) {
    if (!isNum(v) || n === 0) { out.set(k, null); continue; }
    if (n === 1) { out.set(k, 50); continue; }
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vals[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    out.set(k, Math.max(1, Math.min(99, 1 + Math.round((lo / (n - 1)) * 98))));
  }
  return out;
}

// Compute 1-based dense rank map (highest value = rank 1).
export function computeRankMap(valuesByKey) {
  const entries = [...valuesByKey.entries()].filter(([, v]) => isNum(v));
  entries.sort((a, b) => b[1] - a[1]);
  const ranks = new Map();
  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && entries[i][1] === entries[i - 1][1]) {
      ranks.set(entries[i][0], ranks.get(entries[i - 1][0]));
    } else {
      ranks.set(entries[i][0], i + 1);
    }
  }
  return ranks;
}

// Compute ETF relative-performance composite vs SPY over 21 & 63 sessions (etf-rs-v1-spy-21-63).
export function computeEtfRsComposite(etfFeat, spyFeat) {
  if (!etfFeat || !spyFeat) return null;
  if (!isNum(etfFeat.perf21) || !isNum(etfFeat.perf63)) return null;
  if (!isNum(spyFeat.perf21) || !isNum(spyFeat.perf63)) return null;
  const rel21 = etfFeat.perf21 - spyFeat.perf21;
  const rel63 = etfFeat.perf63 - spyFeat.perf63;
  return 0.40 * rel21 + 0.60 * rel63;
}

export function classifyRotationQuadrant(rsRatio, rsMomentum) {
  if (!isNum(rsRatio) || !isNum(rsMomentum)) return 'pending';
  if (rsRatio >= 100 && rsMomentum >= 100) return 'Leading';
  if (rsRatio < 100 && rsMomentum >= 100) return 'Improving';
  if (rsRatio >= 100 && rsMomentum < 100) return 'Weakening';
  return 'Lagging';
}

export function computeRrgPoint(p5, p21, p63, bench) {
  if (!isNum(p21) || !isNum(p63)) return { rsRatio: null, rsMomentum: null, quadrant: 'pending' };
  const b5 = isNum(bench?.perf5) ? bench.perf5 : 0;
  const b21 = isNum(bench?.perf21) ? bench.perf21 : 0;
  const b63 = isNum(bench?.perf63) ? bench.perf63 : 0;
  const rel5 = (isNum(p5) ? p5 : 0) - b5;
  const rel21 = p21 - b21;
  const rel63 = p63 - b63;
  const rsRatio = +(100 + 0.6 * rel63 + 0.4 * rel21).toFixed(2);
  const rsMomentum = +(100 + rel21 - 0.35 * rel63 + 0.45 * rel5).toFixed(2);
  return { rsRatio, rsMomentum, quadrant: classifyRotationQuadrant(rsRatio, rsMomentum) };
}

// ── A) Sector Rotation Board (Median + Breadth + Honest Daily History) ────
export function buildSectorRotation(snap, opts = {}) {
  const feats = snap?.feats || {};
  const stockKeys = Object.keys(feats);
  const stockRsMap = buildUniverseRsMap(feats);
  const benchMode = String(opts.benchmark || 'sector_avg').toLowerCase() === 'spy' ? 'spy' : 'sector_avg';
  const spy = snap?.etfFeats?.SPY || snap?.feats?.SPY || null;

  // Honest daily rotation history lookup (zero fabricated yesterday!)
  const histDoc = opts.rotationHistory || null;
  const histDays = Array.isArray(histDoc?.days)
    ? [...histDoc.days].filter((d) => d?.date && Array.isArray(d.sectors)).sort((a, b) => (a.date < b.date ? -1 : 1))
    : [];
  const todayStr = snap?.asOf ? String(snap.asOf).slice(0, 10) : null;
  const priorDays = histDays.filter((d) => !todayStr || d.date < todayStr);
  const yestDay = priorDays.length >= 1 ? priorDays[priorDays.length - 1] : null;
  const w1Day = priorDays.length >= 5 ? priorDays[priorDays.length - 5] : null;
  const yestBySec = new Map((yestDay?.sectors || []).map((s) => [s.name, s]));
  const w1BySec = new Map((w1Day?.sectors || []).map((s) => [s.name, s]));

  const buckets = new Map();
  let classifiedCount = 0;
  for (const sym of stockKeys) {
    const f = feats[sym];
    if (!f?.sector) continue;
    classifiedCount++;
    if (!buckets.has(f.sector)) buckets.set(f.sector, []);
    buckets.get(f.sector).push({ f, rs: stockRsMap.get(sym) ?? null });
  }

  const rawRows = [];
  const compositeMap = new Map();
  const stockAvgRsMap = new Map();

  for (const [sector, list] of buckets.entries()) {
    const p1d = [], p5 = [], p21 = [], p63 = [], rsArr = [];
    let above20E = 0, tot20E = 0, above50 = 0, tot50 = 0, above200 = 0, tot200 = 0;
    let adv = 0, dec = 0;

    for (const { f, rs } of list) {
      if (isNum(f.chg)) { p1d.push(f.chg); if (f.chg > 0) adv++; else if (f.chg < 0) dec++; }
      if (isNum(f.perf5)) p5.push(f.perf5);
      if (isNum(f.perf21)) p21.push(f.perf21);
      if (isNum(f.perf63)) p63.push(f.perf63);
      if (isNum(rs)) rsArr.push(rs);
      if (isNum(f.ema20)) { tot20E++; if (f.price > f.ema20) above20E++; }
      if (isNum(f.sma50)) { tot50++; if (f.price > f.sma50) above50++; }
      if (isNum(f.sma200)) { tot200++; if (f.price > f.sma200) above200++; }
    }

    const med1d = median(p1d);
    const med5 = median(p5);
    const med21 = median(p21);
    const med63 = median(p63);
    const b20 = tot20E > 0 ? (above20E / tot20E) * 100 : null;
    const b50 = tot50 > 0 ? (above50 / tot50) * 100 : null;
    const b200 = tot200 > 0 ? (above200 / tot200) * 100 : null;
    const avgRs = mean(rsArr);

    // Primary sector score: median member 1M/3M performance + breadth (% > 20E & 50D)
    const comp = (isNum(med21) && isNum(med63))
      ? 0.35 * med21 + 0.35 * med63 + 0.15 * ((b20 ?? 50) - 50) + 0.15 * ((b50 ?? 50) - 50)
      : null;
    compositeMap.set(sector, comp);
    stockAvgRsMap.set(sector, avgRs);

    // Sector SPDR ETF shown strictly as reference (never sole driver)
    const refSym = SECTOR_ETF_REF[sector] || null;
    const refF = refSym ? (snap?.etfFeats?.[refSym] || null) : null;
    const etfRef = refF ? {
      symbol: refSym,
      price: r2(refF.price),
      chg: r2(refF.chg),
      perf21: r2(refF.perf21),
      perf63: r2(refF.perf63),
    } : null;

    const leaders = [...list]
      .sort((a, b) => ((b.rs ?? -1) - (a.rs ?? -1)) || ((b.f.perf63 ?? -999) - (a.f.perf63 ?? -999)))
      .slice(0, 3)
      .map(({ f, rs }) => ({ symbol: f.s, name: f.name || f.s, chg: r2(f.chg), rsRating: rs }));

    rawRows.push({
      id: sector,
      name: sector,
      count: list.length,
      compositeScore: r2(comp),
      avgStockRs: avgRs != null ? +avgRs.toFixed(1) : null,
      chg: r2(med1d),
      meanChg: r2(mean(p1d)),
      perf5: r2(med5),
      perf21: r2(med21),
      perf63: r2(med63),
      aboveEma20Pct: r2(b20),
      aboveSma50Pct: r2(b50),
      aboveSma200Pct: r2(b200),
      advancers: adv,
      decliners: dec,
      advPct: (adv + dec) > 0 ? r2((adv / (adv + dec)) * 100) : null,
      etfRef,
      leaders,
    });
  }

  const rsPctMap = rankScores1to99(compositeMap);
  const rankToday = computeRankMap(compositeMap);

  const bench = benchMode === 'spy'
    ? { symbol: 'SPY', perf5: spy?.perf5 ?? 0, perf21: spy?.perf21 ?? 0, perf63: spy?.perf63 ?? 0 }
    : {
        symbol: 'Sector Avg',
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

    // Strictly real archived history only — NEVER fabricate yesterday!
    const y = yestBySec.get(row.name) || null;
    const w = w1BySec.get(row.name) || null;
    row.rsYesterday = y?.rs ?? null;
    row.rankYesterday = y?.rank ?? null;
    row.rankChange1d = (row.rank != null && y?.rank != null) ? (y.rank - row.rank) : null;
    row.rank1wAgo = w?.rank ?? null;
    row.rankChange1w = (row.rank != null && w?.rank != null) ? (w.rank - row.rank) : null;

    // Recent RRG trail strictly from archived history (up to last 5 archived days)
    row.trail = priorDays.slice(-5).map((d) => {
      const s = (d.sectors || []).find((x) => x.name === row.name);
      return s && isNum(s.rsRatio) && isNum(s.rsMomentum)
        ? { date: d.date, rsRatio: s.rsRatio, rsMomentum: s.rsMomentum, rank: s.rank }
        : null;
    }).filter(Boolean);
    delete row.compositeScore;
  }

  rawRows.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));

  const quadrantCounts = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0, pending: 0 };
  for (const r of rawRows) quadrantCounts[r.quadrant] = (quadrantCounts[r.quadrant] || 0) + 1;

  const totalHistDays = histDays.length;
  const historyStatus = priorDays.length >= 1
    ? { available: true, days: totalHistDays, priorDate: yestDay?.date || null, has1w: Boolean(w1Day), w1Date: w1Day?.date || null }
    : {
        available: false,
        days: totalHistDays,
        priorDate: null,
        has1w: false,
        reason: `History building (${totalHistDays}/2 daily snapshots) — rank Δ activates after the next scheduled refresh.`,
      };

  const topTwo = rawRows.slice(0, 2).map((r) => r.name).join(' & ');
  const botOne = rawRows.length ? rawRows[rawRows.length - 1].name : '—';
  const verdict = `${topTwo} lead on median member 1M/3M + breadth; ${botOne} lags. ${quadrantCounts.Leading} Leading vs ${bench.symbol}${historyStatus.available ? ` (prior: ${historyStatus.priorDate})` : ` · history building (${totalHistDays}/2 days)`}.`;

  return {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: SECTOR_ROT_DOC.version,
    rsDescription: SECTOR_ROT_DOC.description,
    benchmarkMode: benchMode,
    benchmark: { symbol: bench.symbol, perf5: r2(bench.perf5), perf21: r2(bench.perf21), perf63: r2(bench.perf63) },
    metadataSource: snap?.metadataSource || 'Nasdaq Screener API',
    classifiedCount,
    totalStocks: stockKeys.length,
    coveragePct: stockKeys.length ? r2((classifiedCount / stockKeys.length) * 100) : 0,
    quadrantCounts,
    historyStatus,
    verdict,
    rows: rawRows,
  };
}

// Append/deduplicate today's sector rotation snapshot into data/rotation-history.json.
export function appendRotationHistoryRecord(rot, existingDoc = null, maxDays = 90) {
  const date = rot?.asOf ? String(rot.asOf).slice(0, 10) : null;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(rot?.rows) || !rot.rows.length) {
    return { appended: false, doc: existingDoc || { days: [] }, reason: 'invalid_rotation_snapshot' };
  }
  const entry = {
    date,
    rsVersion: rot.rsVersion || SECTOR_ROT_DOC.version,
    benchmark: rot.benchmark?.symbol || 'Sector Avg',
    sectors: rot.rows.map((r) => ({
      name: r.name,
      rank: r.rank,
      rs: r.rsRating,
      med21: r.perf21,
      med63: r.perf63,
      b20: r.aboveEma20Pct,
      b50: r.aboveSma50Pct,
      rsRatio: r.rsRatio,
      rsMomentum: r.rsMomentum,
      quad: r.quadrant,
    })),
  };
  const map = new Map((existingDoc?.days || []).map((d) => [d.date, d]));
  map.set(date, entry);
  const days = [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-maxDays);
  return {
    appended: true,
    entry,
    doc: {
      source: 'Daily Sector Rotation Archive (refresh-all.mjs)',
      rsVersion: SECTOR_ROT_DOC.version,
      updatedAt: new Date().toISOString(),
      days,
    },
  };
}

// ── B) Full-Universe ETF Strength Tab (etf-rs-v1-spy-21-63, Grouped Lev/Inv) ──
const _etfStrengthCache = new WeakMap();

// Group leveraged/inverse rows by underlying ticker + direction, choosing most liquid as primary.
export function groupLevInvByUnderlying(rows) {
  const groups = new Map();
  const unmapped = [];
  for (const r of (rows || [])) {
    if (!r.underlying?.ticker) {
      unmapped.push({ ...r, siblings: [], groupSize: 1 });
      continue;
    }
    const dirKey = r.inverse ? 'inv' : 'lev';
    const key = `${r.underlying.ticker}|${dirKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const list of groups.values()) {
    list.sort((a, b) => ((b.avgDollarVolume20 ?? b.dollarVolume ?? 0) - (a.avgDollarVolume20 ?? a.dollarVolume ?? 0)));
    const primary = list[0];
    out.push({
      ...primary,
      siblings: list.slice(1).map((s) => ({
        symbol: s.symbol,
        name: s.name,
        price: s.price,
        chg: s.chg,
        perf5: s.perf5,
        perf21: s.perf21,
        perf63: s.perf63,
        dollarVolume: s.dollarVolume,
        avgDollarVolume20: s.avgDollarVolume20,
        leverageMultiple: s.leverageMultiple,
        inverse: s.inverse,
        leveraged: s.leveraged,
        underlying: s.underlying,
        offHigh52Pct: s.offHigh52Pct,
      })),
      groupSize: list.length,
    });
  }
  return [...out, ...unmapped];
}

export function buildFullEtfUniverse(snap) {
  if (!snap || typeof snap !== 'object') return null;
  const cached = _etfStrengthCache.get(snap);
  if (cached) return cached;

  const etfFeats = snap.etfFeats || {};
  const spy = etfFeats.SPY || snap.feats?.SPY || null;
  const keys = Object.keys(etfFeats);

  const counts = {
    all: keys.length,
    normal: 0,
    leveraged: 0,
    inverse: 0,
    lev_inv: 0,
    sector: 0,
    theme: 0,
    country: 0,
    bond: 0,
    commodity: 0,
    equity: 0,
    mappedUnderlyings: 0,
    rsScoredCount: 0,
  };

  // Pass 1: classify & compute etf-rs-v1-spy-21-63 for BOTH normal ETFs and leveraged/inverse ETFs.
  // Leveraged/inverse ETFs receive their own 1-99 RS percentile cohort using the same documented
  // 21/63 relative-vs-SPY formula. Daily-reset distortion stays strictly as contextual labeling.
  const metaMap = new Map();
  const normalCompMap = new Map();
  const levInvCompMap = new Map();
  for (const sym of keys) {
    const f = etfFeats[sym];
    const cls = classifyEtf(sym, f.name);
    metaMap.set(sym, cls);
    const comp = computeEtfRsComposite(f, spy);
    if (cls.levOrInv) {
      if (cls.leveraged) counts.leveraged++;
      if (cls.inverse) counts.inverse++;
      counts.lev_inv++;
      levInvCompMap.set(sym, comp);
      if (comp != null) counts.rsScoredCount++;
    } else {
      counts.normal++;
      normalCompMap.set(sym, comp);
      if (comp != null) counts.rsScoredCount++;
    }
    counts[cls.category] = (counts[cls.category] || 0) + 1;
  }

  const normalRs = rankScores1to99(normalCompMap);
  const normalRank = computeRankMap(normalCompMap);
  const levInvRs = rankScores1to99(levInvCompMap);
  const levInvRank = computeRankMap(levInvCompMap);

  const rows = [];
  for (const sym of keys) {
    const f = etfFeats[sym];
    const cls = metaMap.get(sym);
    const undMatch = mapEtfUnderlying(sym, f.name, snap);
    const underlying = undMatch ? lookupSymbolMove(snap, undMatch.ticker) : null;
    if (underlying) counts.mappedUnderlyings++;

    const dvol = isNum(f.vol) && isNum(f.price) ? Math.round(f.vol * f.price) : null;
    const offHigh52 = (isNum(f.hi52) && f.hi52 > 0 && isNum(f.price)) ? r2((f.price / f.hi52 - 1) * 100) : null;
    const isReset = cls.levOrInv;
    const rsVal = isReset ? (levInvRs.get(sym) ?? null) : (normalRs.get(sym) ?? null);
    const rankVal = isReset ? (levInvRank.get(sym) ?? null) : (normalRank.get(sym) ?? null);

    rows.push({
      symbol: sym,
      name: f.name || sym,
      price: r2(f.price),
      chg: r2(f.chg),
      perf5: r2(f.perf5),
      perf21: r2(f.perf21),
      perf63: r2(f.perf63),
      perf126: r2(f.perf126),
      perf252: r2(f.perf252),
      rsRating: rsVal,
      rsScope: isReset ? 'lev_inv' : 'normal',
      rsExcludedReason: rsVal == null ? 'insufficient_history' : null,
      rank: rankVal,
      volume: isNum(f.vol) ? Math.round(f.vol) : null,
      dollarVolume: dvol,
      avgDollarVolume20: isNum(f.dvol20) ? Math.round(f.dvol20) : null,
      offHigh52Pct: offHigh52,
      leveraged: cls.leveraged,
      inverse: cls.inverse,
      levOrInv: cls.levOrInv,
      leverageMultiple: cls.leverageMultiple,
      category: cls.category,
      dailyResetDistorted: isReset,
      underlying,
    });
  }

  // Strongest 10 normal ETFs by RS (normal cohort)
  const normalRows = rows.filter((r) => !r.levOrInv && r.rsRating != null)
    .sort((a, b) => (b.rsRating - a.rsRating) || ((a.rank ?? 999999) - (b.rank ?? 999999)));
  const topRs = normalRows.slice(0, 10).map((r) => ({
    symbol: r.symbol, name: r.name, rsRating: r.rsRating, chg: r.chg, perf21: r.perf21,
    rank: r.rank, category: r.category,
  }));

  // Strongest 10 Leveraged/Inverse ETFs by RS (own lev_inv cohort — grouped by underlying!)
  const levInvTopRs = groupLevInvByUnderlying(rows.filter((r) => r.levOrInv && r.rsRating != null))
    .sort((a, b) => (b.rsRating - a.rsRating) || ((a.rank ?? 999999) - (b.rank ?? 999999)))
    .slice(0, 10)
    .map((r) => ({
      symbol: r.symbol, rsRating: r.rsRating, chg: r.chg, perf5: r.perf5,
      leverageMultiple: r.leverageMultiple, inverse: r.inverse, leveraged: r.leveraged,
      underlying: r.underlying, groupSize: r.groupSize,
    }));

  // Top 1D inverse movers strip (grouped by underlying)
  const invGrouped = groupLevInvByUnderlying(rows.filter((r) => r.inverse && isNum(r.chg)))
    .sort((a, b) => (b.chg ?? -999) - (a.chg ?? -999));
  const topInv1d = invGrouped.slice(0, 10).map((r) => ({
    symbol: r.symbol, rsRating: r.rsRating, chg: r.chg, perf5: r.perf5, leverageMultiple: r.leverageMultiple,
    underlying: r.underlying, groupSize: r.groupSize,
  }));

  const levLongGrouped = groupLevInvByUnderlying(rows.filter((r) => r.leveraged && !r.inverse && isNum(r.chg)))
    .sort((a, b) => (b.chg ?? -999) - (a.chg ?? -999));
  const topLev1d = levLongGrouped.slice(0, 10).map((r) => ({
    symbol: r.symbol, rsRating: r.rsRating, chg: r.chg, perf5: r.perf5, leverageMultiple: r.leverageMultiple,
    underlying: r.underlying, groupSize: r.groupSize,
  }));

  const result = {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: ETF_RS_DOC.version,
    rsDoc: {
      ...ETF_RS_DOC,
      cohort: 'Normal ETFs ranked 1–99 vs normal cohort; Leveraged/Inverse ETFs ranked 1–99 vs lev/inv cohort (same 21/63 vs SPY formula)',
    },
    counts,
    topRs,
    levInvTopRs,
    topInv1d,
    topLev1d,
    rows,
  };
  _etfStrengthCache.set(snap, result);
  return result;
}

const ETF_SORT_KEYS = new Set([
  'rsRating', 'rank', 'chg', 'perf5', 'perf21', 'perf63', 'volume', 'dollarVolume', 'offHigh52Pct', 'price', 'symbol',
]);

export function queryEtfStrength(snap, opts = {}) {
  const full = buildFullEtfUniverse(snap);
  if (!full) return null;

  const filter = String(opts.filter || 'all').toLowerCase();
  const isLevInvTab = filter === 'leveraged' || filter === 'inverse' || filter === 'lev_inv';
  const groupMode = opts.group != null ? Boolean(opts.group && opts.group !== '0' && opts.group !== 'false') : isLevInvTab;
  const q = String(opts.q || '').trim().toUpperCase();
  const minDvol = opts.minDvol != null && Number(opts.minDvol) > 0 ? Number(opts.minDvol) : 0;
  const minRs = opts.minRs != null && Number(opts.minRs) > 0 ? Number(opts.minRs) : 0;
  // First-class RS descending default across ALL views (including Leveraged / Inverse / Lev+Inv!)
  const sortKey = ETF_SORT_KEYS.has(opts.sort) ? opts.sort : 'rsRating';
  const dir = String(opts.dir || (sortKey === 'rank' || sortKey === 'symbol' ? 'asc' : 'desc')).toLowerCase() === 'asc' ? 1 : -1;
  const limit = Math.max(50, Math.min(6500, Number(opts.limit) || 400));

  let list = full.rows;
  if (filter === 'leveraged') list = list.filter((r) => r.leveraged);
  else if (filter === 'inverse') list = list.filter((r) => r.inverse);
  else if (filter === 'lev_inv') list = list.filter((r) => r.levOrInv);
  else if (['sector', 'theme', 'country', 'bond', 'commodity', 'equity'].includes(filter)) {
    list = list.filter((r) => r.category === filter);
  }

  // Optional visible liquidity & RS band filters (NEVER hidden or pre-applied by default!)
  if (minDvol > 0) {
    list = list.filter((r) => (r.avgDollarVolume20 ?? r.dollarVolume ?? 0) >= minDvol);
  }
  if (minRs > 0) {
    list = list.filter((r) => r.rsRating != null && r.rsRating >= minRs);
  }

  if (q) {
    list = list.filter((r) =>
      r.symbol.includes(q)
      || r.name.toUpperCase().includes(q)
      || (r.underlying?.ticker && r.underlying.ticker.includes(q))
    );
  }

  const rawCountBeforeGroup = list.length;
  const working = groupMode && isLevInvTab ? groupLevInvByUnderlying(list) : list.map((r) => ({ ...r, siblings: [], groupSize: 1 }));

  const sorted = [...working].sort((a, b) => {
    if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
    const av = a[sortKey], bv = b[sortKey];
    const aOk = isNum(av), bOk = isNum(bv);
    if (!aOk && !bOk) return (b.dollarVolume ?? 0) - (a.dollarVolume ?? 0);
    if (!aOk) return 1;
    if (!bOk) return -1;
    if (av === bv && sortKey === 'rsRating') {
      return (b.chg ?? -999) - (a.chg ?? -999);
    }
    return (av - bv) * dir;
  });

  const leadNormal = full.topRs[0] ? `${full.topRs[0].symbol} (RS ${full.topRs[0].rsRating})` : '—';
  const leadLev = full.levInvTopRs[0] ? `${full.levInvTopRs[0].symbol} (RS ${full.levInvTopRs[0].rsRating}${full.levInvTopRs[0].underlying ? ` vs ${full.levInvTopRs[0].underlying.ticker}` : ''})` : '—';
  const verdict = `${full.counts.all.toLocaleString('en-US')} ETFs scanned (${full.counts.lev_inv} lev/inv with own RS) · Normal leader: ${leadNormal} · Top Lev/Inv RS: ${leadLev}.`;

  return {
    asOf: full.asOf,
    universeId: full.universeId,
    rsVersion: full.rsVersion,
    rsDoc: full.rsDoc,
    filter,
    q,
    minDvol,
    minRs,
    grouped: groupMode && isLevInvTab,
    isLevInvTab,
    sort: sortKey,
    dir: dir === 1 ? 'asc' : 'desc',
    counts: full.counts,
    rawCountBeforeGroup,
    matchedCount: sorted.length,
    totalEtfs: full.counts.all,
    verdict,
    topRs: full.topRs,
    levInvTopRs: full.levInvTopRs,
    topInv1d: full.topInv1d,
    topLev1d: full.topLev1d,
    rows: sorted.slice(0, limit),
  };
}
