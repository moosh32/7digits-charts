// watchlist.js — named lists, CRUD, 5 color tags, INDEX/LONG/SHORT/FOCUS/TRACKING
// categories (backwards compatible with legacy lists), sort/filter, live+snapshot quotes,
// active-symbol highlight, keyboard Up/Down stepping, click-to-chart.
import { api } from './api.js';
import { wlStore } from './state.js';
import { toast } from './tabs.js';
import { dialog, parseTickers } from './ux.js';
import { iconSvg } from './icons.js';
import { logoChip } from './logos.js';
import { snapshotStore } from './snapshot-store.js';
import { LIST_SORT_IDS, sortChooserHTML, wireSortChooser, nextListSort, sortListRows, formatListMetric } from './list-sort.js';
import {
  WATCHLIST_CATEGORIES,
  groupWatchlistRows,
  flattenGroupedSymbols,
  stepWatchlistSymbol,
  normalizeCategory,
  categoryLabel,
} from './watchlist-categories.js';

const COLORS = [null, 'red', 'orange', 'yellow', 'green', 'blue'];
const COLS_KEY = '7d.wl.cols.v1';
const NAMES_KEY = '7d.wl.names.v1';
const SORT_KEY = '7d.wl.sort.v1';
export const WL_SORTS = Object.freeze(['manual', 'symbol', ...LIST_SORT_IDS]);
const WL_SORT_ALIAS = { change: 'chg', hi52: 'dist52w' };
// w = column track width (px) at normal panel width, wn = narrow panel (<=320px).
const COLUMNS = [
  { k: 'px', label: 'Price', title: 'Last Price', w: 60, wn: 54 },
  { k: 'chg', label: 'Chg%', title: 'Daily Change %', w: 64, wn: 58 },
  { k: 'fromOpen', label: 'Open%', title: '% change from today\'s open', w: 64, wn: 58 },
  { k: 'rs', label: 'RS', title: 'RS Rating (1–99)', w: 40, wn: 36 },
  { k: 'relVol', label: 'RVol', title: 'Relative Volume (vs 20-day avg)', w: 46, wn: 42 },
  { k: 'atr', label: 'ATR%', title: '14-day ATR %', w: 46, wn: 42 },
  { k: 'adr', label: 'ADR%', title: '20-day Average Daily Range %', w: 46, wn: 42 },
  { k: 'volume', label: 'Vol', title: 'Session share volume', w: 56, wn: 50 },
  { k: 'dollarVol', label: '$Vol', title: 'Session dollar volume', w: 60, wn: 54 },
  { k: 'mcap', label: 'Mkt Cap', title: 'Market capitalization', w: 68, wn: 60 },
  { k: 'perf5', label: '1W%', title: '5-trading-day return %', w: 56, wn: 50 },
  { k: 'hi52', label: '52wH', title: 'Distance from 52-week High %', w: 52, wn: 46 },
];
// 2-Line mode stacks Price over Chg% in one column.
const STACK_COL = { k: 'stack', label: 'Price', sub: 'Chg%', title: 'Last Price / Daily Change %', w: 64, wn: 58 };
const SYM_MIN = 88;
const SYM_MIN_N = 84;

