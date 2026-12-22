// right-panel.js — TradingView-clean Right Icon Rail, Collapsible Deep Panels,
// Draggable Symbol Details Splitter, Watchlist Overflow Menu, and Industry Peers Panel.
// Zero external dependencies; pure helpers exported for offline unit tests.
import { iconSvg } from './icons.js';
import { logoChip } from './logos.js';
import { formatPrice, formatSignedPct, formatSnapshotDate } from './metrics.js';

export const LS_RP_TAB = '7d.rightPanel.tab.v1';
export const LS_RP_COLLAPSED = '7d.rightPanel.collapsed.v1';
export const LS_RP_DETAILS_H = '7d.rightPanel.detailsH.v1';
export const LS_RP_WIDTH = '7d.rightPanel.width.v1';
export const LS_PEERS_SORT = '7d.peers.sort.v1';

export const DEFAULT_DETAILS_HEIGHT = 188;
export const MIN_DETAILS_HEIGHT = 96;
export const MAX_DETAILS_RATIO = 0.62;
export const DEFAULT_PANEL_WIDTH = 280;
export const MIN_PANEL_WIDTH = 240;
export const MAX_PANEL_WIDTH = 440;
export const RP_TABS = Object.freeze(['watchlist', 'peers', 'details', 'alerts']);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function clampPanelWidth(px) {
  const val = Number(px);
  if (!Number.isFinite(val)) return DEFAULT_PANEL_WIDTH;
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, Math.round(val)));
}

export function clampDetailsHeight(px, panelHeight = 760) {
  const safePanel = typeof panelHeight === 'number' && Number.isFinite(panelHeight) && panelHeight > 220 ? panelHeight : 760;
  const maxH = Math.max(MIN_DETAILS_HEIGHT + 40, Math.round(safePanel * MAX_DETAILS_RATIO));
  const val = Number(px);
  if (!Number.isFinite(val)) return Math.min(DEFAULT_DETAILS_HEIGHT, maxH);
  return Math.max(MIN_DETAILS_HEIGHT, Math.min(maxH, Math.round(val)));
}

export function nextRightPanelTab(currentTab, isCollapsed, clickedTab) {
  if (!RP_TABS.includes(clickedTab)) return { tab: currentTab || 'watchlist', collapsed: Boolean(isCollapsed) };
  if (!isCollapsed && currentTab === clickedTab) {
    return { tab: clickedTab, collapsed: true };
  }
  return { tab: clickedTab, collapsed: false };
}

export function loadRightPanelPrefs(storage = null) {
  const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  let tab = 'watchlist';
  let collapsed = false;
  let detailsH = DEFAULT_DETAILS_HEIGHT;
  let peersSort = 'rs';
  if (st) {
    try {
      const t = st.getItem(LS_RP_TAB);
      if (RP_TABS.includes(t)) tab = t;
      const c = st.getItem(LS_RP_COLLAPSED);
      if (c === '1') collapsed = true;
      const h = Number(st.getItem(LS_RP_DETAILS_H));
      if (Number.isFinite(h) && h > 0) detailsH = h;
      const ps = st.getItem(LS_PEERS_SORT);
      if (['rs', 'chg', 'perf5'].includes(ps)) peersSort = ps;
    } catch { /* ignore */ }
  }
  return { tab, collapsed, detailsH: clampDetailsHeight(detailsH), peersSort };
}

export function saveRightPanelPref(key, value, storage = null) {
  const st = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!st) return;
  try { st.setItem(key, String(value)); } catch { /* ignore */ }
}

function rsPillClass(rs) {
  if (rs == null) return 'rs-pending';
  if (rs >= 80) return 'rs-high';
  if (rs >= 60) return 'rs-mid-high';
  if (rs <= 25) return 'rs-low';
  return 'rs-mid';
}

