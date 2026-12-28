// workspace-panels.js — Workspace Pro side panels (Reference Screen 6):
// 1. FocusDockUI: compact left Focus / Stalk watchlist linked to all Workspace panels.
// 2. SymbolSidePanelsUI: right-rail Active Alerts (for current symbol) + Symbol Details drawer.
// Strict provenance rule: every price/metric displays its source + asOf; missing sector/industry
// is labeled honestly as source pending, never fabricated.
import { iconSvg } from './icons.js';
import { logoChip } from './logos.js';
import { wlStore } from './state.js';
import { resolveFocusDockItems } from './watchlist-categories.js';
import { formatPrice, formatSignedPct, formatCompact, formatSnapshotDate } from './metrics.js';
import { sortChooserHTML, wireSortChooser, nextListSort, sortListRows, listSortLabel, formatListMetric, listSortValue, listMetricClass, loadSortPref, loadDirPref, savePref, clampWidth } from './list-sort.js';

const LS_FOCUS_SRC = '7d.focus.dock.src.v1';
const LS_FOCUS_OPEN = '7d.focus.dock.open.v1';
const LS_FOCUS_W = '7d.focus.dock.width.v1';
export const FD_MIN_W = 170;
export const FD_MAX_W = 460;
export const FD_DEFAULT_W = 210;
export const clampDockWidth = (px) => clampWidth(px, FD_MIN_W, FD_MAX_W, FD_DEFAULT_W);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class FocusDockUI {
  constructor(opts = {}) {
    this.onPick = opts.onPick || (() => {});
    this.getQuotes = opts.getQuotes || (() => ({}));
    this.getStats = opts.getStats || (() => ({}));
    this.getActiveSymbol = opts.getActiveSymbol || (() => null);
    this.onResize = opts.onResize || (() => {});
    this.api = opts.api || null;
    this.sort = loadSortPref('7d.focusDock.sort.v1', 'chg');
    this.dir = loadDirPref('7d.focusDock.dir.v1');
    this.sortOpen = false;
    this.ownStats = {};
    this._statsReq = '';
    this.width = this._loadWidth();
    this.sourceId = this._loadSource();
    this.collapsed = this._loadCollapsed();
    this.scanResults = null; // { title, items: [{ symbol, price, changePct, note }] }
  }

  _loadWidth() {
    try { return clampDockWidth(Number(localStorage.getItem(LS_FOCUS_W)) || FD_DEFAULT_W); } catch { return FD_DEFAULT_W; }
  }
  applyWidth(px) {
    this.width = clampDockWidth(px);
    document.documentElement.style.setProperty('--fd-w', `${this.width}px`);
  }
  _loadSource() {
    try { return localStorage.getItem(LS_FOCUS_SRC) || '__focus__'; } catch { return '__focus__'; }
  }
  _loadCollapsed() {
    try {
      const v = localStorage.getItem(LS_FOCUS_OPEN);
      if (v === '0') return true;
      if (v === '1') return false;
    } catch { /* ignore */ }
    return window.innerWidth < 1360;
  }

  setScanResults(title, rows = []) {
    const items = rows.map((r) => ({ ...r,
      symbol: r.symbol,
      price: typeof r.price === 'number' ? r.price : null,
      changePct: typeof r.changePct === 'number' ? (r.changePct) : (typeof r.chg === 'number' ? r.chg : null),
      note: r.name || r.detail || '',
      color: null,
    }));
    this.scanResults = { title: title || 'Scan Results', items };
    this.sourceId = '__scan__';
    this.collapsed = false;
    try {
      localStorage.setItem(LS_FOCUS_OPEN, '1');
    } catch { /* ignore */ }
    this.render();
    this.onResize();
  }

  getActiveSymbols() {
    if (this.sourceId === '__scan__' && this.scanResults?.items?.length) {
      return this.scanResults.items.map((it) => it.symbol);
    }
    return null;
  }

  async _ensureStats(symbols) {
    if (!this.api?.wlStats) return;
    const missing = [...new Set(symbols)].filter((s) => !(s in this.ownStats)).slice(0, 300);
    if (!missing.length) return;
    const key = missing.join(',');
    if (key === this._statsReq) return;
    this._statsReq = key;
    try {
      const st = await this.api.wlStats(missing);
      for (const s of missing) this.ownStats[s] = st?.[s] || {};
      this.render();
    } catch { /* keep last; sort falls back to row data */ }
  }

  _wireResizer(el) {
    const handle = el.querySelector('.fd-resizer');
    if (!handle) return;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startW = el.getBoundingClientRect().width || this.width;
      handle.classList.add('dragging');
      document.body.classList.add('fd-resizing');
      const onMove = (ev) => this.applyWidth(startW + (ev.clientX - startX)); // drag right widens left dock
      const onUp = () => {
        handle.classList.remove('dragging');
        document.body.classList.remove('fd-resizing');
        savePref(LS_FOCUS_W, this.width);
        this.onResize();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    handle.addEventListener('dblclick', () => {
      this.applyWidth(FD_DEFAULT_W);
      savePref(LS_FOCUS_W, this.width);
      this.onResize();
    });
    handle.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      this.applyWidth(this.width + (e.key === 'ArrowRight' ? 16 : -16));
      savePref(LS_FOCUS_W, this.width);
      this.onResize();
    });
  }

  toggle(force = null) {
    this.collapsed = force != null ? !force : !this.collapsed;
    try { localStorage.setItem(LS_FOCUS_OPEN, this.collapsed ? '0' : '1'); } catch { /* */ }
    this.applyVisibility();
    this.onResize();
  }

  applyVisibility() {
    const el = document.getElementById('focus-dock');
    const btn = document.getElementById('btn-focus-dock');
    if (el) el.classList.toggle('collapsed', this.collapsed);
    if (btn) btn.classList.toggle('active', !this.collapsed);
  }

  render() {
    const el = document.getElementById('focus-dock');
    if (!el) return;
    this.applyVisibility();

    const isScan = this.sourceId === '__scan__' && this.scanResults?.items?.length;
    const resolved = isScan
      ? { title: this.scanResults.title, items: this.scanResults.items }
      : resolveFocusDockItems(wlStore.lists, this.sourceId === '__scan__' ? '__focus__' : this.sourceId);
    const { title, items: rawItems } = resolved;
    const quotes = this.getQuotes();
    const stats = { ...this.ownStats, ...this.getStats() };
    const activeSym = this.getActiveSymbol();
    this._ensureStats(rawItems.map((i) => i.symbol));
    const merged = rawItems.map((it) => ({ ...it, ...(stats[it.symbol] || {}),
      price: quotes[it.symbol]?.price ?? stats[it.symbol]?.price ?? it.price,
      changePct: quotes[it.symbol]?.changePct ?? stats[it.symbol]?.changePct ?? it.changePct }));
    const items = sortListRows(merged, this.sort, this.dir);
    const metricId = this.sort;

    el.innerHTML = `
      <div class="fd-head">
        <span class="fd-title">${iconSvg('activity', { size: 13 })}<span title="${esc(title)}">${esc(title)}</span><b class="fd-cnt num">${items.length}</b></span>
        <select id="fd-src" class="fd-select" aria-label="Side list source" title="Choose side list source">
          ${this.scanResults?.items?.length ? `<option value="__scan__"${isScan ? ' selected' : ''}>Scan: ${esc(this.scanResults.title)} (${this.scanResults.items.length})</option>` : ''}
          <option value="__focus__"${!isScan && this.sourceId === '__focus__' ? ' selected' : ''}>Stalk / Flagged</option>
          ${(wlStore.lists || []).map((l) => `<option value="${esc(l.id)}"${!isScan && this.sourceId === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}
        </select>
      </div>
      <div class="ls-toolbar fd-toolbar">${sortChooserHTML({ sort: this.sort, dir: this.dir, open: this.sortOpen })}</div>
      <div class="fd-cols ls-col-head num"><span>Symbol</span><span>Last</span><span>${listSortLabel(metricId)}</span></div>
      <ul class="fd-list">
        ${!items.length ? `<li class="fd-empty">Assign items to <b>STALK</b> or flag a symbol to populate this list.</li>` : items.map((it) => {
          const px = typeof it.price === 'number' ? it.price : null;
          const mv = listSortValue(it, metricId);
          const isAct = activeSym && activeSym === it.symbol;
          return `
            <li class="fd-row${isAct ? ' active-row' : ''}" data-symbol="${esc(it.symbol)}" title="${esc(it.note || it.symbol)}">
              <span class="fd-sym">
                <span class="dot ${it.color || ''}" style="${it.color ? '' : 'visibility:hidden'}"></span>
                <b>${esc(it.symbol)}</b>
              </span>
              <span class="fd-px num">${px != null ? formatPrice(px) : '—'}</span>
              <span class="fd-chg num ${listMetricClass(metricId, mv)}" data-metric="${metricId}">${formatListMetric(metricId, mv)}</span>
            </li>
          `;
        }).join('')}
      </ul>
      <div class="fd-resizer" role="separator" aria-orientation="vertical" aria-label="Resize side list panel"
        title="Drag to resize panel · Double-click to reset" tabindex="0"></div>
    `;

    const sel = el.querySelector('#fd-src');
    if (sel) {
      sel.onchange = () => {
        this.sourceId = sel.value;
        if (this.sourceId !== '__scan__') {
          try { localStorage.setItem(LS_FOCUS_SRC, this.sourceId); } catch { /* */ }
        }
        this.render();
      };
    }
    el.querySelectorAll('.fd-row[data-symbol]').forEach((row) => {
      row.onclick = () => this.onPick(row.dataset.symbol);
    });
    wireSortChooser(el, {
      onToggle: () => { this.sortOpen = !this.sortOpen; this.render(); },
      onPick: (id) => {
        const next = nextListSort(this.sort, this.dir, id);
        this.sort = next.sort; this.dir = next.dir; this.sortOpen = false;
        savePref('7d.focusDock.sort.v1', this.sort); savePref('7d.focusDock.dir.v1', this.dir);
        this.render();
      },
    });
    this._wireResizer(el);
    this.applyWidth(this.width);
  }
}

export class SymbolSidePanelsUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.adapters = opts.adapters;
    this.alerts = opts.alerts;
    this.onOpenTokenModal = opts.onOpenTokenModal || (() => {});
    this.currentSymbol = null;
    this.info = null;
    this.quote = null;
    this.alertTab = 'active';
  }

  async updateSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    this.currentSymbol = sym;
    this.renderAlerts();
    this.renderDetails(true);

    const [infoRes, qEnv] = await Promise.all([
      this.api.symbolInfo(sym).catch(() => null),
      this.adapters.quotes.getBatch([sym], { preferSnapshotFirst: true }).catch(() => null),
    ]);
    if (this.currentSymbol !== sym) return;
    this.info = infoRes;
    this.quote = qEnv?.ok ? qEnv.data?.[sym] : null;
    this.renderDetails(false);
  }

  renderAlerts() {
    const box = document.getElementById('ws-alerts-drawer');
    if (!box) return;
    const sym = this.currentSymbol || '';
    const serverOk = Boolean(this.api?.state?.serverOk);
    const allAlerts = this.alerts?.alerts || [];
    const allEvents = this.alerts?.events || [];
    const symActive = allAlerts.filter((a) => a.symbol === sym && a.status === 'active');
    const symFired = allEvents.filter((e) => e.symbol === sym);

    box.innerHTML = `
      <div class="ws-side-head">
        <span class="ws-side-title">Alerts · <b class="num">${esc(sym || '—')}</b></span>
        <button type="button" class="ws-side-btn" id="ws-al-add" title="Create alert for ${esc(sym)}">${iconSvg('plus', { size: 12 })} Alert</button>
      </div>
      <div class="ws-al-tabs">
        <button type="button" class="${this.alertTab === 'active' ? 'active' : ''}" data-al-tab="active">Active ${symActive.length}</button>
        <button type="button" class="${this.alertTab === 'fired' ? 'active' : ''}" data-al-tab="fired">Fired ${symFired.length}</button>
      </div>
      <div class="ws-al-body">
        ${!serverOk ? `
          <div class="ws-side-empty">
            <span>Server sync required for alerts</span>
            <button type="button" class="rp-empty-act" id="ws-al-tok">Configure token</button>
          </div>
        ` : this.alertTab === 'active' ? (
          symActive.length
            ? symActive.slice(0, 8).map((a) => `<div class="ws-al-item"><span>${esc(a.type)}</span><b class="num">${esc(a.value)}</b></div>`).join('')
            : `<div class="ws-side-empty"><span>No active alerts for ${esc(sym)}</span><button type="button" class="rp-empty-act" id="ws-al-empty-add">New alert</button></div>`
        ) : (
          symFired.length
            ? symFired.slice(0, 8).map((e) => `<div class="ws-al-item"><span>${esc(e.label)}</span><span class="num">${esc(String(e.firedAt || '').slice(5, 10))}</span></div>`).join('')
            : `<div class="ws-side-empty"><span>No fired alerts for ${esc(sym)}</span><button type="button" class="rp-empty-act" id="ws-al-empty-add">New alert</button></div>`
        )}
      </div>
    `;

    box.querySelectorAll('[data-al-tab]').forEach((b) => {
      b.onclick = () => { this.alertTab = b.dataset.alTab; this.renderAlerts(); };
    });
    const addBtn = box.querySelector('#ws-al-add');
    if (addBtn) addBtn.onclick = () => this.alerts?.open({ symbol: sym });
    const emptyAdd = box.querySelector('#ws-al-empty-add');
    if (emptyAdd) emptyAdd.onclick = () => this.alerts?.open({ symbol: sym });
    const tokBtn = box.querySelector('#ws-al-tok');
    if (tokBtn) tokBtn.onclick = () => this.onOpenTokenModal();
  }

  renderDetails(loading = false) {
    const targets = [
      document.getElementById('ws-symbol-details'),
      document.getElementById('ws-details-full'),
    ].filter(Boolean);
    if (!targets.length) return;
    const sym = this.currentSymbol || '—';
    const info = this.info;
    const q = this.quote;

    const px = typeof q?.price === 'number' ? q.price : (typeof info?.price === 'number' ? info.price : null);
    const chg = typeof q?.changePct === 'number' ? q.changePct : (typeof info?.changePct === 'number' ? info.changePct : null);
    const src = q?.source || info?.source || 'Unavailable';
    const asOf = q?.asOf || info?.asOf || null;
    const chgCls = chg == null ? '' : chg >= 0 ? 'up' : 'dn';
    const exchange = info?.exchange || 'US';
    const secType = (info?.type || 'stock').toUpperCase();
    const sectorLine = (info?.sector || info?.industry)
      ? [info.sector, info.industry].filter(Boolean).join(' · ')
      : 'Sector / Industry pending';
    const er = info?.nextEarnings;
    const erLine = er
      ? `ER ${er.date}${er.timing && er.timing !== 'TBD' ? ' ' + er.timing : ''}${er.daysUntil != null ? ` (${er.daysUntil === 0 ? 'today' : er.daysUntil + 'd'})` : ''}`
      : null;

    const html = `
      <div class="ws-side-head">
        <span class="ws-side-title">Details</span>
        <span class="sd-type-txt">${esc(secType)}</span>
      </div>
      <div class="sd-body">
        <div class="sd-id-row">
          ${logoChip(sym, 'sd-avatar')}
          <div class="sd-id-meta">
            <div class="sd-sym-line"><b>${esc(sym)}</b><span class="sd-exch">${esc(exchange)}</span></div>
            <div class="sd-name" title="${esc(info?.name || sym)}">${esc(loading ? 'Loading...' : (info?.name || sym))}</div>
            <div class="sd-sector ${info?.sector || info?.industry ? '' : 'pending'}" title="${esc(info?.metadataSource ? `Source: ${info.metadataSource}` : 'Classification source pending')}">${esc(sectorLine)}</div>
          </div>
        </div>

        <div class="sd-price-block num">
          <span class="sd-price" data-sd="price">${px != null ? formatPrice(px) : '—'}</span>
          <span class="sd-ccy">USD</span>
          <span class="sd-chg ${chgCls}" data-sd="chg">${chg != null ? formatSignedPct(chg) : '—'}</span>
        </div>

        <div class="sd-provenance num">
          <span>${esc(src)}${asOf ? ` · ${formatSnapshotDate(asOf)}` : ''}</span>
          ${info && !info.inSnapshot ? `<span class="sd-ext-tag" title="${esc(info.exclusionReason || 'Outside EOD snapshot')}">Outside snapshot</span>` : ''}
          ${erLine ? `<span class="sd-er-tag${er.isNear ? ' near' : ''}" title="${esc(`Source: ${er.source}${er.epsForecast ? ' · EPS est ' + er.epsForecast : ''}`)}">${esc(erLine)}</span>` : ''}
        </div>

        <div class="sd-metrics num">
          <div class="sd-kv"><span>Mkt Cap</span><b>${info?.marketCap ? '$' + formatCompact(info.marketCap) : '—'}</b></div>
          <div class="sd-kv"><span>$ Vol 50d</span><b>${info?.avgDollarVolume50 != null ? '$' + formatCompact(info.avgDollarVolume50) : '—'}</b></div>
          <div class="sd-kv"><span>52w High</span><b>${info?.hi52 != null ? formatPrice(info.hi52) : '—'}</b></div>
          <div class="sd-kv"><span>Off High</span><b data-sd="dist52w" class="${info?.distHigh52Pct != null && info.distHigh52Pct >= -5 ? 'up' : ''}">${info?.distHigh52Pct != null ? info.distHigh52Pct.toFixed(1) + '%' : '—'}</b></div>
          <div class="sd-kv"><span>Rel Vol</span><b data-sd="relVol">${info?.relVol != null ? info.relVol.toFixed(1) + 'x' : '—'}</b></div>
          <div class="sd-kv"><span>APTR %</span><b data-sd="atr">${info?.atrPct != null ? info.atrPct.toFixed(2) + '%' : '—'}</b></div>
          <div class="sd-kv"><span>Day O/H/L</span><b data-sd="ohl">${info?.dayOpen != null ? [info.dayOpen, info.dayHigh, info.dayLow].map((v) => v != null ? formatPrice(v) : '—').join(' / ') : '—'}</b></div>
          <div class="sd-kv"><span>Volume</span><b data-sd="volume">${info?.volume != null ? formatCompact(info.volume) : '—'}</b></div>
          <div class="sd-kv"><span>Bid × Ask</span><b data-sd="ba">—</b></div>
          <div class="sd-kv"><span>From Open</span><b data-sd="fromOpen">—</b></div>
        </div>
      </div>
    `;
    for (const box of targets) box.innerHTML = html;
  }

  // Live tick paint for the details panel (active symbol only, from main.js).
  applyLive(symbol, m) {
    if (!m || symbol !== this.currentSymbol) return;
    const set = (key, txt, cls) => document.querySelectorAll(`[data-sd="${key}"]`).forEach((el) => {
      el.textContent = txt;
      if (cls != null) { el.classList.toggle('up', cls > 0); el.classList.toggle('dn', cls < 0); }
    });
    if (m.price != null) set('price', formatPrice(m.price));
    if (m.changePct != null) set('chg', formatSignedPct(m.changePct), Math.sign(m.changePct));
    if (m.dist52w != null) set('dist52w', m.dist52w.toFixed(1) + '%');
    if (m.relVol != null) set('relVol', m.relVol.toFixed(1) + 'x');
    if (m.atr != null) set('atr', m.atr.toFixed(2) + '%');
    if (m.dayOpen != null) set('ohl', [m.dayOpen, m.dayHigh, m.dayLow].map((v) => v != null ? formatPrice(v) : '—').join(' / '));
    if (m.volume != null) set('volume', formatCompact(m.volume));
    if (m.bid != null && m.ask != null) set('ba', `${formatPrice(m.bid)} × ${formatPrice(m.ask)}`);
    if (m.fromOpen != null) set('fromOpen', formatSignedPct(m.fromOpen), Math.sign(m.fromOpen));
  }
}
