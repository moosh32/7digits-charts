// themes-engine.mjs — Pure Industry, Sector, Curated ETF Themes & Earnings Proximity Engine.
// Framework-free: shared by Cloudflare Worker, Express server, frontend, and unit tests.
// Strict honesty rule: Sectors & Industries come ONLY from real snapshot metadata (Nasdaq Screener API).
// Curated Themes are explicitly labeled ETF baskets that Israel can edit locally — never fabricated stock membership.
import { buildUniverseRsMap } from './rs-rating.mjs';
import { resolveIndustry } from './industry-overrides.mjs';

// 32 liquid sector & thematic ETFs — all verified present in snapshot etfFeats.
// Labeled explicitly in UI as editable curated ETF baskets.
export const DEFAULT_CURATED_THEMES = Object.freeze([
  { id: 'cybersecurity', name: 'Cybersecurity', symbol: 'BUG', category: 'Tech' },
  { id: 'biotech', name: 'Biotech', symbol: 'XBI', category: 'Health' },
  { id: 'cloud', name: 'Cloud Computing', symbol: 'SKYY', category: 'Tech' },
  { id: 'quantum', name: 'Quantum Computing', symbol: 'QTUM', category: 'Tech' },
  { id: 'internet', name: 'Internet', symbol: 'FDN', category: 'Tech' },
  { id: 'software', name: 'Software', symbol: 'IGV', category: 'Tech' },
  { id: 'defense', name: 'Aerospace & Defense', symbol: 'ITA', category: 'Industrials' },
  { id: 'space', name: 'Space', symbol: 'UFO', category: 'Industrials' },
  { id: 'robotics', name: 'AI & Robotics', symbol: 'BOTZ', category: 'Tech' },
  { id: 'semis', name: 'Semiconductors', symbol: 'SMH', category: 'Tech' },
  { id: 'silver-miners', name: 'Silver Miners', symbol: 'SIL', category: 'Materials' },
  { id: 'gold-miners', name: 'Gold Miners', symbol: 'GDX', category: 'Materials' },
  { id: 'uranium', name: 'Uranium & Nuclear', symbol: 'URA', category: 'Energy' },
  { id: 'solar', name: 'Solar', symbol: 'TAN', category: 'Energy' },
  { id: 'clean-energy', name: 'Clean Energy', symbol: 'ICLN', category: 'Energy' },
  { id: 'china-internet', name: 'China Internet', symbol: 'KWEB', category: 'Global' },
  { id: 'infrastructure', name: 'Infrastructure', symbol: 'PAVE', category: 'Industrials' },
  { id: 'lithium', name: 'Lithium & Batteries', symbol: 'LIT', category: 'Materials' },
  { id: 'steel', name: 'Steel', symbol: 'SLX', category: 'Materials' },
  { id: 'metals-mining', name: 'Metals & Mining', symbol: 'XME', category: 'Materials' },
  { id: 'homebuilders', name: 'Homebuilders', symbol: 'XHB', category: 'Consumer' },
  { id: 'retail', name: 'Retail', symbol: 'XRT', category: 'Consumer' },
  { id: 'airlines', name: 'Airlines', symbol: 'JETS', category: 'Industrials' },
  { id: 'regional-banks', name: 'Regional Banks', symbol: 'KRE', category: 'Financials' },
  { id: 'financials', name: 'Financials', symbol: 'XLF', category: 'Financials' },
  { id: 'energy', name: 'Oil & Energy', symbol: 'XLE', category: 'Energy' },
  { id: 'oil-exploration', name: 'Oil & Gas E&P', symbol: 'XOP', category: 'Energy' },
  { id: 'cannabis', name: 'US Cannabis', symbol: 'MSOS', category: 'Consumer' },
  { id: 'bitcoin', name: 'Bitcoin Spot ETF', symbol: 'IBIT', category: 'Crypto' },
  { id: 'innovation', name: 'Innovation Growth', symbol: 'ARKK', category: 'Tech' },
  { id: 'gold', name: 'Gold Bullion', symbol: 'GLD', category: 'Macro' },
  { id: 'treasuries', name: '20Y+ Treasuries', symbol: 'TLT', category: 'Macro' },
]);

const HORIZON_KEY = {
  '1D': 'chg',
  '1W': 'perf5',
  '1M': 'perf21',
  '3M': 'perf63',
  '6M': 'perf126',
  '1Y': 'perf252',
};

