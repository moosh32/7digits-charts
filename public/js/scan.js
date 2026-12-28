// scan.js — Screener Pro (Reference Screen 3):
// - Full US stock / ETF universe scanning (never a watchlist subset; liquidity/price rules are removable filter chips)
// - English filter chips (AND + OR groups), quick presets, saved screens (7d.scans.v1 compatible), 56 English prebuilt scanners
// - Virtualized sortable table, column sets + custom column picker, row flag-to-watchlist, Open in Workspace
// - Honest Top Industries / RS distribution summary strip + Heatmap view + CSV export with provenance header
import { api } from './api.js';
import { scanStore, wlStore } from './state.js';
import { toast } from './tabs.js';
import { dialog } from './ux.js';
import { iconSvg } from './icons.js';
import { logoChip } from './logos.js';
import { themeStore } from './theme-store.js';
import { formatPrice, formatCompact, formatSnapshotDate } from './metrics.js';
import { sortChooserHTML, wireSortChooser, nextListSort, listSortLabel, formatListMetric, listSortValue, listMetricClass } from './list-sort.js';
// Catalog id -> scan sort field (server sort + client table sort share it).
const RP_SORT_FIELD = { rs: 'rsRating', chg: 'changePct', fromOpen: 'chgFromOpenPct', atr: 'atrPct', adr: 'adrPct', relVol: 'relVolume', volume: 'volume', dollarVol: 'dollarVolume', mcap: 'marketCap', perf5: 'perf5', dist52w: 'distHigh52Pct', price: 'price' };
const RP_FIELD_SORT = Object.fromEntries(Object.entries(RP_SORT_FIELD).map(([k, v]) => [v, k]));
import {
  FIELD_DEFS,
  OPS,
  QUICK_CHIP_FIELDS,
  QUICK_PRESETS,
  ALL_COLUMNS,
  COLUMN_SETS,
  rsColorTier,
  formatRuleChip,
  formatFilterExpression,
  describeQueryPlainEnglish,
  summarizeResults,
  buildHeatmapGroups,
  buildProvenanceCsv,
  fieldCategoriesWithCounts,
  activeFilterCount,
} from './screener-model.js';

const LS_COLS = '7d.scan.cols.v1';
const LS_COLSET = '7d.scan.colset.v1';
const LS_DENSITY = '7d.scan.density.v1';
const LS_SORT = '7d.scan.sort.v1';
const ROW_H_COMFORTABLE = 34;
const ROW_H_COMPACT = 28;
const OVERSCAN = 12;
const FLAG_CYCLE = ['green', 'yellow', 'orange', 'red', 'blue', null];

let scanViewHandler = null;
export function registerScanViewHandler(fn) {
  scanViewHandler = fn;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loadCustomCols() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_COLS));
    if (Array.isArray(arr) && arr.length) {
      return arr.filter((k) => ALL_COLUMNS.some((c) => c.key === k));
    }
  } catch { /* ignore */ }
  return [...COLUMN_SETS.overview.cols];
}

function loadColSet() {
  try {
    const v = localStorage.getItem(LS_COLSET);
    if (v && (v === 'custom' || COLUMN_SETS[v])) return v;
  } catch { /* ignore */ }
  return 'overview';
}

function loadDensity() {
  try {
    const v = localStorage.getItem(LS_DENSITY);
    if (v === 'compact' || v === 'comfortable') return v;
  } catch { /* ignore */ }
  return 'comfortable';
}

export class ScanUI {
  constructor(onPick, watchlist, opts = {}) {
    this.onPick = onPick;
    this.watchlist = watchlist;
    this.onOpenInWorkspace = opts.onOpenInWorkspace || null;

    // Israel's standing rule & addendum: DEFAULT = FULL SCANNED UNIVERSE with ZERO hidden filters.
    this.assetType = 'stocks'; // 'stocks' | 'etfs'
    this.criteria = [];
    this.orGroups = [];
    this.sort = (() => { try { const s = JSON.parse(localStorage.getItem(LS_SORT)); if (s?.field && FIELD_DEFS[s.field]) return { field: s.field, dir: s.dir === 'asc' ? 'asc' : 'desc' }; } catch { /* */ } return { field: 'dollarVolume', dir: 'desc' }; })();
    this.activePresetId = 'full-universe';
    this.activeScreenName = 'Full Universe';
    this.activePrebuilt = null;

    this.viewMode = 'table'; // 'table' | 'heatmap'
    this.colSet = loadColSet();
    this.customCols = loadCustomCols();
    this.density = loadDensity();
    this.textQuery = '';
    this.quickDistFilter = null; // null | 'rs80' | 'newHigh' | 'up4' | 'relVol2' | 'aptr4' | { industry }

    this.lib = null;
    this.libOpen = false;
    this.libGroup = 'qullamaggie';
    this.libLoading = false;

    this.lastResult = null;
    this.loading = false;
    this._runSeq = 0;
    this._vRows = [];
    this._vScrollEl = null;
  }

  activeColumns() {
    if (this.colSet === 'custom') return this.customCols.length ? this.customCols : COLUMN_SETS.overview.cols;
    return COLUMN_SETS[this.colSet]?.cols || COLUMN_SETS.overview.cols;
  }

  ensureLoaded() {
    if (!this.lastResult && !this.loading) {
      this.runCurrentScan();
    }
  }

  render() {
    this._renderToolbarAndFilters();
    this._renderResultsArea();
    this.renderRightPanel();
  }
  activeFilterCount() { return activeFilterCount(this.criteria, this.orGroups); }

  _watchlistMap() {
    const map = new Map();
    const active = wlStore.active();
    for (const it of active?.items || []) map.set(it.symbol, it);
    return map;
  }


  // Ticket 20: screener lives in the right panel too — saved chips, flat
  // filter rows, badge, top results ticker+logo → chart. Full view stays.
  renderRightPanel() {
    const box = document.getElementById('rp-screener-panel');
    if (!box) return;
    const r = this.lastResult;
    const rows = (r?.tickers || []).slice(0, 60);
    const rpSort = RP_FIELD_SORT[this.sort?.field] || 'rs';
    const rpDir = this.sort?.dir === 'asc' ? 'asc' : 'desc';
    const metricId = rpSort === 'rs' ? 'chg' : rpSort;
    box.innerHTML = `
      <div class="rp-pane-head"><span class="rp-pane-title">Screener</span>
        <span class="peers-src num">${r?.count != null ? `${r.count} matches` : ''}</span></div>
      <div class="rp-pane-sub">${esc(this.activeScreenName || 'Custom')} · Filters (${this.activeFilterCount()})${this.activeFilterCount() ? '' : ' · full universe'}</div>
      <div class="sc-saved-chips" aria-label="Saved scans and presets">
        ${QUICK_PRESETS.map((p) => `<button type="button" class="sc-preset${this.activePresetId === p.id ? ' active' : ''}" data-rp-preset="${esc(p.id)}">${esc(p.label)}</button>`).join('')}
        ${scanStore.scans.map((s) => `<button type="button" class="sc-preset${this.activeScreenName === s.name ? ' active' : ''}" data-rp-saved="${esc(s.id)}">${esc(s.name)}</button>`).join('')}
      </div>
      <div class="sc-filter-rows">
        ${this.criteria.map((c, idx) => `<span class="sc-filter-row"><span class="sc-chip-txt">${esc(formatRuleChip(c))}</span><button type="button" class="sc-chip-x" data-rp-rm="${idx}" aria-label="Remove filter">${iconSvg('close', { size: 11 })}</button></span>`).join('')}
        <button type="button" class="sc-chip-action" id="rp-sc-add">+ Filter</button>
        <button type="button" class="sc-chip-action sc-reset" id="rp-sc-reset">Reset</button>
        <button type="button" class="sc-chip-action" id="rp-sc-full">Full Screener</button>
      </div>
      <div class="ls-toolbar">${sortChooserHTML({ sort: rpSort, dir: rpDir, open: Boolean(this.rpSortOpen) })}</div>
      <div class="peers-col-head ls-col-head num"><span>Ticker</span><span>Last</span><span>${listSortLabel(metricId)}</span><span>RS</span></div>
      <div class="ind-scan-list">
        ${this.loading && !rows.length ? '<div class="rp-empty"><span>Scanning full universe...</span></div>'
          : !rows.length ? '<div class="rp-empty"><span>No results yet — run a scan</span></div>'
          : rows.map((x) => `
            <button type="button" class="peer-row" data-rp-sym="${esc(x.symbol)}" title="${esc(`${x.symbol} · ${x.name || ''}`)}">
              <span class="peer-id">${logoChip(x.symbol, 'wl-logo')}<span class="peer-txt"><b>${esc(x.symbol)}</b><span class="peer-name">${esc(x.industry || x.name || '')}</span></span></span>
              <span class="peer-px num">${x.price != null ? formatPrice(x.price) : '—'}</span>
              <span class="peer-chg num ${listMetricClass(metricId, listSortValue(x, metricId))}">${formatListMetric(metricId, listSortValue(x, metricId))}</span>
              <span class="peer-rs num">${x.rsRating ?? '—'}</span>
            </button>`).join('')}
      </div>`;
    box.querySelectorAll('[data-rp-preset]').forEach((b) => { b.onclick = () => {
      const p = QUICK_PRESETS.find((x) => x.id === b.dataset.rpPreset); if (!p) return;
      this.activePrebuilt = null; this.activePresetId = p.id; this.activeScreenName = p.label;
      this.assetType = p.assetType || 'stocks'; this.criteria = structuredClone(p.criteria);
      this.orGroups = structuredClone(p.orGroups || []); this.sort = p.sort ? { ...p.sort } : this.sort;
      this.runCurrentScan();
    }; });
    box.querySelectorAll('[data-rp-saved]').forEach((b) => { b.onclick = () => {
      const s = scanStore.scans.find((x) => x.id === b.dataset.rpSaved); if (s) this.loadSavedScreen(s);
    }; });
    box.querySelectorAll('[data-rp-rm]').forEach((b) => { b.onclick = () => {
      this.criteria.splice(Number(b.dataset.rpRm), 1); this.activePresetId = null;
      this.activeScreenName = 'Custom Screen'; this.runCurrentScan();
    }; });
    const add = box.querySelector('#rp-sc-add'); if (add) add.onclick = () => this.openRuleEditor({ mode: 'and-add' });
    const reset = box.querySelector('#rp-sc-reset'); if (reset) reset.onclick = () => {
      this.activePrebuilt = null; this.activePresetId = 'full-universe'; this.activeScreenName = 'Full Universe';
      this.criteria = []; this.orGroups = []; this.runCurrentScan();
    };
    const full = box.querySelector('#rp-sc-full'); if (full) full.onclick = () => document.getElementById('btn-scan')?.click();
    wireSortChooser(box, {
      onToggle: () => { this.rpSortOpen = !this.rpSortOpen; this.renderRightPanel(); },
      onPick: (id) => {
        const next = nextListSort(rpSort, rpDir, id);
        this.rpSortOpen = false;
        this.sort = { field: RP_SORT_FIELD[next.sort], dir: next.dir };
        this.runCurrentScan();
      },
    });
    box.querySelectorAll('[data-rp-sym]').forEach((b) => { b.onclick = () => this.onPick && this.onPick(b.dataset.rpSym); });
  }

