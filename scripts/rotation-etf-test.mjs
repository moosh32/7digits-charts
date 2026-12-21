// rotation-etf-test.mjs — Unit tests for Ticket 10 Sector Rotation (RRG-style) & ETF Strength tab.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyEtf,
  mapEtfUnderlying,
  parseLeverageMultiple,
} from '../worker/lib/etf-classifier.mjs';
import {
  shiftPerfBack,
  computeRankMap,
  classifyRotationQuadrant,
  computeRrgPoint,
  buildSectorRotation,
  queryEtfStrength,
} from '../worker/lib/rotation-engine.mjs';
import { sortRotationRows, computeRrgScatterLayout } from '../public/js/rotation-views.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('Sector Rotation & ETF Strength Unit Tests:');

check('shiftPerfBack reverses cumulative trailing return exactly', () => {
  // Up 10% over 5D, up 10% today -> prior 4D return should be 0%
  assert.ok(Math.abs(shiftPerfBack(10, 10) - 0) < 1e-6);
  // Up 21% total, up 10% today -> prior return was 10%
  assert.ok(Math.abs(shiftPerfBack(21, 10) - 10) < 1e-6);
  assert.equal(shiftPerfBack(null, 5), null);
  assert.equal(shiftPerfBack(10, -99.5), null); // extreme denom guard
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

check('classifyEtf catches leveraged/inverse and avoids bond-maturity false positives', () => {
  assert.equal(classifyEtf('SQQQ', 'ProShares UltraPro Short QQQ').inverse, true);
  assert.equal(classifyEtf('SQQQ', 'ProShares UltraPro Short QQQ').leveraged, true);
  assert.equal(classifyEtf('SQQQ', 'ProShares UltraPro Short QQQ').leverageMultiple, -3);

  assert.equal(classifyEtf('TQQQ', 'ProShares UltraPro QQQ').leveraged, true);
  assert.equal(classifyEtf('TQQQ', 'ProShares UltraPro QQQ').inverse, false);
  assert.equal(classifyEtf('TQQQ', 'ProShares UltraPro QQQ').leverageMultiple, 3);

  assert.equal(classifyEtf('PSQ', 'ProShares Short QQQ').inverse, true);
  assert.equal(classifyEtf('PSQ', 'ProShares Short QQQ').leveraged, false);
  assert.equal(classifyEtf('SVXY', 'ProShares Short VIX Short Term Futures ETF').inverse, true);
  assert.equal(classifyEtf('UVXY', 'ProShares Ultra VIX Short Term Futures ETF').leveraged, true);
  assert.equal(classifyEtf('UVXY', 'ProShares Ultra VIX Short Term Futures ETF').inverse, false);
  const sbit = classifyEtf('SBIT', 'ProShares UltraShort Bitcoin ETF');
  assert.equal(sbit.inverse, true, 'SBIT UltraShort must be inverse');
  assert.equal(sbit.leveraged, true, 'SBIT UltraShort must be leveraged');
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

check('mapEtfUnderlying maps curated + name-extracted + alias tickers only when present in snapshot', () => {
  const mockSnap = {
    feats: { SNDK: { s: 'SNDK' }, IREN: { s: 'IREN' }, NVDA: { s: 'NVDA' }, TSLA: { s: 'TSLA' } },
    etfFeats: { QQQ: { s: 'QQQ' }, SOXX: { s: 'SOXX' } },
  };
  assert.equal(mapEtfUnderlying('SNDQ', 'Tradr 2X Short SNDK Daily ETF', mockSnap)?.ticker, 'SNDK');
  assert.equal(mapEtfUnderlying('IREZ', 'Tradr 2X Short IREN Daily ETF', mockSnap)?.ticker, 'IREN');
  assert.equal(mapEtfUnderlying('NVDQ', 'T-Rex 2X Inverse NVIDIA Daily Target ETF', mockSnap)?.ticker, 'NVDA');
  assert.equal(mapEtfUnderlying('SQQQ', 'ProShares UltraPro Short QQQ', mockSnap)?.ticker, 'QQQ');
  assert.equal(mapEtfUnderlying('SOXS', 'Direxion Daily Semiconductor Bear 3X ETF', mockSnap)?.ticker, 'SOXX');
  assert.equal(mapEtfUnderlying('ZZZX', 'Tradr 2X Short FOOO Daily ETF', mockSnap), null); // not in snapshot -> honest null
});

check('sortRotationRows sorts asc/desc cleanly with nulls last', () => {
  const rows = [
    { name: 'Energy', rsRating: 52, rankChange1d: 3 },
    { name: 'Finance', rsRating: 49, rankChange1d: null },
    { name: 'Utilities', rsRating: 56, rankChange1d: -1 },
  ];
  assert.deepEqual(sortRotationRows(rows, 'rsRating', 'desc').map((r) => r.name), ['Utilities', 'Energy', 'Finance']);
  assert.deepEqual(sortRotationRows(rows, 'rankChange1d', 'desc').map((r) => r.name), ['Energy', 'Utilities', 'Finance']);
  assert.deepEqual(sortRotationRows(rows, 'name', 'asc').map((r) => r.name), ['Energy', 'Finance', 'Utilities']);
});

check('computeRrgScatterLayout centers axes at (100,100)', () => {
  const L = computeRrgScatterLayout([{ rsRatio: 105, rsMomentum: 104 }, { rsRatio: 95, rsMomentum: 96 }]);
  assert.equal(L.xOf(100), +L.cx.toFixed(1));
  assert.equal(L.yOf(100), +L.cy.toFixed(1));
  assert.ok(L.xOf(105) > L.cx && L.yOf(104) < L.cy);
});

check('Live snapshot integration: Sector Rotation & full 6,040 ETF Strength', () => {
  const snapPath = path.join(ROOT, 'data', 'scan-snapshot.json');
  if (!fs.existsSync(snapPath)) return;
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

  const rot = buildSectorRotation(snap, { benchmark: 'sector_avg' });
  assert.ok(rot.rows.length >= 10);
  assert.equal(rot.rsVersion, 'rs-v1-20-40-20-20');
  assert.equal(rot.priorMethod, 'est_shifted_returns');
  assert.equal(rot.quadrantCounts.Leading + rot.quadrantCounts.Improving + rot.quadrantCounts.Weakening + rot.quadrantCounts.Lagging, rot.rows.length);

  const etfAll = queryEtfStrength(snap, { filter: 'all', limit: 6500 });
  assert.equal(etfAll.totalEtfs, 6040);
  assert.ok(etfAll.counts.leveraged >= 700);
  assert.ok(etfAll.counts.inverse >= 150);
  assert.ok(etfAll.counts.mappedUnderlyings >= 1000);
  assert.equal(etfAll.topRs.length, 10);
  assert.equal(etfAll.biggestGainers.length, 10);

  const inv = queryEtfStrength(snap, { filter: 'inverse', q: 'SNDQ' });
  assert.ok(inv.rows.some((r) => r.symbol === 'SNDQ' && r.underlying?.ticker === 'SNDK'));
});

console.log(`ALL ${passed} ROTATION & ETF STRENGTH CHECKS PASSED`);
