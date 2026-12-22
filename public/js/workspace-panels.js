// workspace-panels.js — Workspace Pro side panels (Reference Screen 6):
// 1. FocusDockUI: compact left Stalk / Side List dock linked to all Workspace panels.
// 2. SymbolSidePanelsUI: right-rail Active Alerts (for current symbol) + Symbol Details drawer.
// Strict provenance rule: every price/metric displays its source + asOf; missing sector/industry
// is labeled honestly as source pending, never fabricated.
import { iconSvg } from './icons.js';
import { logoChip } from './logos.js';
import { wlStore } from './state.js';
import { resolveFocusDockItems } from './watchlist-categories.js';
import { formatPrice, formatSignedPct, formatCompact, formatSnapshotDate } from './metrics.js';

const LS_FOCUS_SRC = '7d.focus.dock.src.v1';
const LS_FOCUS_OPEN = '7d.focus.dock.open.v1';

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
    this.sourceId = this._loadSource();
    this.collapsed = this._loadCollapsed();
    this.scanResults = null; // { title, items: [{ symbol, price, changePct, note }] }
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
    // Clean state default: side list dock starts collapsed so only one deep panel is open.
    return true;
  }

  setScanResults(title, rows = []) {
    const items = rows.map((r) => ({
      symbol: r.symbol,
      price: typeof r.price === 'number' ? r.price : null,
      changePct: typeof r.changePct === 'number' ? r.changePct : null,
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
    if (btn) {
      btn.classList.toggle('active', !this.collapsed);
      btn.setAttribute('aria-pressed', String(!this.collapsed));
    }
  }

  render() {
    const el = document.getElementById('focus-dock');
    if (!el) return;
    this.applyVisibility();

    const isScan = this.sourceId === '__scan__' && this.scanResults?.items?.length;
    const resolved = isScan
      ? { title: this.scanResults.title, items: this.scanResults.items }
      : resolveFocusDockItems(wlStore.lists, this.sourceId === '__scan__' ? '__focus__' : this.sourceId);
    const { title, items } = resolved;
    const quotes = this.getQuotes();
    const stats = this.getStats();
    const activeSym = this.getActiveSymbol();

    el.innerHTML = `
      <div class="fd-head">
        <span class="fd-title">${iconSvg('activity', { size: 13 })}<span title="${esc(title)}">${esc(title)}</span><b class="fd-cnt num">${items.length}</b></span>
        <select id="fd-src" class="fd-select" aria-label="Side list source" title="Choose side list source">
          ${this.scanResults?.items?.length ? `<option value="__scan__"${isScan ? ' selected' : ''}>Scan: ${esc(this.scanResults.title)} (${this.scanResults.items.length})</option>` : ''}
          <option value="__focus__"${!isScan && this.sourceId === '__focus__' ? ' selected' : ''}>Stalk / Flagged</option>
          ${(wlStore.lists || []).map((l) => `<option value="${esc(l.id)}"${!isScan && this.sourceId === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}
        </select>
      </div>
      <div class="fd-cols"><span>Symbol</span><span>Last / Chg%</span></div>
      <ul class="fd-list">
        ${!items.length ? `<li class="fd-empty">Assign items to <b>STALK</b> or flag a symbol to populate this list.</li>` : items.map((it) => {
          const q = quotes[it.symbol];
          const st = stats[it.symbol];
          const px = typeof q?.price === 'number' ? q.price : (typeof st?.price === 'number' ? st.price : (typeof it.price === 'number' ? it.price : null));
          const chg = typeof q?.changePct === 'number' ? q.changePct : (typeof st?.changePct === 'number' ? st.changePct : (typeof it.changePct === 'number' ? it.changePct : null));
          const isAct = activeSym && activeSym === it.symbol;
          return `
            <li class="fd-row${isAct ? ' active-row' : ''}" data-symbol="${esc(it.symbol)}" tabindex="0" title="${esc(it.note || it.symbol)}">
              <span class="fd-sym">
                <span class="dot ${it.color || ''}" style="${it.color ? '' : 'visibility:hidden'}"></span>
                <b>${esc(it.symbol)}</b>
              </span>
              <span class="fd-vals num">
                <span class="fd-px">${px != null ? formatPrice(px) : '—'}</span>
                <span class="fd-chg ${chg == null ? '' : chg >= 0 ? 'up' : 'dn'}">${chg != null ? formatSignedPct(chg) : '—'}</span>
              </span>
            </li>
          `;
        }).join('')}
      </ul>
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
      row.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onPick(row.dataset.symbol); }
      };
    });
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
    this.error = null;
    this.alertTab = 'active';
  }

  async updateSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    this.currentSymbol = sym;
    this.error = null;
    this.renderAlerts();
    this.renderDetails(true);

    let infoErr = null;
    let quoteErr = null;
    const [infoRes, qEnv] = await Promise.all([
      this.api.symbolInfo(sym).catch((e) => { infoErr = e; return null; }),
      this.adapters.quotes.getBatch([sym], { preferSnapshotFirst: true }).catch((e) => { quoteErr = e; return null; }),
    ]);
    if (this.currentSymbol !== sym) return;
    this.info = infoRes;
    this.quote = qEnv?.ok ? qEnv.data?.[sym] : null;
    this.error = (!infoRes && !this.quote && (infoErr || quoteErr))
      ? (infoErr?.message || quoteErr?.message || 'Unable to load symbol details')
      : null;
    this.renderDetails(false);
  }

  renderAlerts() {
    const box = document.getElementById('ws-alerts-drawer');
    if (!box) return;
    const sym = this.currentSymbol || '';
    const serverOk = Boolean(this.api?.state?.serverOk);
    const loading = Boolean(this.alerts?.loading);
    const errMsg = this.alerts?.error || null;
    const allAlerts = this.alerts?.alerts || [];
    const allEvents = this.alerts?.events || [];
    const symActive = allAlerts.filter((a) => a.symbol === sym && a.status === 'active');
    const symFired = allEvents.filter((e) => e.symbol === sym);
    const asOfStr = this.alerts?.snapshotAsOf ? `EOD · ${formatSnapshotDate(this.alerts.snapshotAsOf)}` : 'EOD daily · not real-time';

    const skelAlerts = Array.from({ length: 4 }, () => `
      <div class="ws-al-item ws-al-skel" aria-hidden="true">
        <span class="skel-bar" style="width:96px;height:12px"></span>
        <span class="skel-bar" style="width:48px;height:12px"></span>
      </div>
    `).join('');

    box.innerHTML = `
      <div class="ws-side-head">
        <span class="ws-side-title">Alerts · <b class="num">${esc(sym || '—')}</b></span>
        <button type="button" class="ws-side-btn" id="ws-al-add" title="Create alert for ${esc(sym)}">${iconSvg('plus', { size: 12 })} Alert</button>
      </div>
      <div class="ws-al-tabs">
        <button type="button" class="${this.alertTab === 'active' ? 'active' : ''}" data-al-tab="active">Active ${symActive.length}</button>
        <button type="button" class="${this.alertTab === 'fired' ? 'active' : ''}" data-al-tab="fired">Fired ${symFired.length}</button>
      </div>
      <div class="ws-al-asof num">${esc(asOfStr)}</div>
      <div class="ws-al-body">
        ${!serverOk ? `
          <div class="ws-side-empty">
            <span>Server sync required for alerts</span>
            <button type="button" class="rp-empty-act" id="ws-al-tok">Configure token</button>
          </div>
        ` : loading && !allAlerts.length && !allEvents.length ? skelAlerts
        : errMsg ? `
          <div class="ws-side-empty rp-err">
            <span>${esc(errMsg)}</span>
            <button type="button" class="rp-empty-act" id="ws-al-retry">Retry</button>
          </div>
        ` : this.alertTab === 'active' ? (
          symActive.length
            ? symActive.slice(0, 8).map((a) => `<div class="ws-al-item"><span>${esc(a.type)}</span><b class="num">${esc(a.value)}</b></div>`).join('')
            : `<div class="ws-side-empty"><span>No active alerts for ${esc(sym || 'symbol')}</span><button type="button" class="rp-empty-act" id="ws-al-empty-add">New alert</button></div>`
        ) : (
          symFired.length
            ? symFired.slice(0, 8).map((e) => `<div class="ws-al-item"><span>${esc(e.label)}</span><span class="num">${esc(String(e.firedAt || '').slice(5, 10))}</span></div>`).join('')
            : `<div class="ws-side-empty"><span>No fired alerts for ${esc(sym || 'symbol')}</span><button type="button" class="rp-empty-act" id="ws-al-empty-add">New alert</button></div>`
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
    const retryBtn = box.querySelector('#ws-al-retry');
    if (retryBtn) retryBtn.onclick = async () => { await this.alerts?.reload(); this.renderAlerts(); };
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

    if (!this.currentSymbol) {
      const emptyHtml = `
        <div class="ws-side-head"><span class="ws-side-title">Details</span></div>
        <div class="ws-side-empty"><span>Select any symbol to view details</span></div>
      `;
      for (const box of targets) box.innerHTML = emptyHtml;
      return;
    }

    if (!loading && this.error) {
      const errHtml = `
        <div class="ws-side-head"><span class="ws-side-title">Details · <b class="num">${esc(sym)}</b></span></div>
        <div class="ws-side-empty rp-err">
          <span>${esc(this.error)}</span>
          <button type="button" class="rp-empty-act" data-sd-retry="1">Retry</button>
        </div>
      `;
      for (const box of targets) {
        box.innerHTML = errHtml;
        box.querySelector('[data-sd-retry]')?.addEventListener('click', () => this.updateSymbol(sym));
      }
      return;
    }

    const px = typeof q?.price === 'number' ? q.price : (typeof info?.price === 'number' ? info.price : null);
    const chg = typeof q?.changePct === 'number' ? q.changePct : (typeof info?.changePct === 'number' ? info.changePct : null);
    const src = q?.source || info?.source || (loading ? 'Loading...' : 'Unavailable');
    const asOf = q?.asOf || info?.asOf || null;
    const chgCls = chg == null ? '' : chg >= 0 ? 'up' : 'dn';
    const exchange = info?.exchange || 'US';
    const secType = (info?.type || 'stock').toUpperCase();
    const sectorLine = (info?.sector || info?.industry)
      ? [info.sector, info.industry].filter(Boolean).join(' · ')
      : (loading ? '' : 'Sector / Industry pending');
    const er = info?.nextEarnings;
    const erLine = er
      ? `ER ${er.date}${er.timing && er.timing !== 'TBD' ? ' ' + er.timing : ''}${er.daysUntil != null ? ` (${er.daysUntil === 0 ? 'today' : er.daysUntil + 'd'})` : ''}`
      : null;

    const skel = (w, h = 12) => `<span class="skel-bar" style="width:${w}px;height:${h}px"></span>`;
    const isFreshLoad = loading && (!info || info.symbol !== sym);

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
            <div class="sd-name" title="${esc(info?.name || sym)}">${isFreshLoad ? skel(120, 12) : esc(info?.name || sym)}</div>
            <div class="sd-sector ${info?.sector || info?.industry ? '' : 'pending'}" title="${esc(info?.metadataSource ? `Source: ${info.metadataSource}` : 'Classification source pending')}">${isFreshLoad ? skel(96, 11) : esc(sectorLine)}</div>
          </div>
        </div>

        <div class="sd-price-block num">
          <span class="sd-price">${isFreshLoad ? skel(68, 18) : (px != null ? formatPrice(px) : '—')}</span>
          <span class="sd-ccy">USD</span>
          <span class="sd-chg ${chgCls}">${isFreshLoad ? skel(44, 13) : (chg != null ? formatSignedPct(chg) : '—')}</span>
        </div>

        <div class="sd-provenance num">
          <span>${esc(src)}${asOf ? ` · ${formatSnapshotDate(asOf)}` : ''}</span>
          ${info && !info.inSnapshot ? `<span class="sd-ext-tag" title="${esc(info.exclusionReason || 'Outside EOD snapshot')}">Outside snapshot</span>` : ''}
          ${erLine ? `<span class="sd-er-tag${er.isNear ? ' near' : ''}" title="${esc(`Source: ${er.source}${er.epsForecast ? ' · EPS est ' + er.epsForecast : ''}`)}">${esc(erLine)}</span>` : ''}
        </div>

        <div class="sd-metrics num">
          <div class="sd-kv"><span>Mkt Cap</span><b>${isFreshLoad ? skel(44) : (info?.marketCap ? '$' + formatCompact(info.marketCap) : '—')}</b></div>
          <div class="sd-kv"><span>$ Vol 50d</span><b>${isFreshLoad ? skel(44) : (info?.avgDollarVolume50 != null ? '$' + formatCompact(info.avgDollarVolume50) : '—')}</b></div>
          <div class="sd-kv"><span>52w High</span><b>${isFreshLoad ? skel(44) : (info?.hi52 != null ? formatPrice(info.hi52) : '—')}</b></div>
          <div class="sd-kv"><span>Off High</span><b class="${info?.distHigh52Pct != null && info.distHigh52Pct >= -5 ? 'up' : ''}">${isFreshLoad ? skel(40) : (info?.distHigh52Pct != null ? info.distHigh52Pct.toFixed(1) + '%' : '—')}</b></div>
          <div class="sd-kv"><span>Rel Vol</span><b>${isFreshLoad ? skel(36) : (info?.relVol != null ? info.relVol.toFixed(1) + 'x' : '—')}</b></div>
          <div class="sd-kv"><span>APTR %</span><b>${isFreshLoad ? skel(40) : (info?.atrPct != null ? info.atrPct.toFixed(2) + '%' : '—')}</b></div>
        </div>
      </div>
    `;
    for (const box of targets) box.innerHTML = html;
  }
}