export class IndustryPeersUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    const prefs = loadRightPanelPrefs();
    this.sort = prefs.peersSort;
    this.symbol = null;
    this.data = null;
    this.loading = false;
    this._reqId = 0;
  }

  async updateSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    this.symbol = sym;
    const reqId = ++this._reqId;
    this.loading = true;
    this.render();
    try {
      const res = await this.api.symbolPeers(sym, this.sort, 150);
      if (reqId !== this._reqId) return;
      this.data = res;
    } catch (e) {
      if (reqId !== this._reqId) return;
      this.data = { symbol: sym, available: false, error: true, reason: e?.message || 'Failed to load industry peers', peers: [] };
    } finally {
      if (reqId === this._reqId) {
        this.loading = false;
        this.render();
      }
    }
  }

  setSort(sort) {
    if (!['rs', 'chg', 'perf5'].includes(sort)) return;
    this.sort = sort;
    saveRightPanelPref(LS_PEERS_SORT, sort);
    if (this.symbol) this.updateSymbol(this.symbol);
  }

  _skeletonRowsHtml(count = 8) {
    return Array.from({ length: count }, () => `
      <div class="peer-row peer-row-skel" aria-hidden="true">
        <span class="peer-id">
          <span class="wl-logo skel-box"></span>
          <span class="peer-txt">
            <span class="skel-bar" style="width:44px;height:12px"></span>
            <span class="skel-bar" style="width:84px;height:10px"></span>
          </span>
        </span>
        <span class="peer-vals num">
          <span class="skel-bar" style="width:48px;height:12px"></span>
          <span class="skel-bar" style="width:36px;height:10px"></span>
        </span>
        <span class="skel-bar" style="width:28px;height:18px;margin-left:auto"></span>
      </div>
    `).join('');
  }

  render() {
    const box = document.getElementById('ws-peers-panel');
    if (!box) return;
    const d = this.data;
    const sym = this.symbol || '—';
    const dateStr = d?.asOf ? formatSnapshotDate(d.asOf) : '';
    const metricKey = this.sort === 'perf5' ? 'perf5' : 'chg';
    const metricLbl = this.sort === 'perf5' ? '1W' : '1D';

    box.innerHTML = `
      <div class="rp-pane-head">
        <span class="rp-pane-title">Industry Peers</span>
        ${d?.available && d.symbolRank != null ? `
          <span class="rp-rank-txt num" title="${esc(`${sym} rank by RS inside ${d.industry}`)}">#${d.symbolRank}/${d.totalCount}</span>
        ` : ''}
      </div>

      <div class="peers-sub-row">
        <span class="rp-pane-sub" title="${esc(d?.industry || '')}">${esc(d?.available ? d.industry : (this.loading ? 'Loading peers...' : (d?.error ? 'Peers unavailable' : 'Industry pending')))}</span>
        <span class="peers-cnt num">${d?.available ? `${d.peerCount}` : ''}</span>
      </div>

      <div class="peers-toolbar">
        <div class="peers-sort" role="group" aria-label="Sort peers">
          <button type="button" data-peer-sort="rs" class="${this.sort === 'rs' ? 'active' : ''}">RS</button>
          <button type="button" data-peer-sort="chg" class="${this.sort === 'chg' ? 'active' : ''}">1D</button>
          <button type="button" data-peer-sort="perf5" class="${this.sort === 'perf5' ? 'active' : ''}">1W</button>
        </div>
        <span class="peers-src num" title="${esc(`${d?.source || 'EOD Snapshot'}${dateStr ? ' · ' + dateStr : ''}`)}">EOD${dateStr ? ` · ${esc(dateStr)}` : ''}</span>
      </div>

      <div class="peers-col-head num">
        <span>Ticker</span>
        <span>Last / ${metricLbl}</span>
        <span>RS</span>
      </div>

      <div class="peers-list">
        ${this.loading && !d ? this._skeletonRowsHtml(8)
          : d?.error ? `<div class="rp-empty rp-err"><span>${esc(d.reason || 'Failed to load peers')}</span><button type="button" class="rp-empty-act" data-peer-action="retry">Retry</button></div>`
          : !d?.available ? `<div class="rp-empty"><span>No industry peers for ${esc(sym)}</span><button type="button" class="rp-empty-act" data-peer-action="screener">Open Screener</button></div>`
          : !d.peers?.length ? `<div class="rp-empty"><span>Only listed stock in ${esc(d.industry)}</span><button type="button" class="rp-empty-act" data-peer-action="screener">Open Screener</button></div>`
          : d.peers.map((p) => {
              const mv = p[metricKey];
              const cls = mv == null ? '' : mv >= 0 ? 'up' : 'dn';
              return `
                <button type="button" class="peer-row" data-peer-sym="${esc(p.symbol)}" title="${esc(`${p.symbol} · ${p.name}`)}">
                  <span class="peer-id">
                    ${logoChip(p.symbol, 'wl-logo')}
                    <span class="peer-txt">
                      <b>${esc(p.symbol)}</b>
                      <span class="peer-name">${esc(p.name)}</span>
                    </span>
                  </span>
                  <span class="peer-vals num">
                    <span class="peer-px">${p.price != null ? formatPrice(p.price) : '—'}</span>
                    <span class="peer-chg ${cls}">${mv != null ? formatSignedPct(mv) : '—'}</span>
                  </span>
                  <span class="peer-rs ${rsPillClass(p.rsRating)} num">${p.rsRating ?? '—'}</span>
                </button>
              `;
            }).join('')}
      </div>
    `;

    box.querySelectorAll('[data-peer-sort]').forEach((b) => {
      b.onclick = () => this.setSort(b.dataset.peerSort);
    });
    box.querySelectorAll('[data-peer-sym]').forEach((b) => {
      b.onclick = () => this.onPickSymbol(b.dataset.peerSym);
    });
    box.querySelectorAll('[data-peer-action="screener"]').forEach((b) => {
      b.onclick = () => document.getElementById('btn-scan')?.click();
    });
    box.querySelectorAll('[data-peer-action="retry"]').forEach((b) => {
      b.onclick = () => { if (this.symbol) this.updateSymbol(this.symbol); };
    });
  }
}

