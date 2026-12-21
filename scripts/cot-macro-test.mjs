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
  describeCotPositioning,
  buildCotInstrumentSummary,
} from '../worker/lib/cot-engine.mjs';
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
  assert.match(es.summary, /Least short in 3Y/i);
  assert.doesNotMatch(es.summary, /Crowded long/i);

  const nq = describeCotPositioning({ net: 6566, weeklyChange: 9739, percentile3y: 96 });
  assert.equal(nq.crowding, 'Crowded Long');
  assert.equal(nq.extreme, true);

  const si = describeCotPositioning({ net: -3259, weeklyChange: 1169, percentile3y: 4 });
  assert.equal(si.crowding, 'Crowded Short');
  assert.match(si.summary, /covering/i);
});

check('buildCotInstrumentSummary prunes sparkline to 52w while keeping 3Y percentile', () => {
  const meta = COT_INSTRUMENTS[0];
  const rows = Array.from({ length: 160 }, (_, i) => {
    const dt = new Date(Date.UTC(2023, 0, 3 + i * 7)).toISOString().slice(0, 10);
    return { date: dt, code: meta.code, oi: 100000, long: 50000 + i * 100, short: 40000, net: 10000 + i * 100, weeklyChange: 100, netPctOi: 10 };
  });
  const sum = buildCotInstrumentSummary(meta, rows);
  assert.equal(sum.available, true);
  assert.equal(sum.weeksInHistory, 156);
  assert.equal(sum.history.length, 52);
  assert.equal(sum.percentile3y, 100);
  assert.equal(sum.crowding, 'Crowded Long');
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
    assert.ok(fs.statSync(cotPath).size < 100 * 1024, 'cot.json must stay < 100 KB');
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
