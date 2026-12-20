// watchlist.js — named lists, CRUD, 5 color tags, sort/filter, live quotes, click-to-chart.
import { api } from './api.js';
import { wlStore } from './state.js';
import { toast } from './tabs.js';
import { dialog, parseTickers } from './ux.js';
import { iconSvg } from './icons.js';

const COLORS = [null, 'red', 'orange', 'yellow', 'green', 'blue'];
// user-toggleable watchlist columns (persisted in localStorage)
const COLS_KEY = '7d.wl.cols.v1';
const COLUMNS = [
  { k: 'chg', label: 'Chg%', title: 'Daily Change %' },
  { k: 'relVol', label: 'RVol', title: 'Relative Volume (vs 20-day avg)' },
  { k: 'atr', label: 'ATR%', title: '14-day ATR %' },
  { k: 'hi52', label: '52wH', title: 'Distance from 52-week High %' },
];
const loadCols = () => {
  try {
    const v = JSON.parse(localStorage.getItem(COLS_KEY));
    if (Array.isArray(v)) return v.filter((k) => COLUMNS.some((c) => c.k === k));
  } catch { /* */ }
  return ['chg'];
};
const COLOR_EN = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', blue: 'Blue' };

export class WatchlistUI {
  constructor(onPick) {
    this.onPick = onPick;
    this.quotes = {};
    this.stats = {};
    this.cols = loadCols();
    this.textFilter = '';
    this.tagFilter = '';
    this.sort = 'manual';
    this._qT = null;
  }

  async init() { await wlStore.load(); this.render(); this.refreshQuotes(); setInterval(() => this.refreshQuotes(), 60000); }

  active() { return wlStore.active(); }

  render() {
    const sel = document.getElementById('wl-select');
    sel.innerHTML = '';
    for (const l of wlStore.lists) {
      const o = document.createElement('option');
      o.value = l.id; o.textContent = l.name;
      if (l.id === wlStore.activeListId) o.selected = true;
      sel.appendChild(o);
    }
    sel.onchange = () => { wlStore.activeListId = sel.value; wlStore.save(); this.render(); this.refreshQuotes(); };
    document.getElementById('wl-filter').oninput = (e) => { this.textFilter = e.target.value.toLowerCase(); this.renderItems(); };
    document.getElementById('wl-sort').onchange = (e) => { this.sort = e.target.value; this.renderItems(); };
    document.querySelectorAll('#wl-tags .tag-filter').forEach((b) => {
      b.classList.toggle('active', (b.dataset.tag || '') === this.tagFilter);
      b.onclick = () => { this.tagFilter = b.dataset.tag || ''; this.render(); };
    });
    this.renderColPicker();
    this.renderItems();
  }

  renderColPicker() {
    const box = document.getElementById('wl-cols');
    if (!box) return;
    box.innerHTML = '<span class="wl-cols-lbl">Cols:</span>';
    document.getElementById('watchlist-panel').classList.toggle('wl-wide', this.cols.length >= 3);
    for (const c of COLUMNS) {
      const b = document.createElement('button');
      b.className = 'col-chip' + (this.cols.includes(c.k) ? ' on' : '');
      b.textContent = c.label; b.title = c.title; b.setAttribute('aria-pressed', this.cols.includes(c.k));
      b.onclick = () => {
        this.cols = this.cols.includes(c.k) ? this.cols.filter((x) => x !== c.k) : COLUMNS.map((x) => x.k).filter((k) => k === c.k || this.cols.includes(k));
        try { localStorage.setItem(COLS_KEY, JSON.stringify(this.cols)); } catch { /* */ }
        this.renderColPicker(); this.renderItems();
      };
      box.appendChild(b);
    }
  }

