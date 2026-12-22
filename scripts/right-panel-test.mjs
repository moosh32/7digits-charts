// right-panel-test.mjs — Unit & integration tests for Ticket 12:
// TradingView-clean right panel, draggable splitter clamping & persistence,
// rail tab toggle state machine, Industry Peers ranking/sorting & live snapshot checks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LS_RP_TAB,
  LS_RP_COLLAPSED,
  LS_RP_DETAILS_H,
  LS_PEERS_SORT,
  DEFAULT_DETAILS_HEIGHT,
  MIN_DETAILS_HEIGHT,
  DEFAULT_PANEL_WIDTH,
  MIN_PANEL_WIDTH,
  MAX_PANEL_WIDTH,
  clampPanelWidth,
  clampDetailsHeight,
  nextRightPanelTab,
  loadRightPanelPrefs,
  saveRightPanelPref,
  nextPeerSort,
  shortPeerSource,
  PEER_SORT_LABELS,
} from '../public/js/right-panel.js';
import { sortPeersList, getIndustryPeers } from '../worker/lib/heating-engine.mjs';
import { watchlistTableLayout } from '../public/js/watchlist.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('Ticket 12 Right Panel & Industry Peers Unit Tests:');

check('clampPanelWidth enforces 240-640px range and 280px default', () => {
  assert.equal(DEFAULT_PANEL_WIDTH, 280);
  assert.equal(clampPanelWidth(120), MIN_PANEL_WIDTH);
  assert.equal(clampPanelWidth(600), 600);
  assert.equal(clampPanelWidth(900), MAX_PANEL_WIDTH);
  assert.equal(clampPanelWidth(332.6), 333);
  assert.equal(clampPanelWidth(NaN), DEFAULT_PANEL_WIDTH);
});

check('clampDetailsHeight enforces min/max bounds and safe fallback', () => {
  assert.equal(clampDetailsHeight(10, 800), MIN_DETAILS_HEIGHT);
  assert.equal(clampDetailsHeight(999, 800), Math.round(800 * 0.62));
  assert.equal(clampDetailsHeight(220, 800), 220);
  assert.equal(clampDetailsHeight(NaN, 800), DEFAULT_DETAILS_HEIGHT);
});

check('nextRightPanelTab switches tabs cleanly and collapses on repeat click', () => {
  assert.deepEqual(nextRightPanelTab('watchlist', false, 'watchlist'), { tab: 'watchlist', collapsed: true });
  assert.deepEqual(nextRightPanelTab('watchlist', true, 'watchlist'), { tab: 'watchlist', collapsed: false });
  assert.deepEqual(nextRightPanelTab('watchlist', false, 'peers'), { tab: 'peers', collapsed: false });
  assert.deepEqual(nextRightPanelTab('peers', true, 'details'), { tab: 'details', collapsed: false });
  assert.deepEqual(nextRightPanelTab('details', false, 'invalid'), { tab: 'details', collapsed: false });
});

check('loadRightPanelPrefs / saveRightPanelPref round-trip cleanly with storage mock', () => {
  const map = new Map();
  const mockStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  assert.deepEqual(loadRightPanelPrefs(mockStorage), {
    tab: 'watchlist',
    collapsed: false,
    detailsH: DEFAULT_DETAILS_HEIGHT,
    peersSort: 'rs',
    peersDir: 'desc',
  });
  saveRightPanelPref(LS_RP_TAB, 'peers', mockStorage);
  saveRightPanelPref(LS_RP_COLLAPSED, '1', mockStorage);
  saveRightPanelPref(LS_RP_DETAILS_H, '280', mockStorage);
  saveRightPanelPref(LS_PEERS_SORT, 'chg', mockStorage);
  assert.deepEqual(loadRightPanelPrefs(mockStorage), {
    tab: 'peers',
    collapsed: true,
    detailsH: 280,
    peersSort: 'chg',
    peersDir: 'desc',
  });
});

check('sortPeersList sorts by RS, 1D %, and 1W % with nulls last', () => {
  const rows = [
    { symbol: 'AAA', rsRating: 60, chg: 4.5, perf5: -1.2 },
    { symbol: 'BBB', rsRating: 95, chg: -0.5, perf5: 8.4 },
    { symbol: 'CCC', rsRating: null, chg: 2.0, perf5: null },
    { symbol: 'DDD', rsRating: 82, chg: 7.2, perf5: 3.1 },
  ];
  assert.deepEqual(sortPeersList(rows, 'rs').map((r) => r.symbol), ['BBB', 'DDD', 'AAA', 'CCC']);
  assert.deepEqual(sortPeersList(rows, 'chg').map((r) => r.symbol), ['DDD', 'AAA', 'CCC', 'BBB']);
  assert.deepEqual(sortPeersList(rows, 'perf5').map((r) => r.symbol), ['BBB', 'DDD', 'AAA', 'CCC']);
});

