// rotation-engine.mjs — Pure Sector Rotation (RRG-style) & Full-Universe ETF Strength Engine.
// Zero Node imports, zero new dependencies, zero extra snapshot JSON files!
//
// Honest historical derivation note:
//   When multi-day snapshot archives are not stored on disk, "yesterday" (1D-prior) and
//   "1 week ago" (5D-prior) RS ratings & rankings are mathematically shifted from the
//   current snapshot's stored trailing returns by removing today's `chg` (or `perf5`):
//     shiftedPerf = ((1 + perfK/100) / (1 + shiftPct/100) - 1) * 100
//   Labeled explicitly as "Est. prior (ex-today)" / "Est. 1W prior (ex-5D)" — never
//   presented as archived historical snapshots.
//
// RRG-style quadrant logic (relative to benchmark SPY or equal-weight mean):
//   rsRatio    = 100 + 0.6 * (perf63 - bench63) + 0.4 * (perf21 - bench21)
//   rsMomentum = 100 + (perf21 - bench21) - 0.35 * (perf63 - bench63) + 0.45 * (perf5 - bench5)
//   Quadrants:
//     Leading   : rsRatio >= 100 && rsMomentum >= 100
//     Improving : rsRatio <  100 && rsMomentum >= 100
//     Weakening : rsRatio >= 100 && rsMomentum <  100
//     Lagging   : rsRatio <  100 && rsMomentum <  100

import { RS_FORMULA_DOC, buildUniverseRsMap, computeRsComposite } from './rs-rating.mjs';
import { classifyEtf, mapEtfUnderlying, lookupSymbolMove } from './etf-classifier.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? +v.toFixed(2) : null);
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

// Remove a recent return (`shiftPct`) from a cumulative trailing return (`perfPct`).
export function shiftPerfBack(perfPct, shiftPct) {
  if (!isNum(perfPct) || !isNum(shiftPct)) return null;
  const denom = 1 + shiftPct / 100;
  if (denom <= 0.01) return null; // guard extreme reverse-split/near-zero edge
  return ((1 + perfPct / 100) / denom - 1) * 100;
}

// Compute a shifted feature object representing ~1D ago (shiftKey='chg') or ~1W ago (shiftKey='perf5').
export function buildShiftedFeats(f, shiftPct) {
  if (!f || !isNum(shiftPct)) return null;
  return {
    perf5: shiftPerfBack(f.perf5, shiftPct),
    perf21: shiftPerfBack(f.perf21, shiftPct),
    perf63: shiftPerfBack(f.perf63, shiftPct),
    perf126: shiftPerfBack(f.perf126, shiftPct),
    perf252: shiftPerfBack(f.perf252, shiftPct),
  };
}

// Map a numeric value map -> RS Rating (1-99) using the exact rs-v1 percentile formula.
function rankScores1to99(scoresByKey) {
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

// Convert numeric values map -> 1-based dense rank map (highest value = rank 1).
export function computeRankMap(valuesByKey) {
  const entries = [...valuesByKey.entries()].filter(([, v]) => isNum(v));
  entries.sort((a, b) => b[1] - a[1]);
  const ranks = new Map();
  for (let i = 0; i < entries.length; i++) {
    // Ties share the same best rank
    if (i > 0 && entries[i][1] === entries[i - 1][1]) {
      ranks.set(entries[i][0], ranks.get(entries[i - 1][0]));
    } else {
      ranks.set(entries[i][0], i + 1);
    }
  }
  return ranks;
}

// RRG-style quadrant classifier (original implementation).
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
  return {
    rsRatio,
    rsMomentum,
    quadrant: classifyRotationQuadrant(rsRatio, rsMomentum),
  };
}