const r2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(2) : null);
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function rankPercentile1to99(values) {
  const valid = values.filter(isNum).sort((a, b) => a - b);
  const n = valid.length;
  return (v) => {
    if (!isNum(v) || n === 0) return null;
    if (n === 1) return 50;
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (valid[m] < v) lo = m + 1; else hi = m; }
    return Math.max(1, Math.min(99, 1 + Math.round((lo / (n - 1)) * 98)));
  };
}

function getFeat(snap, sym) {
  return snap?.feats?.[sym] || snap?.etfFeats?.[sym] || null;
}

export function normalizeHorizon(h) {
  const k = String(h || '1M').toUpperCase();
  return HORIZON_KEY[k] ? k : '1M';
}

export function buildThemeSummary(snap, customThemes = null, opts = {}) {
  const horizon = normalizeHorizon(opts.horizon);
  const hKey = HORIZON_KEY[horizon];
  const rankBy = ['vsRsp', 'return', 'rs'].includes(opts.rankBy) ? opts.rankBy : 'return';
  const themes = Array.isArray(customThemes) && customThemes.length ? customThemes : DEFAULT_CURATED_THEMES;

  const rspFeat = getFeat(snap, 'RSP');
  const spyFeat = getFeat(snap, 'SPY');
  const rspRet = rspFeat ? (rspFeat[hKey] ?? null) : null;
  const spyRet = spyFeat ? (spyFeat[hKey] ?? null) : null;

  const rawRows = themes.map((t) => {
    const f = getFeat(snap, t.symbol);
    if (!f) {
      return {
        id: t.id || t.symbol,
        name: t.name || t.symbol,
        symbol: t.symbol,
        category: t.category || 'Custom',
        available: false,
        price: null,
        chg: null, perf5: null, perf21: null, perf63: null, perf126: null, perf252: null,
        horizonReturn: null, vsRsp: null, vsSpy: null,
        composite: null, rsScore: null,
        above50: null, above200: null, offHigh52Pct: null,
      };
    }
    const hRet = isNum(f[hKey]) ? f[hKey] : null;
    const comp = (isNum(f.perf21) && isNum(f.perf63))
      ? (isNum(f.perf126) && isNum(f.perf252)
        ? 0.20 * f.perf21 + 0.40 * f.perf63 + 0.20 * f.perf126 + 0.20 * f.perf252
        : 0.35 * f.perf21 + 0.65 * f.perf63)
      : null;
    return {
      id: t.id || t.symbol,
      name: t.name || f.name || t.symbol,
      symbol: t.symbol,
      category: t.category || 'Custom',
      available: true,
      price: r2(f.price),
      chg: r2(f.chg),
      perf5: r2(f.perf5),
      perf21: r2(f.perf21),
      perf63: r2(f.perf63),
      perf126: r2(f.perf126),
      perf252: r2(f.perf252),
      horizonReturn: r2(hRet),
      vsRsp: (isNum(hRet) && isNum(rspRet)) ? r2(hRet - rspRet) : null,
      vsSpy: (isNum(hRet) && isNum(spyRet)) ? r2(hRet - spyRet) : null,
      composite: comp,
      rsScore: null,
      above50: isNum(f.sma50) ? f.price > f.sma50 : null,
      above200: isNum(f.sma200) ? f.price > f.sma200 : null,
      offHigh52Pct: (f.hi52 > 0 && isNum(f.price)) ? r2((f.price / f.hi52 - 1) * 100) : null,
      dollarVolume: (f.vol != null && f.price != null) ? Math.round(f.vol * f.price) : null,
    };
  });

  const rsFn = rankPercentile1to99(rawRows.map((r) => r.composite));
  for (const r of rawRows) r.rsScore = rsFn(r.composite);

  const sortVal = (r) => {
    if (!r.available) return -Infinity;
    if (rankBy === 'vsRsp') return r.vsRsp ?? -Infinity;
    if (rankBy === 'rs') return r.rsScore ?? -Infinity;
    return r.horizonReturn ?? -Infinity;
  };
  rawRows.sort((a, b) => sortVal(b) - sortVal(a));
  rawRows.forEach((r, idx) => { r.rank = idx + 1; delete r.composite; });

  const avail = rawRows.filter((r) => r.available && r.horizonReturn != null);
  const leading = avail.slice(0, 3).map((r) => ({ name: r.name, symbol: r.symbol, val: rankBy === 'vsRsp' ? r.vsRsp : r.horizonReturn }));
  const lagging = [...avail].reverse().slice(0, 3).map((r) => ({ name: r.name, symbol: r.symbol, val: rankBy === 'vsRsp' ? r.vsRsp : r.horizonReturn }));

  return {
    mode: 'themes',
    horizon,
    rankBy,
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-eod-legacy',
    source: 'EOD Snapshot ETFs (curated baskets — editable)',
    rspBenchmark: { symbol: 'RSP', price: r2(rspFeat?.price), returnPct: r2(rspRet) },
    spyBenchmark: { symbol: 'SPY', price: r2(spyFeat?.price), returnPct: r2(spyRet) },
    leading,
    lagging,
    rows: rawRows,
  };
}

