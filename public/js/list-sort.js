// list-sort.js — ONE sort chooser for every list on the chart screen
// (focus dock / industry members, watchlist, peers, industry scanner,
// right-panel screener). Top button opens the chooser; picking an option
// sorts high→low, picking the active option again flips direction.
// Pure helpers exported for offline tests. Zero dependencies.

export const LIST_SORTS = Object.freeze([
  { id: 'rs', label: 'RS', title: 'RS Rating (1–99)' },
  { id: 'chg', label: 'Chg %', title: 'Daily % change vs previous close' },
  { id: 'fromOpen', label: 'From Open %', title: '% change from today\'s open' },
  { id: 'atr', label: 'ATR %', title: '14-day ATR % (APTR)' },
  { id: 'adr', label: 'ADR %', title: '20-day Average Daily Range %' },
  { id: 'relVol', label: 'RVol', title: 'Relative volume vs 20-day average' },
  { id: 'volume', label: 'Volume', title: 'Session share volume' },
  { id: 'dollarVol', label: '$ Volume', title: 'Session dollar volume' },
  { id: 'mcap', label: 'Market Cap', title: 'Market capitalization' },
  { id: 'perf5', label: '1W %', title: '5-trading-day return %' },
  { id: 'dist52w', label: '52wH %', title: 'Distance from 52-week high %' },
  { id: 'price', label: 'Price', title: 'Last price' },
]);
export const LIST_SORT_IDS = Object.freeze(LIST_SORTS.map((s) => s.id));
export const listSortLabel = (id) => LIST_SORTS.find((s) => s.id === id)?.label || 'RS';

// Rows arrive in different shapes per list; accept every alias in use.
const ACCESSORS = {
  rs: (r) => r.rsRating ?? r.rs,
  chg: (r) => r.chg ?? r.changePct,
  fromOpen: (r) => r.chgFromOpenPct ?? r.fromOpenPct ?? r.fromOpen,
  atr: (r) => r.atrPct ?? r.atr,
  adr: (r) => r.adrPct ?? r.adr20 ?? r.adr,
  relVol: (r) => r.relVol ?? r.relVolume ?? r.rvol50,
  volume: (r) => r.volume ?? r.vol,
  dollarVol: (r) => r.dollarVolume ?? r.dollarVol,
  mcap: (r) => r.marketCap ?? r.mcap,
  perf5: (r) => r.perf5,
  dist52w: (r) => r.offHigh52Pct ?? r.distHigh52Pct ?? r.dist52w,
  price: (r) => r.price,
};
export function listSortValue(row, id) {
  const v = ACCESSORS[id]?.(row || {});
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// High→low by default; dir 'asc' flips. Nulls always last, RS tie-break.
export function sortListRows(rows, id = 'rs', dir = 'desc') {
  const sign = dir === 'asc' ? 1 : -1;
  return [...(rows || [])].sort((a, b) => {
    const av = listSortValue(a, id), bv = listSortValue(b, id);
    if (av == null && bv == null) return (listSortValue(b, 'rs') ?? -1) - (listSortValue(a, 'rs') ?? -1);
    if (av == null) return 1;
    if (bv == null) return -1;
    if (av !== bv) return sign * (av - bv);
    return ((listSortValue(b, 'rs') ?? -1) - (listSortValue(a, 'rs') ?? -1))
      || String(a.symbol || '').localeCompare(String(b.symbol || ''));
  });
}

// Click a new option = high→low; click the active option = flip.
export function nextListSort(curId, curDir, clicked) {
  if (!LIST_SORT_IDS.includes(clicked)) return { sort: curId, dir: curDir === 'asc' ? 'asc' : 'desc' };
  if (clicked === curId) return { sort: clicked, dir: curDir === 'asc' ? 'desc' : 'asc' };
  return { sort: clicked, dir: 'desc' };
}

export function formatListMetric(id, v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const signed = (d) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
  const compact = (n) => {
    const a = Math.abs(n);
    if (a >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
    if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  };
  switch (id) {
    case 'rs': return String(Math.round(v));
    case 'chg': case 'fromOpen': case 'perf5': return signed(2);
    case 'atr': case 'adr': case 'dist52w': return `${v.toFixed(1)}%`;
    case 'relVol': return `${v.toFixed(1)}x`;
    case 'volume': return compact(v);
    case 'dollarVol': case 'mcap': return `$${compact(v)}`;
    case 'price': return v.toFixed(2);
    default: return String(v);
  }
}
export const listMetricClass = (id, v) =>
  (v == null || !['chg', 'fromOpen', 'perf5'].includes(id)) ? '' : v >= 0 ? 'up' : 'dn';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Top-of-list button + dropdown. `extra` = list-specific options first
// (e.g. Manual / Symbol for the watchlist), same click contract.
export function sortChooserHTML({ sort, dir, open = false, extra = [] }) {
  const cur = [...extra, ...LIST_SORTS].find((s) => s.id === sort);
  const label = cur?.label || listSortLabel(sort);
  const arrow = dir === 'asc' ? '↑' : '↓';
  const opt = (s) => `
    <button type="button" class="ls-opt${s.id === sort ? ' active' : ''}" data-ls-sort="${esc(s.id)}"
      role="menuitemradio" aria-checked="${s.id === sort}" title="${esc(s.title || s.label)}">
      <span>${esc(s.label)}</span>${s.id === sort ? `<span class="ls-arrow" aria-hidden="true">${arrow}</span>` : ''}
    </button>`;
  return `
  <div class="ls-chooser">
    <button type="button" class="ls-btn" data-ls-toggle aria-haspopup="menu" aria-expanded="${open}"
      title="Sort list — click to choose (active option again flips direction)">
      <span class="ls-btn-lbl">Sort</span><b>${esc(label)}</b><span class="ls-arrow" aria-hidden="true">${arrow}</span>
    </button>
    ${open ? `<div class="ls-menu" role="menu" aria-label="Sort by">${extra.map(opt).join('')}${LIST_SORTS.map(opt).join('')}</div>` : ''}
  </div>`;
}

// Wire one chooser inside `root`. onPick(id) receives the clicked option;
// the owner applies nextListSort + persists + re-renders. Returns nothing.
export function wireSortChooser(root, { onToggle, onPick }) {
  root.querySelector('[data-ls-toggle]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    onToggle();
  });
  root.querySelectorAll('[data-ls-sort]').forEach((b) => {
    b.addEventListener('click', (e) => { e.stopPropagation(); onPick(b.dataset.lsSort); });
  });
}

export function loadSortPref(key, fallback = 'rs') {
  try {
    const v = localStorage.getItem(key);
    if (LIST_SORT_IDS.includes(v)) return v;
  } catch { /* ignore */ }
  return fallback;
}
export function loadDirPref(key) {
  try { return localStorage.getItem(key) === 'asc' ? 'asc' : 'desc'; } catch { return 'desc'; }
}
export function savePref(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* ignore */ }
}

// Clamp helper shared by both draggable panels (left dock + right panel).
export function clampWidth(px, min, max, dflt) {
  const v = Number(px);
  if (!Number.isFinite(v)) return dflt;
  return Math.max(min, Math.min(max, Math.round(v)));
}
