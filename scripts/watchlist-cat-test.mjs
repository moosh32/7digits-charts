// watchlist-cat-test.mjs — Unit tests for watchlist categories, backwards-compatible
// migration, Focus/Stalk dock resolver, and keyboard Up/Down navigation.
// Usage: node scripts/watchlist-cat-test.mjs   (no network, no DOM, no secrets)
import {
  WATCHLIST_CATEGORIES,
  normalizeCategory,
  normalizeWatchlistItem,
  groupWatchlistRows,
  flattenGroupedSymbols,
  stepWatchlistSymbol,
  resolveFocusDockItems,
} from '../public/js/watchlist-categories.js';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Category constants & normalization
ok('all 5 reference categories defined', WATCHLIST_CATEGORIES.join(',') === 'INDEX,LONG,SHORT,FOCUS,TRACKING');
ok('normalizeCategory accepts case-insensitive valid names & rejects invalid',
  normalizeCategory('long') === 'LONG' && normalizeCategory(' Focus ') === 'FOCUS' && normalizeCategory('unknown') === null && normalizeCategory(null) === null);

// 2. Backwards-compatible legacy item migration (no data loss!)
const legacy = normalizeWatchlistItem({ symbol: 'nvda', color: 'green', note: 'Watch breakout' });
ok('legacy item keeps symbol, color flag, and note without forcing category',
  legacy.symbol === 'NVDA' && legacy.color === 'green' && legacy.note === 'Watch breakout' && !('category' in legacy));

const categorized = normalizeWatchlistItem({ symbol: 'crwd', color: 'red', category: 'long' });
ok('categorized item preserves color flag and category together',
  categorized.symbol === 'CRWD' && categorized.color === 'red' && categorized.category === 'LONG');

// 3. Grouping order: INDEX -> LONG -> SHORT -> FOCUS -> TRACKING -> UNASSIGNED
const mixed = [
  { symbol: 'MU', color: null, category: 'TRACKING' },
  { symbol: 'CRWD', color: 'red', category: 'LONG' },
  { symbol: 'QQQ', color: 'blue', category: 'INDEX' },
  { symbol: 'LEGACY', color: 'yellow' },
  { symbol: 'RGTI', color: 'green', category: 'FOCUS' },
  { symbol: 'TSLA', color: null, category: 'SHORT' },
];
const groups = groupWatchlistRows(mixed);
ok('groups ordered INDEX -> LONG -> SHORT -> STALK (stored key FOCUS) -> TRACKING -> UNASSIGNED',
  groups.map((g) => g.label).join(',') === 'INDEX,LONG,SHORT,STALK,TRACKING,UNASSIGNED'
  && groups.find((g) => g.label === 'STALK')?.category === 'FOCUS',
  groups.map((g) => g.label).join(','));

// Legacy list with zero categories stays ungrouped cleanly
const ungrouped = groupWatchlistRows([{ symbol: 'AAPL', color: null }, { symbol: 'MSFT', color: 'green' }]);
ok('legacy uncategorized list renders flat without empty headers', ungrouped.length === 1 && ungrouped[0].category === null && ungrouped[0].items.length === 2);

// 4. Flatten & keyboard Up/Down stepping
const flat = flattenGroupedSymbols(mixed);
ok('flattenGroupedSymbols follows exact visual category order', flat.join(',') === 'QQQ,CRWD,TSLA,RGTI,MU,LEGACY');
ok('stepWatchlistSymbol down advances & wraps', stepWatchlistSymbol(flat, 'QQQ', 1) === 'CRWD' && stepWatchlistSymbol(flat, 'LEGACY', 1) === 'QQQ');
ok('stepWatchlistSymbol up moves backward & wraps', stepWatchlistSymbol(flat, 'CRWD', -1) === 'QQQ' && stepWatchlistSymbol(flat, 'QQQ', -1) === 'LEGACY');
ok('stepWatchlistSymbol handles unknown current symbol safely', stepWatchlistSymbol(flat, 'UNKNOWN', 1) === 'QQQ' && stepWatchlistSymbol(flat, 'UNKNOWN', -1) === 'LEGACY');
ok('stepWatchlistSymbol empty list -> null', stepWatchlistSymbol([], 'QQQ', 1) === null);

// 5. Focus / Stalk dock resolver
const lists = [
  { id: 'main', name: 'Main', items: mixed },
  { id: 'stalk', name: 'Stalk', items: [{ symbol: 'COHR', color: 'orange', category: 'FOCUS' }, { symbol: 'RGTI', color: 'green', category: 'FOCUS' }] },
];
const smartFocus = resolveFocusDockItems(lists, '__focus__');
ok('Focus dock smart mode deduplicates FOCUS items across lists',
  smartFocus.items.map((x) => x.symbol).join(',') === 'RGTI,COHR',
  smartFocus.items.map((x) => x.symbol).join(','));

const explicitList = resolveFocusDockItems(lists, 'stalk');
ok('Focus dock explicit list mode returns selected list', explicitList.title === 'Stalk' && explicitList.items.length === 2);

const flaggedFallback = resolveFocusDockItems([{ id: 'a', name: 'A', items: [{ symbol: 'NVDA', color: 'orange' }, { symbol: 'AAPL', color: null }] }], '__focus__');
ok('Focus dock falls back to flagged symbols when no FOCUS category assigned', flaggedFallback.items.length === 1 && flaggedFallback.items[0].symbol === 'NVDA');

console.log(`\nWatchlist categories tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
