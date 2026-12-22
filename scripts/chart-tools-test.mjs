// chart-tools-test.mjs — pure helpers for owner chart tools.
import assert from 'node:assert';
import fs from 'node:fs';
import { alertTypeFor, fitPriceScale, buildCompareSeries, buildComparePine, journalMarks, earningsMarks, newsMarks } from '../public/js/chart-tools.js';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('PASS', name); };

ok('alert type by side of last price', () => {
  assert.equal(alertTypeFor(110, 100), 'price_up');
  assert.equal(alertTypeFor(90, 100), 'price_down');
});
ok('price scale fit + drag math', () => {
  const s = fitPriceScale([{ y: 100, price: 110 }, { y: 300, price: 90 }]);
  assert.ok(Math.abs(s.priceAtY(200) - 100) < 1e-9);
  assert.ok(Math.abs(s.yAtPrice(100) - 200) < 1e-9);
  assert.equal(fitPriceScale([{ y: 1, price: 1 }]), null);
});
const base = [0, 1, 2].map((i) => ({ time: Date.UTC(2026, 0, 5 + i), close: 100 + i * 10 }));
const cmp = [0, 1, 2].map((i) => ({ time: Date.UTC(2026, 0, 5 + i), close: 50 + i * 5 }));
ok('compare anchored series', () => {
  const s = buildCompareSeries(base, cmp);
  assert.equal(s.length, 3);
  assert.ok(Math.abs(s[0].value - 100) < 1e-9);
  assert.ok(Math.abs(s[2].value - 120) < 1e-9);
  assert.ok(Math.abs(s[2].pct - 20) < 1e-9);
});
ok('compare pine generated', () => {
  const pine = buildComparePine('SPY', buildCompareSeries(base, cmp), base);
  assert.match(pine, /Compare SPY/); assert.match(pine, /overlay=true/);
});
ok('journal/earnings/news marks', () => {
  assert.equal(journalMarks([{ id: 1, symbol: 'NVDA', date: '2026-01-05', side: 'buy', price: 100, qty: 10 }], 'NVDA')[0].glyph.letter, 'B');
  assert.equal(earningsMarks({ bySymbol: { NVDA: { date: '2026-02-01', time: 'AMC' } } }, 'NVDA')[0].glyph.letter, 'E');
  assert.equal(newsMarks([{ title: 'x', time: 123 }], 'NVDA')[0].glyph.letter, 'N');
  assert.deepEqual(newsMarks([], 'NVDA'), []);
});
ok('wiring present: plus, replay, ext, drawings-per-symbol', () => {
  const tools = fs.readFileSync(new URL('../public/js/chart-tools.js', import.meta.url), 'utf8');
  const chart = fs.readFileSync(new URL('../public/js/chart.js', import.meta.url), 'utf8');
  const market = fs.readFileSync(new URL('../worker/lib/market.mjs', import.meta.url), 'utf8');
  assert.match(tools, /ct-plus/); assert.match(tools, /replay\.start/); assert.match(tools, /dragAlert/);
  assert.match(chart, /loadDrawingsForSymbol/); assert.match(chart, /saveDrawingsForSymbol/);
  assert.match(market, /includePrePost=true/); assert.match(market, /getNews/);
});
console.log(`\nChart tools tests: ${n}/${n} passed`);
