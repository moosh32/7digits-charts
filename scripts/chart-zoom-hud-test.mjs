// chart-zoom-hud-test.mjs — default visible range, HUD settings/params, live change %.
import { defaultVisibleBars, visibleRangeForBars, shiftRangeByBar, barIntervalMs, isScrolledAway, rangeMatches, classifyViewportChange, shouldKeepEnforcing } from '../public/js/chart-view.js';
import { computeSwingHudMetrics, normalizeHudSettings, DEFAULT_HUD_SETTINGS } from '../public/js/swing-hud.js';
import { liveChangePct } from '../public/js/metrics.js';

let fails = 0, passed = 0;
const ok = (name, cond, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { fails++; console.log('FAIL', name, detail); } };
const near = (a, b, eps = 1e-2) => typeof a === 'number' && Math.abs(a - b) <= eps;

// Visible-range math
ok('defaults: intraday 80, D 120, W 104, M 60',
  defaultVisibleBars('1') === 80 && defaultVisibleBars('15') === 80 && defaultVisibleBars('60') === 80
  && defaultVisibleBars('D') === 120 && defaultVisibleBars('W') === 104 && defaultVisibleBars('M') === 60);
const m1 = Array.from({ length: 300 }, (_, i) => ({ time: 1_700_000_000_000 + i * 60_000 }));
const r1 = visibleRangeForBars(m1, '1');
ok('1m range frames last 80 bars + 6-bar right margin',
  r1.from === m1[220].time && r1.to === m1[299].time + 6 * 60_000, JSON.stringify(r1));
const dBars = Array.from({ length: 400 }, (_, i) => ({ time: Date.UTC(2025, 0, 1) + i * 86400_000 }));
const rD = visibleRangeForBars(dBars, 'D');
ok('D range frames last 120 bars', rD.from === dBars[280].time && rD.to > dBars[399].time);
const few = visibleRangeForBars(m1.slice(0, 10), '1');
ok('fewer bars than default frames all', few.from === m1[0].time);
ok('empty bars -> null', visibleRangeForBars([], '1') === null && visibleRangeForBars(null, 'D') === null);
ok('interval: 5m and daily median', barIntervalMs(m1, '5') === 300_000 && barIntervalMs(dBars, 'D') === 86400_000);
const shifted = shiftRangeByBar(r1, 60_000);
ok('shift preserves zoom span', shifted.to - shifted.from === r1.to - r1.from && shifted.from === r1.from + 60_000);
ok('scrolled-away detection', isScrolledAway({ from: 0, to: 100 }, 200) === true
  && isScrolledAway({ from: 0, to: 200 }, 200) === false && isScrolledAway(null, 200) === false);

// HUD settings normalize
const def = normalizeHudSettings(null);
ok('settings defaults EMA20 ATR14 rows on, not collapsed',
  def.emaPeriod === 20 && def.atrPeriod === 14 && def.collapsed === false && def.pos === null
  && Object.values(def.rows).every(Boolean));
const custom = normalizeHudSettings({ emaPeriod: 10, atrPeriod: 7, collapsed: true, pos: { x: 40, y: 12 }, rows: { lod: false, bogus: false } });
ok('settings custom kept, unknown row ignored',
  custom.emaPeriod === 10 && custom.atrPeriod === 7 && custom.collapsed && custom.pos.x === 40 && custom.rows.lod === false && custom.rows.adr === true);
ok('settings clamp garbage', normalizeHudSettings({ emaPeriod: 9999, atrPeriod: 'x', pos: { x: -5, y: 3 } }).emaPeriod === 200
  && normalizeHudSettings({ atrPeriod: 'x' }).atrPeriod === 14);

