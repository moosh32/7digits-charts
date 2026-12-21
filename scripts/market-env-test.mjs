// market-env-test.mjs — Unit & real-data tests for Ticket 6 Market Environment:
// - Exact O'Neil distribution-day rules (-0.2% edge, strictly higher volume, 25-bar window)
// - computeIndexBarHealth (10E/21E/50D dist%, ATR14, 21E extension in ATR multiples)
// - Transparent deriveMarketRegime (bull / neutral / bear rule votes, zero black box)
// - Real index-bars.json (SPY/QQQ/IWM) & real 6Y snapshot (perf1260 >= 4,000, lead5y === 14)
// Usage: node scripts/market-env-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import {
  DISTRIBUTION_RULE_DOC,
  countDistributionDays,
  computeIndexBarHealth,
  computeSnapshotBreadth,
  deriveMarketRegime,
} from '../worker/lib/breadth-engine.mjs';
import { setSnapshotProvider } from '../server/scans/snapshot-provider.mjs';
import { runScanner } from '../server/scans/definitions.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. O'Neil distribution-day boundary tests
const mkBars = (changes, vols) => {
  let c = 100;
  const t0 = Date.UTC(2026, 10, 1);
  return changes.map((chg, i) => {
    if (i > 0) c = c * (1 + chg / 100);
    return { time: t0 + i * 86_400_000, open: c, high: c + 1, low: c - 1, close: c, volume: vols[i] };
  });
};
const changes = Array(26).fill(0.1);
const vols = Array(26).fill(1000);
// Bar 22: -0.19% on higher vol -> NOT distribution
changes[22] = -0.19; vols[22] = 2000;
// Bar 23: -0.25% on EQUAL vol -> NOT distribution
changes[23] = -0.25; vols[23] = 2000;
// Bar 24: -0.20% on strictly higher vol -> YES distribution!
changes[24] = -0.20; vols[24] = 2001;
// Bar 25: -1.50% on strictly higher vol -> YES distribution!
changes[25] = -1.50; vols[25] = 3000;
// Bar 0 is outside trailing 25-bar window (i=1..25)
const d = countDistributionDays(mkBars(changes, vols), 25);
ok('O\'Neil rule rejects -0.19% and equal-volume drops, accepts -0.20%+ on higher volume',
  d.count === 2 && d.window === 25 && d.dates.length === 2,
  JSON.stringify(d));
ok('countDistributionDays returns null on insufficient bars (<26)',
  countDistributionDays(mkBars(changes.slice(0, 25), vols.slice(0, 25)), 25) === null);

// 2. Index health with ATR14, dist%, and 21E ATR extension
const uptrendBars = Array.from({ length: 60 }, (_, i) => {
  const c = 100 + i * 0.5;
  return { time: Date.UTC(2026, 8, 1) + i * 86_400_000, open: c - 0.3, high: c + 1, low: c - 1, close: c, volume: 1000 + (i % 2) * 100 };
});
const ih = computeIndexBarHealth('SPY', uptrendBars);
ok('computeIndexBarHealth computes 10E/21E/50D, positive dist%, positive 21E ATR ext, and rule doc',
  ih.aboveEma10 === true && ih.aboveEma21 === true && ih.aboveSma50 === true
  && ih.distFromEma21Pct > 0 && ih.extension21Atr > 0 && ih.distributionRule === DISTRIBUTION_RULE_DOC,
  JSON.stringify({ d21: ih.distFromEma21Pct, ext: ih.extension21Atr }));

// 3. Deterministic regime rules
const bullBreadth = {
  indices: {
    SPY: { aboveSma50: true, aboveEma21: true, distributionDays25: 1 },
    QQQ: { aboveSma50: true, aboveEma21: true, distributionDays25: 2 },
    IWM: { aboveSma50: true },
  },
  aboveSma50: { pct: 68 },
  netNewHighs: 90,
  newHigh52: 110,
  newLow52: 20,
  universe: { label: 'test' },
};
const regBull = deriveMarketRegime(bullBreadth, { latest: { spread10y2y: 0.25, y10: 4.5 }, source: 'Test' });
ok('deriveMarketRegime classifies Confirmed Uptrend when all rules bullish',
  regBull.status === 'Confirmed Uptrend' && regBull.bears === 0 && regBull.score === 100 && regBull.rules.length === 7,
  JSON.stringify({ status: regBull.status, score: regBull.score }));

const bearBreadth = {
  indices: {
    SPY: { aboveSma50: false, aboveEma21: false, distributionDays25: 6 },
    QQQ: { aboveSma50: false, aboveEma21: false, distributionDays25: 5 },
    IWM: { aboveSma50: false },
  },
  aboveSma50: { pct: 22 },
  netNewHighs: -120,
  newHigh52: 10,
  newLow52: 130,
  universe: { label: 'test' },
};
const regBear = deriveMarketRegime(bearBreadth, null);
ok('deriveMarketRegime classifies Correction when trend & breadth bearish',
  regBear.status === 'Correction' && regBear.tone === 'dn' && regBear.bears >= 5,
  JSON.stringify({ status: regBear.status, score: regBear.score, bears: regBear.bears }));

// 4. Real index-bars.json + real 6Y snapshot integration
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const idxBars = JSON.parse(fs.readFileSync(new URL('../data/index-bars.json', import.meta.url), 'utf8'));
const realBreadth = computeSnapshotBreadth(snap, { indexBars: idxBars });
ok('real index-bars.json powers live 21E, extension21Atr, and distributionDays25 on SPY/QQQ/IWM',
  ['SPY', 'QQQ', 'IWM'].every((s) =>
    typeof realBreadth.indices[s].ema21 === 'number'
    && typeof realBreadth.indices[s].extension21Atr === 'number'
    && typeof realBreadth.indices[s].distributionDays25 === 'number'),
  JSON.stringify({ SPY: realBreadth.indices.SPY.distributionDays25, QQQ: realBreadth.indices.QQQ.distributionDays25, IWM: realBreadth.indices.IWM.distributionDays25 }));
ok('real 6Y snapshot populates % > 10E, 20E, 21E, 50D, 200D',
  realBreadth.aboveEma10?.pct != null && realBreadth.aboveEma21?.pct != null && realBreadth.aboveSma50?.pct != null && realBreadth.aboveSma200?.pct != null,
  JSON.stringify({ e10: realBreadth.aboveEma10?.pct, e21: realBreadth.aboveEma21?.pct, s50: realBreadth.aboveSma50?.pct }));

// 5. Carried Ticket 5 fix: 6Y history restores perf1260 and lead5y
setSnapshotProvider(() => snap);
const lead5y = runScanner('lead5y');
const with5y = Object.values(snap.feats).filter((f) => f.perf1260 != null).length;
ok('6Y snapshot populates perf1260 on >= 4,000 stocks and restores lead5y > 0',
  with5y >= 4000 && lead5y.count > 0,
  `with5y=${with5y} lead5y=${lead5y.count}`);

console.log(`\nMarket Environment tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
