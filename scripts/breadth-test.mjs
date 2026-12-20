// breadth-test.mjs — Unit tests for the pure breadth engine & index health math.
// Usage: node scripts/breadth-test.mjs   (no network, no secrets)
import fs from 'node:fs';
import {
  computeSnapshotBreadth,
  computeIndexBarHealth,
  countDistributionDays,
  computeBreadthHistoryMetrics,
} from '../worker/lib/breadth-engine.mjs';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};
const near = (a, b, eps = 1e-2) => typeof a === 'number' && Math.abs(a - b) <= eps;

// 1. Known fixture snapshot
const fixture = {
  asOf: '2026-12-18T21:00:00.000Z',
  feats: {
    AAA: { price: 50, chg: 5.5, avgV20: 500_000, sma20: 45, sma50: 40, sma200: 35, dayHigh: 51, dayLow: 48, hi52: 51, lo52: 20 },
    BBB: { price: 20, chg: 4.0, avgV20: 200_000, sma20: 19, sma50: 21, sma200: 15, dayHigh: 20.5, dayLow: 19, hi52: 30, lo52: 10 },
    CCC: { price: 80, chg: -4.2, avgV20: 900_000, sma20: 85, sma50: 82, sma200: 90, dayHigh: 81, dayLow: 78, hi52: 120, lo52: 78 },
    DDD: { price: 30, chg: 0, avgV20: 150_000, sma20: 30, sma50: 29, sma200: 28, dayHigh: 30.5, dayLow: 29.5, hi52: 40, lo52: 20 },
    PENNY: { price: 3.5, chg: 15, avgV20: 1_000_000, sma20: 2, sma50: 2, sma200: 2, dayHigh: 4, dayLow: 3, hi52: 4, lo52: 1 }, // < $5 excluded
    ILLIQ: { price: 25, chg: -9, avgV20: 50_000, sma20: 30, sma50: 30, sma200: 30, dayHigh: 26, dayLow: 24, hi52: 40, lo52: 24 }, // < 100K excluded
  },
  etfFeats: {
    SPY: { name: 'SPDR S&P 500', price: 600, chg: 0.8, ema10: 595, sma50: 590, sma200: 550, vol: 50_000_000 },
    QQQ: { name: 'Invesco QQQ', price: 500, chg: -0.5, ema10: 505, sma50: 495, sma200: 470, vol: 40_000_000 },
    IWM: { name: 'iShares Russell 2000', price: 220, chg: 1.2, ema10: 218, sma50: 225, sma200: 210, vol: 20_000_000 },
  },
};

const b = computeSnapshotBreadth(fixture);
ok('universe filters $5+ and 100K+ shares/day', b.universe.eligibleCount === 4 && b.universe.totalStocks === 6);
ok('up4 / down4 counts & ratio', b.up4 === 2 && b.down4 === 1 && near(b.upDown4Ratio, 2.0));
ok('advancers / decliners / unchanged', b.advancers === 2 && b.decliners === 1 && b.unchanged === 1 && near(b.advDecRatio, 2.0));
ok('% above SMA20 / 50 / 200', near(b.aboveSma20.pct, 50.0) && near(b.aboveSma50.pct, 50.0) && near(b.aboveSma200.pct, 75.0));
ok('new 52w highs vs lows', b.newHigh52 === 1 && b.newLow52 === 1 && b.netNewHighs === 0);
ok('SPY index state vs 10E/50 from snapshot (21E pending)', b.indices.SPY.aboveEma10 === true && b.indices.SPY.aboveSma50 === true && b.indices.SPY.aboveEma21 === null && b.indices.SPY.distributionDays25 === null);
ok('QQQ below 10E, above 50', b.indices.QQQ.aboveEma10 === false && b.indices.QQQ.aboveSma50 === true);
ok('IWM above 10E, below 50', b.indices.IWM.aboveEma10 === true && b.indices.IWM.aboveSma50 === false);
ok('distribution reason explicitly named when bars unavailable', typeof b.indices.SPY.distributionReason === 'string' && b.indices.SPY.distributionReason.length > 0);
ok('missing macro proxies marked unavailable, never fabricated', b.macroProxies.find((x) => x.symbol === 'GLD').available === false && b.macroProxies.find((x) => x.symbol === 'GLD').price === null);