// HUD params actually change metrics
const t0 = Date.UTC(2026, 8, 1);
const bars = Array.from({ length: 80 }, (_, i) => ({
  time: t0 + i * 86400_000, open: 100 + i, high: 105 + i, low: 100 + i, close: 102 + i, volume: 1_000_000,
}));
const hud20 = computeSwingHudMetrics(bars, null, { maPeriod: 20, atrPeriod: 14 });
const hud10 = computeSwingHudMetrics(bars, null, { maPeriod: 10, atrPeriod: 7, adrPeriod: 10, volPeriod: 20 });
ok('periods echoed + labels follow params',
  hud10.maLabel === '10E' && hud10.periods.atr === 7 && hud10.periods.adr === 10 && hud10.periods.vol === 20);
ok('EMA10 % from MA differs from EMA20', !near(hud10.pctFromMa.value, hud20.pctFromMa.value, 1e-6),
  `${hud10.pctFromMa.value} vs ${hud20.pctFromMa.value}`);
ok('custom periods compute live (not pending)',
  hud10.atrPct14.status === 'live' && hud10.adrPct20.status === 'live' && hud10.avgDollarVolume50.status === 'live');
// Snapshot fallback must not serve EMA20 numbers under an EMA10 label
const snapHud = computeSwingHudMetrics([], { price: 110, ema20: 100, atrPct: 5, adr20: 4, avgDollarVolume50: 1e8 }, { maPeriod: 10, atrPeriod: 7 });
ok('snapshot fallback rejected for non-default periods',
  snapHud.pctFromMa.status === 'pending' && snapHud.atrPct14.status === 'pending');
// Live price moves LoD / % from MA
const liveHud = computeSwingHudMetrics(bars, null, { livePrice: bars[79].close * 1.1 });
ok('livePrice lifts % from MA and LoD dist',
  liveHud.pctFromMa.value > hud20.pctFromMa.value && liveHud.lodDistPct.value > hud20.lodDistPct.value);

// Live change % (owner TSLA example: 384.27, prev close 393.52, change -9.25)
ok('TSLA live changePct = -2.35%', near(liveChangePct(384.27, -9.25), -2.35, 0.005), String(liveChangePct(384.27, -9.25)));
ok('positive change', near(liveChangePct(110, 10), 10));
ok('zero change = 0%', liveChangePct(100, 0) === 0);
ok('guards: NaN/null/zero-base -> null',
  liveChangePct(NaN, 1) === null && liveChangePct(100, null) === null
  && liveChangePct(100, 100) === null && liveChangePct(0, -1) === null && liveChangePct(100, undefined) === null);


// Regression (live 2026-12-28): zoom verified once, then Vela loadMarket
// fitContent (200 bars, no viewport event) / layout resize reframed to ~200.
// Enforcement must survive the first match; only real user takeover stops it.
const want80 = visibleRangeForBars(m1, '1');
const fit200 = { from: m1[100].time, to: m1[299].time };
ok('regression: first match does not stop enforcement',
  shouldKeepEnforcing({ attemptsLeft: 19, stableMatches: 1, userAway: false }) === true
  && shouldKeepEnforcing({ attemptsLeft: 16, stableMatches: 4, userAway: false }) === false);
ok('regression: user takeover stops enforcement',
  shouldKeepEnforcing({ attemptsLeft: 19, stableMatches: 0, userAway: true }) === false);
ok('regression: programmatic echo is not user takeover',
  classifyViewportChange({ programmatic: true, actual: fit200, wanted: want80, intervalMs: 60000 }) === 'programmatic');
ok('regression: non-programmatic 200-bar range is user/drift, not default',
  classifyViewportChange({ programmatic: false, actual: fit200, wanted: want80, intervalMs: 60000 }) === 'user'
  && !rangeMatches(fit200, want80, 60000));
ok('regression: clamped default range classifies as matches-default',
  classifyViewportChange({ programmatic: false, actual: { from: want80.from, to: m1[299].time }, wanted: want80, intervalMs: 60000 }) === 'matches-default');

console.log(`\nChart zoom/HUD tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
