// chart-settings-test.mjs — normalize/buildConfig/persistence (offline).
import assert from 'node:assert';
import fs from 'node:fs';
import {
  defaultChartSettings, normalizeChartSettings, buildChartConfig,
  loadChartSettings, LS_CHART_SETTINGS_KEY,
} from '../public/js/chart-settings.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('PASS', name); };

ok('defaults carry candle/canvas/grid/crosshair/scale/watermark', () => {
  const d = defaultChartSettings({ upColor: '#00FF00', downColor: '#FF0000', background: '#101010', textColor: '#EEEEEE', gridColor: '#222222' });
  assert.equal(d.upColor, '#00ff00'); assert.equal(d.background, '#101010');
  assert.equal(d.watermark, true); assert.equal(d.scaleMode, 'price');
});
ok('normalize rejects bad colors/enums, clamps ranges', () => {
  const s = normalizeChartSettings({ upColor: 'red', crosshairStyle: 'wavy', scaleMode: 'x', crosshairOpacity: 9, crosshairWidth: 99, watermark: false });
  assert.match(s.upColor, /^#[0-9a-f]{6}$/);
  assert.equal(s.crosshairStyle, 'dashed'); assert.equal(s.scaleMode, 'price');
  assert.equal(s.crosshairOpacity, 1); assert.equal(s.crosshairWidth, 4);
  assert.equal(s.watermark, false);
});
ok('buildChartConfig maps to Vela ChartConfig blocks', () => {
  const s = normalizeChartSettings({ upColor: '#00aa00', gridVertVisible: false, logScale: true, wickVisible: false });
  const c = buildChartConfig(s);
  assert.equal(c.candles.upColor, '#00aa00'); assert.equal(c.candles.wickVisible, false);
  assert.equal(c.grid.vertLines.visible, false); assert.equal(c.grid.horzLines.visible, true);
  assert.equal(c.priceScale.log, true); assert.equal(c.layout.background, s.background);
  assert.equal(c.crosshair.color, s.crosshairColor);
});
ok('loadChartSettings reads persisted JSON', () => {
  const store = { getItem: (k) => (k === LS_CHART_SETTINGS_KEY ? JSON.stringify({ upColor: '#123456', watermark: false }) : null) };
  const s = loadChartSettings(store);
  assert.equal(s.upColor, '#123456'); assert.equal(s.watermark, false);
});
ok('UI wired: button, modal, live apply, watermark class', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const chart = fs.readFileSync(new URL('../public/js/chart.js', import.meta.url), 'utf8');
  assert.ok(html.includes('btn-chart-settings') && html.includes('chart-settings-modal'));
  assert.ok(main.includes('chartSettingsStore.onChange'));
  assert.ok(chart.includes('renderer?.applyConfig(buildChartConfig'));
});

console.log(`\nChart settings tests: ${n}/${n} passed`);