  // ── Top Bar + Prebuilt Drawer + Interactive Filter Chips ──
  _renderToolbarAndFilters() {
    const root = document.getElementById('scan-builder');
    if (!root) return;

    const r = this.lastResult;
    const isPrebuilt = Boolean(this.activePrebuilt);
    const activeFields = new Set([
      ...this.criteria.map((c) => c.field),
      ...this.orGroups.flat().map((c) => c.field),
    ]);

    root.innerHTML = `
      <div class="sc-shell">
        <!-- Row 1: Asset Toggle, Saved Screens, Quick Presets, Search, View & Export -->
        <div class="sc-topbar">
          <div class="sc-seg" role="group" aria-label="Asset universe">
            <button type="button" data-asset="stocks" class="${this.assetType === 'stocks' ? 'active' : ''}">Stocks</button>
            <button type="button" data-asset="etfs" class="${this.assetType === 'etfs' ? 'active' : ''}">ETFs</button>
          </div>

          <div class="sc-screen-wrap">
            <select id="sc-saved-select" class="sc-select" aria-label="Saved screens">
              <option value="">Screen: ${esc(this.activeScreenName || 'Custom')}</option>
              ${scanStore.scans.length ? `<optgroup label="Saved Screens">${scanStore.scans.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${(s.criteria?.length || 0) + (s.orGroups?.length || 0)})</option>`).join('')}</optgroup>` : ''}
            </select>
            <button type="button" class="sc-btn" id="sc-save-btn" title="Save current filter screen">Save</button>
            <button type="button" class="sc-btn" id="sc-manage-saved" title="Manage saved screens">Saved (${scanStore.scans.length})</button>
          </div>

          <div class="sc-presets" aria-label="Quick presets">
            ${QUICK_PRESETS.map((p) => `
              <button type="button" class="sc-preset${this.activePresetId === p.id && !isPrebuilt ? ' active' : ''}"
                data-preset="${esc(p.id)}" title="${esc(p.note)}">${esc(p.label)}</button>
            `).join('')}
            <button type="button" class="sc-preset sc-lib-toggle${this.libOpen || isPrebuilt ? ' active' : ''}" id="sc-lib-toggle"
              title="Israel's 56 prebuilt setup scanners (English UI, unchanged math)">
              ${iconSvg('filter', { size: 12 })}
              <span>Prebuilt (56)</span>
            </button>
          </div>

          <div class="sc-search-wrap">
            ${iconSvg('search', { size: 13 })}
            <input id="sc-text-filter" type="text" value="${esc(this.textQuery)}" placeholder="Search symbol or name..." autocomplete="off" aria-label="Search symbol or company name">
          </div>

          <div class="sc-right-actions">
            <div class="sc-seg" role="group" aria-label="Results view mode">
              <button type="button" data-vmode="table" class="${this.viewMode === 'table' ? 'active' : ''}" title="Virtualized table view">
                ${iconSvg('table', { size: 12 })}<span>Table</span>
              </button>
              <button type="button" data-vmode="heatmap" class="${this.viewMode === 'heatmap' ? 'active' : ''}" title="RS-tier heatmap view">
                ${iconSvg('grid', { size: 12 })}<span>Heatmap</span>
              </button>
            </div>
            <button type="button" class="sc-btn sc-btn-accent" id="sc-open-ws" title="Load current scan results into Workspace side list dock and open charts" ${!r?.tickers?.length ? 'disabled' : ''}>
              ${iconSvg('workspace', { size: 13 })}<span>Open in Workspace</span>
            </button>
            <button type="button" class="sc-btn" id="sc-add-all-wl" title="Add filtered symbols to watchlist" ${!r?.tickers?.length ? 'disabled' : ''}>
              ${iconSvg('plus', { size: 12 })}<span>Add to List</span>
            </button>
            <button type="button" class="sc-btn" id="sc-export-csv" title="Export CSV with provenance header" ${!r?.tickers?.length ? 'disabled' : ''}>
              ${iconSvg('download', { size: 12 })}<span>CSV</span>
            </button>
          </div>
        </div>

        <!-- Optional Collapsible Prebuilt Library (56 English scanners in 6 groups) -->
        ${this.libOpen ? this._renderPrebuiltDrawerHtml() : ''}