// Pure layout for the watchlist table: which columns are visible (in order),
// the CSS grid tracks for normal/narrow panel widths, and the table's
// minimum width (below it the list scrolls sideways instead of wrapping).
export function watchlistTableLayout(cols, showNames) {
  const byKey = Object.fromEntries(COLUMNS.map((c) => [c.k, c]));
  const visible = showNames
    ? [STACK_COL, ...(cols || []).filter((k) => k !== 'px' && k !== 'chg').map((k) => byKey[k]).filter(Boolean)]
    : (cols || []).map((k) => byKey[k]).filter(Boolean);
  const grid = (symMin, key) => `minmax(${symMin}px,1fr)` + visible.map((c) => ` ${c[key]}px`).join('');
  const minW = (symMin, key) => symMin + visible.reduce((s, c) => s + c[key], 0);
  return {
    columns: visible,
    grid: grid(SYM_MIN, 'w'),
    gridNarrow: grid(SYM_MIN_N, 'wn'),
    minW: minW(SYM_MIN, 'w'),
    minWNarrow: minW(SYM_MIN_N, 'wn'),
  };
}
const loadCols = () => {
  try {
    const v = JSON.parse(localStorage.getItem(COLS_KEY));
    if (Array.isArray(v)) return v.filter((k) => COLUMNS.some((c) => c.k === k));
  } catch { /* */ }
  return ['chg'];
};
const loadShowNames = () => {
  try { return localStorage.getItem(NAMES_KEY) === '1'; } catch { return false; }
};
const COLOR_EN = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', blue: 'Blue' };
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class WatchlistUI {
  constructor(onPick, opts = {}) {
    this.onPick = onPick;
    this.onChange = opts.onChange || (() => {});
    this.getActiveSymbol = opts.getActiveSymbol || (() => null);
    this.quotes = {};
    this.stats = {};
    this.cols = loadCols();
    this.showNames = loadShowNames();
    this.textFilter = '';
    this.tagFilter = '';
    try { const s0 = localStorage.getItem(SORT_KEY); const s = WL_SORT_ALIAS[s0] || s0; this.sort = WL_SORTS.includes(s) ? s : 'manual'; } catch { this.sort = 'manual'; }
    try { this.sortDir = localStorage.getItem(SORT_KEY + '.dir') === 'asc' ? 'asc' : 'desc'; } catch { this.sortDir = 'desc'; }
    this.sortOpen = false;
    this.collapsedCats = new Set();
    this._qT = null;
  }

  async init() { await wlStore.load(); this.render(); this.refreshQuotes(); setInterval(() => this.refreshQuotes(), 60000); }

  active() { return wlStore.active(); }

  setActiveSymbolHighlight() {
    const cur = this.getActiveSymbol();
    document.querySelectorAll('#wl-items .wl-row').forEach((li) => {
      li.classList.toggle('active-row', !!cur && li.dataset.symbol === cur);
    });
  }

  stepSymbol(delta) {
    const ordered = this.sort === 'manual' ? flattenGroupedSymbols(this.rows()) : this.rows().map((i) => i.symbol);
    const next = stepWatchlistSymbol(ordered, this.getActiveSymbol(), delta);
    if (next && this.onPick) {
      this.onPick(next);
      const row = document.querySelector(`#wl-items .wl-row[data-symbol="${CSS.escape(next)}"]`);
      row?.scrollIntoView({ block: 'nearest' });
    }
    return next;
  }

  render() {
    const sel = document.getElementById('wl-select');
    sel.innerHTML = '';
    for (const l of wlStore.lists) {
      const o = document.createElement('option');
      o.value = l.id; o.textContent = l.name;
      if (l.id === wlStore.activeListId) o.selected = true;
      sel.appendChild(o);
    }
    sel.onchange = () => { wlStore.activeListId = sel.value; wlStore.save(); this.render(); this.refreshQuotes(); this.onChange(); };
    document.getElementById('wl-filter').oninput = (e) => { this.textFilter = e.target.value.toLowerCase(); this.renderItems(); };
    const sortSel = document.getElementById('wl-sort');
    if (sortSel) sortSel.value = this.sort;
    sortSel.onchange = (e) => this.setSort(e.target.value);
    this.renderSortChooser();
    document.querySelectorAll('#wl-tags .tag-filter').forEach((b) => {
      b.classList.toggle('active', (b.dataset.tag || '') === this.tagFilter);
      b.onclick = () => { this.tagFilter = b.dataset.tag || ''; this.render(); };
    });
    this.renderColPicker();
    this.renderItems();
    this.onChange();
  }

  renderColPicker() {
    const box = document.getElementById('wl-cols');
    if (!box) return;
    box.innerHTML = '<span class="wl-cols-lbl">Cols:</span>';
    document.getElementById('watchlist-panel').classList.toggle('wl-wide', this.cols.length >= 3);
    for (const c of COLUMNS) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'col-chip' + (this.cols.includes(c.k) ? ' on' : '');
      b.textContent = c.label; b.title = c.title; b.setAttribute('aria-pressed', this.cols.includes(c.k));
      b.onclick = () => {
        this.cols = this.cols.includes(c.k) ? this.cols.filter((x) => x !== c.k) : COLUMNS.map((x) => x.k).filter((k) => k === c.k || this.cols.includes(k));
        try { localStorage.setItem(COLS_KEY, JSON.stringify(this.cols)); } catch { /* */ }
        this.renderColPicker(); this.renderItems();
      };
      box.appendChild(b);
    }
    const nb = document.createElement('button'); nb.type = 'button';
    nb.className = 'col-chip wl-names-chip' + (this.showNames ? ' on' : '');
    nb.textContent = '2-Line';
    nb.title = 'Show company name on second line';
    nb.setAttribute('aria-pressed', String(this.showNames));
    nb.onclick = () => {
      this.showNames = !this.showNames;
      try { localStorage.setItem(NAMES_KEY, this.showNames ? '1' : '0'); } catch { /* */ }
      this.renderColPicker(); this.renderItems();
    };
    box.appendChild(nb);
  }

  setSort(id) {
    if (id === 'manual' || id === 'symbol') {
      this.sortDir = this.sort === id && this.sortDir === 'desc' ? 'asc' : 'desc';
      this.sort = id;
    } else {
      const next = nextListSort(this.sort, this.sortDir, id);
      this.sort = next.sort; this.sortDir = next.dir;
      // Show the metric being sorted by as a clean table column.
      const colKey = { price: 'px', dist52w: 'hi52' }[id] || id;
      if (COLUMNS.some((c) => c.k === colKey) && !this.cols.includes(colKey)) {
        this.cols = COLUMNS.map((c) => c.k).filter((k) => k === colKey || this.cols.includes(k));
        try { localStorage.setItem(COLS_KEY, JSON.stringify(this.cols)); } catch { /* */ }
        this.renderColPicker();
      }
    }
    try { localStorage.setItem(SORT_KEY, this.sort); localStorage.setItem(SORT_KEY + '.dir', this.sortDir); } catch { /* */ }
    const sortSel = document.getElementById('wl-sort');
    if (sortSel) sortSel.value = this.sort;
    this.renderSortChooser();
    this.renderItems();
  }

  renderSortChooser() {
    const box = document.getElementById('wl-sort-chooser');
    if (!box) return;
    box.innerHTML = sortChooserHTML({
      sort: this.sort, dir: this.sortDir, open: this.sortOpen,
      extra: [{ id: 'manual', label: 'Manual' }, { id: 'symbol', label: 'Symbol' }],
    });
    wireSortChooser(box, {
      onToggle: () => { this.sortOpen = !this.sortOpen; this.renderSortChooser(); },
      onPick: (id) => { this.sortOpen = false; this.setSort(id); },
    });
  }

  cell(k, item) {
    const q = this.quotes[item.symbol], st = this.stats[item.symbol];
    const sg = (v, d = 2, suf = '%') => (v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(d) + suf);
    if (k === 'px') {
      const px = typeof q?.price === 'number' ? q.price : (typeof st?.price === 'number' ? st.price : null);
      return `<span class="px num wl-cell" data-col="px">${px != null ? px.toFixed(2) : '—'}</span>`;
    }
    if (k === 'chg') { const v = q?.changePct ?? st?.changePct; return `<span class="c chg num wl-cell ${v == null ? '' : v >= 0 ? 'up' : 'dn'}" data-col="chg">${sg(v)}</span>`; }
    if (k === 'relVol') { const v = q?.relVol ?? st?.relVol; return `<span class="c num wl-cell ${v >= 2 ? 'up' : ''}" data-col="relVol">${v == null ? '—' : v.toFixed(1) + 'x'}</span>`; }
    if (k === 'atr') { const v = q?.atrPct ?? st?.atrPct; return `<span class="c num wl-cell" data-col="atr">${v == null ? '—' : v.toFixed(1) + '%'}</span>`; }
    if (k === 'fromOpen') { const v = q?.chgFromOpenPct ?? st?.chgFromOpenPct; return `<span class="c chg num wl-cell ${v == null ? '' : v >= 0 ? 'up' : 'dn'}" data-col="fromOpen">${sg(v)}</span>`; }
    if (k === 'rs') { const v = st?.rsRating; return `<span class="c num wl-cell" data-col="rs">${v == null ? '—' : v}</span>`; }
    if (k === 'adr') { const v = q?.adrPct ?? st?.adrPct; return `<span class="c num wl-cell" data-col="adr">${v == null ? '—' : v.toFixed(1) + '%'}</span>`; }
    if (k === 'volume') { const v = q?.volume ?? st?.volume; return `<span class="c num wl-cell" data-col="volume">${formatListMetric('volume', v ?? null)}</span>`; }
    if (k === 'dollarVol') { const v = q?.dollarVolume ?? st?.dollarVolume; return `<span class="c num wl-cell" data-col="dollarVol">${formatListMetric('dollarVol', v ?? null)}</span>`; }
    if (k === 'mcap') { const v = q?.marketCap ?? st?.marketCap; return `<span class="c num wl-cell" data-col="mcap">${formatListMetric('mcap', v ?? null)}</span>`; }
    if (k === 'perf5') { const v = q?.perf5 ?? st?.perf5; return `<span class="c chg num wl-cell ${v == null ? '' : v >= 0 ? 'up' : 'dn'}" data-col="perf5">${sg(v)}</span>`; }
    if (k === 'hi52') { const v = q?.distHigh52Pct ?? st?.distHigh52Pct; return `<span class="c num wl-cell ${st?.newHigh52 ? 'up nh' : ''}" data-col="hi52" title="${st?.newHigh52 ? 'New 52-week high' : ''}">${v == null ? '—' : v.toFixed(1) + '%'}</span>`; }
    return '';
  }

  rows() {
    const l = this.active();
    if (!l) return [];
    let items = l.items.slice();
    if (this.tagFilter) items = items.filter((i) => i.color === this.tagFilter);
    if (this.textFilter) items = items.filter((i) => i.symbol.toLowerCase().includes(this.textFilter));
    if (this.sort === 'symbol') {
      items.sort((a, b) => (this.sortDir === 'asc' ? -1 : 1) * b.symbol.localeCompare(a.symbol));
    } else if (LIST_SORT_IDS.includes(this.sort)) {
      const merged = items.map((i) => ({ ...i, ...(this.stats[i.symbol] || {}), price: this.quotes[i.symbol]?.price ?? this.stats[i.symbol]?.price, changePct: this.quotes[i.symbol]?.changePct ?? this.stats[i.symbol]?.changePct, volume: this.quotes[i.symbol]?.volume ?? this.stats[i.symbol]?.volume }));
      const order = new Map(sortListRows(merged, this.sort, this.sortDir).map((r, idx) => [r.symbol, idx]));
      items.sort((a, b) => order.get(a.symbol) - order.get(b.symbol));
    }
    return items;
  }

  renderItems() {
    const ul = document.getElementById('wl-items');
    ul.innerHTML = '';
    const rows = this.rows();
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'wl-empty';
      li.innerHTML = `<span>No symbols in this watchlist</span><button type="button" class="rp-empty-act" id="wl-empty-add">Add symbol</button>`;
      li.querySelector('#wl-empty-add').onclick = () => document.getElementById('wl-add-input')?.focus();
      ul.appendChild(li);
      return;
    }

    const groups = this.sort === 'manual' ? groupWatchlistRows(rows) : [{ category: null, label: null, items: rows }];
    const activeSym = this.getActiveSymbol();

    // Table layout: one shared grid for the header row, category bands and
    // data rows, so every number sits under its column heading.
    const layout = watchlistTableLayout(this.cols, this.showNames);
    ul.style.setProperty('--wl-grid', layout.grid);
    ul.style.setProperty('--wl-grid-n', layout.gridNarrow);
    ul.style.setProperty('--wl-minw', layout.minW + 'px');
    ul.style.setProperty('--wl-minw-n', layout.minWNarrow + 'px');
    const head = document.createElement('li');
    head.className = 'wl-col-head';
    head.setAttribute('aria-hidden', 'true');
    head.innerHTML = '<span class="wl-th wl-th-sym">Symbol</span>' + layout.columns.map((c) =>
      `<span class="wl-th" data-col="${c.k}" title="${c.title}">${c.sub ? `<span class="wl-th-stack"><span>${c.label}</span><span>${c.sub}</span></span>` : c.label}</span>`).join('');
    ul.appendChild(head);

    for (const grp of groups) {
      if (grp.label) {
        const hdr = document.createElement('li');
        const key = grp.category || '__unassigned__';
        const isCollapsed = this.collapsedCats.has(key);
        hdr.className = 'wl-cat-head' + (isCollapsed ? ' collapsed' : '');
        hdr.innerHTML = `<span class="wl-cat-caret">${isCollapsed ? '+' : '−'}</span><span class="wl-cat-name">${grp.label}</span><span class="wl-cat-cnt num">${grp.items.length}</span>`;
        hdr.onclick = () => {
          if (this.collapsedCats.has(key)) this.collapsedCats.delete(key);
          else this.collapsedCats.add(key);
          this.renderItems();
        };
        ul.appendChild(hdr);
        if (isCollapsed) continue;
      }

      for (const item of grp.items) {
        const li = document.createElement('li');
        li.className = 'wl-row' + (this.showNames ? ' wl-2line' : '') + (activeSym && activeSym === item.symbol ? ' active-row' : '');
        li.dataset.symbol = item.symbol;
        const q = this.quotes[item.symbol];
        const st = this.stats[item.symbol];
        const compName = st?.name && st.name !== item.symbol ? st.name : '';
        const px = typeof q?.price === 'number' ? q.price : (typeof st?.price === 'number' ? st.price : null);
        const chg = q?.changePct ?? st?.changePct;
        const chgCls = chg == null ? '' : chg >= 0 ? 'up' : 'dn';
        const chgTxt = chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;

        let rightHtml = '';
        if (this.showNames) {
          const extraCols = this.cols.filter((k) => k !== 'px' && k !== 'chg').map((k) => this.cell(k, item)).join('');
          rightHtml = `<span class="wl-val-stack num wl-cell" data-col="stack"><span class="wl-px-top">${px != null ? px.toFixed(2) : '—'}</span><span class="wl-chg-bot ${chgCls}">${chgTxt}</span></span>${extraCols}`;
        } else {
          rightHtml = this.cols.map((k) => this.cell(k, item)).join('');
        }

        const subHtml = this.showNames ? `<span class="wl-sub">${escHtml(compName || item.symbol)}</span>` : '';
        li.innerHTML = `
          <span class="sym wl-cell wl-cell-sym"><span class="dot ${item.color || ''}" style="${item.color ? '' : 'visibility:hidden'}"></span>${logoChip(item.symbol, 'wl-logo')}<span class="sym-txt"><span class="sym-code">${escHtml(item.symbol)}</span>${subHtml}</span></span>
          ${rightHtml}
          <button type="button" class="note-btn" title="Category & note for ${item.symbol}" aria-label="Edit category and note">${iconSvg('edit', { size: 12 })}</button>
          <button type="button" class="rm" title="Remove symbol" aria-label="Remove">${iconSvg('close', { size: 12 })}</button>`;
        const tipParts = [item.symbol];
        if (compName) tipParts.push(compName);
        if (item.category) tipParts.push(`Category: ${categoryLabel(item.category)}`);
        if (item.color) tipParts.push(`Flag: ${COLOR_EN[item.color]}`);
        if (item.note) tipParts.push(item.note);
        tipParts.push('Right-click to cycle flag');
        li.title = tipParts.join(' · ');
        if (item.note) { const n = document.createElement('span'); n.className = 'wl-note'; n.textContent = item.note; li.append(n); }
        li.querySelector('.note-btn').onclick = (e) => { e.stopPropagation(); this.editItem(item); };
        li.onclick = () => {
          if (this.onPick) this.onPick(item.symbol);
          if (isNarrowWatchlist()) closeWatchlistDrawer();
        };
        li.querySelector('.rm').onclick = (e) => { e.stopPropagation(); this.remove(item.symbol); };
        li.oncontextmenu = (e) => { e.preventDefault(); this.cycleColor(item.symbol); };
        ul.appendChild(li);
      }
    }
  }

  async refreshQuotes() {
    const l = this.active();
    if (!l || !l.items.length) return;
    try {
      const syms = [...new Set(wlStore.lists.flatMap((x) => (x.items || []).map((i) => i.symbol)))].slice(0, 100);
      const st = await api.wlStats(syms).catch(() => ({}));
      const canon = snapshotStore.ingestStats(st || {});
      // Preserve live DXLink prices across the EOD poll (never overwrite a
      // fresh tick with a stale snapshot price).
      for (const [sym, q] of Object.entries(this.quotes || {})) {
        if (q?.source === 'DXLink' && typeof q.price === 'number') {
          canon[sym] = { ...(canon[sym] || {}), price: q.price, ...(typeof q.changePct === 'number' ? { changePct: q.changePct } : {}), source: 'DXLink', asOf: q.asOf };
        }
      }
      this.quotes = canon;
      this.stats = st || {};
      this.renderItems();
      this.onChange();
    } catch { /* keep last */ }
  }

  editItem(item) {
    dialog(`${item.symbol} — Category & Note`, (box, close) => {
      const wrap = document.createElement('div');
      wrap.className = 'wl-edit-body';
      const curCat = normalizeCategory(item.category) || '';
      wrap.innerHTML = `
        <label class="wl-edit-lbl">Category
          <select id="wle-cat">
            <option value="">None (Unassigned)</option>
            ${WATCHLIST_CATEGORIES.map((c) => `<option value="${c}"${curCat === c ? ' selected' : ''}>${categoryLabel(c)}</option>`).join('')}
          </select>
        </label>
        <label class="wl-edit-lbl">Note
          <textarea id="wle-note" class="ux-text" style="width:100%;margin:0" maxlength="500" placeholder="Entry trigger, stop level, key notes..."></textarea>
        </label>
      `;
      wrap.querySelector('#wle-note').value = item.note || '';
      const save = document.createElement('button'); save.type = 'button'; save.className = 'btn-primary'; save.textContent = 'Save';
      save.onclick = async () => {
        const cat = normalizeCategory(wrap.querySelector('#wle-cat').value);
        if (cat) item.category = cat; else delete item.category;
        item.note = wrap.querySelector('#wle-note').value.trim();
        await wlStore.save();
        this.renderItems();
        this.onChange();
        close();
      };
      const foot = document.createElement('div'); foot.className = 'modal-foot'; foot.append(save);
      box.append(wrap, foot);
    });
  }

  async addMany(symbols, listId = wlStore.activeListId) {
    const l = wlStore.lists.find((x) => x.id === listId); if (!l) { toast('Select a watchlist'); return; }
    const have = new Set(l.items.map((x) => x.symbol)); let added = 0, duplicate = 0, full = 0;
    for (const symbol of symbols) {
      if (have.has(symbol)) { duplicate++; continue; }
      if (l.items.length >= 500) { full++; continue; }
      have.add(symbol); l.items.push({ symbol, color: null }); added++;
    }
    wlStore.activeListId = l.id; await wlStore.save(); this.render(); this.refreshQuotes();
    toast(`Added ${added} to ${l.name} · ${duplicate} duplicates skipped${full ? ` · ${full} skipped (500 limit)` : ''}`);
    return { added, duplicate, full };
  }

  pasteImport() {
    const l = this.active(); if (!l) { toast('Create a watchlist first'); return; }
    dialog('Import Tickers to ' + l.name, (box, close) => {
      const input = document.createElement('textarea'); input.className = 'ux-text'; input.placeholder = 'NVDA, AAPL, NASDAQ:AMD'; input.setAttribute('aria-label', 'Ticker list');
      const preview = document.createElement('p'); preview.className = 'ux-hint';
      const save = document.createElement('button'); save.type = 'button'; save.className = 'btn-primary'; save.textContent = 'Add to Watchlist';
      const update = () => {
        const p = parseTickers(input.value);
        preview.textContent = `${p.symbols.length} unique tickers · duplicates skipped` + (p.invalid.length ? ` · invalid: ${p.invalid.join(', ')}` : '');
        save.disabled = !p.symbols.length || !!p.invalid.length;
      };
      input.oninput = update; update();
      save.onclick = async () => { const p = parseTickers(input.value); if (!p.symbols.length || p.invalid.length) return; save.disabled = true; await this.addMany(p.symbols, l.id); close(); };
      const foot = document.createElement('div'); foot.className = 'modal-foot'; foot.append(save); box.append(input, preview, foot);
    });
  }

  async add(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return { ok: false, reason: 'empty' };
    const l = this.active();
    if (!l) { toast('No active watchlist'); return { ok: false, reason: 'no-list' }; }
    const pre = validateWatchlistSymbol(clean, l.items, null);
    if (!pre.ok) {
      if (pre.reason === 'format') toast(`Invalid symbol format: ${clean}`);
      else if (pre.reason === 'duplicate') toast(`${clean} is already in ${l.name}`);
      else if (pre.reason === 'limit') toast('Watchlist limit (500) reached');
      return pre;
    }
    let matches = null;
    try {
      matches = await api.search(clean, 15);
    } catch {
      toast(`Could not validate ${clean} — symbol lookup unavailable`);
      return { ok: false, reason: 'lookup-error' };
    }
    const check = validateWatchlistSymbol(clean, l.items, matches);
    if (!check.ok) {
      if (check.reason === 'not-found') toast(`Symbol not found in US universe: ${clean}`);
      else if (check.reason === 'duplicate') toast(`${check.symbol} is already in ${l.name}`);
      return check;
    }
    const resolved = check.symbol;
    l.items.push({ symbol: resolved, color: null });
    await wlStore.save();
    try {
      const [qs, st] = await Promise.all([api.quotes([resolved], { timeoutMs: 2500 }).catch(() => ({})), api.wlStats([resolved]).catch(() => ({}))]);
      this.quotes = { ...this.quotes, ...(qs || {}) }; this.stats = { ...this.stats, ...(st || {}) };
    } catch { /* */ }
    this.renderItems();
    this.onChange();
    toast(`Added ${resolved} to ${l.name}`);
    return { ok: true, symbol: resolved };
  }

  async remove(symbol) {
    const l = this.active(); if (!l) return;
    l.items = l.items.filter((i) => i.symbol !== symbol);
    await wlStore.save(); this.renderItems(); this.onChange();
  }

  async cycleColor(symbol) {
    const l = this.active(); if (!l) return;
    const item = l.items.find((i) => i.symbol === symbol); if (!item) return;
    const i = COLORS.indexOf(item.color);
    item.color = COLORS[(i + 1) % COLORS.length];
    await wlStore.save(); this.renderItems(); this.onChange();
  }

  async createList() {
    const name = prompt('Watchlist name:', 'New Watchlist');
    if (name === null) return;
    await wlStore.create(name.trim() || 'New Watchlist');
    this.render(); this.refreshQuotes();
  }
  async renameList() {
    const l = this.active(); if (!l) return;
    const name = prompt('Rename watchlist:', l.name);
    if (name === null) return;
    await wlStore.rename(l.id, name);
    this.render();
  }
  async removeList() {
    const l = this.active(); if (!l) return;
    if (!confirm(`Delete watchlist "${l.name}"?`)) return;
    await wlStore.remove(l.id);
    this.render(); this.refreshQuotes();
  }
}

