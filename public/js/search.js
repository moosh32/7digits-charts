// search.js — Global Cmd+K / Ctrl+K Command Palette & full-universe symbol search (13,274 US symbols).
// Searches: Platform Screens, Saved Screens, Active Trade Plans, Recent Symbols, and Nasdaq Trader US directory.
import { api } from './api.js';
import { VIEWS } from './shell.js';
import { scanStore, plansStore } from './state.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class SearchUI {
  constructor(onPick, opts = {}) {
    this.onPick = onPick;
    this.onSelectView = opts.onSelectView || null;
    this.onLoadScreen = opts.onLoadScreen || null;
    this.modal = document.getElementById('search-modal');
    this.input = document.getElementById('search-input');
    this.list = document.getElementById('search-results');
    this.items = [];
    this.sel = 0;
    this._t = null;
    this.recent = JSON.parse(localStorage.getItem('7d.recent') || '[]');
    if (this.input) this.input.placeholder = 'Jump to ticker, screen, saved scan, or plan...';
  }

  open() {
    if (this.isOpen) {
      this.input.focus();
      this.input.select();
      return;
    }
    this._prevFocus = document.activeElement;
    this.modal.hidden = false;
    this.input.value = '';
    this.renderPalette('');
    setTimeout(() => this.input.focus(), 30);
  }
  close() {
    if (this.modal.hidden) return;
    this.modal.hidden = true;
    if (this._prevFocus && typeof this._prevFocus.focus === 'function') {
      try { this._prevFocus.focus(); } catch { /* ignore */ }
    }
    this._prevFocus = null;
  }
  get isOpen() { return !this.modal.hidden; }

  _localMatches(rawQ) {
    const q = String(rawQ || '').trim().toLowerCase();
    const out = [];

    // 1. Platform screens
    for (const v of VIEWS) {
      if (!q || v.label.toLowerCase().includes(q) || v.short.toLowerCase().includes(q) || v.id.includes(q)) {
        out.push({ kind: 'view', id: v.id, symbol: v.short.toUpperCase(), name: `Open ${v.label}`, exchange: v.shortcut });
      }
    }
    // 2. Saved screens
    for (const s of (scanStore.scans || []).slice(0, 6)) {
      if (!q || s.name.toLowerCase().includes(q) || 'saved screen'.includes(q)) {
        out.push({ kind: 'screen', screen: s, symbol: 'SCAN', name: s.name, exchange: 'Saved Screen' });
      }
    }
    // 3. Active manual trade plans
    for (const p of (plansStore.plans || []).filter((x) => x.status === 'watching' || x.status === 'triggered').slice(0, 6)) {
      if (!q || p.symbol.toLowerCase().includes(q) || 'plan'.includes(q)) {
        out.push({ kind: 'symbol', symbol: p.symbol, name: `${p.direction.toUpperCase()} Plan · Entry ${p.entry}`, exchange: 'PLAN' });
      }
    }
    // 4. Recent symbols
    if (!q) {
      for (const sym of this.recent.slice(0, 5)) {
        out.push({ kind: 'symbol', symbol: sym, name: 'Recent symbol', exchange: 'RECENT' });
      }
    }
    return q ? out.slice(0, 6) : out.slice(0, 12);
  }

  renderPalette(rawQ, remote = []) {
    const locals = this._localMatches(rawQ);
    const symItems = remote.map((r) => ({ kind: 'symbol', ...r }));
    this.items = rawQ ? [...symItems, ...locals] : locals;
    this.sel = 0;
    this.draw();
  }

  draw() {
    this.list.innerHTML = '';
    const q = this.input.value.trim().toUpperCase();
    if (!this.items.length) {
      if (/^[A-Z0-9.\-^=]{1,12}$/.test(q)) {
        const li = document.createElement('li');
        li.className = 'sel';
        li.innerHTML = `<span class="s">${esc(q)}</span><span class="n">Open symbol on demand</span><span class="e">DIRECT</span>`;
        li.onclick = () => { this.items = [{ kind: 'symbol', symbol: q }]; this.pick(0); };
        this.list.appendChild(li);
      } else {
        this.list.innerHTML = '<li class="skel">Type any US ticker, screen name, saved scan, or active plan.</li>';
      }
      return;
    }
    this.items.forEach((r, i) => {
      const li = document.createElement('li');
      if (i === this.sel) li.classList.add('sel');
      const kindCls = r.kind === 'view' ? ' cmd-view' : r.kind === 'screen' ? ' cmd-screen' : '';
      const typeTag = r.type && r.type !== 'stock' ? `<span class="sr-type">${esc(r.type.toUpperCase())}</span>` : '';
      const label = r.sector && r.name ? `${r.name} · ${r.sector}` : (r.name || r.sector || '');
      li.innerHTML = `<span class="s${kindCls}">${esc(r.symbol)}</span><span class="n">${esc(label)}</span>${typeTag}<span class="e">${esc(r.exchange || '')}</span>`;
      li.onclick = () => this.pick(i);
      li.onmousemove = () => { this.sel = i; this.draw(); };
      this.list.appendChild(li);
    });
  }

  pick(i) {
    const r = this.items[i ?? this.sel];
    const q = this.input.value.trim().toUpperCase();
    if (r?.kind === 'view' && this.onSelectView) {
      this.close();
      this.onSelectView(r.id);
      return;
    }
    if (r?.kind === 'screen' && this.onLoadScreen) {
      this.close();
      this.onLoadScreen(r.screen);
      return;
    }
    const sym = r?.symbol || (/^[A-Z0-9.\-^=]{1,12}$/.test(q) ? q : null);
    if (!sym) return;
    this.recent = [sym, ...this.recent.filter((s) => s !== sym)].slice(0, 8);
    try { localStorage.setItem('7d.recent', JSON.stringify(this.recent)); } catch { /* */ }
    this.close();
    this.onPick && this.onPick(sym);
  }

  async _runSearch(q, seq) {
    try {
      const remote = await api.search(q, 10);
      if (seq !== this._seq || this.input.value.trim() !== q) return;
      this.renderPalette(q, Array.isArray(remote) ? remote : []);
      // Cold hydration safety: if first exact ticker hit lacks sector, enrich once via symbolInfo
      const upper = q.toUpperCase();
      const first = this.items.find((x) => x.kind === 'symbol' && x.symbol === upper);
      if (first && (!first.name || !first.sector) && /^[A-Z0-9.\-]{1,10}$/.test(upper)) {
        const info = await api.symbolInfo(upper).catch(() => null);
        if (seq !== this._seq || this.input.value.trim() !== q || !info) return;
        let changed = false;
        if (!first.name && info.name) { first.name = info.name; changed = true; }
        if (!first.sector && info.sector) { first.sector = info.sector; changed = true; }
        if (changed) this.draw();
      }
    } catch { /* keep local matches */ }
  }

  wire() {
    this._seq = 0;
    this.input.addEventListener('input', () => {
      clearTimeout(this._t);
      const q = this.input.value.trim();
      const seq = ++this._seq;
      if (!q) { this.renderPalette(''); return; }
      this.renderPalette(q, []);
      this._t = setTimeout(() => this._runSearch(q, seq), 30);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.sel = Math.min(this.sel + 1, Math.max(0, this.items.length - 1));
        this.draw();
        this.list.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.sel = Math.max(this.sel - 1, 0);
        this.draw();
        this.list.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.pick();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    this.modal.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
    document.getElementById('btn-search').onclick = () => this.open();
  }
}