  cell(k, item) {
    const q = this.quotes[item.symbol], st = this.stats[item.symbol];
    const sg = (v, d = 2, suf = '%') => (v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(d) + suf);
    if (k === 'chg') { const v = q?.changePct ?? st?.changePct; return `<span class="c chg num ${v == null ? '' : v >= 0 ? 'up' : 'dn'}">${sg(v)}</span>`; }
    if (k === 'relVol') { const v = st?.relVol; return `<span class="c num ${v >= 2 ? 'up' : ''}">${v == null ? '—' : v.toFixed(1) + 'x'}</span>`; }
    if (k === 'atr') { const v = st?.atrPct; return `<span class="c num">${v == null ? '—' : v.toFixed(1) + '%'}</span>`; }
    if (k === 'hi52') { const v = st?.distHigh52Pct; return `<span class="c num ${st?.newHigh52 ? 'up nh' : ''}" title="${st?.newHigh52 ? 'New 52-week high' : ''}">${v == null ? '—' : v.toFixed(1) + '%'}</span>`; }
    return '';
  }

  rows() {
    const l = this.active();
    if (!l) return [];
    let items = l.items.slice();
    if (this.tagFilter) items = items.filter((i) => i.color === this.tagFilter);
    if (this.textFilter) items = items.filter((i) => i.symbol.toLowerCase().includes(this.textFilter));
    const q = this.quotes;
    if (this.sort === 'symbol') items.sort((a, b) => a.symbol.localeCompare(b.symbol));
    else if (this.sort === 'change') items.sort((a, b) => (q[b.symbol]?.changePct ?? -1e9) - (q[a.symbol]?.changePct ?? -1e9));
    else if (this.sort === 'relVol') items.sort((a, b) => (this.stats[b.symbol]?.relVol ?? -1) - (this.stats[a.symbol]?.relVol ?? -1));
    else if (this.sort === 'atr') items.sort((a, b) => (this.stats[b.symbol]?.atrPct ?? -1) - (this.stats[a.symbol]?.atrPct ?? -1));
    else if (this.sort === 'hi52') items.sort((a, b) => (this.stats[b.symbol]?.distHigh52Pct ?? -1e9) - (this.stats[a.symbol]?.distHigh52Pct ?? -1e9));
    else if (this.sort === 'volume') items.sort((a, b) => (q[b.symbol]?.volume ?? -1) - (q[a.symbol]?.volume ?? -1));
    return items;
  }

  renderItems() {
    const ul = document.getElementById('wl-items');
    ul.innerHTML = '';
    const rows = this.rows();
    if (!rows.length) {
      ul.innerHTML = '<li class="wl-empty">No symbols in this watchlist.<br>Type a symbol above and press Enter.</li>';
      return;
    }
    for (const item of rows) {
      const li = document.createElement('li');
      li.className = 'wl-row';
      const q = this.quotes[item.symbol];
      const st = this.stats[item.symbol];
      const px = typeof q?.price === 'number' ? q.price : (typeof st?.price === 'number' ? st.price : null);
      li.innerHTML = `
        <span class="sym"><span class="dot ${item.color || ''}" style="${item.color ? '' : 'visibility:hidden'}"></span>${item.symbol}</span>
        <span class="px num">${px != null ? px.toFixed(2) : '—'}</span>
        ${this.cols.map((k) => this.cell(k, item)).join('')}
        <button class="note-btn" title="Edit ticker note" aria-label="Edit note">${iconSvg('edit', { size: 12 })}</button>
        <button class="rm" title="Remove symbol" aria-label="Remove">${iconSvg('close', { size: 12 })}</button>`;
      li.title = item.note || (item.color ? `Flag: ${COLOR_EN[item.color]} (right-click to cycle)` : `${item.symbol} (right-click to flag)`);
      if (item.note) { const n = document.createElement('span'); n.className = 'wl-note'; n.textContent = item.note; li.append(n); }
      li.querySelector('.note-btn').onclick = (e) => { e.stopPropagation(); this.editNote(item); };
      li.onclick = () => {
        if (this.onPick) this.onPick(item.symbol);
        if (isNarrowWatchlist()) closeWatchlistDrawer();
      };
      li.querySelector('.rm').onclick = (e) => { e.stopPropagation(); this.remove(item.symbol); };
      li.oncontextmenu = (e) => { e.preventDefault(); this.cycleColor(item.symbol); };
      ul.appendChild(li);
    }
  }