        <!-- Row 2 (Ticket 20 simple screener): saved-scan chips + flat filter rows -->
        <div class="sc-chips-bar">
          ${scanStore.scans.length ? `<div class="sc-saved-chips" aria-label="Saved scans">
            ${scanStore.scans.map((s) => `<button type="button" class="sc-preset${this.activeScreenName === s.name ? ' active' : ''}" data-saved-chip="${esc(s.id)}" title="Run saved scan">${esc(s.name)}</button>`).join('')}
          </div>` : ''}
          ${isPrebuilt ? `
            <div class="sc-prebuilt-banner">
              <span class="sc-pb-pill">Prebuilt: <b>${esc(this.activePrebuilt.name)}</b></span>
              <span class="sc-pb-desc">${esc(this.activePrebuilt.desc || '')}${this.activePrebuilt.approx ? ` · Note: ${esc(this.activePrebuilt.approx)}` : ''}</span>
              <button type="button" class="sc-chip-action" id="sc-exit-prebuilt">Switch to Custom Filters</button>
            </div>
          ` : `
            <div class="sc-filter-rows" aria-label="Active filters">
              <span class="sc-filter-badge num" title="Active filters">Filters (${this.activeFilterCount()})</span>
              ${this.criteria.map((c, idx) => `
                <span class="sc-filter-row" data-edit-and="${idx}" title="${esc(FIELD_DEFS[c.field]?.desc || c.field)} — click to edit">
                  <span class="sc-chip-txt">${esc(formatRuleChip(c))}</span>
                  <button type="button" class="sc-chip-x" data-rm-and="${idx}" aria-label="Remove filter">${iconSvg('close', { size: 11 })}</button>
                </span>
              `).join('')}
              ${this.orGroups.flatMap((g, gi) => g.map((c, ri) => `
                <span class="sc-filter-row" data-edit-or="${gi}:${ri}" title="${esc(FIELD_DEFS[c.field]?.desc || c.field)} — click to edit">
                  <span class="sc-chip-txt">${esc(formatRuleChip(c))}</span>
                  <button type="button" class="sc-chip-x" data-rm-or="${gi}:${ri}" aria-label="Remove filter">${iconSvg('close', { size: 11 })}</button>
                </span>
              `)).join('')}
              ${QUICK_CHIP_FIELDS.filter((q) => !activeFields.has(q.field)).slice(0, 6).map((q) => `
                <button type="button" class="sc-chip muted" data-quick-field="${esc(q.field)}" title="${esc(FIELD_DEFS[q.field]?.desc || q.label)}">
                  <span>+ ${esc(q.label)}</span>
                </button>
              `).join('')}
              <button type="button" class="sc-chip-action" id="sc-add-filter">+ Filter</button>
              <button type="button" class="sc-chip-action sc-reset" id="sc-reset-filters" title="Clear all filters and scan entire universe">Reset</button>
            </div>
          `}
        </div>
      </div>
    `;

    this._bindToolbarEvents(root);
    this.renderRightPanel();
  }

  _renderPrebuiltDrawerHtml() {
    if (!this.lib) {
      if (!this.libLoading) {
        this.libLoading = true;
        api.scannersList()
          .then((l) => { this.lib = l; this._renderToolbarAndFilters(); })
          .catch(() => { this.lib = { groups: [], scanners: [], error: true }; this._renderToolbarAndFilters(); })
          .finally(() => { this.libLoading = false; });
      }
      return `<div class="sc-lib-drawer"><div class="skel">Loading 56 prebuilt scanners...</div></div>`;
    }
    if (this.lib.error) {
      return `<div class="sc-lib-drawer"><div class="err">Failed to load prebuilt scanners.</div></div>`;
    }
    const counts = {};
    for (const g of this.lib.groups) counts[g.id] = this.lib.scanners.filter((s) => s.groups.includes(g.id)).length;
    const activeScanners = this.lib.scanners.filter((s) => s.groups.includes(this.libGroup));
    return `
      <div class="sc-lib-drawer">
        <div class="sc-lib-head">
          <div class="lib-groups">
            ${this.lib.groups.filter((g) => counts[g.id]).map((g) => `
              <button type="button" class="lib-tab${g.id === this.libGroup ? ' on' : ''}" data-lib-group="${esc(g.id)}">
                ${esc(g.name)} (${counts[g.id]})
              </button>
            `).join('')}
          </div>
          <span class="sc-lib-note">All 56 definitions run on the full snapshot universe (zero predicate changes).</span>
        </div>
        <div class="lib-list">
          ${activeScanners.map((s) => `
            <button type="button" class="lib-chip${this.activePrebuilt?.id === s.id ? ' active' : ''}"
              data-run-prebuilt="${esc(s.id)}"
              title="${esc(s.desc + (s.approx ? '\nNote: ' + s.approx : ''))}">${esc(s.name)}</button>
          `).join('')}
        </div>
      </div>
    `;
  }

  _bindToolbarEvents(root) {
    // Asset toggle (Stocks / ETFs) — both default to FULL unfiltered universe
    root.querySelectorAll('[data-asset]').forEach((b) => {
      b.onclick = () => {
        if (this.assetType === b.dataset.asset && !this.activePrebuilt) return;
        this.assetType = b.dataset.asset;
        this.activePrebuilt = null;
        if (this.colSet === 'prebuilt') this.colSet = 'overview';
        this.criteria = [];
        this.orGroups = [];
        this.quickDistFilter = null;
        this.activePresetId = this.assetType === 'stocks' ? 'full-universe' : null;
        this.activeScreenName = this.assetType === 'etfs' ? 'All ETFs' : 'Full Universe';
        this.runCurrentScan();
      };
    });

    // View mode (Table / Heatmap)
    root.querySelectorAll('[data-vmode]').forEach((b) => {
      b.onclick = () => {
        this.viewMode = b.dataset.vmode;
        this._renderToolbarAndFilters();
        this._renderResultsArea();
      };
    });

    // Saved screens selector
    const sel = root.querySelector('#sc-saved-select');
    if (sel) {
      sel.onchange = () => {
        const s = scanStore.scans.find((x) => x.id === sel.value);
        if (!s) return;
        this.loadSavedScreen(s);
      };
    }

    root.querySelectorAll('[data-saved-chip]').forEach((b) => {
      b.onclick = () => { const s = scanStore.scans.find((x) => x.id === b.dataset.savedChip); if (s) this.loadSavedScreen(s); };
    });
    const saveBtn = root.querySelector('#sc-save-btn');
    if (saveBtn) saveBtn.onclick = () => this.openSaveDialog();

    const manageBtn = root.querySelector('#sc-manage-saved');
    if (manageBtn) manageBtn.onclick = () => this.openManageSavedDialog();

    // Quick presets
    root.querySelectorAll('[data-preset]').forEach((b) => {
      b.onclick = () => {
        const p = QUICK_PRESETS.find((x) => x.id === b.dataset.preset);
        if (!p) return;
        this.activePrebuilt = null;
        if (this.colSet === 'prebuilt') this.colSet = 'overview';
        this.activePresetId = p.id;
        this.activeScreenName = p.label;
        this.assetType = p.assetType || 'stocks';
        this.criteria = structuredClone(p.criteria);
        this.orGroups = structuredClone(p.orGroups || []);
        this.sort = p.sort ? { ...p.sort } : null;
        this.quickDistFilter = null;
        this.runCurrentScan();
      };
    });

    // Prebuilt library toggle & items
    const libToggle = root.querySelector('#sc-lib-toggle');
    if (libToggle) {
      libToggle.onclick = () => {
        this.libOpen = !this.libOpen;
        this._renderToolbarAndFilters();
      };
    }
    root.querySelectorAll('[data-lib-group]').forEach((b) => {
      b.onclick = () => { this.libGroup = b.dataset.libGroup; this._renderToolbarAndFilters(); };
    });
    root.querySelectorAll('[data-run-prebuilt]').forEach((b) => {
      b.onclick = () => {
        const s = this.lib?.scanners?.find((x) => x.id === b.dataset.runPrebuilt);
        if (s) this.runPrebuilt(s);
      };
    });
    const exitPb = root.querySelector('#sc-exit-prebuilt');
    if (exitPb) {
      exitPb.onclick = () => {
        this.activePrebuilt = null;
        if (this.colSet === 'prebuilt') this.colSet = 'overview';
        this.activePresetId = this.assetType === 'stocks' ? 'full-universe' : null;
        this.activeScreenName = this.assetType === 'etfs' ? 'All ETFs' : 'Full Universe';
        this.criteria = [];
        this.orGroups = [];
        this.quickDistFilter = null;
        this.runCurrentScan();
      };
    }

    // Inline symbol/name search
    const qInp = root.querySelector('#sc-text-filter');
    if (qInp) {
      qInp.oninput = () => {
        this.textQuery = qInp.value;
        this._renderResultsArea();
      };
    }

    // Action buttons: Open in Workspace, Add to Watchlist, Export CSV
    const openWs = root.querySelector('#sc-open-ws');
    if (openWs) openWs.onclick = () => this.openResultsInWorkspace();
    const addWl = root.querySelector('#sc-add-all-wl');
    if (addWl) addWl.onclick = () => this.openAddAllDialog();
    const expCsv = root.querySelector('#sc-export-csv');
    if (expCsv) expCsv.onclick = () => this.exportCsv();

    // Filter chip edits & removals
    root.querySelectorAll('[data-rm-and]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        this.criteria.splice(Number(b.dataset.rmAnd), 1);
        this.activePresetId = null;
        this.activeScreenName = 'Custom Screen';
        this.runCurrentScan();
      };
    });
    root.querySelectorAll('[data-edit-and]').forEach((el) => {
      el.onclick = () => {
        const idx = Number(el.dataset.editAnd);
        this.openRuleEditor({ mode: 'and', idx, rule: this.criteria[idx] });
      };
    });
    root.querySelectorAll('[data-rm-or]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const [gi, ri] = b.dataset.rmOr.split(':').map(Number);
        this.orGroups[gi].splice(ri, 1);
        if (!this.orGroups[gi].length) this.orGroups.splice(gi, 1);
        this.activePresetId = null;
        this.activeScreenName = 'Custom Screen';
        this.runCurrentScan();
      };
    });
    root.querySelectorAll('[data-edit-or]').forEach((el) => {
      el.onclick = () => {
        const [gi, ri] = el.dataset.editOr.split(':').map(Number);
        this.openRuleEditor({ mode: 'or', gi, ri, rule: this.orGroups[gi][ri] });
      };
    });
    root.querySelectorAll('[data-add-or-rule]').forEach((b) => {
      b.onclick = () => this.openRuleEditor({ mode: 'or-add', gi: Number(b.dataset.addOrRule) });
    });
    root.querySelectorAll('[data-rm-or-group]').forEach((b) => {
      b.onclick = () => {
        this.orGroups.splice(Number(b.dataset.rmOrGroup), 1);
        this.activePresetId = null;
        this.activeScreenName = 'Custom Screen';
        this.runCurrentScan();
      };
    });

    // Quick-add field chips
    root.querySelectorAll('[data-quick-field]').forEach((b) => {
      b.onclick = () => {
        const q = QUICK_CHIP_FIELDS.find((x) => x.field === b.dataset.quickField);
        if (!q) return;
        this.openRuleEditor({ mode: 'and-add', rule: { field: q.field, op: q.op, value: q.value } });
      };
    });

    const addFilter = root.querySelector('#sc-add-filter');
    if (addFilter) addFilter.onclick = () => this.openRuleEditor({ mode: 'and-add' });

    const addOr = root.querySelector('#sc-add-or');
    if (addOr) {
      addOr.onclick = () => this.openRuleEditor({
        mode: 'or-new',
        rule: { field: 'changePct', op: 'gte', value: 4 },
      });
    }

    const resetBtn = root.querySelector('#sc-reset-filters');
    if (resetBtn) {
      resetBtn.onclick = () => {
        this.activePrebuilt = null;
        this.activePresetId = null;
        this.activeScreenName = this.assetType === 'etfs' ? 'All ETFs (Unfiltered)' : 'All Stocks (Unfiltered)';
        this.criteria = [];
        this.orGroups = [];
        this.quickDistFilter = null;
        this.textQuery = '';
        this.runCurrentScan();
      };
    }
  }

  openRuleEditor(ctx) {
    const initial = ctx.rule || { field: 'price', op: 'gt', value: 5 };
    const title = ctx.mode === 'or-new'
      ? 'Add OR Filter Group'
      : ctx.mode === 'or-add'
        ? 'Add Rule to OR Group'
        : ctx.mode === 'and-add'
          ? 'Add Filter Condition'
          : 'Edit Filter Condition';

    dialog(title, (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-rule-modal';
      const fieldOptions = (q = '') => fieldCategoriesWithCounts(q).map((c) =>
        `<optgroup label="${esc(c.label)} (${c.count})">${c.fields.map((k) => `<option value="${esc(k)}"${k === initial.field ? ' selected' : ''}>${esc(FIELD_DEFS[k].label)}</option>`).join('')}</optgroup>`).join('');
      body.innerHTML = `
        <label>Search fields
          <input id="rm-field-search" type="text" placeholder="Search filter fields..." autocomplete="off" aria-label="Search filter fields">
        </label>
        <label>Field
          <select id="rm-field">${fieldOptions()}</select>
        </label>
        <div id="rm-desc" class="sc-rule-desc"></div>
        <div class="sc-rule-grid">
          <label>Operator
            <select id="rm-op">
              ${OPS.map(([v, l]) => `<option value="${v}"${v === initial.op ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
          </label>
          <label>Value
            <input id="rm-val" class="num" type="number" step="any" value="${initial.value ?? ''}">
          </label>
          <label id="rm-val2-wrap" style="${initial.op === 'between' ? '' : 'display:none'}">To
            <input id="rm-val2" class="num" type="number" step="any" value="${initial.value2 ?? ''}">
          </label>
        </div>
      `;

      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const applyBtn = document.createElement('button'); applyBtn.type = 'button';
      applyBtn.className = 'btn-primary';
      applyBtn.textContent = 'Apply Filter';
      const cancelBtn = document.createElement('button'); cancelBtn.type = 'button';
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(applyBtn, cancelBtn);
      box.append(body, foot);

      const fSel = body.querySelector('#rm-field');
      const oSel = body.querySelector('#rm-op');
      const vInp = body.querySelector('#rm-val');
      const v2Inp = body.querySelector('#rm-val2');
      const v2Wrap = body.querySelector('#rm-val2-wrap');
      const descEl = body.querySelector('#rm-desc');

      const syncDesc = () => {
        descEl.textContent = FIELD_DEFS[fSel.value]?.desc || '';
        v2Wrap.style.display = oSel.value === 'between' ? '' : 'none';
      };
      const fSearch = body.querySelector('#rm-field-search');
      if (fSearch) fSearch.oninput = () => {
        const cur = fSel.value;
        fSel.innerHTML = fieldOptions(fSearch.value);
        if ([...fSel.options].some((o) => o.value === cur)) fSel.value = cur;
        syncDesc();
      };
      fSel.onchange = syncDesc;
      oSel.onchange = syncDesc;
      syncDesc();

      const submit = () => {
        const val = Number(vInp.value);
        if (!Number.isFinite(val)) { toast('Enter a valid numeric value'); return; }
        const rule = { field: fSel.value, op: oSel.value, value: val };
        if (rule.op === 'between') {
          const val2 = Number(v2Inp.value);
          if (!Number.isFinite(val2)) { toast('Enter a valid upper bound for between'); return; }
          rule.value2 = val2;
        }
        if (ctx.mode === 'and') this.criteria[ctx.idx] = rule;
        else if (ctx.mode === 'and-add') this.criteria.push(rule);
        else if (ctx.mode === 'or') this.orGroups[ctx.gi][ctx.ri] = rule;
        else if (ctx.mode === 'or-add') this.orGroups[ctx.gi].push(rule);
        else if (ctx.mode === 'or-new') this.orGroups.push([rule]);

        this.activePresetId = null;
        this.activeScreenName = 'Custom Screen';
        close();
        this.runCurrentScan();
      };

      applyBtn.onclick = submit;
      vInp.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
      v2Inp.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
    });
  }

  openSaveDialog() {
    if (this.activePrebuilt) {
      toast('Prebuilt library scanners are already saved in the library.');
      return;
    }
    if (!this.criteria.length && !this.orGroups.length) {
      toast('Add at least one filter condition before saving.');
      return;
    }
    dialog('Save Custom Screen', (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-rule-modal';
      body.innerHTML = `
        <label>Screen Name
          <input id="sv-name" type="text" maxlength="80" placeholder="e.g. Qullamaggie Leaders" value="${esc(this.activeScreenName === 'Custom Screen' ? '' : this.activeScreenName)}">
        </label>
        <div class="sc-rule-desc">Filters: ${esc(formatFilterExpression(this.criteria, this.orGroups))} (${esc(this.assetType.toUpperCase())})</div>
      `;
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const saveBtn = document.createElement('button'); saveBtn.type = 'button';
      saveBtn.className = 'btn-primary';
      saveBtn.textContent = 'Save Screen';
      const cancelBtn = document.createElement('button'); cancelBtn.type = 'button';
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(saveBtn, cancelBtn);
      box.append(body, foot);

      const inp = body.querySelector('#sv-name');
      const doSave = async () => {
        const name = inp.value.trim();
        if (!name) { toast('Enter a screen name'); return; }
        await scanStore.saveScan(name, structuredClone(this.criteria), this.sort ? { ...this.sort } : null, {
          orGroups: structuredClone(this.orGroups),
          assetType: this.assetType,
        });
        this.activeScreenName = name;
        close();
        toast(`Saved screen "${name}"`);
        this._renderToolbarAndFilters();
      };
      saveBtn.onclick = doSave;
      inp.onkeydown = (e) => { if (e.key === 'Enter') doSave(); };
    });
  }

  openManageSavedDialog() {
    dialog(`Saved Screens (${scanStore.scans.length})`, (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-saved-list';
      const paint = () => {
        if (!scanStore.scans.length) {
          body.innerHTML = '<div class="skel">No saved screens yet. Click "Save" to save your active filter chips.</div>';
          return;
        }
        body.innerHTML = scanStore.scans.map((s) => `
          <div class="saved-scan">
            <div class="sv-meta">
              <span class="nm">${esc(s.name)}</span>
              <span class="scan-meta num">${esc(formatFilterExpression(s.criteria || [], s.orGroups || []))}</span>
            </div>
            <button type="button" class="btn-ghost" data-load-sv="${esc(s.id)}">Run</button>
            <button type="button" class="btn-ghost" data-del-sv="${esc(s.id)}">Delete</button>
          </div>
        `).join('');
        body.querySelectorAll('[data-load-sv]').forEach((b) => {
          b.onclick = () => {
            const s = scanStore.scans.find((x) => x.id === b.dataset.loadSv);
            if (s) { close(); this.loadSavedScreen(s); }
          };
        });
        body.querySelectorAll('[data-del-sv]').forEach((b) => {
          b.onclick = async () => {
            const s = scanStore.scans.find((x) => x.id === b.dataset.delSv);
            if (!s || !confirm(`Delete saved screen "${s.name}"?`)) return;
            await scanStore.delete(s.id);
            paint();
            this._renderToolbarAndFilters();
          };
        });
      };
      paint();
      box.appendChild(body);
    });
  }

  loadSavedScreen(s) {
    this.activePrebuilt = null;
    if (this.colSet === 'prebuilt') this.colSet = 'overview';
    this.activePresetId = null;
    this.activeScreenName = s.name;
    this.assetType = s.assetType || 'stocks';
    this.criteria = structuredClone(s.criteria || []);
    this.orGroups = structuredClone(s.orGroups || []);
    this.sort = s.sort ? { ...s.sort } : null;
    this.quickDistFilter = null;
    this.runCurrentScan();
  }

  // ── Scan Execution ──
  async runCurrentScan() {
    try { if (this.sort) localStorage.setItem(LS_SORT, JSON.stringify(this.sort)); } catch { /* */ }
    const seq = ++this._runSeq;
    this.loading = true;
    this._renderToolbarAndFilters();
    this._renderResultsArea();
    try {
      const r = await api.scanRun(this.criteria, this.sort, 5000, {
        orGroups: this.orGroups,
        assetType: this.assetType,
        allowEmpty: true,
      });
      if (seq !== this._runSeq) return;
      this.lastResult = {
        ...r,
        prebuilt: false,
        name: this.activeScreenName,
        filterExpr: formatFilterExpression(this.criteria, this.orGroups),
      };
      this._lastMeta = {
        universeId: r.universeId,
        rsVersion: r.rsVersion,
        refreshStatus: r.refreshStatus,
        partialInfo: r.partialInfo,
        exclusionsSummary: r.exclusionsSummary,
        universeTotal: r.universeTotal,
        metadataSource: r.metadataSource,
        earningsSource: r.earningsSource,
      };
    } catch (e) {
      if (seq !== this._runSeq) return;
      this.lastResult = { error: e?.message || 'Scan failed', tickers: [], count: 0 };
    } finally {
      if (seq === this._runSeq) {
        this.loading = false;
        this._renderToolbarAndFilters();
        this._renderResultsArea();
      }
    }
  }

  async runPrebuilt(s) {
    const seq = ++this._runSeq;
    this.activePrebuilt = s;
    this.activePresetId = null;
    this.activeScreenName = s.name;
    this.quickDistFilter = null;
    this.loading = true;
    this._renderToolbarAndFilters();
    this._renderResultsArea();
    try {
      const o = await api.scanPrebuilt(s.id);
      if (seq !== this._runSeq) return;
      this.activePrebuilt = { ...s, desc: o.desc, approx: o.approx };
      this.assetType = o.assetType === 'etfs' ? 'etfs' : 'stocks';
      this.colSet = 'prebuilt';
      const tickers = (o.rows || []).map((x) => ({
        ...x,
        symbol: x.symbol || x.s,
        changePct: x.changePct ?? x.chg,
        dollarVolume: x.dollarVolume ?? (x.dvolM != null ? Math.round(x.dvolM * 1e6) : null),
        relVolume: x.relVolume ?? x.relVol,
      }));
      const indCounts = new Map();
      let classified = 0;
      for (const t of tickers) {
        if (t.industry) {
          classified++;
          indCounts.set(t.industry, (indCounts.get(t.industry) || 0) + 1);
        }
      }
      const industries = classified > 0
        ? {
            items: [...indCounts.entries()]
              .map(([name, count]) => ({ name, count }))
              .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
              .slice(0, 12),
            classified,
            pending: false,
            reason: null,
          }
        : {
            items: [],
            classified: 0,
            pending: true,
            reason: 'No industry metadata present for these symbols.',
          };
      const meta = this._lastMeta || {};
      this.lastResult = {
        prebuilt: true,
        id: o.id,
        name: o.name,
        desc: o.desc,
        approx: o.approx,
        asOf: o.asOf,
        source: o.source || 'EOD Snapshot',
        assetType: o.assetType || 'stocks',
        scannedCount: o.scannedCount ?? null,
        universeTotal: o.universeTotal ?? meta.universeTotal ?? null,
        universeId: o.universeId || meta.universeId || 'us-full-eod-v6',
        rsVersion: o.rsVersion || meta.rsVersion || 'rs-v1-20-40-20-20',
        refreshStatus: o.refreshStatus || meta.refreshStatus || 'full',
        partialInfo: o.partialInfo || meta.partialInfo || null,
        exclusionsSummary: o.exclusionsSummary || meta.exclusionsSummary || null,
        metadataSource: o.metadataSource || meta.metadataSource || null,
        count: o.count,
        tickers,
        filterExpr: `Prebuilt: ${o.name}`,
        industries,
      };
    } catch (e) {
      if (seq !== this._runSeq) return;
      this.lastResult = { error: e?.message || 'Prebuilt scan failed', tickers: [], count: 0 };
    } finally {
      if (seq === this._runSeq) {
        this.loading = false;
        this._renderToolbarAndFilters();
        this._renderResultsArea();
      }
    }
  }

  // Client-side filtered & sorted rows for table, heatmap, CSV, and Open in Workspace
  _displayRows() {
    const base = this.lastResult?.tickers || [];
    const q = this.textQuery.trim().toLowerCase();
    let rows = base;
    if (q) {
      rows = rows.filter((r) =>
        String(r.symbol || '').toLowerCase().includes(q)
        || String(r.name || '').toLowerCase().includes(q),
      );
    }
    if (this.quickDistFilter) {
      const f = this.quickDistFilter;
      if (typeof f === 'object' && f.industry) rows = rows.filter((r) => r.industry === f.industry);
      else if (f === 'rs80') rows = rows.filter((r) => r.rsRating != null && r.rsRating >= 80);
      else if (f === 'newHigh') rows = rows.filter((r) => r.newHigh52);
      else if (f === 'up4') rows = rows.filter((r) => r.changePct != null && r.changePct >= 4);
      else if (f === 'relVol2') rows = rows.filter((r) => r.relVolume != null && r.relVolume >= 2);
      else if (f === 'aptr4') rows = rows.filter((r) => r.atrPct != null && r.atrPct >= 4);
    }

    if (this.sort?.field) {
      const k = this.sort.field;
      const m = this.sort.dir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const va = a[k], vb = b[k];
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (typeof va === 'string') return m * va.localeCompare(vb);
        return m * (va - vb);
      });
    }
    return rows;
  }

  // ── Results Area: Column Sets + Summary Strip + Virtualized Table / Heatmap ──
  _renderResultsArea() {
    const box = document.getElementById('scan-results');
    if (!box) return;

    if (this.loading) {
      box.innerHTML = `<div class="sc-results-shell"><div class="skel">Scanning full ${this.assetType === 'etfs' ? 'ETF' : 'stock'} universe...</div></div>`;
      return;
    }
    const r = this.lastResult;
    if (!r) {
      box.innerHTML = `<div class="sc-results-shell"><div class="skel">Ready to scan the full US universe.</div></div>`;
      return;
    }
    if (r.error) {
      box.innerHTML = `<div class="sc-results-shell"><div class="err">${esc(r.error)}</div></div>`;
      return;
    }

    const displayRows = this._displayRows();
    const summary = summarizeResults(r.tickers || [], r.industries);
    const cols = this.activeColumns();
    const assetWord = r.assetType === 'etfs' ? 'ETFs' : r.assetType === 'all' ? 'symbols' : 'stocks';
    const scannedStr = r.scannedCount != null ? r.scannedCount.toLocaleString('en-US') : '—';
    const listedStr = r.universeTotal != null ? ` of ${r.universeTotal.toLocaleString('en-US')} US listed` : '';
    const dateStr = r.asOf ? formatSnapshotDate(r.asOf) : 'No date';
    const universeId = r.universeId || 'us-full-eod-v6';
    const rsVersion = r.rsVersion || 'rs-v1-20-40-20-20';
    const isPartial = r.refreshStatus === 'partial';
    const exclSummary = r.exclusionsSummary || null;
    const exclCount = exclSummary
      ? (r.assetType === 'etfs'
          ? (exclSummary.byType?.etf ?? 0)
          : r.assetType === 'stocks'
            ? (exclSummary.byType?.stock ?? exclSummary.total ?? 0)
            : (exclSummary.total ?? 0))
      : 0;
    const querySummary = r.prebuilt
      ? `Prebuilt scanner "${r.name}" running across all ${scannedStr} scanned ${assetWord} (unrestricted universe).`
      : describeQueryPlainEnglish(this.criteria, this.orGroups, r.assetType || this.assetType);

    box.innerHTML = `
      <div class="sc-results-shell">
        <!-- Row 3a: Plain-English Boolean Query Summary + Universe/RS Provenance -->
        <div class="sc-query-summary">
          <span class="sc-qs-text" title="${esc(querySummary)}">${esc(querySummary)}</span>
          <span class="sc-qs-badges num">
            <span class="sc-meta-pill" title="Canonical scanned-universe ID">${esc(universeId)}</span>
            <span class="sc-meta-pill ${isPartial ? 'warn' : 'ok'}" title="${isPartial ? 'Partial refresh — some symbols kept from prior snapshot or pending' : 'Full universe refresh completed'}">${isPartial ? 'PARTIAL' : 'FULL'}</span>
            <span class="sc-meta-pill" title="Relative Strength Rating formula version">${esc(rsVersion)}</span>
            ${exclCount > 0 ? `<button type="button" class="sc-excl-btn" id="sc-excl-btn" title="View named data-exclusion reasons for symbols outside the scanned snapshot">${exclCount} excluded</button>` : ''}
          </span>
        </div>

        <!-- Row 3b: Column Preset Tabs + Custom Column Picker -->
        <div class="sc-colbar" data-vmode="${this.viewMode}">
          <div class="sc-col-tabs sc-table-only" role="tablist">
            ${Object.entries(COLUMN_SETS).map(([id, def]) => `
              <button type="button" class="sc-col-tab${this.colSet === id ? ' active' : ''}" data-colset="${id}">${esc(def.label)}</button>
            `).join('')}
            <button type="button" class="sc-col-tab${this.colSet === 'custom' ? ' active' : ''}" data-colset="custom">Custom</button>
          </div>
          <button type="button" class="sc-btn sc-col-picker-btn sc-table-only" id="sc-col-picker" title="Choose visible table columns">
            <span>Columns</span>${iconSvg('chevronDown', { size: 12 })}
          </button>
          <button type="button" class="sc-btn sc-table-only" id="sc-density-btn" title="Toggle table row density (${this.density === 'compact' ? 'Compact 26px' : 'Comfortable 34px'})">
            ${this.density === 'compact' ? 'Compact' : 'Comfortable'}
          </button>
          <span class="tb-spacer"></span>
          <span class="sc-universe-stat num" title="Source: ${esc(r.source || 'EOD Snapshot')} · ${esc(r.asOf || '')}">
            <b>${displayRows.length.toLocaleString('en-US')}</b>${displayRows.length !== r.count ? ` (${r.count.toLocaleString('en-US')} matched)` : ''} of ${scannedStr} scanned ${assetWord}${listedStr ? ` (${r.universeTotal.toLocaleString('en-US')} US listed${exclCount ? ` · ${exclCount} excluded` : ''})` : ''} · ${esc(r.source || 'EOD Snapshot')} ${esc(dateStr)}
          </span>
        </div>

        <!-- Row 3c: Top Industries + Real Distribution Summary Strip -->
        <div class="sc-summary-strip">
          <span class="sc-sum-lbl">Top industries</span>
          ${summary.industriesPending ? `
            <span class="sc-ind-pending" title="${esc(summary.industriesReason)}">Sector / Industry metadata pending</span>
          ` : summary.industries.slice(0, 6).map((ind) => `
            <button type="button" class="sc-sum-chip${this.quickDistFilter?.industry === ind.name ? ' active' : ''}" data-ind-filter="${esc(ind.name)}">
              ${esc(ind.name)} <b class="num">${ind.count}</b>
            </button>
          `).join('')}
          <span class="sc-sum-sep"></span>
          <span class="sc-sum-lbl">Match breakdown</span>
          <button type="button" class="sc-sum-chip${this.quickDistFilter === 'rs80' ? ' active' : ''}" data-dist="rs80">RS 80+ <b class="num">${summary.rs80}</b></button>
          <button type="button" class="sc-sum-chip${this.quickDistFilter === 'newHigh' ? ' active' : ''}" data-dist="newHigh">New 52wH <b class="num">${summary.newHigh}</b></button>
          <button type="button" class="sc-sum-chip${this.quickDistFilter === 'up4' ? ' active' : ''}" data-dist="up4">Up 4%+ <b class="num">${summary.up4}</b></button>
          <button type="button" class="sc-sum-chip${this.quickDistFilter === 'relVol2' ? ' active' : ''}" data-dist="relVol2">RelVol 2x+ <b class="num">${summary.relVol2}</b></button>
          <button type="button" class="sc-sum-chip${this.quickDistFilter === 'aptr4' ? ' active' : ''}" data-dist="aptr4">APTR &ge; 4% <b class="num">${summary.aptr4}</b></button>
          ${this.quickDistFilter ? '<button type="button" class="sc-sum-clear" id="sc-clear-dist">Clear filter</button>' : ''}
        </div>

        <!-- Row 4: Virtualized Table OR Heatmap -->
        <div id="sc-data-stage" class="sc-data-stage"></div>

        <!-- Provenance Footer -->
        <div class="sc-footer num">
          <span>Source: ${esc(r.source || 'EOD Snapshot')} (${esc(dateStr)})${r.metadataSource ? ` + ${esc(r.metadataSource)}` : ''}${r.earningsSource ? ` + ${esc(r.earningsSource)}` : ''} · ${esc(universeId)} (${scannedStr}${listedStr ? ', ' + listedStr.trim() : ''}) · ${esc(rsVersion)} · Filters: ${esc(r.filterExpr || 'None (full universe)')}</span>
        </div>
      </div>
    `;

    // Bind column set tabs, picker, density toggle, exclusions button, and summary strip chips
    const exclBtn = box.querySelector('#sc-excl-btn');
    if (exclBtn) exclBtn.onclick = () => this.openExclusionsModal();

    box.querySelectorAll('[data-colset]').forEach((b) => {
      b.onclick = () => {
        this.colSet = b.dataset.colset;
        try { localStorage.setItem(LS_COLSET, this.colSet); } catch { /* */ }
        this._renderResultsArea();
      };
    });
    const colPick = box.querySelector('#sc-col-picker');
    if (colPick) colPick.onclick = () => this.openColumnPicker();
    const densBtn = box.querySelector('#sc-density-btn');
    if (densBtn) {
      densBtn.onclick = () => {
        const next = this.density === 'compact' ? 'comfortable' : 'compact';
        this.density = next;
        themeStore.setDensity(next);
        this._renderResultsArea();
      };
    }

    box.querySelectorAll('[data-dist]').forEach((b) => {
      b.onclick = () => {
        this.quickDistFilter = this.quickDistFilter === b.dataset.dist ? null : b.dataset.dist;
        this._renderResultsArea();
      };
    });
    box.querySelectorAll('[data-ind-filter]').forEach((b) => {
      b.onclick = () => {
        const ind = b.dataset.indFilter;
        this.quickDistFilter = this.quickDistFilter?.industry === ind ? null : { industry: ind };
        this._renderResultsArea();
      };
    });
    const clrDist = box.querySelector('#sc-clear-dist');
    if (clrDist) clrDist.onclick = () => { this.quickDistFilter = null; this._renderResultsArea(); };

    const stage = box.querySelector('#sc-data-stage');
    if (!displayRows.length) {
      stage.innerHTML = '<div class="sc-empty-state">No matching symbols for the active filters. Remove a filter chip or click Reset to browse the full universe.</div>';
      return;
    }

    if (this.viewMode === 'heatmap') {
      this._renderHeatmap(stage, displayRows);
    } else {
      this._renderVirtualizedTable(stage, displayRows, cols);
    }
  }

  // ── Virtualized Sortable Table (60fps windowing over thousands of rows) ──
  _renderVirtualizedTable(stage, rows, colKeys) {
    const rowH = this.density === 'compact' ? ROW_H_COMPACT : ROW_H_COMFORTABLE;
    const colDefs = colKeys.map((k) => ALL_COLUMNS.find((c) => c.key === k)).filter(Boolean);
    const colMinW = colDefs.map((c) => Math.max(c.width, c.label.length * 8 + 20));
    const minTotalW = 16 + 32 + 175 + colMinW.reduce((s, w) => s + w, 0);
    const gridTemplate = `32px minmax(175px, 1.4fr) ${colDefs.map((c, i) => `minmax(${colMinW[i]}px, ${c.key === 'detail' ? '1.8fr' : '0.8fr'})`).join(' ')}`;

    const sortArrow = (field) => {
      if (this.sort?.field !== field) return '';
      return this.sort.dir === 'asc' ? ' ↑' : ' ↓';
    };

    stage.innerHTML = `
      <div class="sc-vt-wrap${this.density === 'compact' ? ' is-compact' : ''}">
        <div class="sc-vt-viewport" id="sc-vt-viewport">
          <div class="sc-vt-head" style="grid-template-columns:${gridTemplate};min-width:${minTotalW}px;width:100%">
            <div class="sc-vt-th sc-th-flag" title="Flag / add to active watchlist" aria-label="Watchlist flag">${iconSvg('flag', { size: 12 })}</div>
            <div class="sc-vt-th sortable${this.sort?.field === 'symbol' ? ' sorted' : ''}" data-sort="symbol">Symbol${sortArrow('symbol')}</div>
            ${colDefs.map((c) => `
              <div class="sc-vt-th ${c.align === 'right' ? 'num-col' : ''} ${c.key !== 'detail' && c.key !== 'industry' && c.key !== 'sector' ? 'sortable' : ''}${this.sort?.field === c.key ? ' sorted' : ''}"
                ${c.key !== 'detail' && c.key !== 'industry' && c.key !== 'sector' ? `data-sort="${esc(c.key)}"` : ''}
                title="${esc(c.title || c.label)}">${esc(c.label)}${sortArrow(c.key)}</div>
            `).join('')}
          </div>
          <div class="sc-vt-spacer" id="sc-vt-spacer" style="height:${rows.length * rowH}px;min-width:${minTotalW}px;width:100%">
            <div class="sc-vt-slice" id="sc-vt-slice"></div>
          </div>
        </div>
      </div>
    `;

    // Bind column header sorting
    stage.querySelectorAll('.sc-vt-th[data-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.sort;
        if (this.sort?.field === k) {
          this.sort = { field: k, dir: this.sort.dir === 'desc' ? 'asc' : 'desc' };
        } else {
          this.sort = { field: k, dir: k === 'symbol' ? 'asc' : 'desc' };
        }
        this._renderResultsArea();
      };
    });

    const viewport = stage.querySelector('#sc-vt-viewport');
    const slice = stage.querySelector('#sc-vt-slice');
    this._vRows = rows;
    this._vScrollEl = viewport;

    const renderSlice = () => {
      const wlMap = this._watchlistMap();
      const scrollTop = viewport.scrollTop;
      const vh = viewport.clientHeight || 560;
      const start = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
      const end = Math.min(rows.length, Math.ceil((scrollTop + vh) / rowH) + OVERSCAN);
      slice.style.transform = `translateY(${start * rowH}px)`;

      const parts = [];
      for (let i = start; i < end; i++) {
        const x = rows[i];
        const wlItem = wlMap.get(x.symbol);
        const isActive = this._activeSym === x.symbol;
        const flagLbl = wlItem ? `Cycle watchlist flag for ${x.symbol}` : `Add ${x.symbol} to watchlist`;
        parts.push(`
          <div class="sc-vt-row${isActive ? ' active-row' : ''}" data-sym="${esc(x.symbol)}" style="grid-template-columns:${gridTemplate};height:${rowH}px">
            <button type="button" class="sc-flag-btn${wlItem ? ' in-wl' : ''}" data-flag-sym="${esc(x.symbol)}"
              aria-label="${esc(flagLbl)}"
              title="${wlItem ? `In watchlist (${wlItem.color || 'no flag'}) — click to cycle color flag` : 'Add to active watchlist with green flag'}">
              ${wlItem?.color ? `<span class="dot ${wlItem.color}"></span>` : iconSvg('flag', { size: 12 })}
            </button>
            <div class="sc-sym-cell">
              ${logoChip(x.symbol)}
              <span class="sc-sym-txt">
                <b>${esc(x.symbol)}</b>
                <span class="sc-sym-name" title="${esc(x.name || '')}">${esc(x.name || '')}</span>
              </span>
            </div>
            ${colDefs.map((c) => this._renderCell(x, c)).join('')}
          </div>
        `);
      }
      slice.innerHTML = parts.join('');
    };
    this._vRenderSlice = renderSlice;

    // Single delegated click handler for row open + per-row watchlist flag
    slice.onclick = (e) => {
      const flagBtn = e.target.closest('[data-flag-sym]');
      if (flagBtn) {
        e.stopPropagation();
        this._cycleRowWatchlistFlag(flagBtn.dataset.flagSym);
        renderSlice();
        return;
      }
      const rowEl = e.target.closest('.sc-vt-row[data-sym]');
      if (rowEl) {
        this._activeSym = rowEl.dataset.sym;
        this._openSymbolFromScan(rowEl.dataset.sym);
      }
    };

    viewport.onscroll = renderSlice;
    renderSlice();
  }

  setDensity(density) {
    const next = density === 'compact' ? 'compact' : 'comfortable';
    this.density = next;
    try { localStorage.setItem(LS_DENSITY, next); } catch { /* */ }
    if (this.lastRes) this._renderResultsArea();
  }

  stepActiveRow(delta = 1) {
    const rows = this._vRows || [];
    if (!rows.length) return null;
    const idx = this._activeSym ? rows.findIndex((r) => r.symbol === this._activeSym) : -1;
    const nextIdx = idx < 0 ? (delta >= 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, idx + delta));
    this._activeSym = rows[nextIdx].symbol;
    const rowH = this.density === 'compact' ? ROW_H_COMPACT : ROW_H_COMFORTABLE;
    const vp = this._vScrollEl;
    if (vp) {
      const top = nextIdx * rowH;
      const vh = vp.clientHeight || 560;
      if (top < vp.scrollTop + 32) vp.scrollTop = Math.max(0, top - 32);
      else if (top + rowH > vp.scrollTop + vh) vp.scrollTop = top + rowH - vh + 12;
    }
    this._vRenderSlice?.();
    return this._activeSym;
  }

  openActiveRow() {
    if (this._activeSym) {
      this._openSymbolFromScan(this._activeSym);
      return this._activeSym;
    }
    return null;
  }

  _renderCell(x, c) {
    const k = c.key;
    const v = x[k];
    const align = c.align === 'right' ? 'num-col' : '';
    if (k === 'price') return `<div class="sc-vt-td ${align}" data-live-col="price">${v != null ? formatPrice(v) : '—'}</div>`;
    if (k === 'changePct' || k === 'gapPct' || k === 'perf5' || k === 'perf21' || k === 'perf63' || k === 'priceVsEma20Pct' || k === 'priceVsSma50Pct' || k === 'priceVsSma200Pct') {
      if (v == null) return `<div class="sc-vt-td ${align} muted">—</div>`;
      // Muted semantic palette (Gemini point): baseline neutral/soft, only outliers pop loudly
      const loudThresh = k === 'perf63' ? 15 : k === 'perf21' ? 8 : (k === 'priceVsSma50Pct' || k === 'priceVsSma200Pct') ? 10 : 4;
      const softThresh = k === 'perf63' ? 5 : k === 'perf21' ? 3 : 1;
      const cls = v >= loudThresh ? 'loud-up' : v <= -loudThresh ? 'loud-dn' : v >= softThresh ? 'soft-up' : v <= -softThresh ? 'soft-dn' : 'neutral';
      return `<div class="sc-vt-td ${align} ${cls}" data-live-col="${k}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</div>`;
    }
    if (k === 'volume') return `<div class="sc-vt-td ${align}" data-live-col="volume">${v != null ? formatCompact(v) : '—'}</div>`;
    if (k === 'dollarVolume' || k === 'marketCap') return `<div class="sc-vt-td ${align}" data-live-col="${k}">${v != null ? '$' + formatCompact(v) : '—'}</div>`;
    if (k === 'relVolume') {
      if (v == null) return `<div class="sc-vt-td ${align} muted">—</div>`;
      const cls = v >= 2 ? 'rvol-hot' : 'neutral';
      return `<div class="sc-vt-td ${align} ${cls}" data-live-col="relVolume">${v.toFixed(2)}x</div>`;
    }
    if (k === 'atrPct' || k === 'adrPct') return `<div class="sc-vt-td ${align}" data-live-col="${k}">${v != null ? v.toFixed(2) + '%' : '—'}</div>`;
    if (k === 'rsRating') {
      const tier = rsColorTier(v);
      const rsVer = this.lastResult?.rsVersion || 'rs-v1-20-40-20-20';
      return `<div class="sc-vt-td ${align}"><span class="rs-val rs-${tier}" title="${v == null ? 'Pending: requires >=63 trading sessions' : `RS Rating ${v} of 99 (${rsVer})`}">${v != null ? v : '—'}</span></div>`;
    }
    if (k === 'nextEarnings') {
      if (!v || !v.date) return `<div class="sc-vt-td ${align} muted">—</div>`;
      const lbl = v.daysUntil === 0 ? 'ER Today' : v.daysUntil === 1 ? 'ER 1d' : (v.daysUntil >= 0 && v.daysUntil <= 14) ? `ER ${v.daysUntil}d` : `ER ${String(v.date).slice(5)}`;
      const tip = `Earnings: ${v.date} (${v.timing || 'TBD'})${v.epsForecast ? ` · Est EPS ${v.epsForecast}` : ''} · Source: ${v.source || 'Nasdaq Earnings Calendar'}`;
      return `<div class="sc-vt-td ${align}"><span class="er-pill${v.isNear ? ' near' : ''}" title="${esc(tip)}">${esc(lbl)}</span></div>`;
    }
    if (k === 'distHigh52Pct') {
      if (v == null) return `<div class="sc-vt-td ${align} muted">—</div>`;
      return `<div class="sc-vt-td ${align} ${x.newHigh52 ? 'loud-up' : 'neutral'}">${v.toFixed(1)}%${x.newHigh52 ? '<span class="nh-badge" title="New 52-week High">NH</span>' : ''}</div>`;
    }
    if (k === 'industry' || k === 'sector') {
      return v
        ? `<div class="sc-vt-td sc-trunc" title="${esc(v)}">${esc(v)}</div>`
        : `<div class="sc-vt-td sc-pending-cell" title="No classification returned by Nasdaq Screener API for this symbol">Pending</div>`;
    }
    if (k === 'detail') return `<div class="sc-vt-td sc-trunc muted" title="${esc(v || '')}">${esc(v || '—')}</div>`;
    return `<div class="sc-vt-td ${align}">${esc(v ?? '—')}</div>`;
  }

  async openExclusionsModal() {
    dialog('Universe Exclusion Breakdown', async (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-excl-modal';
      body.innerHTML = '<div class="skel">Loading exclusion audit log...</div>';
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const done = document.createElement('button'); done.type = 'button';
      done.className = 'btn-ghost';
      done.textContent = 'Close';
      done.onclick = close;
      foot.append(done);
      box.append(body, foot);

      try {
        const d = await api.snapshotExclusions();
        const reasons = Object.entries(d.summary?.byReason || {});
        const types = Object.entries(d.summary?.byType || {});
        const items = d.items || [];
        body.innerHTML = `
          <div class="sc-rule-desc num">
            Canonical Universe: <b>${esc(d.universeId)}</b> · Status: <b>${esc((d.refreshStatus || 'full').toUpperCase())}</b> · Snapshot: ${esc(d.asOf ? formatSnapshotDate(d.asOf) : '—')}<br>
            Symbols are excluded <b>only</b> for named data reasons (never price or market-cap cuts).
          </div>
          <div class="sc-excl-grid">
            <div class="sc-excl-card"><span class="sc-excl-k">Total Excluded</span><span class="sc-excl-v num">${d.summary?.total ?? items.length}</span></div>
            ${reasons.map(([k, v]) => `<div class="sc-excl-card"><span class="sc-excl-k">${esc(k.replace(/_/g, ' '))}</span><span class="sc-excl-v num">${v}</span></div>`).join('')}
            ${types.map(([k, v]) => `<div class="sc-excl-card"><span class="sc-excl-k">Type: ${esc(k)}</span><span class="sc-excl-v num">${v}</span></div>`).join('')}
          </div>
          <div class="sc-excl-table">
            <table class="num">
              <thead><tr><th>Symbol</th><th>Type</th><th>Reason</th><th>Bars</th><th>Detail</th></tr></thead>
              <tbody>
                ${!items.length ? '<tr><td colspan="5" class="muted">Zero exclusions recorded.</td></tr>' : items.map((it) => `
                  <tr>
                    <td><b>${esc(it.symbol)}</b></td>
                    <td>${esc(it.type || 'stock')}</td>
                    <td>${esc(it.reason || 'unknown')}</td>
                    <td>${it.bars ?? '—'}</td>
                    <td class="muted">${esc(it.detail || '—')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      } catch (e) {
        body.innerHTML = `<div class="err">Failed to load exclusions: ${esc(e?.message || 'error')}</div>`;
      }
    });
  }

  // ── Heatmap View (honest RS-tier grouping when sector/industry is pending) ──
  _renderHeatmap(stage, rows) {
    const hm = buildHeatmapGroups(rows.slice(0, 240));
    const truncNote = rows.length > 240 ? ` (showing top 240 of ${rows.length.toLocaleString('en-US')} by active sort)` : '';
    const modeBanner = hm.mode === 'industry'
      ? `Grouped by Industry${truncNote}`
      : `Grouped by RS Rating tier — Sector / Industry classification source pending${truncNote}`;

    const tileStyle = (chg) => {
      if (chg == null) return { dir: 'flat', alpha: '0.70' };
      const mag = Math.min(1, Math.abs(chg) / 10);
      const alpha = (0.16 + mag * 0.34).toFixed(2);
      return { dir: chg >= 0 ? 'up' : 'dn', alpha };
    };

    stage.innerHTML = `
      <div class="sc-hm-wrap">
        <div class="sc-hm-head">
          <span class="sc-hm-note">${esc(modeBanner)}</span>
          <span class="sc-hm-legend num">
            <span class="hm-leg dn">&le; -5%</span>
            <span class="hm-leg flat">0%</span>
            <span class="hm-leg up">&ge; +5%</span>
          </span>
        </div>
        <div class="sc-hm-groups">
          ${hm.groups.map((g) => `
            <section class="sc-hm-group">
              <div class="sc-hm-ghead">
                <span>${esc(g.label)}</span>
                <b class="num">${g.items.length}</b>
              </div>
              <div class="sc-hm-tiles">
                ${g.items.map((x) => {
                  const chg = x.changePct;
                  const ts = tileStyle(chg);
                  const weight = x.dollarVolume ? Math.max(82, Math.min(156, Math.round(62 + Math.log10(Math.max(1e5, x.dollarVolume)) * 10))) : 92;
                  return `
                    <button type="button" class="sc-hm-tile" data-sym="${esc(x.symbol)}" data-dir="${ts.dir}"
                      style="flex: 1 0 ${weight}px; max-width: ${weight + 56}px; --hm-alpha:${ts.alpha}"
                      title="${esc(`${x.symbol} (${x.name || ''}) · $${formatPrice(x.price)} · ${chg != null ? (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%' : '—'} · RS ${x.rsRating ?? 'Pending'} · APTR ${x.atrPct != null ? x.atrPct.toFixed(2) + '%' : '—'}`)}">
                      <span class="hm-sym">${esc(x.symbol)}</span>
                      <span class="hm-chg num ${chg == null ? '' : chg >= 0 ? 'up' : 'dn'}">${chg != null ? (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%' : '—'}</span>
                      <span class="hm-sub num">RS ${x.rsRating ?? '—'}${x.atrPct != null ? ` · ${x.atrPct.toFixed(1)}%` : ''}</span>
                    </button>
                  `;
                }).join('')}
              </div>
            </section>
          `).join('')}
        </div>
      </div>
    `;

    stage.querySelectorAll('.sc-hm-tile[data-sym]').forEach((btn) => {
      btn.onclick = () => this._openSymbolFromScan(btn.dataset.sym);
    });
  }

  openColumnPicker() {
    const active = new Set(this.activeColumns());
    dialog('Choose Table Columns', (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-col-picker-grid';
      body.innerHTML = ALL_COLUMNS.map((c) => `
        <label class="sc-col-opt" title="${esc(c.title || c.label)}">
          <input type="checkbox" value="${esc(c.key)}" ${active.has(c.key) ? 'checked' : ''}>
          <span>${esc(c.label)}</span>
        </label>
      `).join('');
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const applyBtn = document.createElement('button'); applyBtn.type = 'button';
      applyBtn.className = 'btn-primary';
      applyBtn.textContent = 'Apply Columns';
      const cancelBtn = document.createElement('button'); cancelBtn.type = 'button';
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(applyBtn, cancelBtn);
      box.append(body, foot);

      applyBtn.onclick = () => {
        const picked = [...body.querySelectorAll('input:checked')].map((i) => i.value);
        if (!picked.length) { toast('Select at least one column'); return; }
        this.customCols = picked;
        this.colSet = 'custom';
        try {
          localStorage.setItem(LS_COLS, JSON.stringify(picked));
          localStorage.setItem(LS_COLSET, 'custom');
        } catch { /* */ }
        close();
        this._renderResultsArea();
      };
    });
  }

  openAddAllDialog() {
    const rows = this._displayRows();
    if (!rows.length) return;
    if (!wlStore.lists.length) { toast('Create a watchlist first'); return; }
    dialog(`Add ${rows.length} Symbols to Watchlist`, (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-rule-modal';
      const capped = Math.min(rows.length, 200);
      body.innerHTML = `
        <label>Target Watchlist
          <select id="aw-list">
            ${wlStore.lists.map((l) => `<option value="${esc(l.id)}"${l.id === wlStore.activeListId ? ' selected' : ''}>${esc(l.name)} (${l.items?.length || 0})</option>`).join('')}
          </select>
        </label>
        <div class="sc-rule-desc">Adds the top ${capped} symbols from the current sorted view (deduplicated against existing items).</div>
      `;
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const addBtn = document.createElement('button'); addBtn.type = 'button';
      addBtn.className = 'btn-primary';
      addBtn.textContent = `Add ${capped} Symbols`;
      const cancelBtn = document.createElement('button'); cancelBtn.type = 'button';
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(addBtn, cancelBtn);
      box.append(body, foot);

      addBtn.onclick = async () => {
        const targetId = body.querySelector('#aw-list').value;
        close();
        await this.watchlist?.addMany(rows.slice(0, capped).map((r) => r.symbol), targetId);
        this._renderResultsArea();
      };
    });
  }

  _cycleRowWatchlistFlag(symbol) {
    const list = wlStore.active();
    if (!list) { toast('No active watchlist'); return; }
    const existing = list.items.find((it) => it.symbol === symbol);
    if (!existing) {
      list.items.push({ symbol, color: 'green', note: '' });
      wlStore.save(list.id);
      this.watchlist?.render();
      toast(`Added ${symbol} to ${list.name} (Green flag)`);
      return;
    }
    const idx = FLAG_CYCLE.indexOf(existing.color || null);
    existing.color = FLAG_CYCLE[(idx + 1) % FLAG_CYCLE.length];
    wlStore.save(list.id);
    this.watchlist?.render();
    toast(`${symbol} flag: ${existing.color || 'cleared'}`);
  }

  _openSymbolFromScan(symbol) {
    const rows = this._displayRows();
    if (this.onOpenInWorkspace && rows.length) {
      this.onOpenInWorkspace(this.activeScreenName || 'Scan Results', rows, symbol);
    } else if (this.onPick) {
      this.onPick(symbol);
    }
  }

  openResultsInWorkspace() {
    const rows = this._displayRows();
    if (!rows.length) { toast('No scan results to open'); return; }
    if (this.onOpenInWorkspace) {
      this.onOpenInWorkspace(this.activeScreenName || 'Scan Results', rows, rows[0].symbol);
      toast(`Loaded ${rows.length} scan results into Workspace side list`);
    } else if (this.onPick) {
      this.onPick(rows[0].symbol);
    }
  }

  exportCsv() {
    const rows = this._displayRows();
    const r = this.lastResult;
    if (!rows.length || !r) return;
    const csv = buildProvenanceCsv(rows, {
      source: r.source || 'EOD Snapshot',
      asOf: r.asOf,
      assetType: r.assetType,
      scannedCount: r.scannedCount,
      universeTotal: r.universeTotal,
      count: r.count,
      name: this.activeScreenName,
      filterExpr: r.filterExpr,
    }, this.activeColumns());
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `7d-screener-${String(r.asOf || 'eod').slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${rows.length} rows with provenance header`);
  }
}

export function showScanView(show) {
  if (scanViewHandler) {
    scanViewHandler(!!show);
    return;
  }
  document.getElementById('scan-view').hidden = !show;
  document.getElementById('chart-view').hidden = show;
  document.getElementById('btn-scan').classList.toggle('active', show);
}
