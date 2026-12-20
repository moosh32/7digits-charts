// screener-pro-test.mjs — Unit & regression tests for Screener Pro:
// - AND criteria + OR groups filtering
// - Stocks vs ETFs full-universe scanning + honest scannedCount / universeTotal
// - Null/pending fields never pass numeric filters
// - CSV provenance header + formula-injection escaping
// - Heatmap bucketing (honest RS tiers when industry metadata pending vs industry groups)
// - Exact 56/56 prebuilt scanner regression check on Dec 16 snapshot + zero Hebrew in catalog
// Usage: node scripts/screener-pro-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import { validateScanBody, runCustomScan, FIELD_DEFS } from '../worker/lib/custom-scan.mjs';
import { setSnapshotProvider } from '../server/scans/snapshot-provider.mjs';
import { listScanners, runScanner } from '../server/scans/definitions.mjs';
import {
  formatRuleChip,
  formatFilterExpression,
  summarizeResults,
  buildHeatmapGroups,
  buildProvenanceCsv,
} from '../public/js/screener-model.js';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const uni = JSON.parse(fs.readFileSync(new URL('../server/universe.json', import.meta.url), 'utf8'));
setSnapshotProvider(() => snap);

// 1. Required fields documented & present
const requiredFields = [
  'price', 'changePct', 'marketCap', 'volume', 'dollarVolume', 'relVolume',
  'adrPct', 'atrPct', 'distHigh52Pct', 'priceVsEma20Pct', 'priceVsSma50Pct',
  'priceVsSma200Pct', 'perf5', 'perf21', 'perf63', 'rsRating', 'newHigh52', 'gapPct',
];
ok('all required Ticket 4 fields present in FIELD_DEFS', requiredFields.every((f) => Boolean(FIELD_DEFS[f])));
ok('APTR field documents ATR% of price (not dollar ATR)', /percent|%/i.test(FIELD_DEFS.atrPct.desc));

// 2. AND + OR group filtering logic
const vOr = validateScanBody({
  criteria: [{ field: 'price', op: 'gte', value: 5 }],
  orGroups: [[
    { field: 'changePct', op: 'gte', value: 4 },
    { field: 'changePct', op: 'lte', value: -4 },
  ]],
  sort: { field: 'changePct', dir: 'desc' },
  limit: 5000,
});
const resOr = runCustomScan(snap, vOr.criteria, vOr.sort, vOr.limit, { orGroups: vOr.orGroups, assetType: 'stocks', universe: uni });
const resUp = runCustomScan(snap, [{ field: 'price', op: 'gte', value: 5 }, { field: 'changePct', op: 'gte', value: 4 }], null, 5000);
const resDn = runCustomScan(snap, [{ field: 'price', op: 'gte', value: 5 }, { field: 'changePct', op: 'lte', value: -4 }], null, 5000);
ok('OR block count equals exact union of Up 4%+ and Down 4%-', resOr.count === resUp.count + resDn.count, `or=${resOr.count} sum=${resUp.count + resDn.count}`);
ok('all OR matches satisfy price>=5 AND (chg>=4 OR chg<=-4)', resOr.tickers.every((r) => r.price >= 5 && (r.changePct >= 4 || r.changePct <= -4)));

// 3. Full Stocks vs ETFs universe scanning & honest coverage metadata
const resStocksAll = runCustomScan(snap, [], null, 50, { assetType: 'stocks', universe: uni });
const resEtfsAll = runCustomScan(snap, [], null, 50, { assetType: 'etfs', universe: uni });
ok('Stocks scan covers full 4,661 snapshot stock universe', resStocksAll.scannedCount === 4661 && resStocksAll.count === 4661, `scanned=${resStocksAll.scannedCount}`);
ok('ETFs scan covers full 5,571 snapshot ETF universe', resEtfsAll.scannedCount === 5571 && resEtfsAll.count === 5571, `scanned=${resEtfsAll.scannedCount}`);
ok('universeTotal accurately reflects Nasdaq Trader counts (stocks + ETFs = 13,274)',
  resStocksAll.universeTotal + resEtfsAll.universeTotal === uni.length,
  `stocks=${resStocksAll.universeTotal} etfs=${resEtfsAll.universeTotal} uni=${uni.length}`);

// 4. Null/missing values never pass numeric filters (never zero-filled)
const synthSnap = {
  asOf: '2026-12-16T00:00:00Z',
  feats: {
    GOOD: { s: 'GOOD', name: 'Good Co', price: 20, chg: 5, vol: 500000, mcap: 5e8, atrPct: 4.5, adr20: 4.2, perf21: 15, perf63: 30, perf126: 50, perf252: 80, ema20: 18 },
    NULLS: { s: 'NULLS', name: 'Null Co', price: 20, chg: null, vol: 500000, mcap: 0, atrPct: null, adr20: null, perf21: 5, perf63: null, ema20: null },
  },
};
const nullRsRes = runCustomScan(synthSnap, [{ field: 'rsRating', op: 'lte', value: 50 }], null, 10);
ok('null RS Rating never passes <= 50 filter', !nullRsRes.tickers.some((r) => r.symbol === 'NULLS'));
const nullMcapRes = runCustomScan(synthSnap, [{ field: 'marketCap', op: 'lt', value: 1e6 }], null, 10);
ok('0/missing marketCap treated as null and never passes < $1M filter', !nullMcapRes.tickers.some((r) => r.symbol === 'NULLS'));
const nullAptrRes = runCustomScan(synthSnap, [{ field: 'atrPct', op: 'lte', value: 10 }], null, 10);
ok('null APTR never passes <= 10 filter', nullAptrRes.count === 1 && nullAptrRes.tickers[0].symbol === 'GOOD');

