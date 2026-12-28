// live-surface-test.mjs — live metric derivation + alert crossing + zoom verify.
import assert from 'node:assert';
import { deriveLiveMetrics, alertCrossed, rescalePctToLive, liveReturnPct, spreadOf } from '../public/js/live-surface.js';
import { rangeMatches, visibleRangeForBars } from '../public/js/chart-view.js';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const near = (a, b, e = 0.01) => Math.abs(a - b) <= e;

// TSLA example: prev close 393.52, live 384.27, open 389.03
const m = deriveLiveMetrics(
  { price: 384.27, change: -9.25, volume: 20_000_000, bid: 384.25, ask: 384.29, dayOpen: 389.03, dayHigh: 391.25, dayLow: 379.78, prevClose: 393.52 },
  { price: 392.14, avgVolume20: 25_000_000, atrPct: 3.5, adrPct: 3.0, marketCap: 1.5e12, perf5: 2.0, distHigh52Pct: -20 },
);
ok(near(m.changePct, -2.35), 'chg vs prev close');
ok(near(m.fromOpen, -1.22), 'from open');
ok(near(m.gapPct, -1.14), 'gap');
ok(near(m.relVol, 0.8), 'rvol dayVol/avg20');
ok(m.dollarVol === 384.27 * 20_000_000, 'dollar vol live');
ok(near(m.spread, 0.04), 'spread');
ok(near(m.atr, 3.5 * 392.14 / 384.27), 'atr% rescaled to live price');
ok(near(m.mcap, 1.5e12 / 392.14 * 384.27, 1e6), 'mcap live');
ok(m.perf5 < 2.0 && m.dist52w < -20, 'perf5/dist52w move with live price');

// Honesty: missing inputs -> null, never invented
const bare = deriveLiveMetrics({ price: 100 }, null);
ok(bare.changePct === null && bare.fromOpen === null && bare.relVol === null && bare.atr === null, 'nulls without inputs');
ok(deriveLiveMetrics({ price: NaN, change: 1 }, {}).price === null, 'NaN price rejected');
ok(spreadOf(10, 9) === null && spreadOf(null, 9) === null, 'bad spread null');
ok(rescalePctToLive(3, 0, 100) === null && liveReturnPct(2, 100, 0) === null, 'zero bases null');
// changePct from Summary prevClose when Trade change missing
ok(near(deriveLiveMetrics({ price: 110, prevClose: 100 }, null).changePct, 10), 'chg from prevClose fallback');

// Alert crossing: only real crosses, never first tick
const up = { status: 'active', type: 'price_up', value: 100 };
ok(alertCrossed(up, 99, 100) && !alertCrossed(up, 101, 102) && !alertCrossed(up, null, 102), 'price_up cross');
ok(alertCrossed({ status: 'active', type: 'price_down', value: 100 }, 101, 99), 'price_down cross');
ok(!alertCrossed({ status: 'triggered', type: 'price_up', value: 100 }, 99, 101), 'inactive no fire');

// Zoom verification math
const bars = Array.from({ length: 300 }, (_, i) => ({ time: i * 60000 }));
const want = visibleRangeForBars(bars, '1');
ok(rangeMatches({ ...want }, want, 60000), 'exact range matches');
ok(rangeMatches({ from: want.from, to: bars[299].time }, want, 60000), 'clamped-to-last-bar matches');
ok(!rangeMatches({ from: bars[100].time, to: bars[299].time }, want, 60000), '~200-bar default does not match 80-bar want');
ok(!rangeMatches(null, want, 60000), 'null actual no match');

console.log(`live-surface: ${n} assertions passed`);
