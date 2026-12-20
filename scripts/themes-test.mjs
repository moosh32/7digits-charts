// themes-test.mjs — Unit & snapshot-integrity tests for Ticket 5:
// - Curated ETF themes summary (RSP/SPY benchmarks, vs RSP spread, RS bounds)
// - Sector & Industry aggregation (breadth % > 20E/50D, Adv/Dec, top leaders, member drill-down)
// - Earnings proximity calculation (near flag <= 14d, past event null, source provenance)
// - Real v6 snapshot sector/industry coverage >= 90% and zero NaN metrics
// Usage: node scripts/themes-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import {
  DEFAULT_CURATED_THEMES,
  buildThemeSummary,
  buildGroupSummary,
  getEarningsProximity,
} from '../worker/lib/themes-engine.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const earnings = JSON.parse(fs.readFileSync(new URL('../data/earnings.json', import.meta.url), 'utf8'));

// 1. Themes summary over real v6 snapshot
const th = buildThemeSummary(snap, DEFAULT_CURATED_THEMES, { horizon: '1M', rankBy: 'vsRsp' });
ok('all default curated ETF themes resolve against v6 etfFeats',
  th.rows.length === DEFAULT_CURATED_THEMES.length && th.rows.every((r) => r.price != null),
  `rows=${th.rows.length} expected=${DEFAULT_CURATED_THEMES.length} missing=${th.rows.filter((r) => r.price == null).map((r) => r.symbol).join(',')}`);
ok('RSP and SPY benchmarks present in themes summary',
  th.rspBenchmark?.price > 0 && th.spyBenchmark?.price > 0);
ok('leading and lagging outlier chips populated (3 each)',
  th.leading.length === 3 && th.lagging.length === 3);

// 2. Sector & Industry aggregation on real v6 snapshot
const sec = buildGroupSummary(snap, { mode: 'sector', horizon: '1M', rankBy: 'rs', includeMembers: true });
ok('sectors cover >= 90% of v6 full stock universe with real Nasdaq metadata',
  sec.coveragePct >= 90 && sec.rows.length >= 10 && sec.rows.every((g) => Number.isFinite(g.aboveSma50Pct ?? 0)),
  `coverage=${sec.coveragePct}% sectors=${sec.rows.length}`);
ok('every sector includes ranked leaders and drill-down members',
  sec.rows.every((g) => Array.isArray(g.leaders) && g.leaders.length >= 1 && Array.isArray(g.members) && g.members.length === g.count));

const ind = buildGroupSummary(snap, { mode: 'industry', horizon: '3M', rankBy: 'return', minMembers: 3 });
ok('industries summary ranks >= 50 real industries with zero NaNs',
  ind.rows.length >= 50 && ind.rows.every((g) => g.rank >= 1 && (g.avgRsRating == null || (g.avgRsRating >= 1 && g.avgRsRating <= 99))),
  `industries=${ind.rows.length}`);

// 3. Synthetic breadth & ranking math test
const synthSnap = {
  asOf: '2026-12-18T14:30:00.000Z',
  metadataSource: 'Test',
  feats: {
    A: { s: 'A', name: 'A Corp', sector: 'Tech', industry: 'Chips', price: 100, chg: 5, perf5: 10, perf21: 20, perf63: 40, ema20: 90, sma50: 85, sma200: 70, vol: 1000 },
    B: { s: 'B', name: 'B Corp', sector: 'Tech', industry: 'Chips', price: 50, chg: -2, perf5: 2, perf21: 10, perf63: 20, ema20: 55, sma50: 45, sma200: 40, vol: 2000 },
  },
  etfFeats: {
    RSP: { s: 'RSP', price: 180, perf21: 5 },
    SPY: { s: 'SPY', price: 600, perf21: 7 },
  },
};
const synthGrp = buildGroupSummary(synthSnap, { mode: 'sector', horizon: '1M', rankBy: 'vsRsp', includeMembers: true });
const tech = synthGrp.rows[0];
ok('synthetic sector computes exact avg return, vsRSP, breadth, and adv/dec',
  tech.horizonReturn === 15 && tech.vsRsp === 10 && tech.aboveEma20Pct === 50 && tech.aboveSma50Pct === 100 && tech.advancers === 1 && tech.decliners === 1,
  JSON.stringify({ ret: tech.horizonReturn, vsRsp: tech.vsRsp, e20: tech.aboveEma20Pct, s50: tech.aboveSma50Pct, adv: tech.advancers, dec: tech.decliners }));

// 4. Earnings proximity math + real Nasdaq Earnings Calendar data
const now = new Date('2026-12-20T12:00:00Z');
const synthEr = {
  source: 'Nasdaq Earnings Calendar',
  asOf: '2026-12-20T12:00:00Z',
  bySymbol: {
    SOON: { date: '2026-12-23', time: 'AMC', epsForecast: '$1.20' },
    LATER: { date: '2027-01-12', time: 'BMO', epsForecast: '$0.80' },
    PAST: { date: '2026-12-10', time: 'BMO', epsForecast: '$0.50' },
  },
};
const erSoon = getEarningsProximity('SOON', synthEr, now);
const erLater = getEarningsProximity('LATER', synthEr, now);
const erPast = getEarningsProximity('PAST', synthEr, now);
ok('earnings proximity flags <= 14d as isNear and drops past events',
  erSoon?.daysUntil === 3 && erSoon.isNear === true
  && erLater?.daysUntil === 23 && erLater.isNear === false
  && erPast === null);
ok('real earnings.json carries source, asOf, and >= 50 upcoming events',
  earnings.source === 'Nasdaq Earnings Calendar' && Boolean(earnings.asOf) && earnings.uniqueSymbols >= 50,
  `unique=${earnings.uniqueSymbols}`);

// 5. Sub-$2 and sub-$30M stocks included (zero hard cuts)
const under2 = Object.values(snap.feats).filter((f) => f.price < 2).length;
const under30m = Object.values(snap.feats).filter((f) => f.mcap > 0 && f.mcap < 30_000_000).length;
ok('v6 snapshot removes $2 and $30M hard cuts (includes sub-$2 & micro-caps)',
  under2 > 500 && under30m > 500,
  `under2=${under2} under30m=${under30m}`);

console.log(`\nThemes & Full-Universe tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