// ── A) Sector Rotation Board ──────────────────────────────────────────────
export function buildSectorRotation(snap, opts = {}) {
  const feats = snap?.feats || {};
  const stockKeys = Object.keys(feats);
  const rsMapToday = buildUniverseRsMap(feats);

  // Build shifted stock-universe RS maps for honest 1D-prior & 1W-prior comparisons.
  const compPrev1 = new Map();
  const compPrev5 = new Map();
  for (const sym of stockKeys) {
    const f = feats[sym];
    const s1 = buildShiftedFeats(f, f.chg);
    const s5 = buildShiftedFeats(f, f.perf5);
    compPrev1.set(sym, s1 ? computeRsComposite(s1) : null);
    compPrev5.set(sym, s5 ? computeRsComposite(s5) : null);
  }
  const rsMapPrev1 = rankScores1to99(compPrev1);
  const rsMapPrev5 = rankScores1to99(compPrev5);

  const buckets = new Map();
  let classifiedCount = 0;
  for (const sym of stockKeys) {
    const f = feats[sym];
    if (!f?.sector) continue;
    classifiedCount++;
    if (!buckets.has(f.sector)) buckets.set(f.sector, []);
    buckets.get(f.sector).push({
      f,
      rs: rsMapToday.get(sym) ?? null,
      rsPrev1: rsMapPrev1.get(sym) ?? null,
      rsPrev5: rsMapPrev5.get(sym) ?? null,
    });
  }

  const benchMode = String(opts.benchmark || 'spy').toLowerCase() === 'sector_avg' ? 'sector_avg' : 'spy';
  const spy = snap?.etfFeats?.SPY || snap?.feats?.SPY || null;

  const rawRows = [];
  const rsValToday = new Map();
  const rsValPrev1 = new Map();
  const rsValPrev5 = new Map();

  for (const [sector, list] of buckets.entries()) {
    const p1d = [], p5 = [], p21 = [], p63 = [], p126 = [], p252 = [];
    const rsArr = [], rs1Arr = [], rs5Arr = [];
    let above20E = 0, tot20E = 0, above50 = 0, tot50 = 0, above200 = 0, tot200 = 0;
    let adv = 0, dec = 0;

    for (const { f, rs, rsPrev1, rsPrev5 } of list) {
      if (isNum(f.chg)) { p1d.push(f.chg); if (f.chg > 0) adv++; else if (f.chg < 0) dec++; }
      if (isNum(f.perf5)) p5.push(f.perf5);
      if (isNum(f.perf21)) p21.push(f.perf21);
      if (isNum(f.perf63)) p63.push(f.perf63);
      if (isNum(f.perf126)) p126.push(f.perf126);
      if (isNum(f.perf252)) p252.push(f.perf252);
      if (isNum(rs)) rsArr.push(rs);
      if (isNum(rsPrev1)) rs1Arr.push(rsPrev1);
      if (isNum(rsPrev5)) rs5Arr.push(rsPrev5);
      if (isNum(f.ema20)) { tot20E++; if (f.price > f.ema20) above20E++; }
      if (isNum(f.sma50)) { tot50++; if (f.price > f.sma50) above50++; }
      if (isNum(f.sma200)) { tot200++; if (f.price > f.sma200) above200++; }
    }

    const avgRs = mean(rsArr);
    const avgRs1 = mean(rs1Arr);
    const avgRs5 = mean(rs5Arr);
    const mChg = mean(p1d);
    const m5 = mean(p5);
    const m21 = mean(p21);
    const m63 = mean(p63);

    rsValToday.set(sector, avgRs);
    rsValPrev1.set(sector, avgRs1);
    rsValPrev5.set(sector, avgRs5);

    const leaders = [...list]
      .sort((a, b) => ((b.rs ?? -1) - (a.rs ?? -1)) || ((b.f.perf63 ?? -999) - (a.f.perf63 ?? -999)))
      .slice(0, 3)
      .map(({ f, rs }) => ({
        symbol: f.s,
        name: f.name || f.s,
        chg: r2(f.chg),
        rsRating: rs,
      }));

    rawRows.push({
      id: sector,
      name: sector,
      count: list.length,
      rsRating: avgRs != null ? +avgRs.toFixed(1) : null,
      rsYesterday: avgRs1 != null ? +avgRs1.toFixed(1) : null,
      rs1wAgo: avgRs5 != null ? +avgRs5.toFixed(1) : null,
      rsDelta1d: (avgRs != null && avgRs1 != null) ? +(avgRs - avgRs1).toFixed(1) : null,
      rsDelta1w: (avgRs != null && avgRs5 != null) ? +(avgRs - avgRs5).toFixed(1) : null,
      chg: r2(mChg),
      perf5: r2(m5),
      perf21: r2(m21),
      perf63: r2(m63),
      perf126: r2(mean(p126)),
      perf252: r2(mean(p252)),
      _mChg: mChg, _m5: m5, _m21: m21, _m63: m63,
      aboveEma20Pct: tot20E > 0 ? r2((above20E / tot20E) * 100) : null,
      aboveSma50Pct: tot50 > 0 ? r2((above50 / tot50) * 100) : null,
      aboveSma200Pct: tot200 > 0 ? r2((above200 / tot200) * 100) : null,
      advancers: adv,
      decliners: dec,
      advPct: (adv + dec) > 0 ? r2((adv / (adv + dec)) * 100) : null,
      leaders,
    });
  }

  let benchToday, benchPrev1, benchPrev5, benchLabel;
  if (benchMode === 'sector_avg') {
    const bmChg = mean(rawRows.map((r) => r._mChg).filter(isNum)) ?? 0;
    const bm5 = mean(rawRows.map((r) => r._m5).filter(isNum)) ?? 0;
    const bm21 = mean(rawRows.map((r) => r._m21).filter(isNum)) ?? 0;
    const bm63 = mean(rawRows.map((r) => r._m63).filter(isNum)) ?? 0;
    benchToday = { perf5: bm5, perf21: bm21, perf63: bm63 };
    benchPrev1 = { perf5: shiftPerfBack(bm5, bmChg) ?? 0, perf21: shiftPerfBack(bm21, bmChg) ?? 0, perf63: shiftPerfBack(bm63, bmChg) ?? 0 };
    benchPrev5 = { perf5: 0, perf21: shiftPerfBack(bm21, bm5) ?? 0, perf63: shiftPerfBack(bm63, bm5) ?? 0 };
    benchLabel = 'Sector Avg';
  } else {
    benchToday = { perf5: spy?.perf5 ?? 0, perf21: spy?.perf21 ?? 0, perf63: spy?.perf63 ?? 0 };
    const spyS1 = spy ? buildShiftedFeats(spy, spy.chg) : null;
    const spyS5 = spy ? buildShiftedFeats(spy, spy.perf5) : null;
    benchPrev1 = { perf5: spyS1?.perf5 ?? 0, perf21: spyS1?.perf21 ?? 0, perf63: spyS1?.perf63 ?? 0 };
    benchPrev5 = { perf5: spyS5?.perf5 ?? 0, perf21: spyS5?.perf21 ?? 0, perf63: spyS5?.perf63 ?? 0 };
    benchLabel = 'SPY';
  }

  for (const row of rawRows) {
    const todayRrg = computeRrgPoint(row._m5, row._m21, row._m63, benchToday);
    const prev1Rrg = computeRrgPoint(
      shiftPerfBack(row._m5, row._mChg),
      shiftPerfBack(row._m21, row._mChg),
      shiftPerfBack(row._m63, row._mChg),
      benchPrev1,
    );
    const prev5Rrg = computeRrgPoint(
      0,
      shiftPerfBack(row._m21, row._m5),
      shiftPerfBack(row._m63, row._m5),
      benchPrev5,
    );
    row.rsRatio = todayRrg.rsRatio;
    row.rsMomentum = todayRrg.rsMomentum;
    row.quadrant = todayRrg.quadrant;
    row.prev1 = { rsRatio: prev1Rrg.rsRatio, rsMomentum: prev1Rrg.rsMomentum, quadrant: prev1Rrg.quadrant };
    row.prev5 = { rsRatio: prev5Rrg.rsRatio, rsMomentum: prev5Rrg.rsMomentum, quadrant: prev5Rrg.quadrant };
    delete row._mChg; delete row._m5; delete row._m21; delete row._m63;
  }

  const rankToday = computeRankMap(rsValToday);
  const rankPrev1 = computeRankMap(rsValPrev1);
  const rankPrev5 = computeRankMap(rsValPrev5);

  for (const row of rawRows) {
    const rt = rankToday.get(row.name) ?? null;
    const r1 = rankPrev1.get(row.name) ?? null;
    const r5 = rankPrev5.get(row.name) ?? null;
    row.rank = rt;
    row.rankYesterday = r1;
    row.rank1wAgo = r5;
    // Positive rankChange = moved UP (e.g. #5 -> #2 = +3)
    row.rankChange1d = (rt != null && r1 != null) ? (r1 - rt) : null;
    row.rankChange1w = (rt != null && r5 != null) ? (r5 - rt) : null;
  }

  rawRows.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));

  const quadrantCounts = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0, pending: 0 };
  for (const r of rawRows) quadrantCounts[r.quadrant] = (quadrantCounts[r.quadrant] || 0) + 1;

  return {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: RS_FORMULA_DOC.version,
    benchmarkMode: benchMode,
    benchmark: { symbol: benchLabel, ...Object.fromEntries(Object.entries(benchToday).map(([k, v]) => [k, r2(v)])) },
    priorMethod: 'est_shifted_returns',
    priorNote: 'Yesterday & 1W-ago RS/ranks are estimated mathematically from stored trailing returns (ex-today / ex-5D return) — not archived snapshots.',
    metadataSource: snap?.metadataSource || 'Nasdaq Screener API',
    classifiedCount,
    totalStocks: stockKeys.length,
    coveragePct: stockKeys.length ? r2((classifiedCount / stockKeys.length) * 100) : 0,
    quadrantCounts,
    rows: rawRows,
  };
}

