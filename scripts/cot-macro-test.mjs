// cot-macro-test.mjs — Unit tests for Ticket 8 CFTC COT positioning & macro series engines.
// Fixtures verified directly against live CFTC (FinFutWk.txt / deafut.txt / Socrata), BLS v1, and NY Fed responses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COT_INSTRUMENTS,
  parseCsvLine,
  parseTffSocrataRow,
  parseDisaggSocrataRow,
  parseTffTextLine,
  parseLegacyTextLine,
  computePercentileRank,
  computeQuantile,
  computeGaugeState,
  describeCotVerdict,
  buildHowToRead,
  describeCotPositioning,
  buildCotInstrumentSummary,
} from '../worker/lib/cot-engine.mjs';
import { CotDrawer, computeCotChartGeometry, fmtCotOrdinal } from '../public/js/cot-drawer.js';
import {
  parseBlsSeries,
  computeYoyPctSeries,
  computeMomDeltaSeries,
  parseNyFedEffr,
  parseFredObservations,
  makePendingSeriesCard,
  formatPeriodLabel,
} from '../worker/lib/macro-series-engine.mjs';
import { hCotGet, hMacroSeriesGet } from '../worker/lib/handlers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('COT & Macro Series Unit Tests:');

check('parseCsvLine handles quoted commas and whitespace', () => {
  const cols = parseCsvLine('"CRUDE OIL, LIGHT SWEET-WTI - NYMEX", 261216, 2026-12-16, 067651');
  assert.equal(cols.length, 4);
  assert.equal(cols[0], 'CRUDE OIL, LIGHT SWEET-WTI - NYMEX');
  assert.equal(cols[2], '2026-12-16');
  assert.equal(cols[3], '067651');
});

check('parseTffSocrataRow computes net, netPctOi, and weeklyChange', () => {
  const r = parseTffSocrataRow({
    report_date_as_yyyy_mm_dd: '2026-12-16T00:00:00.000',
    cftc_contract_market_code: '13874A',
    market_and_exchange_names: 'E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE',
    open_interest_all: '2648405',
    lev_money_positions_long: '285988',
    lev_money_positions_short: '462272',
    change_in_lev_money_long: '1851',
    change_in_lev_money_short: '19758',
  });
  assert.equal(r.date, '2026-12-16');
  assert.equal(r.net, -176284);
  assert.equal(r.weeklyChange, -17907);
  assert.equal(r.netPctOi, -6.66);
});

check('parseDisaggSocrataRow computes Managed Money net & WoW', () => {
  const r = parseDisaggSocrataRow({
    report_date_as_yyyy_mm_dd: '2026-12-16T00:00:00.000',
    cftc_contract_market_code: '088691',
    market_and_exchange_names: 'GOLD - COMMODITY EXCHANGE INC.',
    open_interest_all: '365321',
    m_money_positions_long_all: '131231',
    m_money_positions_short_all: '24321',
    change_in_m_money_long_all: '-771',
    change_in_m_money_short_all: '-52',
  });
  assert.equal(r.net, 106910);
  assert.equal(r.weeklyChange, -719);
  assert.equal(r.netPctOi, 29.26);
});

check('parseTffTextLine matches Socrata ES fixture exactly (c[31]/c[32])', () => {
  const cols = new Array(40).fill('0');
  cols[0] = '"E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE"';
  cols[2] = '2026-12-16';
  cols[3] = '13874A';
  cols[7] = '2648405';
  cols[14] = '285988';
  cols[15] = '462272';
  cols[31] = '1851';
  cols[32] = '19758';
  const r = parseTffTextLine(cols.join(','));
  assert.equal(r.net, -176284);
  assert.equal(r.weeklyChange, -17907);
  assert.equal(r.netPctOi, -6.66);
});