  async refreshQuotes() {
    const l = this.active();
    if (!l || !l.items.length) return;
    try {
      const syms = l.items.map((i) => i.symbol);
      const [qs, st] = await Promise.all([
        api.quotes(syms, { timeoutMs: 2500 }).catch(() => ({})),
        api.wlStats(syms).catch(() => ({})),
      ]);
      this.quotes = qs || {}; this.stats = st || {};
      this.renderItems();
    } catch { /* keep last */ }
  }

  editNote(item) {
    dialog('Note for ' + item.symbol, (box, close) => {
      const input = document.createElement('textarea'); input.className = 'ux-text'; input.maxLength = 500; input.value = item.note || ''; input.placeholder = 'Entry trigger, stop level, key notes...';
      const save = document.createElement('button'); save.className = 'btn-primary'; save.textContent = 'Save Note';
      save.onclick = async () => { item.note = input.value.trim(); await wlStore.save(); this.renderItems(); close(); };
      const foot = document.createElement('div'); foot.className = 'modal-foot'; foot.append(save); box.append(input, foot);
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
      const save = document.createElement('button'); save.className = 'btn-primary'; save.textContent = 'Add to Watchlist';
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
    symbol = symbol.trim().toUpperCase();
    if (!symbol) return;
    const l = this.active();
    if (!l) { toast('No active watchlist'); return; }
    if (l.items.some((i) => i.symbol === symbol)) { toast(symbol + ' is already in list'); return; }
    if (l.items.length >= 500) { toast('Watchlist limit (500) reached'); return; }
    l.items.push({ symbol, color: null });
    await wlStore.save();
    try {
      const [qs, st] = await Promise.all([api.quotes([symbol]), api.wlStats([symbol]).catch(() => ({}))]);
      this.quotes = { ...this.quotes, ...qs }; this.stats = { ...this.stats, ...(st || {}) };
    } catch { /* */ }
    this.renderItems();
  }

  async remove(symbol) {
    const l = this.active(); if (!l) return;
    l.items = l.items.filter((i) => i.symbol !== symbol);
    await wlStore.save(); this.renderItems();
  }

  async cycleColor(symbol) {
    const l = this.active(); if (!l) return;
    const item = l.items.find((i) => i.symbol === symbol); if (!item) return;
    const i = COLORS.indexOf(item.color);
    item.color = COLORS[(i + 1) % COLORS.length];
    await wlStore.save(); this.renderItems();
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

export function wireWatchlistButtons(ui) {
  document.getElementById('wl-import').onclick = () => ui.pasteImport();
  document.getElementById('wl-add-list').onclick = () => ui.createList();
  document.getElementById('wl-rename').onclick = () => ui.renameList();
  document.getElementById('wl-del-list').onclick = () => ui.removeList();
  const inp = document.getElementById('wl-add-input');
  inp.onkeydown = (e) => { if (e.key === 'Enter') { ui.add(inp.value); inp.value = ''; } };
  document.getElementById('btn-wl').onclick = () => toggleWatchlist();
  document.getElementById('wl-close').onclick = () => closeWatchlistDrawer();
  document.getElementById('wl-backdrop').onclick = () => closeWatchlistDrawer();
  // Esc closes the drawer on narrow screens
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isNarrowWatchlist() &&
        document.getElementById('watchlist-panel').classList.contains('open')) {
      closeWatchlistDrawer();
    }
  });
  // leaving narrow mode resets drawer state
  narrowWatchlistMQ().addEventListener('change', (e) => { if (!e.matches) closeWatchlistDrawer(); });
}

// ── <=1280px drawer behavior (wide screens keep the collapse toggle) ──
export const narrowWatchlistMQ = () => window.matchMedia('(max-width: 1280px)');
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
