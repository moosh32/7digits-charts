// list-sort-test.mjs — shared sort chooser catalog/logic + server row metrics
// + draggable panel clamps. Offline.
import assert from 'node:assert';
import fs from 'node:fs';
import { LIST_SORTS, LIST_SORT_IDS, sortListRows, nextListSort, formatListMetric, listSortValue, sortChooserHTML, clampWidth } from '../public/js/list-sort.js';
import { clampDockWidth, FD_MIN_W, FD_MAX_W, FD_DEFAULT_W } from '../public/js/workspace-panels.js';
import { watchlistStats } from '../worker/lib/custom-scan.mjs';
import { getIndustryPeers, getRotationMembers, sortPeersList } from '../worker/lib/heating-engine.mjs';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };

check('catalog covers owner metrics', () => {
  for (const id of ['rs', 'chg', 'fromOpen', 'atr', 'adr', 'relVol', 'volume', 'mcap']) {
    assert.ok(LIST_SORT_IDS.includes(id), id);
  }
  assert.equal(new Set(LIST_SORT_IDS).size, LIST_SORTS.length);
});

check('sort high->low, flip asc, nulls last both ways, aliases', () => {
  const rows = [
    { symbol: 'A', rsRating: 50, chgFromOpenPct: 1, marketCap: 2e9, atrPct: 3 },
    { symbol: 'B', rsRating: 90, chgFromOpenPct: -2, mcap: 9e9, atrPct: 1 },
    { symbol: 'C', rsRating: null, chgFromOpenPct: null, marketCap: null, atrPct: 5 },
  ];
  assert.deepEqual(sortListRows(rows, 'fromOpen').map((r) => r.symbol), ['A', 'B', 'C']);
  assert.deepEqual(sortListRows(rows, 'fromOpen', 'asc').map((r) => r.symbol), ['B', 'A', 'C']);
  assert.deepEqual(sortListRows(rows, 'mcap').map((r) => r.symbol), ['B', 'A', 'C']);
  assert.deepEqual(sortListRows(rows, 'atr').map((r) => r.symbol), ['C', 'A', 'B']);
  assert.deepEqual(nextListSort('rs', 'desc', 'rs'), { sort: 'rs', dir: 'asc' });
  assert.deepEqual(nextListSort('rs', 'asc', 'mcap'), { sort: 'mcap', dir: 'desc' });
  assert.equal(listSortValue({ changePct: 2 }, 'chg'), 2);
  assert.equal(formatListMetric('mcap', 2.5e9), '$2.50B');
  assert.equal(formatListMetric('fromOpen', -1.234), '-1.23%');
  assert.equal(formatListMetric('volume', null), '—');
});

check('chooser HTML: top button + menu options, active marked', () => {
  const html = sortChooserHTML({ sort: 'mcap', dir: 'desc', open: true });
  assert.ok(html.includes('data-ls-toggle') && html.includes('Market Cap'));
  for (const id of LIST_SORT_IDS) assert.ok(html.includes(`data-ls-sort="${id}"`), id);
});

check('draggable panel clamps (dock + generic)', () => {
  assert.equal(clampDockWidth(10), FD_MIN_W);
  assert.equal(clampDockWidth(9999), FD_MAX_W);
  assert.equal(clampDockWidth(NaN), FD_DEFAULT_W);
  assert.equal(clampWidth(300, 240, 640, 280), 300);
});

check('server rows carry every chooser metric (snapshot)', () => {
  const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
  const st = watchlistStats(snap, ['KNTK']).KNTK;
  for (const k of ['rsRating', 'changePct', 'chgFromOpenPct', 'atrPct', 'adrPct', 'relVol', 'volume', 'marketCap', 'dollarVolume', 'perf5']) {
    assert.ok(k in st, `wlStats.${k}`);
  }
  const f = snap.feats.KNTK;
  assert.ok(Math.abs(st.chgFromOpenPct - (f.price / f.dayOpen - 1) * 100) < 0.02);
  const peers = getIndustryPeers(snap, 'KNTK', { sort: 'mcap', limit: 50 });
  assert.ok(peers.peers.length > 5);
  for (const k of ['chgFromOpenPct', 'atrPct', 'adrPct', 'volume', 'marketCap', 'relVol']) {
    assert.ok(k in peers.peers[0], `peer.${k}`);
  }
  const caps = peers.peers.map((p) => p.marketCap).filter((v) => v != null);
  assert.deepEqual(caps, [...caps].sort((a, b) => b - a), 'peers sorted mcap desc');
  const members = getRotationMembers(snap, 'industry', peers.industry, 300);
  assert.ok('chgFromOpenPct' in members.members[0] && 'marketCap' in members.members[0]);
  assert.deepEqual(sortPeersList(peers.peers, 'fromOpen').map((p) => p.symbol),
    sortListRows(peers.peers, 'fromOpen').map((p) => p.symbol));
});

check('every chart-screen list wires the chooser + drag handles exist', () => {
  const read = (f) => fs.readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8');
  for (const f of ['workspace-panels.js', 'watchlist.js', 'right-panel.js', 'owner-ui.js', 'scan.js']) {
    assert.ok(read(f).includes('sortChooserHTML'), f);
  }
  assert.ok(read('workspace-panels.js').includes('fd-resizer'));
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('rp-width-resizer') && html.includes('wl-sort-chooser'));
});

console.log(`\nList-sort tests: ${n}/${n} passed`);