check('parseLegacyTextLine matches Socrata Gold fixture (c[38]/c[39])', () => {
  const cols = new Array(45).fill('0');
  cols[0] = '"GOLD - COMMODITY EXCHANGE INC."';
  cols[2] = '2026-12-16';
  cols[3] = '088691';
  cols[7] = '365321';
  cols[8] = '217323';
  cols[9] = '48766';
  cols[38] = '522';
  cols[39] = '-322';
  const r = parseLegacyTextLine(cols.join(','));
  assert.equal(r.net, 168557);
  assert.equal(r.weeklyChange, 844);
});

check('computePercentileRank handles bounds, ties, and insufficient history', () => {
  assert.equal(computePercentileRank([1, 2, 3, 4], 4, 10), null);
  const arr = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(computePercentileRank(arr, 1), 1);
  assert.equal(computePercentileRank(arr, 50), 50);
  assert.equal(computePercentileRank(arr, 100), 100);
  assert.equal(computePercentileRank(arr, 200), 100);
});

check('describeCotPositioning distinguishes net-short basis-trade vs crowded long', () => {
  const es = describeCotPositioning({ net: -176284, weeklyChange: -17907, percentile3y: 99 });
  assert.equal(es.crowding, 'Least Short');
  assert.equal(es.extreme, true);
  assert.equal(es.verdict, 'Least short in 3 years');
  assert.match(es.summary, /Least short in 3Y/i);
  assert.doesNotMatch(es.summary, /Crowded long/i);

  const nq = describeCotPositioning({ net: 6566, weeklyChange: 9739, percentile3y: 96 });
  assert.equal(nq.crowding, 'Crowded Long');
  assert.equal(nq.verdict, 'Funds crowded long');
  assert.equal(nq.extreme, true);

  const si = describeCotPositioning({ net: -3259, weeklyChange: 1169, percentile3y: 4 });
  assert.equal(si.crowding, 'Crowded Short');
  assert.equal(si.verdict, 'Funds crowded short');
  assert.match(si.summary, /covering/i);
});

check('Ticket 9 Shapiro verdict thresholds (>=90, <=10, middle 11-89, null)', () => {
  assert.equal(describeCotVerdict({ net: 5000, percentile3y: 90 }), 'Funds crowded long');
  assert.equal(describeCotVerdict({ net: -5000, percentile3y: 90 }), 'Least short in 3 years');
  assert.equal(describeCotVerdict({ net: -5000, percentile3y: 10 }), 'Funds crowded short');
  assert.equal(describeCotVerdict({ net: 5000, percentile3y: 10 }), 'Lightest long in 3 years');
  assert.equal(describeCotVerdict({ net: 5000, percentile3y: 89 }), 'No crowding');
  assert.equal(describeCotVerdict({ net: -5000, percentile3y: 11 }), 'No crowding');
  assert.equal(describeCotVerdict({ net: 100000, percentile3y: 50 }), 'No crowding');
  assert.match(describeCotVerdict({ net: 100, percentile3y: null }), /insufficient/i);
});