// ── B) Full-Universe ETF Strength Tab (incl. Leveraged & Inverse) ──────────
const _etfStrengthCache = new WeakMap();

export function buildFullEtfUniverse(snap) {
  if (!snap || typeof snap !== 'object') return null;
  const cached = _etfStrengthCache.get(snap);
  if (cached) return cached;

  const etfFeats = snap.etfFeats || {};
  const keys = Object.keys(etfFeats);
  const rsToday = buildUniverseRsMap(etfFeats);

  const compPrev1 = new Map();
  const compToday = new Map();
  for (const sym of keys) {
    const f = etfFeats[sym];
    compToday.set(sym, computeRsComposite(f));
    const s1 = buildShiftedFeats(f, f.chg);
    compPrev1.set(sym, s1 ? computeRsComposite(s1) : null);
  }
  const rsPrev1 = rankScores1to99(compPrev1);
  const rankToday = computeRankMap(compToday);
  const rankPrev1 = computeRankMap(compPrev1);

  const counts = {
    all: keys.length,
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
  };

  const rows = [];
  for (const sym of keys) {
    const f = etfFeats[sym];
    const cls = classifyEtf(sym, f.name);
    if (cls.leveraged) counts.leveraged++;
    if (cls.inverse) counts.inverse++;
    if (cls.levOrInv) counts.lev_inv++;
    counts[cls.category] = (counts[cls.category] || 0) + 1;

    const undMatch = mapEtfUnderlying(sym, f.name, snap);
    const underlying = undMatch ? lookupSymbolMove(snap, undMatch.ticker) : null;
    if (underlying) counts.mappedUnderlyings++;

    const rt = rankToday.get(sym) ?? null;
    const r1 = rankPrev1.get(sym) ?? null;
    const dvol = isNum(f.vol) && isNum(f.price) ? Math.round(f.vol * f.price) : null;
    const offHigh52 = (isNum(f.hi52) && f.hi52 > 0 && isNum(f.price)) ? r2((f.price / f.hi52 - 1) * 100) : null;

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
      rsRating: rsToday.get(sym) ?? null,
      rsYesterday: rsPrev1.get(sym) ?? null,
      rank: rt,
      rankYesterday: r1,
      rankChange1d: (rt != null && r1 != null) ? (r1 - rt) : null,
      volume: isNum(f.vol) ? Math.round(f.vol) : null,
      dollarVolume: dvol,
      avgDollarVolume20: isNum(f.dvol20) ? Math.round(f.dvol20) : null,
      offHigh52Pct: offHigh52,
      leveraged: cls.leveraged,
      inverse: cls.inverse,
      levOrInv: cls.levOrInv,
      leverageMultiple: cls.leverageMultiple,
      category: cls.category,
      underlying,
    });
  }

  // Default order: RS Rating desc, then rank asc, then dollarVolume desc
  rows.sort((a, b) =>
    ((b.rsRating ?? -1) - (a.rsRating ?? -1))
    || ((a.rank ?? 999999) - (b.rank ?? 999999))
    || ((b.dollarVolume ?? 0) - (a.dollarVolume ?? 0))
  );

  // Top movers strips (liquid >= $1M/day preferred for rank gainers, full universe for RS)
  const topRs = rows.filter((r) => r.rsRating != null).slice(0, 10).map((r) => ({
    symbol: r.symbol, name: r.name, rsRating: r.rsRating, chg: r.chg, perf21: r.perf21,
    rank: r.rank, rankChange1d: r.rankChange1d, inverse: r.inverse, leveraged: r.leveraged,
    leverageMultiple: r.leverageMultiple, underlying: r.underlying,
  }));

  const biggestGainers = rows
    .filter((r) => r.rankChange1d != null && r.rankChange1d > 0 && (r.avgDollarVolume20 ?? r.dollarVolume ?? 0) >= 1_000_000)
    .sort((a, b) => b.rankChange1d - a.rankChange1d || (b.chg ?? -999) - (a.chg ?? -999))
    .slice(0, 10)
    .map((r) => ({
      symbol: r.symbol, name: r.name, rsRating: r.rsRating, chg: r.chg,
      rank: r.rank, rankChange1d: r.rankChange1d, inverse: r.inverse, leveraged: r.leveraged,
      leverageMultiple: r.leverageMultiple, underlying: r.underlying,
    }));

  const result = {
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-full-eod-v6',
    rsVersion: RS_FORMULA_DOC.version,
    priorMethod: 'est_shifted_returns',
    priorNote: 'Yesterday RS/ranks are estimated from stored trailing returns (ex-today return) across all scanned ETFs.',
    counts,
    topRs,
    biggestGainers,
    rows,
  };
  _etfStrengthCache.set(snap, result);
  return result;
}

