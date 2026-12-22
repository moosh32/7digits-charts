// owner-ui.js — Ticket 20 owner usability: type-anywhere search predicate,
// right-panel sort helpers, and the Industry Scanner panel (strong→weak,
// click industry expands ticker+logo rows, every ticker → chart).
import { logoChip } from './logos.js';
import { formatPrice, formatSignedPct, formatSnapshotDate } from './metrics.js';
import { sortChooserHTML, wireSortChooser, nextListSort, sortListRows, listSortLabel, formatListMetric, listSortValue, listMetricClass, loadSortPref, loadDirPref, savePref } from './list-sort.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Type-anywhere: a plain letter/digit keystroke (no modifiers) opens symbol
// search prefilled. Never while typing in a field / Pine editor / modal.
export function isTypeAnywhereKey(e, ctx = {}) {
  if (!e || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (ctx.inInput || ctx.isContentEditable || ctx.modalOpen || ctx.searchOpen) return false;
  return typeof e.key === 'string' && /^[a-zA-Z0-9]$/.test(e.key);
}

export const RP_SORTS = Object.freeze([
  { id: 'rs', label: 'RS' },
  { id: 'chg', label: 'Chg %' },
  { id: 'relVol', label: 'RVol' },
  { id: 'dollarVol', label: '$ Vol' },
  { id: 'dist52w', label: '52wH' },
  { id: 'perf5', label: '1W' },
]);
const SORT_KEY = {
  rs: (r) => r.rsRating ?? r.rs,
  chg: (r) => r.chg ?? r.changePct,
  perf5: (r) => r.perf5,
  relVol: (r) => r.relVol ?? r.relVolume,
  dollarVol: (r) => r.dollarVolume,
  dist52w: (r) => r.offHigh52Pct ?? r.distHigh52Pct,
};
// Descending, nulls last, RS tie-break — same contract as sortPeersList.
export function sortRightPanelRows(rows, sort = 'rs') {
  const get = SORT_KEY[sort] || SORT_KEY.rs;
  return [...(rows || [])].sort((a, b) => {
    const av = get(a), bv = get(b);
    const aOk = av != null && Number.isFinite(av), bOk = bv != null && Number.isFinite(bv);
    if (!aOk && !bOk) return ((b.rsRating ?? -1) - (a.rsRating ?? -1));
    if (!aOk) return 1;
    if (!bOk) return -1;
    if (av !== bv) return bv - av;
    return ((b.rsRating ?? -1) - (a.rsRating ?? -1)) || String(a.symbol || '').localeCompare(String(b.symbol || ''));
  });
}

export function rankIndustriesStrongWeak(rows) {
  return [...(rows || [])].sort((a, b) =>
    ((b.rsRating ?? -1) - (a.rsRating ?? -1)) ||
    ((b.avgStockRs ?? -1) - (a.avgStockRs ?? -1)) ||
    String(a.name || '').localeCompare(String(b.name || '')));
}

export class IndustryScannerUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.data = null;
    this.loading = false;
    this.expanded = null;
    this.members = {};
    this._req = 0;
    this.sort = loadSortPref('7d.indMembers.sort.v1');
    this.dir = loadDirPref('7d.indMembers.dir.v1');
    this.sortOpen = false;
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    const req = ++this._req;
    try {
      const res = await this.api.industryRotation({ minMembers: 3 });
      if (req !== this._req) return;
      this.data = res;
    } catch (e) {
      if (req !== this._req) return;
      this.data = { error: e?.message || 'Failed to load industries', rows: [] };
    } finally {
      if (req === this._req) { this.loading = false; this.render(); }
    }
  }

  async toggleIndustry(name) {
    if (this.expanded === name) { this.expanded = null; this.render(); return; }
    this.expanded = name;
    this.render();
    if (!this.members[name]) {
      try {
        const res = await this.api.rotationMembers('industry', name, 300);
        this.members[name] = res?.members || [];
      } catch { this.members[name] = []; }
      if (this.expanded === name) this.render();
    }
  }

  render() {
    const box = document.getElementById('rp-industries-panel');
    if (!box) return;
    const rows = rankIndustriesStrongWeak(this.data?.rows || []);
    const dateStr = this.data?.asOf ? formatSnapshotDate(this.data.asOf) : '';
    box.innerHTML = `
      <div class="rp-pane-head">
        <span class="rp-pane-title">Industry Scanner</span>
        <span class="peers-src num">${rows.length ? `${rows.length} industries` : ''}${dateStr ? ` · ${esc(dateStr)}` : ''}</span>
      </div>
      <div class="rp-pane-sub">Strongest → weakest (RS). Click an industry for its stocks.</div>
      <div class="ls-toolbar">${sortChooserHTML({ sort: this.sort, dir: this.dir, open: this.sortOpen })}</div>
      <div class="ind-scan-list">
        ${this.loading && !rows.length ? '<div class="rp-empty"><span>Loading industries...</span></div>'
          : this.data?.error ? `<div class="rp-empty"><span>${esc(this.data.error)}</span></div>`
          : !rows.length ? '<div class="rp-empty"><span>No industry data yet</span></div>'
          : rows.map((r, i) => `
            <div class="ind-scan-item">
              <button type="button" class="ind-scan-row" data-ind="${esc(r.name)}" aria-expanded="${this.expanded === r.name}">
                <span class="ind-rank num">${i + 1}</span>
                <span class="ind-name" title="${esc(r.name)}">${esc(r.name)}</span>
                <span class="ind-cnt num">${r.count ?? ''}</span>
                <span class="ind-chg num ${r.chg == null ? '' : r.chg >= 0 ? 'up' : 'dn'}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</span>
                <span class="peer-rs num ${r.rsRating >= 80 ? 'rs-high' : r.rsRating <= 25 ? 'rs-low' : 'rs-mid'}">${r.rsRating ?? '—'}</span>
              </button>
              ${this.expanded === r.name ? `
                <div class="ind-members">
                  ${this.members[r.name] == null ? '<div class="rp-empty"><span>Loading stocks...</span></div>'
                    : !this.members[r.name].length ? '<div class="rp-empty"><span>No stocks found</span></div>'
                    : sortListRows(this.members[r.name], this.sort, this.dir).map((m) => `
                      <button type="button" class="peer-row" data-ind-sym="${esc(m.symbol)}" title="${esc(`${m.symbol} · ${m.name || ''}`)}">
                        <span class="peer-id">${logoChip(m.symbol, 'wl-logo')}<span class="peer-txt"><b>${esc(m.symbol)}</b><span class="peer-name">${esc(m.name || '')}</span></span></span>
                        <span class="peer-px num">${m.price != null ? formatPrice(m.price) : '—'}</span>
                        <span class="peer-chg num ${listMetricClass(this.sort === 'rs' ? 'chg' : this.sort, listSortValue(m, this.sort === 'rs' ? 'chg' : this.sort))}">${formatListMetric(this.sort === 'rs' ? 'chg' : this.sort, listSortValue(m, this.sort === 'rs' ? 'chg' : this.sort))}</span>
                        <span class="peer-rs num">${m.rsRating ?? '—'}</span>
                      </button>`).join('')}
                </div>` : ''}
            </div>`).join('')}
      </div>`;
    wireSortChooser(box, {
      onToggle: () => { this.sortOpen = !this.sortOpen; this.render(); },
      onPick: (id) => {
        const next = nextListSort(this.sort, this.dir, id);
        this.sort = next.sort; this.dir = next.dir; this.sortOpen = false;
        savePref('7d.indMembers.sort.v1', this.sort); savePref('7d.indMembers.dir.v1', this.dir);
        this.render();
      },
    });
    box.querySelectorAll('[data-ind]').forEach((b) => { b.onclick = () => this.toggleIndustry(b.dataset.ind); });
    box.querySelectorAll('[data-ind-sym]').forEach((b) => { b.onclick = () => this.onPickSymbol(b.dataset.indSym); });
  }
}