check('Ticket 9 computeGaugeState & computeQuantile math', () => {
  assert.deepEqual(computeGaugeState(99), { pct: 99, zone: 'crowded-high', isCrowded: true });
  assert.deepEqual(computeGaugeState(90), { pct: 90, zone: 'crowded-high', isCrowded: true });
  assert.deepEqual(computeGaugeState(10), { pct: 10, zone: 'crowded-low', isCrowded: true });
  assert.deepEqual(computeGaugeState(50), { pct: 50, zone: 'noise', isCrowded: false });
  assert.deepEqual(computeGaugeState(140), { pct: 100, zone: 'crowded-high', isCrowded: true });
  assert.deepEqual(computeGaugeState(-5), { pct: 0, zone: 'crowded-low', isCrowded: true });
  assert.deepEqual(computeGaugeState(null), { pct: null, zone: 'unknown', isCrowded: false });

  assert.equal(computeQuantile([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.10), 10);
  assert.equal(computeQuantile([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.90), 90);
  assert.equal(computeQuantile([], 0.5), null);
  assert.equal(fmtCotOrdinal(3), '3rd');
  assert.equal(fmtCotOrdinal(21), '21st');
  assert.equal(fmtCotOrdinal(12), '12th');
});

check('buildCotInstrumentSummary emits 156w history tuples, p10/p90, howToRead & 12w recentWeeks', () => {
  const meta = COT_INSTRUMENTS[0];
  const rows = Array.from({ length: 168 }, (_, i) => {
    const dt = new Date(Date.UTC(2023, 0, 3 + i * 7)).toISOString().slice(0, 10);
    return { date: dt, code: meta.code, oi: 100000, long: 50000 + i * 100, short: 40000, net: 10000 + i * 100, weeklyChange: 100, netPctOi: 10 };
  });
  const sum = buildCotInstrumentSummary(meta, rows);
  assert.equal(sum.available, true);
  assert.equal(sum.weeksInHistory, 156);
  assert.equal(sum.history.length, 156);
  assert.equal(sum.history[0].length, 3); // [date, net, wow]
  assert.equal(sum.recentWeeks.length, 12);
  assert.ok(sum.recentWeeks[0].date > sum.recentWeeks[11].date, 'recentWeeks newest first');
  assert.equal(sum.recentWeeks[0].percentile, 100);
  assert.equal(sum.recentWeeks[11].windowWeeks, 156);
  assert.ok(sum.p90 > sum.p10);
  assert.equal(sum.howToRead.length, 4);
  assert.equal(sum.verdict, 'Funds crowded long');
});

check('Ticket 9 buildHowToRead adapts to crowded, neutral, and partial history', () => {
  const crowded = buildHowToRead({ traderGroup: 'Leveraged Funds', net: -176284, weeklyChange: -17907, percentile3y: 99, p10: -440000, p90: -240000, weeksInHistory: 156 });
  assert.match(crowded[0].text, /least short/i);
  assert.match(crowded[1].text, /bullish/i);

  const neutral = buildHowToRead({ traderGroup: 'Managed Money', net: 106910, weeklyChange: -719, percentile3y: 27, p10: 92000, p90: 191000, weeksInHistory: 156 });
  assert.match(neutral[0].text, /Noise/i);
  assert.match(neutral[1].text, /No contrarian COT edge/i);

  const partial = buildHowToRead({ traderGroup: 'Leveraged Funds', net: 100, weeklyChange: 10, percentile3y: null, p10: null, p90: null, weeksInHistory: 12 });
  assert.match(partial[0].text, /Not enough history/i);

  const zn = buildHowToRead({ traderGroup: 'Leveraged Funds', net: -2539222, weeklyChange: 43845, percentile3y: 3, p10: -2349990, p90: -1272030, weeksInHistory: 156 });
  assert.match(zn[0].text, /3rd percentile/i);
  assert.doesNotMatch(zn[0].text, /3th/);
});

check('Ticket 9 chart geometry & CotDrawer open/close state logic (headless)', () => {
  const geom = computeCotChartGeometry({
    p10: -100,
    p90: 100,
    history: [['2026-01-01', -120, -20], ['2026-01-08', 0, 120], ['2026-01-15', 140, 140]],
  });
  assert.equal(geom.empty, false);
  assert.equal(geom.pts.length, 3);
  assert.ok(geom.p90Y < geom.zeroY && geom.zeroY < geom.p10Y);
  assert.equal(computeCotChartGeometry({ history: [] }).empty, true);

  const drawer = new CotDrawer();
  assert.equal(drawer.isOpen, false);
  assert.equal(drawer.open({ key: 'ES', name: 'S&P 500' }), true);
  assert.equal(drawer.isOpen, true);
  assert.equal(drawer.activeInst.key, 'ES');
  assert.equal(drawer.close(), true);
  assert.equal(drawer.isOpen, false);
  assert.equal(drawer.activeInst, null);
  assert.equal(drawer.close(), false);
});

check('BLS parser + YoY% + MoM delta calculations are exact', () => {
  const parsed = parseBlsSeries({
    data: [
      { year: '2026', period: 'M11', value: '337.196' },
      { year: '2026', period: 'M10', value: '336.000' },
      { year: '2025', period: 'M11', value: '325.000' },
    ],
  });
  assert.equal(parsed[0].date, '2025-11-01');
  const yoy = computeYoyPctSeries(parsed, 12);
  assert.equal(yoy.length, 1);
  assert.equal(yoy[0].date, '2026-11-01');
  assert.equal(yoy[0].value, +(((337.196 / 325) - 1) * 100).toFixed(2));
  assert.equal(yoy[0].mom, +(((337.196 / 336) - 1) * 100).toFixed(2));

  const payrolls = computeMomDeltaSeries([
    { date: '2026-10-01', value: 159215 },
    { date: '2026-11-01', value: 159209 },
  ]);
  assert.equal(payrolls[0].value, -6);
});

check('parseNyFedEffr compresses daily rates and extracts target range', () => {
  const card = parseNyFedEffr({
    refRates: [
      { effectiveDate: '2026-12-17', percentRate: 4.14, targetRateFrom: 4.0, targetRateTo: 4.25 },
      { effectiveDate: '2026-11-30', percentRate: 4.39, targetRateFrom: 4.25, targetRateTo: 4.5 },
    ],
  });
  assert.equal(card.available, true);
  assert.equal(card.latestValue, 4.14);
  assert.equal(card.delta, -0.25);
  assert.equal(card.subLabel, 'Target 4.00%–4.25%');
  assert.equal(card.history.length, 2);
});

check('parseFredObservations skips missing dots and pending card stays honest', () => {
  const obs = parseFredObservations({
    observations: [
      { date: '2026-07-01', value: '2.4' },
      { date: '2026-10-01', value: '.' },
    ],
  });
  assert.equal(obs.length, 1);
  assert.equal(obs[0].value, 2.4);

  const pending = makePendingSeriesCard({
    id: 'core_pce_yoy',
    label: 'Core PCE (YoY)',
    unit: '%',
    freq: 'monthly',
    source: 'FRED / BEA',
    sourceSeries: 'PCEPILFE',
    reason: 'Requires FRED_API_KEY',
  });
  assert.equal(pending.available, false);
  assert.equal(pending.status, 'pending_key');
  assert.equal(formatPeriodLabel('2026-07-01', 'quarterly'), 'Q3 2026');
});

check('API handlers return honest pending states when files absent and live data when present', () => {
  const missCot = hCotGet({ cot: null });
  assert.equal(missCot.status, 200);
  assert.equal(missCot.body.available, false);

  const missMs = hMacroSeriesGet({ macroSeries: null });
  assert.equal(missMs.status, 200);
  assert.equal(missMs.body.available, false);

  const cotPath = path.join(ROOT, 'data', 'cot.json');
  const msPath = path.join(ROOT, 'data', 'macro-series.json');
  if (fs.existsSync(cotPath)) {
    const cot = JSON.parse(fs.readFileSync(cotPath, 'utf8'));
    assert.equal(cot.availableCount, 10);
    assert.ok(fs.statSync(cotPath).size < 120 * 1024, 'cot.json must stay < 120 KB');
    assert.equal(cot.instruments[0].history.length, 156);
    assert.equal(cot.instruments[0].recentWeeks.length, 12);
    assert.equal(hCotGet({ cot }).body.available, true);
  }
  if (fs.existsSync(msPath)) {
    const ms = JSON.parse(fs.readFileSync(msPath, 'utf8'));
    assert.ok(ms.liveCount >= 5, 'at least 5 keyless macro series live');
    assert.ok(fs.statSync(msPath).size < 64 * 1024, 'macro-series.json must stay < 64 KB');
    assert.equal(hMacroSeriesGet({ macroSeries: ms }).body.available, true);
  }
});

console.log(`ALL ${passed} COT & MACRO CHECKS PASSED`);
