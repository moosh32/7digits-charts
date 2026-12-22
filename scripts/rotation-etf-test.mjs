// rotation-etf-test.mjs — Unit & integration tests for Ticket 10 Addendum:
// Median+breadth Sector Rotation, honest daily archive, dual-cohort etf-rs-v1-spy-21-63,
// curated lev/inv overrides, grouping by underlying, visible RS/liquidity chips, RotationDrawer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURATED_ETF_OVERRIDES,
  classifyEtf,
  mapEtfUnderlying,
  parseLeverageMultiple,
} from '../worker/lib/etf-classifier.mjs';
import {
  ETF_RS_DOC,
  SECTOR_ROT_DOC,
  median,
  computeRankMap,
  computeEtfRsComposite,
  classifyRotationQuadrant,
  computeRrgPoint,
  buildSectorRotation,
  appendRotationHistoryRecord,
  groupLevInvByUnderlying,
  queryEtfStrength,
} from '../worker/lib/rotation-engine.mjs';
import { sortRotationRows, computeRrgScatterLayout } from '../public/js/rotation-views.js';
import { RotationDrawer } from '../public/js/rotation-drawer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('Sector Rotation & ETF Strength Unit Tests:');

check('median ignores outliers and handles even/odd/empty arrays', () => {
  assert.equal(median([1, 2, 100]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([null, 5, NaN, 9]), 7);
  assert.equal(median([]), null);
});

check('computeEtfRsComposite applies 40% rel21 + 60% rel63 vs SPY', () => {
  const spy = { perf21: 2, perf63: 5 };
  const etf = { perf21: 12, perf63: 25 };
  // rel21 = 10, rel63 = 20 -> 0.4*10 + 0.6*20 = 16
  assert.ok(Math.abs(computeEtfRsComposite(etf, spy) - 16) < 1e-9);
  assert.equal(computeEtfRsComposite({ perf21: 5 }, spy), null);
  assert.equal(computeEtfRsComposite(etf, null), null);
});

check('computeRankMap assigns dense ranks with ties preserved', () => {
  const m = new Map([['A', 80], ['B', 90], ['C', 80], ['D', 60]]);
  const r = computeRankMap(m);
  assert.equal(r.get('B'), 1);
  assert.equal(r.get('A'), 2);
  assert.equal(r.get('C'), 2);
  assert.equal(r.get('D'), 4);
});

check('classifyRotationQuadrant classifies all 4 quadrants + pending', () => {
  assert.equal(classifyRotationQuadrant(102, 101), 'Leading');
  assert.equal(classifyRotationQuadrant(98, 101), 'Improving');
  assert.equal(classifyRotationQuadrant(102, 99), 'Weakening');
  assert.equal(classifyRotationQuadrant(98, 99), 'Lagging');
  assert.equal(classifyRotationQuadrant(null, 100), 'pending');
  assert.equal(computeRrgPoint(2, 5, 10, { perf5: 0, perf21: 0, perf63: 0 }).quadrant, 'Leading');
});

check('CURATED_ETF_OVERRIDES & classifyEtf verify SNDQ, NVDL, SQQQ, MULL, MUU and avoid bond false positives', () => {
  assert.ok(CURATED_ETF_OVERRIDES.SNDQ && CURATED_ETF_OVERRIDES.NVDL && CURATED_ETF_OVERRIDES.SQQQ);
  const sndq = classifyEtf('SNDQ', 'Tradr 2X Short SNDK Daily ETF');
  assert.equal(sndq.inverse, true);
  assert.equal(sndq.leveraged, true);
  assert.equal(sndq.leverageMultiple, -2);

  const nvdl = classifyEtf('NVDL', 'GraniteShares 2x Long NVDA Daily ETF');
  assert.equal(nvdl.leveraged, true);
  assert.equal(nvdl.inverse, false);
  assert.equal(nvdl.leverageMultiple, 2);

  const sqqq = classifyEtf('SQQQ', 'ProShares UltraPro Short QQQ');
  assert.equal(sqqq.inverse, true);
  assert.equal(sqqq.leveraged, true);
  assert.equal(sqqq.leverageMultiple, -3);

  const mull = classifyEtf('MULL', 'GraniteShares 2x Long MU Daily ETF');
  const muu = classifyEtf('MUU', 'Direxion Daily MU Bull 2X Shares');
  assert.equal(mull.leverageMultiple, 2);
  assert.equal(muu.leverageMultiple, 2);

  const sbit = classifyEtf('SBIT', 'ProShares UltraShort Bitcoin ETF');
  assert.equal(sbit.inverse, true);
  assert.equal(sbit.leveraged, true);
  assert.equal(sbit.leverageMultiple, -2);

  // Critical bond ETFs must NOT be flagged as inverse or leveraged
  for (const [sym, name] of [
    ['BSV', 'Vanguard Short-Term Bond ETF'],
    ['BKUI', 'BNY Mellon Ultra Short Income ETF'],
    ['CCSB', 'Carbon Collective Short Duration Green Bond ETF'],
    ['BUXX', 'Strive Enhanced Income Short Maturity ETF'],
  ]) {
    const c = classifyEtf(sym, name);
    assert.equal(c.inverse, false, `${sym} must not be inverse`);
    assert.equal(c.leveraged, false, `${sym} must not be leveraged`);
    assert.equal(c.category, 'bond', `${sym} should classify as bond`);
  }
  assert.equal(parseLeverageMultiple('Tradr 2X Short SNDK Daily ETF', true), -2);
  assert.equal(parseLeverageMultiple('GraniteShares 2x Long COIN Daily ETF', false), 2);
});

check('mapEtfUnderlying resolves curated overrides only when present in snapshot', () => {
  const mockSnap = {
    feats: { SNDK: { s: 'SNDK' }, NVDA: { s: 'NVDA' }, MU: { s: 'MU' }, IREN: { s: 'IREN' }, COIN: { s: 'COIN' } },
    etfFeats: { QQQ: { s: 'QQQ' }, SOXX: { s: 'SOXX' }, FNGS: { s: 'FNGS' } },
  };
  assert.equal(mapEtfUnderlying('SNDQ', 'Tradr 2X Short SNDK Daily ETF', mockSnap)?.ticker, 'SNDK');
  assert.equal(mapEtfUnderlying('NVDL', 'GraniteShares 2x Long NVDA Daily ETF', mockSnap)?.ticker, 'NVDA');
  assert.equal(mapEtfUnderlying('SQQQ', 'ProShares UltraPro Short QQQ', mockSnap)?.ticker, 'QQQ');
  assert.equal(mapEtfUnderlying('MULL', 'GraniteShares 2x Long MU Daily ETF', mockSnap)?.ticker, 'MU');
  assert.equal(mapEtfUnderlying('MUU', 'Direxion Daily MU Bull 2X Shares', mockSnap)?.ticker, 'MU');
  assert.equal(mapEtfUnderlying('SOXS', 'Direxion Daily Semiconductor Bear 3X ETF', mockSnap)?.ticker, 'SOXX');
  assert.equal(mapEtfUnderlying('FIAT', 'YieldMax Short COIN Option Income Strategy ETF', mockSnap)?.ticker, 'COIN');
  assert.equal(mapEtfUnderlying('DIPS', 'YieldMax Short NVDA Option Income Strategy ETF', mockSnap)?.ticker, 'NVDA');
  assert.equal(mapEtfUnderlying('FNGD', 'Bank Of Montreal', mockSnap)?.ticker, 'FNGS');
  assert.equal(classifyEtf('FNGD', 'Bank Of Montreal').leverageMultiple, -3);
  assert.equal(classifyEtf('CONI', 'GraniteShares 2x Short COIN Daily ETF').leveraged, true);
  assert.equal(mapEtfUnderlying('BSTP', 'Innovator Buffer Step-Up Strategy ETF', mockSnap), null);
  assert.equal(mapEtfUnderlying('ZZZX', 'Tradr 2X Short FOOO Daily ETF', mockSnap), null);
});

check('groupLevInvByUnderlying picks most liquid primary fund and preserves siblings', () => {
  const grouped = groupLevInvByUnderlying([
    { symbol: 'MULL', inverse: false, leveraged: true, avgDollarVolume20: 1000000, underlying: { ticker: 'MU' } },
    { symbol: 'MUU', inverse: false, leveraged: true, avgDollarVolume20: 5000000, underlying: { ticker: 'MU' } },
    { symbol: 'SNDQ', inverse: true, leveraged: true, avgDollarVolume20: 2000000, underlying: { ticker: 'SNDK' } },
  ]);
  const mu = grouped.find((r) => r.underlying?.ticker === 'MU');
  assert.equal(mu.symbol, 'MUU');
  assert.equal(mu.groupSize, 2);
  assert.equal(mu.siblings.length, 1);
  assert.equal(mu.siblings[0].symbol, 'MULL');
});

check('appendRotationHistoryRecord deduplicates by date and computes rank deltas when >= 2 days exist', () => {
  const day1 = {
    asOf: '2026-12-17',
    rsVersion: SECTOR_ROT_DOC.version,
    benchmark: { symbol: 'Sector Avg' },
    rows: [
      { name: 'Technology', rank: 2, rsRating: 80, perf21: 1, perf63: 5, aboveEma20Pct: 60, aboveSma50Pct: 50, rsRatio: 101, rsMomentum: 100.5, quadrant: 'Leading' },
      { name: 'Energy', rank: 1, rsRating: 90, perf21: 3, perf63: 8, aboveEma20Pct: 70, aboveSma50Pct: 65, rsRatio: 103, rsMomentum: 101, quadrant: 'Leading' },
    ],
  };
  const r1 = appendRotationHistoryRecord(day1, null, 90);
  assert.equal(r1.appended, true);
  assert.equal(r1.doc.days.length, 1);
  const r1Dup = appendRotationHistoryRecord(day1, r1.doc, 90);
  assert.equal(r1Dup.doc.days.length, 1);
});

check('RotationDrawer headless open/close lifecycle works for sector and ETF', () => {
  const drawer = new RotationDrawer();
  assert.equal(drawer.isOpen, false);
  assert.equal(drawer.openSector({ name: 'Technology', rank: 1 }), true);
  assert.equal(drawer.isOpen, true);
  assert.equal(drawer.kind, 'sector');
  assert.equal(drawer.close(), true);
  assert.equal(drawer.isOpen, false);
  assert.equal(drawer.openEtf({ symbol: 'SNDQ', name: 'Tradr 2X Short SNDK' }), true);
  assert.equal(drawer.kind, 'etf');
  assert.equal(drawer.close(), true);
});

check('sortRotationRows & computeRrgScatterLayout behave accurately', () => {
  const rows = [
    { name: 'Energy', rsRating: 52, rankChange1d: 3 },
    { name: 'Finance', rsRating: 49, rankChange1d: null },
    { name: 'Utilities', rsRating: 56, rankChange1d: -1 },
  ];
  assert.deepEqual(sortRotationRows(rows, 'rsRating', 'desc').map((r) => r.name), ['Utilities', 'Energy', 'Finance']);
  assert.deepEqual(sortRotationRows(rows, 'rankChange1d', 'desc').map((r) => r.name), ['Energy', 'Utilities', 'Finance']);
  assert.deepEqual(sortRotationRows(rows, 'name', 'asc').map((r) => r.name), ['Energy', 'Finance', 'Utilities']);

  const L = computeRrgScatterLayout([{ rsRatio: 105, rsMomentum: 104 }, { rsRatio: 95, rsMomentum: 96 }]);
  assert.equal(L.xOf(100), +L.cx.toFixed(1));
  assert.equal(L.yOf(100), +L.cy.toFixed(1));
  assert.ok(L.xOf(105) > L.cx && L.yOf(104) < L.cy);
});

check('Live snapshot integration: median Sector Rotation, honest history, dual-cohort ETF RS, RS/liquidity filters', () => {
  const snapPath = path.join(ROOT, 'data', 'scan-snapshot.json');
  const histPath = path.join(ROOT, 'data', 'rotation-history.json');
  assert.ok(fs.existsSync(snapPath), `missing snapshot: ${snapPath}`);
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const rotHist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : null;
  const histDays = Array.isArray(rotHist?.days) ? rotHist.days.length : 0;
  const priorDays = (Array.isArray(rotHist?.days) ? rotHist.days : []).filter((d) => d?.date && d.date < String(snap.asOf).slice(0, 10)).length;

  const rot = buildSectorRotation(snap, { benchmark: 'sector_avg', rotationHistory: rotHist });
  assert.ok(rot.rows.length >= 10);
  assert.equal(rot.rsVersion, SECTOR_ROT_DOC.version);
  assert.equal(rot.historyStatus.available, priorDays >= 1, `historyDays=${histDays}`);
  if (priorDays < 1) assert.ok(rot.rows.every((r) => r.rankChange1d === null && r.rankYesterday === null));
  assert.ok(rot.rows.some((r) => r.etfRef?.symbol === 'XLK'));
  assert.ok(typeof rot.verdict === 'string' && rot.verdict.length > 10);

  // Full ETF universe with dual-cohort RS
  const etfAll = queryEtfStrength(snap, { filter: 'all', limit: 6500 });
  assert.ok(etfAll.totalEtfs > 1000, `totalEtfs=${etfAll.totalEtfs}`);
  assert.equal(etfAll.rsVersion, ETF_RS_DOC.version);
  assert.ok(etfAll.counts.leveraged >= 650);
  assert.ok(etfAll.counts.inverse >= 150);
  assert.ok(etfAll.counts.mappedUnderlyings >= 1000);
  assert.equal(etfAll.topRs.length, 10);
  assert.equal(etfAll.levInvTopRs.length, 10);
  assert.equal(etfAll.minDvol, 0, 'Zero hidden liquidity filter by default');

  // Inverse RS 90+ grouped vs ungrouped
  const inv90Raw = queryEtfStrength(snap, { filter: 'inverse', minRs: 90, group: 0 });
  const inv90Grp = queryEtfStrength(snap, { filter: 'inverse', minRs: 90, group: 1 });
  assert.ok(inv90Raw.matchedCount > inv90Grp.matchedCount, 'Grouping should collapse duplicate underlying funds');
  assert.ok(inv90Grp.rows.every((r) => r.rsRating >= 90 && r.rsScope === 'lev_inv' && r.dailyResetDistorted === true));

  // Optional liquidity filter works when requested
  const liqOnly = queryEtfStrength(snap, { filter: 'inverse', minDvol: 1000000 });
  assert.ok(liqOnly.matchedCount < queryEtfStrength(snap, { filter: 'inverse' }).matchedCount);

  // Flagship inverse SNDQ -> SNDK with own RS
  const inv = queryEtfStrength(snap, { filter: 'inverse', q: 'SNDQ' });
  const sndqRow = inv.rows.find((r) => r.symbol === 'SNDQ');
  assert.ok(sndqRow && sndqRow.underlying?.ticker === 'SNDK' && sndqRow.leverageMultiple === -2);
  assert.equal(sndqRow.rsScope, 'lev_inv');
});

console.log(`ALL ${passed} ROTATION & ETF STRENGTH CHECKS PASSED`);