const ETF_SORT_KEYS = new Set([
  'rsRating', 'rank', 'rankChange1d', 'chg', 'perf5', 'perf21', 'perf63', 'volume', 'dollarVolume', 'offHigh52Pct', 'price', 'symbol',
]);

export function queryEtfStrength(snap, opts = {}) {
  const full = buildFullEtfUniverse(snap);
  if (!full) return null;

  const filter = String(opts.filter || 'all').toLowerCase();
  const q = String(opts.q || '').trim().toUpperCase();
  const sortKey = ETF_SORT_KEYS.has(opts.sort) ? opts.sort : 'rsRating';
  const dir = String(opts.dir || (sortKey === 'rank' || sortKey === 'symbol' ? 'asc' : 'desc')).toLowerCase() === 'asc' ? 1 : -1;
  const limit = Math.max(50, Math.min(6500, Number(opts.limit) || 500));

  let list = full.rows;
  if (filter === 'leveraged') list = list.filter((r) => r.leveraged);
  else if (filter === 'inverse') list = list.filter((r) => r.inverse);
  else if (filter === 'lev_inv') list = list.filter((r) => r.levOrInv);
  else if (['sector', 'theme', 'country', 'bond', 'commodity', 'equity'].includes(filter)) {
    list = list.filter((r) => r.category === filter);
  }

  if (q) {
    list = list.filter((r) =>
      r.symbol.includes(q)
      || r.name.toUpperCase().includes(q)
      || (r.underlying?.ticker && r.underlying.ticker.includes(q))
    );
  }

  const sorted = [...list].sort((a, b) => {
    if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
    const av = a[sortKey];
    const bv = b[sortKey];
    const aOk = isNum(av);
    const bOk = isNum(bv);
    if (!aOk && !bOk) return 0;
    if (!aOk) return 1;
    if (!bOk) return -1;
    return (av - bv) * dir;
  });

  // Return top movers filtered to active tab? Keep global topRs/biggestGainers so top strip shows whole ETF universe context.
  return {
    asOf: full.asOf,
    universeId: full.universeId,
    rsVersion: full.rsVersion,
    priorMethod: full.priorMethod,
    priorNote: full.priorNote,
    filter,
    q,
    sort: sortKey,
    dir: dir === 1 ? 'asc' : 'desc',
    counts: full.counts,
    matchedCount: sorted.length,
    totalEtfs: full.counts.all,
    topRs: full.topRs,
    biggestGainers: full.biggestGainers,
    rows: sorted.slice(0, limit),
  };
}