// 2. Distribution days & 10E/21E/50D from synthetic bars
// 60 daily bars: steady uptrend at 100 -> 159, except 3 explicit distribution days inside last 25 bars
const bars = [];
const t0 = Date.UTC(2026, 8, 1);
for (let i = 0; i < 60; i++) {
  bars.push({
    time: t0 + i * 86400_000,
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i,
    volume: 10_000_000,
  });
}
// Inject 2 qualifying distribution days (down >= 0.2% AND higher volume) and 1 non-qualifying down day (lower volume)
bars[40].close = bars[39].close * 0.995; // -0.5%
bars[40].volume = 15_000_000;            // higher vol -> DIST #1
bars[45].close = bars[44].close * 0.997; // -0.3%
bars[45].volume = 14_000_000;            // higher vol -> DIST #2
bars[50].close = bars[49].close * 0.99;  // -1.0%
bars[50].volume = 8_000_000;             // lower vol -> NOT a dist day
bars[52].close = bars[51].close * 0.999; // -0.1% (< 0.2% drop)
bars[52].volume = 20_000_000;            // higher vol but drop < 0.2% -> NOT a dist day

const dist = countDistributionDays(bars, 25);
ok('countDistributionDays finds exact 2 qualifying sessions', dist && dist.count === 2, JSON.stringify(dist));
ok('countDistributionDays returns null on <26 bars', countDistributionDays(bars.slice(0, 20), 25) === null);

const idxHealth = computeIndexBarHealth('SPY', bars);
ok('computeIndexBarHealth computes 10E, 21E, 50D and distDays',
  idxHealth.aboveEma10 === true && idxHealth.aboveEma21 === true && idxHealth.aboveSma50 === true && idxHealth.distributionDays25 === 2,
  JSON.stringify(idxHealth));

// 3. Breadth history 5D / 10D ratio & cumulative line
const histRecs = Array.from({ length: 10 }, (_, i) => ({
  d: `2026-12-${String(1 + i).padStart(2, '0')}`,
  exchange: 'nasdaq',
  adv: 2000,
  dec: 1000,
  net: 1000,
}));
const hm = computeBreadthHistoryMetrics(histRecs);
ok('breadth history 5D & 10D ratios = 2.00', near(hm.ratio5d, 2.0) && near(hm.ratio10d, 2.0) && hm.cumulativeLine[9].cum === 10_000);
ok('breadth history empty -> null ratios', computeBreadthHistoryMetrics([]).ratio5d === null);

// 4. Real committed Dec 16 snapshot sanity check
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const realB = computeSnapshotBreadth(snap);
ok('real Dec 16 snapshot produces liquid universe > 2,000 stocks', realB.universe.eligibleCount > 2000, `eligible=${realB.universe.eligibleCount}`);
ok('real Dec 16 snapshot has all 9 macro proxies available', realB.macroProxies.every((p) => p.available && p.price > 0));
ok('real Dec 16 snapshot has SPY/QQQ/IWM 10E and 50 state', ['SPY', 'QQQ', 'IWM'].every((s) => typeof realB.indices[s].aboveEma10 === 'boolean' && typeof realB.indices[s].aboveSma50 === 'boolean'));

console.log(`\nBreadth tests: ${passed} passed, ${fails} failed`);
console.log('Dec 16 breadth summary:', {
  universe: realB.universe.label,
  up4: realB.up4, down4: realB.down4,
  adv: realB.advancers, dec: realB.decliners,
  above20: realB.aboveSma20.pct, above50: realB.aboveSma50.pct, above200: realB.aboveSma200.pct,
  nh52: realB.newHigh52, nl52: realB.newLow52,
});
process.exit(fails ? 1 : 0);