check('peer sort: click = high->low, click active again flips, new sort resets desc', () => {
  assert.deepEqual(nextPeerSort('rs', 'desc', 'rs'), { sort: 'rs', dir: 'asc' });
  assert.deepEqual(nextPeerSort('rs', 'asc', 'rs'), { sort: 'rs', dir: 'desc' });
  assert.deepEqual(nextPeerSort('rs', 'asc', 'chg'), { sort: 'chg', dir: 'desc' });
  assert.deepEqual(PEER_SORT_LABELS.map((x) => x[1]), ['RS', 'Chg %', 'From Open %', 'ATR %', 'ADR %', 'RVol', 'Volume', '$ Volume', 'Market Cap', '1W %', '52wH %', 'Price']);
  const rows = [
    { symbol: 'AAA', rsRating: 60 }, { symbol: 'BBB', rsRating: 95 },
    { symbol: 'CCC', rsRating: null }, { symbol: 'DDD', rsRating: 82 },
  ];
  assert.deepEqual(sortPeersList(rows, 'rs', 'desc').map((r) => r.symbol), ['BBB', 'DDD', 'AAA', 'CCC']);
  assert.deepEqual(sortPeersList(rows, 'rs', 'asc').map((r) => r.symbol), ['AAA', 'DDD', 'BBB', 'CCC']); // nulls last both ways
  assert.equal(shortPeerSource('Curated override (Nasdaq taxonomy too broad)'), 'Curated override');
  assert.equal(shortPeerSource('EOD Snapshot + Nasdaq Screener API'), 'EOD');
});

check('getIndustryPeers handles unknown/ETF symbols honestly without fabricating', () => {
  const mockSnap = {
    asOf: '2026-12-18T14:30:00.000Z',
    feats: {
      UNKL: { s: 'UNKL', name: 'Unknown Co', industry: null, price: 10 },
    },
  };
  const unk = getIndustryPeers(mockSnap, 'UNKL');
  assert.equal(unk.available, false);
  assert.equal(unk.inSnapshot, true);
  assert.ok(unk.reason.includes('pending'));

  const etf = getIndustryPeers(mockSnap, 'QQQ');
  assert.equal(etf.available, false);
  assert.equal(etf.inSnapshot, false);
  assert.equal(etf.peers.length, 0);
});

check('Live snapshot integration: NVDA Semiconductors peers ranked accurately & excludes self', () => {
  const snapPath = path.join(ROOT, 'data', 'scan-snapshot.json');
  if (!fs.existsSync(snapPath)) return;
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

  const byRs = getIndustryPeers(snap, 'NVDA', { sort: 'rs', limit: 200 });
  assert.equal(byRs.available, true);
  assert.equal(byRs.industry, 'Semiconductors');
  assert.ok(byRs.totalCount > 20);
  assert.equal(byRs.peerCount, byRs.totalCount - 1);
  assert.ok(byRs.symbolRank >= 1 && byRs.symbolRank <= byRs.totalCount);
  assert.ok(byRs.peers.every((p) => p.symbol !== 'NVDA'), 'Must exclude selected symbol from peers list');
  assert.ok(byRs.peers[0].rsRating >= byRs.peers[1].rsRating);

  const byChg = getIndustryPeers(snap, 'NVDA', { sort: 'chg', limit: 200 });
  assert.ok(byChg.peers[0].chg >= byChg.peers[1].chg);
});

check('watchlist table layout: headings match visible columns, fits panel widths', () => {
  // Owner's columns from the Dec 22 photo: Chg% / RVol / ATR%.
  const t = watchlistTableLayout(['chg', 'relVol', 'atr'], false);
  assert.deepEqual(t.columns.map((c) => c.label), ['Chg%', 'RVol', 'ATR%']);
  assert.ok(t.grid.startsWith('minmax(88px,1fr)'), 'symbol column flexes, numbers fixed');
  assert.ok(t.minW <= 280, `3-col table fits default 280px panel (minW=${t.minW})`);
  assert.ok(t.minWNarrow <= 240, `3-col table fits narrow 240px panel (minWNarrow=${t.minWNarrow})`);
  // All five columns: still one track per column, scrolls instead of wrapping at 240.
  const all = watchlistTableLayout(['px', 'chg', 'relVol', 'atr', 'hi52'], false);
  assert.deepEqual(all.columns.map((c) => c.k), ['px', 'chg', 'relVol', 'atr', 'hi52']);
  assert.ok(all.minWNarrow <= 440, 'all columns fit widest 440px panel');
  // 2-Line mode: Price/Chg% stack is one column, px/chg not duplicated.
  const two = watchlistTableLayout(['px', 'chg', 'relVol'], true);
  assert.deepEqual(two.columns.map((c) => c.k), ['stack', 'relVol']);
  assert.equal(two.columns[0].sub, 'Chg%');
  // No columns chosen: symbol only, no phantom tracks.
  const none = watchlistTableLayout([], false);
  assert.deepEqual(none.columns, []);
  assert.equal(none.grid, 'minmax(88px,1fr)');
  // Unknown keys are dropped, never rendered as headings.
  assert.deepEqual(watchlistTableLayout(['chg', 'bogus'], false).columns.map((c) => c.k), ['chg']);
});

console.log(`ALL ${passed} RIGHT PANEL & PEERS CHECKS PASSED`);