export function validateWatchlistSymbol(raw, existingItems = [], universeMatches = null, maxItems = 500) {
  const symbol = String(raw || '').trim().toUpperCase();
  if (!symbol) return { ok: false, reason: 'empty', symbol: '' };
  if (!/^[A-Z0-9.\-^=]{1,12}$/.test(symbol)) return { ok: false, reason: 'format', symbol };
  const norm = (s) => String(s || '').toUpperCase().replace(/\./g, '-');
  const targetNorm = norm(symbol);
  if ((existingItems || []).some((i) => norm(i.symbol) === targetNorm)) {
    return { ok: false, reason: 'duplicate', symbol };
  }
  if ((existingItems || []).length >= maxItems) return { ok: false, reason: 'limit', symbol };
  if (Array.isArray(universeMatches)) {
    const match = universeMatches.find((m) => {
      const ms = String(m?.symbol || m?.s || '').toUpperCase();
      return ms === symbol || norm(ms) === targetNorm;
    });
    if (!match) return { ok: false, reason: 'not-found', symbol };
    const canonical = String(match.symbol || match.s).toUpperCase();
    if ((existingItems || []).some((i) => norm(i.symbol) === norm(canonical))) {
      return { ok: false, reason: 'duplicate', symbol: canonical };
    }
    return { ok: true, symbol: canonical };
  }
  return { ok: true, symbol };
}

