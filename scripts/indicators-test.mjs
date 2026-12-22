// indicators-test.mjs — catalog integrity, paste-import normalization,
// industry audit regressions (full-universe counts vs committed snapshot).
import assert from 'node:assert';
import fs from 'node:fs';
import { INDICATOR_CATALOG, INDICATOR_CATEGORIES, searchIndicators, normalizePineImport, pineImportName } from '../public/js/indicators.js';
import { resolveIndustry, INDUSTRY_OVERRIDES } from '../worker/lib/industry-overrides.mjs';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };

check('catalog: unique ids, known categories, Pine source each', () => {
  const ids = INDICATOR_CATALOG.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length >= 20);
  for (const i of INDICATOR_CATALOG) {
    assert.ok(INDICATOR_CATEGORIES.includes(i.category), i.id);
    assert.ok(i.source.startsWith('//@version=6'), i.id);
    assert.ok(i.source.includes(`overlay=${i.overlay}`), i.id);
    assert.ok(/\bplot\s*\(/.test(i.source), i.id);
  }
  // legacy toggle ids preserved
  for (const id of ['ma20', 'ma50', 'ema20', 'volume']) assert.ok(ids.includes(id), id);
});

check('search filters by name/id/category', () => {
  assert.deepEqual(searchIndicators('rsi').map((i) => i.id), ['rsi14']);
  assert.ok(searchIndicators('ema').length >= 4);
  assert.ok(searchIndicators('volume').some((i) => i.id === 'obv'));
  assert.equal(searchIndicators('').length, INDICATOR_CATALOG.length);
  assert.equal(searchIndicators('zzzz').length, 0);
});

check('paste import: adds version + indicator() when missing', () => {
  const code = normalizePineImport('plot(ta.ema(close, 21), "EMA21")', 'My EMA');
  assert.ok(code.startsWith('//@version=6'));
  assert.ok(code.includes('indicator("My EMA", overlay=true)'));
  const full = '//@version=5\nindicator("X", overlay=false)\nplot(ta.rsi(close, 14))';
  assert.equal(normalizePineImport(full, 'Y'), full);
  assert.throws(() => normalizePineImport('   '), /Paste Pine/);
  assert.throws(() => normalizePineImport('hello world'), /does not look like/);
  assert.equal(pineImportName(full, ''), 'X');
  assert.equal(pineImportName(full, 'Custom'), 'Custom');
  assert.equal(pineImportName('plot(close)', ''), 'My Indicator');
});

check('industry audit: curated groups resolve, SPAC name rule, no false quantum', () => {
  assert.equal(resolveIndustry('MARA', 'Finance: Consumer Services'), 'Crypto & Bitcoin Mining');
  assert.equal(resolveIndustry('ASTS', 'Telecommunications Equipment'), 'Space');
  assert.equal(resolveIndustry('SMR', 'Metal Fabrications'), 'Nuclear & Uranium');
  assert.equal(resolveIndustry('ACB', 'Medicinal Chemicals and Botanical Products'), 'Cannabis');
  assert.equal(resolveIndustry('ENPH', 'Semiconductors'), 'Solar');
  assert.equal(resolveIndustry('AAC', 'Metal Fabrications', 'Ares Acquisition Corporation III'), 'Blank Checks');
  assert.equal(resolveIndustry('AACO', null, 'Abony Acquisition Corp. I'), 'Blank Checks');
  // QuantumScape / Quantum-Si / Quantum Corp are NOT quantum computing
  assert.notEqual(resolveIndustry('QS', 'Industrial Machinery/Components', 'QuantumScape Corporation'), 'Quantum Computing');
  assert.notEqual(resolveIndustry('QMCO', 'Electronic Components', 'Quantum Corporation'), 'Quantum Computing');
  assert.ok(Object.keys(INDUSTRY_OVERRIDES).length >= 80);
});

check('industry audit vs committed snapshot: counts sane, QNT peers clean', () => {
  const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
  const feats = snap.feats;
  let changed = 0, unclassified = 0;
  const quantum = [];
  for (const [sym, f] of Object.entries(feats)) {
    const now = resolveIndustry(sym, f.industry, f.name);
    if (now !== (f.industry || null)) changed++;
    if (!now) unclassified++;
    if (now === 'Quantum Computing') quantum.push(sym);
  }
  assert.ok(changed >= 150, `changed=${changed}`);
  assert.ok(unclassified < 200, `unclassified=${unclassified}`);
  assert.ok(quantum.includes('QNT') && quantum.length >= 7 && quantum.length <= 15, quantum.join(','));
});

check('picker UI wired in HTML/main/chart', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const id of ['btn-indicators', 'indicators-modal', 'ind-search', 'indp-list', 'ind-my-list', 'ind-import-code', 'ind-import-btn']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  const main = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes('IndicatorsUI') && main.includes('indicatorsUI.wire()'));
  const chart = fs.readFileSync(new URL('../public/js/chart.js', import.meta.url), 'utf8');
  assert.ok(chart.includes('INDICATOR_BY_ID'));
});

console.log(`\nIndicators tests: ${n}/${n} passed`);
