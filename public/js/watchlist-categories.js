// watchlist-categories.js — Pure watchlist categorization, backwards-compatible
// migration, Focus/Stalk dock helpers, and keyboard navigation stepping.
// Zero DOM or Node dependencies so it runs in browser and Node tests.

export const WATCHLIST_CATEGORIES = Object.freeze([
  'INDEX',
  'LONG',
  'SHORT',
  'FOCUS',
  'TRACKING',
]);

export const CATEGORY_LABELS = Object.freeze({
  INDEX: 'INDEX',
  LONG: 'LONG',
  SHORT: 'SHORT',
  FOCUS: 'STALK',
  TRACKING: 'TRACKING',
});

export function categoryLabel(cat) {
  const norm = normalizeCategory(cat);
  return norm ? (CATEGORY_LABELS[norm] || norm) : '';
}

const VALID_CATS = new Set(WATCHLIST_CATEGORIES);
const VALID_COLORS = new Set(['red', 'orange', 'yellow', 'green', 'blue']);

export function normalizeCategory(raw) {
  if (raw == null || raw === '') return null;
  const up = String(raw).trim().toUpperCase();
  return VALID_CATS.has(up) ? up : null;
}

// Backwards-compatible item normalizer: preserves existing symbol, color flag, and note
// while cleanly supporting optional category metadata without data loss.
export function normalizeWatchlistItem(item) {
  if (!item || !item.symbol) return null;
  const symbol = String(item.symbol).trim().toUpperCase();
  if (!symbol) return null;
  const rawColor = item.color == null ? null : String(item.color).toLowerCase();
  const color = rawColor && VALID_COLORS.has(rawColor) ? rawColor : null;
  const note = typeof item.note === 'string' ? item.note : '';
  const category = normalizeCategory(item.category);
  return { symbol, color, ...(note ? { note } : {}), ...(category ? { category } : {}) };
}

// Group an already-filtered/sorted list of watchlist items into ordered sections:
// INDEX -> LONG -> SHORT -> STALK (stored key: FOCUS) -> TRACKING -> UNASSIGNED.
// If NO items have categories, returns a single ungrouped section so legacy lists stay compact.
export function groupWatchlistRows(items = [], { alwaysShowGroups = false } = {}) {
  const list = Array.isArray(items) ? items : [];
  const hasAnyCategory = list.some((it) => normalizeCategory(it?.category) != null);
  if (!hasAnyCategory && !alwaysShowGroups) {
    return [{ category: null, label: null, items: list }];
  }

  const buckets = new Map();
  for (const cat of WATCHLIST_CATEGORIES) buckets.set(cat, []);
  const uncategorized = [];

  for (const it of list) {
    const cat = normalizeCategory(it?.category);
    if (cat) buckets.get(cat).push(it);
    else uncategorized.push(it);
  }

  const groups = [];
  for (const cat of WATCHLIST_CATEGORIES) {
    const rows = buckets.get(cat);
    if (rows.length || alwaysShowGroups) {
      groups.push({ category: cat, label: CATEGORY_LABELS[cat] || cat, items: rows });
    }
  }
  if (uncategorized.length) {
    groups.push({ category: null, label: 'UNASSIGNED', items: uncategorized });
  }
  return groups;
}

// Flatten grouped rows into the exact visual order used for Up/Down keyboard stepping.
export function flattenGroupedSymbols(items = []) {
  return groupWatchlistRows(items).flatMap((g) => g.items.map((it) => it.symbol));
}

// Step up (-1) or down (+1) through visible watchlist symbols with wrap-around.
export function stepWatchlistSymbol(orderedSymbols = [], currentSymbol = null, delta = 1) {
  if (!Array.isArray(orderedSymbols) || !orderedSymbols.length) return null;
  const cur = currentSymbol ? String(currentSymbol).toUpperCase() : null;
  const idx = cur ? orderedSymbols.indexOf(cur) : -1;
  if (idx < 0) return delta >= 0 ? orderedSymbols[0] : orderedSymbols[orderedSymbols.length - 1];
  const next = (idx + delta + orderedSymbols.length) % orderedSymbols.length;
  return orderedSymbols[next];
}

// Derive the compact Stalk dock items:
// - If `sourceListId === '__focus__'` (default smart mode, legacy key preserved): collects
//   all FOCUS-keyed (displayed as STALK) items (or flagged symbols) across all lists.
// - Otherwise returns the items of the specified watchlist id.
export function resolveFocusDockItems(lists = [], sourceListId = '__focus__') {
  const safeLists = Array.isArray(lists) ? lists : [];
  if (sourceListId && sourceListId !== '__focus__') {
    const target = safeLists.find((l) => l.id === sourceListId);
    return {
      title: target ? target.name : 'Stalk List',
      items: (target?.items || []).slice(),
    };
  }

  const seen = new Set();
  const focusOnly = [];
  const flaggedFallback = [];

  for (const l of safeLists) {
    for (const it of l.items || []) {
      if (!it?.symbol || seen.has(it.symbol)) continue;
      if (normalizeCategory(it.category) === 'FOCUS') {
        seen.add(it.symbol);
        focusOnly.push(it);
      } else if (it.color) {
        flaggedFallback.push(it);
      }
    }
  }

  if (focusOnly.length) {
    return { title: 'Stalk List', items: focusOnly };
  }

  const uniqueFlagged = [];
  for (const it of flaggedFallback) {
    if (!seen.has(it.symbol)) {
      seen.add(it.symbol);
      uniqueFlagged.push(it);
    }
  }
  return { title: 'Stalk List', items: uniqueFlagged };
}
