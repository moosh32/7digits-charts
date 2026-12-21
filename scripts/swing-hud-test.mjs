// swing-hud-test.mjs — Unit tests for Swing Overlay HUD calculations & manual plan Pine overlays.
// Usage: node scripts/swing-hud-test.mjs   (no network, no DOM, no secrets)
import { computeSwingHudMetrics, buildPlanOverlayPine } from '../public/js/swing-hud.js';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};
const near = (a, b, eps = 1e-2) => typeof a === 'number' && Math.abs(a - b) <= eps;

// 1. 60 synthetic daily bars with known range & volume:
//    close=100, high=105, low=100 -> ADR% = (105/100 - 1)*100 = 5.00%
//    TR = 5, ATR14 = 5, ATR% = 5.00%
//    Last bar: close=104, high=105, low=100 -> LoD dist = (104-100)/104 * 100 = 3.846%
//    volume = 1,000,000 -> 50d $ vol ≈ $100M, current $ vol = $104M
const t0 = Date.UTC(2026, 8, 1);
const bars = Array.from({ length: 60 }, (_, i) => ({
  time: t0 + i * 86400_000,
  open: 100,
  high: 105,
  low: 100,
  close: i === 59 ? 104 : 100,
  volume: 1_000_000,
}));

const hud = computeSwingHudMetrics(bars, null, { barsSource: 'Yahoo EOD' });
ok('ADR% (20d) computed from bars = 5.00%', hud.adrPct20.status === 'live' && near(hud.adrPct20.value, 5.0), JSON.stringify(hud.adrPct20));
ok('LoD dist % computed from last bar = 3.85%', hud.lodDistPct.status === 'live' && near(hud.lodDistPct.value, (4 / 104) * 100, 1e-2), JSON.stringify(hud.lodDistPct));
ok('ATR% (14) computed from bars', hud.atrPct14.status === 'live' && near(hud.atrPct14.value, (5 / 104) * 100, 1e-2), JSON.stringify(hud.atrPct14));
ok('% gain from 20E positive when close jumps to 104', hud.pctFromMa.status === 'live' && hud.pctFromMa.value > 3 && hud.pctFromMa.value < 4.5, JSON.stringify(hud.pctFromMa));
ok('ATR multiple from 20E positive and < 1', hud.atrMultipleFromMa.status === 'live' && hud.atrMultipleFromMa.value > 0.5 && hud.atrMultipleFromMa.value < 1.0, JSON.stringify(hud.atrMultipleFromMa));
ok('$ Volume (50d avg) computed from 50 bars', hud.avgDollarVolume50.status === 'live' && near(hud.avgDollarVolume50.value, 100_080_000, 1000), JSON.stringify(hud.avgDollarVolume50));
ok('Current $ Volume = $104M', hud.currentDollarVolume.status === 'live' && near(hud.currentDollarVolume.value, 104_000_000, 1), JSON.stringify(hud.currentDollarVolume));
ok('Source and asOf populated on live bars', hud.source === 'Yahoo EOD' && typeof hud.asOf === 'string' && hud.asOf.startsWith('2026-'));

// 2. Short IPO bar history (10 bars) with NO snapshot -> ADR20, ATR14, MA20, $Vol50 MUST be pending with explicit reasons!
const ipoHud = computeSwingHudMetrics(bars.slice(-10), null);
ok('IPO (10 bars): LoD dist & current $Vol still live', ipoHud.lodDistPct.status === 'live' && ipoHud.currentDollarVolume.status === 'live');
ok('IPO (10 bars): ADR20, ATR14, MA20, $Vol50 marked pending (never silently estimated)',
  ipoHud.adrPct20.status === 'pending' &&
  ipoHud.atrPct14.status === 'pending' &&
  ipoHud.pctFromMa.status === 'pending' &&
  ipoHud.atrMultipleFromMa.status === 'pending' &&
  ipoHud.avgDollarVolume50.status === 'pending');
ok('Pending metrics include explicit reason mentioning bar count',
  ipoHud.adrPct20.reason.includes('10 available') && ipoHud.avgDollarVolume50.reason.includes('50+'));

// 3. Snapshot fallback when bars unavailable (all labeled status='snapshot' + source='EOD Snapshot')
const snapHud = computeSwingHudMetrics([], {
  price: 119.22, dayLow: 119.11, adr20: 5.44, atrPct: 6.86, ema20: 138.67,
  avgDollarVolume50: 39_665_839_420, dollarVolume: 36_284_416_248, asOf: '2026-12-16T18:02:45.128Z',
});
ok('Snapshot fallback labels every metric as snapshot with asOf',
  snapHud.adrPct20.status === 'snapshot' && snapHud.adrPct20.source === 'EOD Snapshot' &&
  snapHud.lodDistPct.status === 'snapshot' && snapHud.atrPct14.status === 'snapshot' &&
  snapHud.pctFromMa.status === 'snapshot' && snapHud.atrMultipleFromMa.status === 'snapshot' &&
  snapHud.avgDollarVolume50.status === 'snapshot' && snapHud.currentDollarVolume.status === 'snapshot');
ok('Snapshot % gain from 20E is negative when price < ema20', snapHud.pctFromMa.value < -10 && snapHud.atrMultipleFromMa.value < -2);

// 4. Empty bars & no snapshot -> all pending
const emptyHud = computeSwingHudMetrics([], null);
ok('No bars & no snapshot -> all metrics pending',
  emptyHud.adrPct20.status === 'pending' && emptyHud.lodDistPct.status === 'pending' && emptyHud.currentDollarVolume.status === 'pending');

// 5. Manual plan Pine hline overlay builder
const pine = buildPlanOverlayPine('NVDA', [
  { symbol: 'NVDA', direction: 'long', status: 'watching', entry: 122, stop: 116, targets: [134, 146] },
  { symbol: 'NVDA', direction: 'long', status: 'closed', entry: 100, stop: 90, targets: [120] }, // ignored (closed)
  { symbol: 'TSLA', direction: 'short', status: 'watching', entry: 360, stop: 375, targets: [330] }, // ignored (other sym)
]);
ok('buildPlanOverlayPine emits hlines for active matching symbol only',
  typeof pine === 'string' && pine.includes('hline(122') && pine.includes('hline(116') && pine.includes('hline(134') && !pine.includes('hline(100') && !pine.includes('hline(360'));
ok('buildPlanOverlayPine returns null when no active plans match', buildPlanOverlayPine('AAPL', [{ symbol: 'NVDA', status: 'watching', entry: 100, stop: 95 }]) === null);

console.log(`\nSwing HUD tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
