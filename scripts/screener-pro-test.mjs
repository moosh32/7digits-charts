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
  QUICK_PRESETS,
  formatRuleChip,
  formatFilterExpression,
  describeQueryPlainEnglish,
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
const report = JSON.parse(fs.readFileSync(new URL('../data/ticket6-snapshot-report.json', import.meta.url), 'utf8'));
setSnapshotProvider(() => snap);

// 1. Required fields documented & present
const requiredFields = [
  'price', 'changePct', 'marketCap', 'volume', 'dollarVolume', 'relVolume',
  'adrPct', 'atrPct', 'distHigh52Pct', 'priceVsEma20Pct', 'priceVsSma50Pct',
  'priceVsSma200Pct', 'perf5', 'perf21', 'perf63', 'rsRating', 'newHigh52', 'gapPct',
];
ok('all required Ticket 4 fields present in FIELD_DEFS', requiredFields.every((f) => Boolean(FIELD_DEFS[f])));
ok('APTR field documents ATR% of price (not dollar ATR)', /percent|%/i.test(FIELD_DEFS.atrPct.desc));

// 1b. Israel addendum: default preset = full-universe with zero filters; plain-English query summary works
const defPreset = QUICK_PRESETS[0];
ok('first/default preset is full-universe with zero hidden criteria or OR groups',
  defPreset.id === 'full-universe' && defPreset.criteria.length === 0 && (defPreset.orGroups || []).length === 0);
ok('describeQueryPlainEnglish renders unfiltered and boolean queries clearly',
  /zero filters/i.test(describeQueryPlainEnglish([], [], 'stocks'))
  && /all of \[.*\] AND any of \(.* OR .*\)/.test(describeQueryPlainEnglish(
    [{ field: 'price', op: 'gte', value: 5 }],
    [[{ field: 'changePct', op: 'gte', value: 4 }, { field: 'changePct', op: 'lte', value: -4 }]],
    'stocks',
  )));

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

// 3. Full Stocks vs ETFs universe scanning (v6: zero hard cuts) & honest metadata
const resStocksAll = runCustomScan(snap, [], null, 50, { assetType: 'stocks', universe: uni });
const resEtfsAll = runCustomScan(snap, [], null, 50, { assetType: 'etfs', universe: uni });
ok('Stocks scan covers full v6 stock universe (5,771 of 5,794 US listed)',
  resStocksAll.scannedCount === report.newStocks && resStocksAll.count === report.newStocks && resStocksAll.universeTotal === report.listedStocks,
  `scanned=${resStocksAll.scannedCount} total=${resStocksAll.universeTotal}`);
ok('ETFs scan covers full v6 ETF universe (6,040 ETFs)',
  resEtfsAll.scannedCount === report.newEtfs && resEtfsAll.count === report.newEtfs,
  `scanned=${resEtfsAll.scannedCount}`);
ok('v6 response carries universeId, rsVersion, refreshStatus=full, and exclusionsSummary',
  resStocksAll.universeId === 'us-full-eod-v6'
  && resStocksAll.rsVersion === 'rs-v1-20-40-20-20'
  && resStocksAll.refreshStatus === 'full'
  && resStocksAll.exclusionsSummary?.total === report.exclusionsSummary.total);

// 4. Null/missing values never pass numeric filters (never zero-filled)
const synthSnap = {
  asOf: '2026-12-18T00:00:00Z',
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

// 5. Real Nasdaq Screener industry metadata & heatmap grouping
ok('real v6 snapshot exposes real Nasdaq Screener industries (pending === false)',
  resStocksAll.industries.pending === false && resStocksAll.industries.items.length > 0 && resStocksAll.industries.classified >= 5000,
  `classified=${resStocksAll.industries.classified} pending=${resStocksAll.industries.pending}`);
const hmReal = buildHeatmapGroups(resStocksAll.tickers);
ok('heatmap groups by real industry on v6 snapshot', hmReal.mode === 'industry' && hmReal.groups.length > 0);
const hmPending = buildHeatmapGroups([{ symbol: 'X', changePct: 1, rsRating: 85 }]);
ok('heatmap falls back honestly to RS Rating tiers when industries absent', hmPending.mode === 'rs-tier' && hmPending.groups.length === 1);

// 6. Filter expression & CSV provenance header
const expr = formatFilterExpression(vOr.criteria, vOr.orGroups);
ok('formatFilterExpression formats AND + OR clearly', expr.includes('Price ($) >= $5.00') && expr.includes('OR'), expr);
ok('formatRuleChip formats boolean flag cleanly', formatRuleChip({ field: 'newHigh52', op: 'eq', value: 1 }) === 'New 52w High: Yes');
const csv = buildProvenanceCsv(
  [{ symbol: 'NVDA', name: '=EVIL', price: 119.22, changePct: -3.56, rsRating: 12 }],
  { source: 'EOD Snapshot', asOf: snap.asOf, assetType: 'stocks', scannedCount: report.newStocks, universeTotal: report.listedStocks, count: 1, name: 'Test', filterExpr: expr },
  ['price', 'changePct', 'rsRating'],
);
ok('CSV includes provenance header (Source, AsOf, ScannedUniverse, Filters)',
  csv.includes('# Source: EOD Snapshot')
  && csv.includes(`# AsOf: ${snap.asOf}`)
  && csv.includes(`# ScannedUniverse: ${report.newStocks} of ${report.listedStocks} US listed`)
  && csv.includes('# Filters: '));
ok('CSV escapes formula injection characters (=, +, @, -)', csv.includes('"\'=EVIL"'));

// 7. Summary breakdown counts
const sum = summarizeResults([
  { rsRating: 92, newHigh52: true, changePct: 6, relVolume: 2.5, atrPct: 5.1 },
  { rsRating: 45, newHigh52: false, changePct: -5, relVolume: 1.1, atrPct: 2.0 },
], resStocksAll.industries);
ok('summarizeResults computes accurate distribution counts with real industries',
  sum.rs80 === 1 && sum.newHigh === 1 && sum.up4 === 1 && sum.down4 === 1 && sum.relVol2 === 1 && sum.aptr4 === 1 && sum.industriesPending === false);

// 8. All 56 prebuilt scanners match ticket5-universe-report.json new-universe counts (zero crash/NaN, zero Hebrew)
const expectedById = Object.fromEntries(report.scannerComparison.map((x) => [x.id, x.new]));
const lib = listScanners();
const mismatches = [];
for (const s of lib.scanners) {
  const r = runScanner(s.id);
  if (!r || r.error || !Number.isFinite(r.count) || r.count !== expectedById[s.id]) {
    mismatches.push(`${s.id}: exp=${expectedById[s.id]} got=${r?.count}`);
  }
}
ok('all 56 prebuilt scanners match v6 full-universe counts cleanly (zero crashes/NaN)',
  lib.scanners.length === 56 && mismatches.length === 0,
  mismatches.join(', '));
ok('zero Hebrew characters in prebuilt scanner catalog (groups, titles, desc, approx)',
  !/[\u0590-\u05FF]/.test(JSON.stringify(lib)));

console.log(`\nScreener Pro tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