export class RightPanelUI {
  constructor(opts = {}) {
    this.onResize = opts.onResize || (() => {});
    this.onTabOpen = opts.onTabOpen || (() => {});
    const prefs = loadRightPanelPrefs();
    this.activeTab = prefs.tab;
    this.collapsed = prefs.collapsed;
    this.detailsH = prefs.detailsH;
    this.panelW = this._loadWidth();
    this.menuOpen = false;
  }

  _loadWidth() {
    try {
      const w = Number(localStorage.getItem(LS_RP_WIDTH));
      if (Number.isFinite(w) && w > 0) return clampPanelWidth(w);
    } catch { /* ignore */ }
    return DEFAULT_PANEL_WIDTH;
  }

  applyPanelWidth(px) {
    const clamped = clampPanelWidth(px);
    this.panelW = clamped;
    document.documentElement.style.setProperty('--wl-w', `${clamped}px`);
  }

  init() {
    this._wireRail();
    this._wireMenu();
    this._wireSplitter();
    this._wireWidthResizer();
    const panel = document.getElementById('watchlist-panel');
    if (panel) {
      panel.addEventListener('transitionend', (e) => {
        if (e.target === panel && (e.propertyName === 'width' || e.propertyName === 'flex-basis')) {
          clearTimeout(this._resizeT);
          this.onResize();
        }
      });
    }
    this.applyPanelWidth(this.panelW);
    this.applyState();
    this.applyDetailsHeight(this.detailsH);
  }

  _reducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  _emitResize() {
    clearTimeout(this._resizeT);
    if (this._reducedMotion()) {
      this.onResize();
      return;
    }
    // Wait for the 160ms CSS transition to finish (transitionend fires early & clears timer)
    // so Vela canvas reflow never stalls the panel animation mid-flight.
    this._resizeT = setTimeout(() => this.onResize(), 185);
  }

