// ticket20-test.mjs — Owner UI: type-anywhere, right-panel sorts/tabs,
// QNT industry regression, industry ranking, simple screener model.
import assert from 'node:assert';
import fs from 'node:fs';
import { isTypeAnywhereKey, sortRightPanelRows, rankIndustriesStrongWeak, RP_SORTS } from '../public/js/owner-ui.js';
import { RP_TABS, PEER_SORT_IDS } from '../public/js/right-panel.js';
import { fieldCategoriesWithCounts, activeFilterCount, FIELD_DEFS } from '../public/js/screener-model.js';
import { resolveIndustry } from '../worker/lib/industry-overrides.mjs';
import { getIndustryPeers, sortPeersList, buildIndustryRotation, getRotationMembers } from '../worker/lib/heating-engine.mjs';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };

check('type-anywhere opens on plain letters/digits only', () => {
  assert.equal(isTypeAnywhereKey({ key: 'M' }), true);
  assert.equal(isTypeAnywhereKey({ key: '5' }), true);
  assert.equal(isTypeAnywhereKey({ key: 'M', ctrlKey: true }), false);
  assert.equal(isTypeAnywhereKey({ key: 'M' }, { inInput: true }), false);
  assert.equal(isTypeAnywhereKey({ key: 'M' }, { modalOpen: true }), false);
  assert.equal(isTypeAnywhereKey({ key: 'ArrowDown' }), false);
  assert.equal(isTypeAnywhereKey({ key: '/' }), false);
});

check('right panel tabs include screener + industries', () => {
  assert.ok(RP_TABS.includes('screener') && RP_TABS.includes('industries'));
  assert.deepEqual(PEER_SORT_IDS, ['rs', 'chg', 'fromOpen', 'atr', 'adr', 'relVol', 'volume', 'dollarVol', 'mcap', 'perf5', 'dist52w', 'price']);
  assert.ok(RP_SORTS.map((s) => s.id).includes('dollarVol'));
});

check('sortRightPanelRows RS/%/RVol/$Vol/52wH nulls last', () => {
  const rows = [
    { symbol: 'A', rsRating: 50, chg: 5, relVol: 1, dollarVolume: 9e6, offHigh52Pct: -2 },
    { symbol: 'B', rsRating: 90, chg: -1, relVol: 3, dollarVolume: 1e6, offHigh52Pct: -20 },
    { symbol: 'C', rsRating: null, chg: 9, relVol: null, dollarVolume: 5e6, offHigh52Pct: 0 },
  ];
  assert.deepEqual(sortRightPanelRows(rows, 'rs').map((r) => r.symbol), ['B', 'A', 'C']);
  assert.deepEqual(sortRightPanelRows(rows, 'chg').map((r) => r.symbol), ['C', 'A', 'B']);
  assert.deepEqual(sortRightPanelRows(rows, 'relVol').map((r) => r.symbol), ['B', 'A', 'C']);
  assert.deepEqual(sortRightPanelRows(rows, 'dollarVol').map((r) => r.symbol), ['A', 'C', 'B']);
  assert.deepEqual(sortRightPanelRows(rows, 'dist52w').map((r) => r.symbol), ['C', 'A', 'B']);
  assert.deepEqual(sortPeersList(rows, 'dollarVol').map((r) => r.symbol), ['A', 'C', 'B']);
});

check('QNT industry override + peers are quantum, not EDP Services', () => {
  assert.equal(resolveIndustry('QNT', 'EDP Services'), 'Quantum Computing');
  const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
  const r = getIndustryPeers(snap, 'QNT', { sort: 'rs', limit: 50 });
  assert.equal(r.industry, 'Quantum Computing');
  assert.ok(r.peers.length >= 3 && r.peers.every((p) => resolveIndustry(p.symbol, 'x') === 'Quantum Computing'));
  assert.ok(!r.peers.some((p) => ['ADP', 'CACI', 'AGYS'].includes(p.symbol)));
  const members = getRotationMembers(snap, 'industry', 'Quantum Computing', 50);
  assert.ok(members.members.some((m) => m.symbol === 'QNT'));
  const ind = buildIndustryRotation(snap, { minMembers: 3 });
  assert.ok(ind.rows.some((x) => x.name === 'Quantum Computing'));
});

check('industry ranking strong to weak by RS', () => {
  const rows = [{ name: 'Weak', rsRating: 10 }, { name: 'Strong', rsRating: 99 }, { name: 'Mid', rsRating: 50 }];
  assert.deepEqual(rankIndustriesStrongWeak(rows).map((r) => r.name), ['Strong', 'Mid', 'Weak']);
});

check('screener categories cover all fields with counts + search', () => {
  const cats = fieldCategoriesWithCounts();
  const covered = new Set(cats.flatMap((c) => c.fields));
  assert.deepEqual(Object.keys(FIELD_DEFS).filter((k) => !covered.has(k)), []);
  assert.ok(cats.every((c) => c.count === c.fields.length && c.count > 0));
  assert.ok(fieldCategoriesWithCounts('relative').some((c) => c.fields.includes('relVolume')));
  assert.equal(activeFilterCount([{ field: 'price' }], [[{ field: 'changePct' }, { field: 'gapPct' }]]), 3);
  assert.equal(activeFilterCount([], []), 0);
});

check('index has right-panel screener/industries panes + rail buttons', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const s of ['rp-pane-screener', 'rp-pane-industries', 'data-rp-tab="screener"', 'data-rp-tab="industries"', 'value="rs"', 'value="dollarVol"']) {
    assert.ok(html.includes(s), s);
  }
  const scan = fs.readFileSync(new URL('../public/js/scan.js', import.meta.url), 'utf8');
  assert.ok(scan.includes('sc-filter-row') && scan.includes('data-saved-chip') && !scan.includes('id="sc-add-or"'));
});

console.log(`\nTicket 20 tests: ${n}/${n} passed`);