// 5. Honest industry summary & heatmap grouping
ok('real snapshot reports industries.pending === true (zero fabricated industries)', resStocksAll.industries.pending === true && resStocksAll.industries.items.length === 0);
const hmPending = buildHeatmapGroups(resStocksAll.tickers);
ok('heatmap falls back honestly to RS Rating tiers when industries absent', hmPending.mode === 'rs-tier' && hmPending.groups.length > 0);
const hmWithInd = buildHeatmapGroups([
  { symbol: 'A', industry: 'Semiconductors', changePct: 2, rsRating: 90 },
  { symbol: 'B', industry: 'Semiconductors', changePct: -1, rsRating: 80 },
  { symbol: 'C', industry: 'Biotechnology', changePct: 4, rsRating: 70 },
]);
ok('heatmap groups by industry when real industry metadata exists', hmWithInd.mode === 'industry' && hmWithInd.groups[0].label === 'Semiconductors' && hmWithInd.groups[0].items.length === 2);

// 6. Filter expression & CSV provenance header
const expr = formatFilterExpression(vOr.criteria, vOr.orGroups);
ok('formatFilterExpression formats AND + OR clearly', expr.includes('Price ($) >= $5.00') && expr.includes('OR'), expr);
ok('formatRuleChip formats boolean flag cleanly', formatRuleChip({ field: 'newHigh52', op: 'eq', value: 1 }) === 'New 52w High: Yes');
const csv = buildProvenanceCsv(
  [{ symbol: 'NVDA', name: '=EVIL', price: 119.22, changePct: -3.56, rsRating: 12 }],
  { source: 'EOD Snapshot', asOf: snap.asOf, assetType: 'stocks', scannedCount: 4661, universeTotal: 7391, count: 1, name: 'Test', filterExpr: expr },
  ['price', 'changePct', 'rsRating'],
);
ok('CSV includes provenance header (Source, AsOf, ScannedUniverse, Filters)',
  csv.includes('# Source: EOD Snapshot')
  && csv.includes(`# AsOf: ${snap.asOf}`)
  && csv.includes('# ScannedUniverse: 4661 of 7391 US listed')
  && csv.includes('# Filters: '));
ok('CSV escapes formula injection characters (=, +, @, -)', csv.includes('"\'=EVIL"'));

// 7. Summary breakdown counts
const sum = summarizeResults([
  { rsRating: 92, newHigh52: true, changePct: 6, relVolume: 2.5, atrPct: 5.1 },
  { rsRating: 45, newHigh52: false, changePct: -5, relVolume: 1.1, atrPct: 2.0 },
], resStocksAll.industries);
ok('summarizeResults computes accurate distribution counts',
  sum.rs80 === 1 && sum.newHigh === 1 && sum.up4 === 1 && sum.down4 === 1 && sum.relVol2 === 1 && sum.aptr4 === 1 && sum.industriesPending === true);

// 8. Exact 56/56 prebuilt scanner regression check (zero count drift + zero Hebrew)
const BASELINE_56 = {
  'q-watchlist': 483, 'q-adr': 300, 'q-trend': 647, 'q-g1': 61, 'q-g3': 163,
  'q-g6': 341, 'q-g12': 436, 'q-breakout': 12, 'sb-ep9m': 237, 'sb-4pct': 131,
  'sb-4pct-bear': 279, 'sb-momburst': 4, 'sb-anticipation': 11, ep: 1,
  'parabolic-long': 36, 'parabolic-short': 22, 'undercut-rally': 418,
  'ipo-base': 31, 'flat-base': 38, pullback: 111, hvc: 48, 'low-cheat': 79,
  htf: 13, htp: 6, vcp: 135, 'upthrust-short': 46, dtss: 294,
  'morning-washout': 88, sae: 74, 'daily-breakout': 23, emagic: 43, louie: 26,
  lead5y: 16, lead1y: 27, lead3m: 37, 'sae-finviz': 32, 'trend-template': 370,
  'hot-week': 53, 'hot-month30': 63, 'hot-month50': 36, 'hot-3m50': 33,
  'hot-6m100': 22, hottest: 55, 'rebound-ma': 114, 'ema5-proximity': 2655,
  'mean-reversion': 199, 'etf-liquid': 167, 'rs-new-high': 100,
  'dbl-inside-bar': 66, hvy: 33, hve: 17, 'flag-40': 130, 'flag-htf': 45,
  'htf-djylab': 6, 'vcp-port': 23, 'rvol-30': 1134,
};
const lib = listScanners();
const mismatches = [];
for (const s of lib.scanners) {
  const r = runScanner(s.id);
  if (r.count !== BASELINE_56[s.id]) mismatches.push(`${s.id}: ${BASELINE_56[s.id]}->${r.count}`);
}
ok('all 56 prebuilt scanners match exact baseline counts on Dec 16 snapshot',
  lib.scanners.length === 56 && mismatches.length === 0,
  mismatches.join(', '));
ok('zero Hebrew characters in prebuilt scanner catalog (groups, titles, desc, approx)',
  !/[\u0590-\u05FF]/.test(JSON.stringify(lib)));

console.log(`\nScreener Pro tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