  _isNarrow() {
    return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 1279px)').matches;
  }

  _syncToggleBtn() {
    const btn = document.getElementById('btn-wl');
    const panel = document.getElementById('watchlist-panel');
    if (!btn || !panel) return;
    const cleanChart = typeof document !== 'undefined' && document.body.classList.contains('clean-chart');
    const isOpen = !cleanChart && (this._isNarrow() ? panel.classList.contains('open') : !this.collapsed);
    btn.classList.toggle('active', isOpen);
    btn.setAttribute('aria-pressed', String(isOpen));
  }

  _exitCleanChart() {
    if (typeof document !== 'undefined' && document.body.classList.contains('clean-chart')) {
      document.body.classList.remove('clean-chart');
      return true;
    }
    return false;
  }

  selectTab(tab) {
    const panel = document.getElementById('watchlist-panel');
    const backdrop = document.getElementById('wl-backdrop');
    const exitedClean = this._exitCleanChart();
    if (this._isNarrow() && panel) {
      const wasOpen = !exitedClean && panel.classList.contains('open');
      if (wasOpen && this.activeTab === tab) {
        panel.classList.remove('open');
        if (backdrop) backdrop.hidden = true;
      } else {
        this.activeTab = tab;
        this.collapsed = false;
        panel.classList.remove('collapsed');
        panel.classList.add('open');
        if (backdrop) backdrop.hidden = false;
        this.onTabOpen(this.activeTab);
      }
      saveRightPanelPref(LS_RP_TAB, this.activeTab);
      this.applyState();
      if (exitedClean) this._emitResize();
      return;
    }
    const next = exitedClean ? { tab, collapsed: false } : nextRightPanelTab(this.activeTab, this.collapsed, tab);
    this.activeTab = next.tab;
    this.collapsed = next.collapsed;
    saveRightPanelPref(LS_RP_TAB, this.activeTab);
    saveRightPanelPref(LS_RP_COLLAPSED, this.collapsed ? '1' : '0');
    this.applyState();
    if (!this.collapsed) this.onTabOpen(this.activeTab);
    this._emitResize();
  }

  openTab(tab) {
    if (!RP_TABS.includes(tab)) return;
    this._exitCleanChart();
    this.activeTab = tab;
    this.collapsed = false;
    const panel = document.getElementById('watchlist-panel');
    const backdrop = document.getElementById('wl-backdrop');
    if (this._isNarrow() && panel) {
      panel.classList.remove('collapsed');
      panel.classList.add('open');
      if (backdrop) backdrop.hidden = false;
    } else if (backdrop) {
      backdrop.hidden = true;
    }
    saveRightPanelPref(LS_RP_TAB, this.activeTab);
    saveRightPanelPref(LS_RP_COLLAPSED, '0');
    this.applyState();
    this.onTabOpen(this.activeTab);
    this._emitResize();
  }

  toggleCollapse() {
    const panel = document.getElementById('watchlist-panel');
    const backdrop = document.getElementById('wl-backdrop');
    const exitedClean = this._exitCleanChart();
    if (this._isNarrow() && panel) {
      const opening = exitedClean ? true : !panel.classList.contains('open');
      panel.classList.remove('collapsed');
      panel.classList.toggle('open', opening);
      if (backdrop) backdrop.hidden = !opening;
      this.collapsed = !opening;
      this.applyState();
      if (exitedClean) this._emitResize();
      return;
    }
    if (backdrop) backdrop.hidden = true;
    this.collapsed = exitedClean ? false : !this.collapsed;
    saveRightPanelPref(LS_RP_COLLAPSED, this.collapsed ? '1' : '0');
    this.applyState();
    this._emitResize();
  }

  applyState() {
    const panel = document.getElementById('watchlist-panel');
    const backdrop = document.getElementById('wl-backdrop');
    const isNarrow = this._isNarrow();
    const cleanChart = typeof document !== 'undefined' && document.body.classList.contains('clean-chart');
    if (panel && !isNarrow) panel.classList.toggle('collapsed', this.collapsed);

    const panes = {
      watchlist: document.getElementById('rp-pane-watchlist'),
      peers: document.getElementById('rp-pane-peers'),
      details: document.getElementById('rp-pane-details'),
      alerts: document.getElementById('rp-pane-alerts'),
    };
    for (const [id, el] of Object.entries(panes)) {
      if (el) el.hidden = id !== this.activeTab;
    }

    const panelVisible = !cleanChart && (isNarrow ? Boolean(panel?.classList.contains('open')) : !this.collapsed);
    if (backdrop) backdrop.hidden = !(isNarrow && panelVisible);
    document.querySelectorAll('#right-rail [data-rp-tab]').forEach((btn) => {
      const isAct = panelVisible && btn.dataset.rpTab === this.activeTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-pressed', String(isAct));
    });
    this._syncToggleBtn();
  }

  applyDetailsHeight(px) {
    const panel = document.getElementById('watchlist-panel');
    const drawer = document.getElementById('ws-symbol-details');
    if (!drawer) return;
    const clamped = clampDetailsHeight(px, panel?.clientHeight || 760);
    this.detailsH = clamped;
    drawer.style.height = `${clamped}px`;
    drawer.style.flexBasis = `${clamped}px`;
  }

  syncAlertsDot(count) {
    const dot = document.getElementById('rr-alerts-dot');
    if (dot) dot.hidden = !count;
  }

  _wireRail() {
    document.querySelectorAll('#right-rail [data-rp-tab]').forEach((btn) => {
      btn.onclick = () => this.selectTab(btn.dataset.rpTab);
    });
  }

  closeMenu(restoreFocus = false) {
    const btn = document.getElementById('wl-menu-btn');
    const pop = document.getElementById('wl-menu-popover');
    if (!pop || pop.hidden) return false;
    this.menuOpen = false;
    pop.hidden = true;
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus) { try { btn.focus(); } catch { /* ignore */ } }
    }
    return true;
  }

  _wireMenu() {
    const btn = document.getElementById('wl-menu-btn');
    const pop = document.getElementById('wl-menu-popover');
    if (!btn || !pop) return;

    const setOpen = (open) => {
      this.menuOpen = Boolean(open);
      pop.hidden = !this.menuOpen;
      btn.classList.toggle('active', this.menuOpen);
      btn.setAttribute('aria-expanded', String(this.menuOpen));
    };

    btn.onclick = (e) => {
      e.stopPropagation();
      setOpen(pop.hidden);
    };
    pop.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => { if (!pop.hidden) setOpen(false); });
  }

  _wireSplitter() {
    const splitter = document.getElementById('rp-splitter');
    const panel = document.getElementById('watchlist-panel');
    const drawer = document.getElementById('ws-symbol-details');
    if (!splitter || !panel || !drawer) return;

    let dragging = false;
    let startY = 0;
    let startH = DEFAULT_DETAILS_HEIGHT;

    const onMove = (e) => {
      if (!dragging) return;
      const dy = startY - e.clientY; // drag UP increases bottom drawer height
      this.applyDetailsHeight(startH + dy);
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove('dragging');
      document.body.classList.remove('rp-resizing');
      saveRightPanelPref(LS_RP_DETAILS_H, this.detailsH);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    splitter.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      startY = e.clientY;
      startH = drawer.getBoundingClientRect().height || this.detailsH;
      splitter.classList.add('dragging');
      document.body.classList.add('rp-resizing');
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    splitter.addEventListener('dblclick', () => {
      this.applyDetailsHeight(DEFAULT_DETAILS_HEIGHT);
      saveRightPanelPref(LS_RP_DETAILS_H, this.detailsH);
    });
  }

  _wireWidthResizer() {
    const handle = document.getElementById('rp-width-resizer');
    const panel = document.getElementById('watchlist-panel');
    if (!handle || !panel) return;

    let dragging = false;
    let startX = 0;
    let startW = DEFAULT_PANEL_WIDTH;

    const onMove = (e) => {
      if (!dragging) return;
      const dx = startX - e.clientX; // drag LEFT widens right panel
      this.applyPanelWidth(startW + dx);
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.classList.remove('rp-resizing-w');
      saveRightPanelPref(LS_RP_WIDTH, this.panelW);
      this.onResize();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.collapsed) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = panel.getBoundingClientRect().width || this.panelW;
      handle.classList.add('dragging');
      document.body.classList.add('rp-resizing-w');
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    handle.addEventListener('dblclick', () => {
      this.applyPanelWidth(DEFAULT_PANEL_WIDTH);
      saveRightPanelPref(LS_RP_WIDTH, this.panelW);
      this.onResize();
    });
  }
}