export function buildGroupSummary(snap, opts = {}) {
  const mode = opts.mode === 'industry' ? 'industry' : 'sector';
  const horizon = normalizeHorizon(opts.horizon);
  const hKey = HORIZON_KEY[horizon];
  const minMembers = opts.minMembers != null ? opts.minMembers : (mode === 'industry' ? 3 : 1);
  const rankBy = ['vsRsp', 'return', 'rs'].includes(opts.rankBy) ? opts.rankBy : 'rs';

  const feats = snap?.feats || {};
  const stockKeys = Object.keys(feats);
  const rsMap = buildUniverseRsMap(feats);
  const rspFeat = getFeat(snap, 'RSP');
  const spyFeat = getFeat(snap, 'SPY');
  const rspRet = rspFeat ? (rspFeat[hKey] ?? null) : null;
  const spyRet = spyFeat ? (spyFeat[hKey] ?? null) : null;

  const buckets = new Map();
  let classifiedCount = 0;

  for (const sym of stockKeys) {
    const f = feats[sym];
    const groupName = mode === 'industry' ? resolveIndustry(sym, f.industry, f.name) : f.sector;
    if (!groupName) continue;
    classifiedCount++;
    if (!buckets.has(groupName)) buckets.set(groupName, []);
    buckets.get(groupName).push({ f, rs: rsMap.get(sym) ?? null });
  }

  const rawGroups = [];
  for (const [name, list] of buckets.entries()) {
    if (list.length < minMembers) continue;
    const p1d = [], p5 = [], p21 = [], p63 = [], p126 = [], p252 = [], rsArr = [];
    let above20E = 0, tot20E = 0, above50 = 0, tot50 = 0, above200 = 0, tot200 = 0;
    let adv = 0, dec = 0, totalDvol = 0;

    for (const { f, rs } of list) {
      if (isNum(f.chg)) { p1d.push(f.chg); if (f.chg > 0) adv++; else if (f.chg < 0) dec++; }
      if (isNum(f.perf5)) p5.push(f.perf5);
      if (isNum(f.perf21)) p21.push(f.perf21);
      if (isNum(f.perf63)) p63.push(f.perf63);
      if (isNum(f.perf126)) p126.push(f.perf126);
      if (isNum(f.perf252)) p252.push(f.perf252);
      if (isNum(rs)) rsArr.push(rs);
      if (isNum(f.ema20)) { tot20E++; if (f.price > f.ema20) above20E++; }
      if (isNum(f.sma50)) { tot50++; if (f.price > f.sma50) above50++; }
      if (isNum(f.sma200)) { tot200++; if (f.price > f.sma200) above200++; }
      if (isNum(f.vol) && isNum(f.price)) totalDvol += f.vol * f.price;
    }

    // Member list sorted by RS Rating desc (then 3M return, then dollar volume)
    const sortedMembers = [...list].sort((a, b) =>
      ((b.rs ?? -1) - (a.rs ?? -1)) || ((b.f.perf63 ?? -999) - (a.f.perf63 ?? -999))
    );
    const leaders = sortedMembers.slice(0, 5).map(({ f, rs }) => ({
      symbol: f.s,
      name: f.name || f.s,
      price: r2(f.price),
      chg: r2(f.chg),
      perf21: r2(f.perf21),
      perf63: r2(f.perf63),
      rsRating: rs,
      atrPct: r2(f.atrPct),
    }));

    const members = sortedMembers.map(({ f, rs }) => ({
      symbol: f.s,
      name: f.name || f.s,
      price: r2(f.price),
      chg: r2(f.chg),
      perf5: r2(f.perf5),
      perf21: r2(f.perf21),
      perf63: r2(f.perf63),
      rsRating: rs,
      atrPct: r2(f.atrPct),
      relVol: r2(f.relVol),
      dollarVolume: (isNum(f.vol) && isNum(f.price)) ? Math.round(f.vol * f.price) : null,
      sector: f.sector || null,
      industry: resolveIndustry(f.s, f.industry, f.name),
    }));

    const hMap = { '1D': p1d, '1W': p5, '1M': p21, '3M': p63, '6M': p126, '1Y': p252 };
    const hRet = mean(hMap[horizon]);
    const avgRs = mean(rsArr);

    rawGroups.push({
      id: name,
      name,
      count: list.length,
      totalDollarVolume: Math.round(totalDvol),
      chg: r2(mean(p1d)),
      perf5: r2(mean(p5)),
      perf21: r2(mean(p21)),
      perf63: r2(mean(p63)),
      perf126: r2(mean(p126)),
      perf252: r2(mean(p252)),
      horizonReturn: r2(hRet),
      vsRsp: (isNum(hRet) && isNum(rspRet)) ? r2(hRet - rspRet) : null,
      vsSpy: (isNum(hRet) && isNum(spyRet)) ? r2(hRet - spyRet) : null,
      avgRsRating: avgRs != null ? Math.round(avgRs) : null,
      rsScore: null,
      advancers: adv,
      decliners: dec,
      advPct: (adv + dec) > 0 ? r2((adv / (adv + dec)) * 100) : null,
      aboveEma20Pct: tot20E > 0 ? r2((above20E / tot20E) * 100) : null,
      aboveSma50Pct: tot50 > 0 ? r2((above50 / tot50) * 100) : null,
      aboveSma200Pct: tot200 > 0 ? r2((above200 / tot200) * 100) : null,
      leaders,
      members: opts.includeMembers ? members : undefined,
      memberSymbols: members.slice(0, 200).map((m) => m.symbol),
    });
  }

  const rsFn = rankPercentile1to99(rawGroups.map((g) => g.avgRsRating));
  for (const g of rawGroups) g.rsScore = rsFn(g.avgRsRating);

  const sortVal = (g) => {
    if (rankBy === 'vsRsp') return g.vsRsp ?? -Infinity;
    if (rankBy === 'return') return g.horizonReturn ?? -Infinity;
    return g.avgRsRating ?? -Infinity;
  };
  rawGroups.sort((a, b) => sortVal(b) - sortVal(a) || b.count - a.count);
  rawGroups.forEach((g, idx) => { g.rank = idx + 1; });

  const avail = rawGroups.filter((g) => g.horizonReturn != null);
  const leading = avail.slice(0, 3).map((g) => ({ name: g.name, count: g.count, val: rankBy === 'vsRsp' ? g.vsRsp : g.horizonReturn }));
  const lagging = [...avail].reverse().slice(0, 3).map((g) => ({ name: g.name, count: g.count, val: rankBy === 'vsRsp' ? g.vsRsp : g.horizonReturn }));

  return {
    mode,
    horizon,
    rankBy,
    minMembers,
    asOf: snap?.asOf || null,
    universeId: snap?.universeId || 'us-eod-legacy',
    metadataSource: snap?.metadataSource || null,
    metadataAsOf: snap?.metadataAsOf || null,
    classifiedCount,
    totalStocks: stockKeys.length,
    coveragePct: stockKeys.length ? r2((classifiedCount / stockKeys.length) * 100) : 0,
    source: snap?.metadataSource ? `EOD Snapshot + ${snap.metadataSource}` : 'EOD Snapshot (metadata pending)',
    rspBenchmark: { symbol: 'RSP', price: r2(rspFeat?.price), returnPct: r2(rspRet) },
    spyBenchmark: { symbol: 'SPY', price: r2(spyFeat?.price), returnPct: r2(spyRet) },
    leading,
    lagging,
    rows: rawGroups,
  };
}

// Compute earnings proximity for a single symbol from the real Nasdaq Earnings Calendar map.
export function getEarningsProximity(symbol, earningsDoc, now = new Date()) {
  if (!symbol || !earningsDoc?.bySymbol) return null;
  const sym = String(symbol).trim().toUpperCase();
  const entry = earningsDoc.bySymbol[sym];
  if (!entry || !entry.date) return null;

  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const parts = String(entry.date).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const evUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  const daysUntil = Math.round((evUtc - todayUtc) / 86_400_000);
  if (daysUntil < -1) return null; // past event

  return {
    date: entry.date,
    daysUntil,
    timing: entry.time || 'TBD',
    epsForecast: entry.epsForecast || null,
    fiscalQuarterEnding: entry.fiscalQuarterEnding || null,
    isNear: daysUntil >= 0 && daysUntil <= 14,
    source: earningsDoc.source || 'Nasdaq Earnings Calendar',
    asOf: earningsDoc.asOf || null,
  };
}