export function wireWatchlistButtons(ui, opts = {}) {
  document.getElementById('wl-import').onclick = () => ui.pasteImport();
  document.getElementById('wl-add-list').onclick = () => ui.createList();
  document.getElementById('wl-rename').onclick = () => ui.renameList();
  document.getElementById('wl-del-list').onclick = () => ui.removeList();
  const inp = document.getElementById('wl-add-input');
  inp.onkeydown = async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const res = await ui.add(inp.value);
    if (res?.ok) {
      inp.value = '';
    } else {
      inp.focus();
      try { inp.select(); } catch { /* ignore */ }
    }
  };
  document.getElementById('btn-wl').onclick = () => (opts.onToggle ? opts.onToggle() : toggleWatchlist());
  document.getElementById('wl-close').onclick = () => (opts.onClose ? opts.onClose() : closeWatchlistDrawer());
  document.getElementById('wl-backdrop').onclick = () => closeWatchlistDrawer();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isNarrowWatchlist() &&
        document.getElementById('watchlist-panel').classList.contains('open')) {
      closeWatchlistDrawer();
    }
  });
  narrowWatchlistMQ().addEventListener('change', (e) => { if (!e.matches) closeWatchlistDrawer(); });
}

export const narrowWatchlistMQ = () => window.matchMedia('(max-width: 1279px)');
export const isNarrowWatchlist = () => narrowWatchlistMQ().matches;

export function openWatchlistDrawer() {
  document.getElementById('watchlist-panel').classList.add('open');
  document.getElementById('wl-backdrop').hidden = false;
}
export function closeWatchlistDrawer() {
  document.getElementById('watchlist-panel').classList.remove('open');
  document.getElementById('wl-backdrop').hidden = true;
}
export function toggleWatchlist() {
  if (isNarrowWatchlist()) {
    document.getElementById('watchlist-panel').classList.contains('open')
      ? closeWatchlistDrawer() : openWatchlistDrawer();
  } else {
    document.getElementById('watchlist-panel').classList.toggle('collapsed');
  }
}
