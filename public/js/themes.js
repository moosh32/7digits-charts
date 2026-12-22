// themes.js — Live Industry & Themes Screen (Reference Screen 4):
// - Persistent Market Health breadth strip at top
// - Modes: Leading Themes (curated ETF baskets — editable locally) | Sectors | Industries (real Nasdaq Screener metadata)
// - Horizons: 1D | 1W | 1M | 3M | 6M | 1Y · Rank by: vs RSP | Return | RS score
// - Muted semantic colors (only outliers loud), group breadth (% > 20E / 50D, Adv/Dec), top leaders, drill-down member drawer
// - Clicking any ticker broadcasts across Workspace + Game Plan (Gemini point)
import { iconSvg } from './icons.js';
import { renderMarketHealthStrip } from './market-health.js';
import { renderSectorRotationBoard, renderEtfStrengthTab } from './rotation-views.js';
import {
  renderIndustryRotationBoard, renderThemeRotationBoard, renderHeatingUpPanel,
} from './heating-views.js';
import { RotationDrawer } from './rotation-drawer.js';
import { dialog } from './ux.js';
import { toast } from './tabs.js';
import { formatPrice, formatSignedPct, formatCompact, formatSnapshotDate } from './metrics.js';

const LS_CUSTOM_THEMES = '7d.themes.custom.v1';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loadCustomThemes() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_CUSTOM_THEMES));
    if (Array.isArray(arr)) return arr;
  } catch { /* ignore */ }
  return [];
}

function saveCustomThemes(list) {
  try { localStorage.setItem(LS_CUSTOM_THEMES, JSON.stringify(list)); } catch { /* ignore */ }
}

// Muted semantic color helper (Gemini point: baseline stays neutral; only outliers are loud)
function retTone(v, strongAt = 8) {
  if (v == null || !Number.isFinite(v)) return 'muted';
  if (v >= strongAt) return 'loud-up';
  if (v <= -strongAt) return 'loud-dn';
  if (v >= 2) return 'soft-up';
  if (v <= -2) return 'soft-dn';
  return 'neutral';
}

function rsTone(rs) {
  if (rs == null) return 'pending';
  if (rs >= 80) return 'high';
  if (rs <= 25) return 'low';
  return 'mid';
}

export class ThemesUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.adapters = opts.adapters;
    this.wl = opts.wl || null;
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.onOpenInWorkspace = opts.onOpenInWorkspace || null;

    this.mode = 'heating'; // 'heating' | 'rotation' | 'industry' | 'themes' | 'etfs' | 'sector'
    this.horizon = '1M';
    this.rankBy = 'return'; // 'vsRsp' | 'return' | 'rs'
    this.selectedGroup = null;
    this.data = null;
    this.breadthEnv = null;
    this.loading = false;
    this.customThemes = loadCustomThemes();

    // Ticket 10: Rotation & ETF tab state
    this.rotBenchmark = 'sector_avg'; // 'sector_avg' | 'spy'
    this.rotSort = 'rsRating';
    this.rotDir = 'desc';
    this.rotData = null;

    // Ticket 11: Industry Rotation, Theme Rotation & Heating Up state
    this.indBench = 'ind_avg';
    this.indKeyMode = true; // default: Top 10 RS + Top 10 Heating
    this.indTopN = 0;
    this.indMinMembers = 3;
    this.indQuadrant = 'all';
    this.indQuery = '';
    this.indSort = 'rsRating';
    this.indDir = 'desc';
    this.indData = null;
    this._indTimer = null;

    this.thmBench = 'theme_avg';
    this.thmQuadrant = 'all';
    this.thmQuery = '';
    this.thmSort = 'rsRating';
    this.thmDir = 'desc';
    this.thmData = null;
    this._thmTimer = null;

    this.heatScope = 'all';
    this.heatData = null;

    this.etfFilter = 'all';
    this.etfQuery = '';
    this.etfSort = 'rsRating';
    this.etfDir = 'desc';
    this.etfLimit = 300;
    this.etfMinRs = 0;
    this.etfMinDvol = 0;
    this.etfGrouped = true;
    this.etfExpanded = new Set();
    this.etfData = null;
    this._etfTimer = null;

    this.rotationDrawer = new RotationDrawer({
      onPickSymbol: (sym) => this.onPickSymbol(sym),
      onOpenSectorMembers: (secName) => {
        this.mode = 'sector';
        this.selectedGroup = secName;
        this.refresh();
      },
    });
    this.rotationDrawer.onOpenGroupMembers = (grpName, members) => {
      if (!members?.length) return;
      if (this.onOpenInWorkspace) {
        this.onOpenInWorkspace(grpName, members.map((m) => ({
          symbol: m.symbol, name: m.name, price: m.price, changePct: m.chg,
        })), members[0].symbol);
        toast(`Loaded ${members.length} ${grpName} members into Workspace`);
      } else {
        this.onPickSymbol(members[0].symbol);
      }
    };
  }

  root() {
    return document.getElementById('themes-view');
  }

  setMode(mode) {
    if (!['heating', 'rotation', 'etfs', 'themes', 'sector', 'industry'].includes(mode)) return;
    this.mode = mode;
    this.selectedGroup = null;
    this.refresh();
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    try {
      const breadthP = this.adapters.breadth.getSummary({ enrichIndexBars: false });
      if (this.mode === 'heating') {
        const [heatData, breadthEnv] = await Promise.all([
          this.api.heatingUp({ scope: this.heatScope, minMembers: 3, limit: 15 }),
          breadthP,
        ]);
        this.heatData = heatData;
        this.breadthEnv = breadthEnv;
      } else if (this.mode === 'rotation') {
        const [rotData, breadthEnv] = await Promise.all([
          this.api.sectorRotation(this.rotBenchmark),
          breadthP,
        ]);
        this.rotData = rotData;
        this.breadthEnv = breadthEnv;
      } else if (this.mode === 'industry') {
        const [indData, breadthEnv] = await Promise.all([
          this.api.industryRotation({
            benchmark: this.indBench,
            minMembers: this.indMinMembers,
            topN: this.indKeyMode ? 0 : this.indTopN,
            keyMode: this.indKeyMode && !this.indQuery && this.indQuadrant === 'all',
            quadrant: this.indQuadrant,
            q: this.indQuery,
          }),
          breadthP,
        ]);
        this.indData = indData;
        this.breadthEnv = breadthEnv;
      } else if (this.mode === 'themes') {
        const [thmData, breadthEnv] = await Promise.all([
          this.api.themeRotation({
            benchmark: this.thmBench,
            quadrant: this.thmQuadrant,
            q: this.thmQuery,
          }),
          breadthP,
        ]);
        this.thmData = thmData;
        this.breadthEnv = breadthEnv;
      } else if (this.mode === 'etfs') {
        const [etfData, breadthEnv] = await Promise.all([
          this.api.etfStrength({
            filter: this.etfFilter,
            q: this.etfQuery,
            sort: this.etfSort,
            dir: this.etfDir,
            limit: this.etfLimit,
            group: this.etfGrouped ? 1 : 0,
            minDvol: this.etfMinDvol,
            minRs: this.etfMinRs,
          }),
          breadthP,
        ]);
        this.etfData = etfData;
        this.breadthEnv = breadthEnv;
      } else {
        const [summary, breadthEnv] = await Promise.all([
          this.api.themesSummary({
            mode: this.mode,
            horizon: this.horizon,
            rankBy: this.rankBy,
            members: true,
            minMembers: 1,
          }),
          breadthP,
        ]);
        this.data = summary;
        this.breadthEnv = breadthEnv;
      }
    } catch (e) {
      const msg = e?.message || 'Failed to load Industry & Themes';
      if (this.mode === 'heating') this.heatData = { error: msg };
      else if (this.mode === 'rotation') this.rotData = { error: msg };
      else if (this.mode === 'industry') this.indData = { error: msg };
      else if (this.mode === 'themes') this.thmData = { error: msg };
      else if (this.mode === 'etfs') this.etfData = { error: msg };
      else this.data = { error: msg };
    } finally {
      this.loading = false;
      this.render();
    }
  }

  _mergeCustomThemeRows() {
    if (!this.customThemes.length || !this.data?.rows) return this.data?.rows || [];
    return this.data.rows;
  }

  render() {
    const root = this.root();
    if (!root) return;

    const d = this.data;
    const isHeat = this.mode === 'heating';
    const isRot = this.mode === 'rotation';
    const isInd = this.mode === 'industry';
    const isThm = this.mode === 'themes';
    const isEtf = this.mode === 'etfs';
    const isSectorLegacy = this.mode === 'sector';
    const rows = d?.rows || [];
    const activeMeta = isHeat ? this.heatData : isRot ? this.rotData : isInd ? this.indData : isThm ? this.thmData : isEtf ? this.etfData : d;
    const dateStr = activeMeta?.asOf ? formatSnapshotDate(activeMeta.asOf) : '—';
    const rsp = d?.rspBenchmark;
    const spy = d?.spyBenchmark;
    const spread = (rsp?.returnPct != null && spy?.returnPct != null) ? (spy.returnPct - rsp.returnPct) : null;

    root.innerHTML = `
      <div class="th-page">
        <!-- Persistent Market Health Strip -->
        ${renderMarketHealthStrip(this.breadthEnv)}

        <!-- Mode + Horizon + Rank Bar -->
        <div class="th-toolbar">
          <div class="sc-seg" role="tablist" aria-label="Theme aggregation mode">
            <button type="button" data-th-mode="heating" class="${isHeat ? 'active' : ''}">Heating Up</button>
            <button type="button" data-th-mode="rotation" class="${isRot ? 'active' : ''}">Sector Rotation</button>
            <button type="button" data-th-mode="industry" class="${isInd ? 'active' : ''}">Industries${this.indData?.totalCount ? ` (${this.indData.totalCount})` : ''}</button>
            <button type="button" data-th-mode="themes" class="${isThm ? 'active' : ''}">Themes${this.thmData?.totalCount ? ` (${this.thmData.totalCount})` : ''}</button>
            <button type="button" data-th-mode="etfs" class="${isEtf ? 'active' : ''}">ETFs${this.etfData?.counts?.all ? ` (${this.etfData.counts.all.toLocaleString('en-US')})` : ''}</button>
            <button type="button" data-th-mode="sector" class="${isSectorLegacy ? 'active' : ''}">Sectors</button>
          </div>

          ${isSectorLegacy ? `
            <div class="sc-seg" role="group" aria-label="Return horizon">
              ${['1D', '1W', '1M', '3M', '6M', '1Y'].map((h) => `
                <button type="button" data-th-h="${h}" class="${this.horizon === h ? 'active' : ''}">${h}</button>
              `).join('')}
            </div>

            <div class="th-rank-wrap">
              <span class="th-lbl">Rank by</span>
              <div class="sc-seg">
                <button type="button" data-th-rank="vsRsp" class="${this.rankBy === 'vsRsp' ? 'active' : ''}">vs RSP</button>
                <button type="button" data-th-rank="return" class="${this.rankBy === 'return' ? 'active' : ''}">Return</button>
                <button type="button" data-th-rank="rs" class="${this.rankBy === 'rs' ? 'active' : ''}">RS Score</button>
              </div>
            </div>
          ` : ''}

          <span class="tb-spacer"></span>
          ${isThm ? `<button type="button" class="sc-btn" id="th-edit-curated">${iconSvg('plus', { size: 12 })} Edit My List (${this.customThemes.length})</button>` : ''}
          <span class="th-meta num">
            ${esc(activeMeta?.universeId || 'us-full-eod-v6')} · ${esc(dateStr)}${(isSectorLegacy || isInd) && activeMeta?.coveragePct != null ? ` · ${activeMeta.coveragePct}% classified (${(activeMeta.classifiedCount || 0).toLocaleString('en-US')}/${(activeMeta.totalStocks || 0).toLocaleString('en-US')})` : ''}
          </span>
        </div>

        ${isHeat ? `
          <div class="th-body">
            ${renderHeatingUpPanel(this.heatData, { heatScope: this.heatScope })}
          </div>
        ` : isRot ? `
          <div class="th-body">
            ${renderSectorRotationBoard(this.rotData, { rotSort: this.rotSort, rotDir: this.rotDir })}
          </div>
        ` : isInd ? `
          <div class="th-body">
            ${renderIndustryRotationBoard(this.indData, {
              indSort: this.indSort,
              indDir: this.indDir,
              indKeyMode: this.indKeyMode,
              indTopN: this.indTopN,
              indMinMembers: this.indMinMembers,
              indQuadrant: this.indQuadrant,
              indQuery: this.indQuery,
            })}
          </div>
        ` : isThm ? `
          <div class="th-body">
            ${renderThemeRotationBoard(this.thmData, {
              thmSort: this.thmSort,
              thmDir: this.thmDir,
              thmQuadrant: this.thmQuadrant,
              thmQuery: this.thmQuery,
            })}
          </div>
        ` : isEtf ? `
          <div class="th-body">
            ${renderEtfStrengthTab(this.etfData, {
              etfFilter: this.etfFilter,
              etfQuery: this.etfQuery,
              etfSort: this.etfSort,
              etfDir: this.etfDir,
              etfMinRs: this.etfMinRs,
              etfMinDvol: this.etfMinDvol,
              etfGrouped: this.etfGrouped,
              etfExpanded: this.etfExpanded,
            })}
          </div>
        ` : `
          <!-- Benchmark & Leading / Lagging Outliers Card -->
          ${d && !d.error ? `
            <div class="th-bench-row">
              <div class="th-bench-card">
                <span class="th-b-k">Equal-weight S&amp;P (RSP) · ${esc(this.horizon)}</span>
                <span class="th-b-v num ${retTone(rsp?.returnPct, 5)}">${rsp?.returnPct != null ? formatSignedPct(rsp.returnPct) : '—'}</span>
              </div>
              <div class="th-bench-card">
                <span class="th-b-k">SPY − RSP · ${esc(this.horizon)}</span>
                <span class="th-b-v num">${spread != null ? `${spread >= 0 ? '+' : ''}${spread.toFixed(1)}pp` : '—'}</span>
                <span class="th-b-note">${spread == null ? 'Benchmark pending' : Math.abs(spread) < 1.5 ? 'Cap- and equal-weight in step' : spread > 0 ? 'Mega-cap led participation' : 'Broadening beyond mega-caps'}</span>
              </div>
              <div class="th-outliers">
                <div class="th-out-line">
                  <span class="th-lbl">Leading</span>
                  ${(d.leading || []).map((x) => `
                    <button type="button" class="th-out-chip up" ${x.symbol ? `data-sym="${esc(x.symbol)}"` : `data-grp="${esc(x.name)}"`}>
                      ${esc(x.name)} <b class="num">${x.val != null ? (x.val >= 0 ? '+' : '') + x.val.toFixed(1) + (this.rankBy === 'vsRsp' ? 'pp' : '%') : '—'}</b>
                    </button>
                  `).join('')}
                </div>
                <div class="th-out-line">
                  <span class="th-lbl">Lagging</span>
                  ${(d.lagging || []).map((x) => `
                    <button type="button" class="th-out-chip dn" ${x.symbol ? `data-sym="${esc(x.symbol)}"` : `data-grp="${esc(x.name)}"`}>
                      ${esc(x.name)} <b class="num">${x.val != null ? (x.val >= 0 ? '+' : '') + x.val.toFixed(1) + (this.rankBy === 'vsRsp' ? 'pp' : '%') : '—'}</b>
                    </button>
                  `).join('')}
                </div>
              </div>
            </div>
          ` : ''}

          <!-- Source Honesty Line -->
          <div class="th-src-line">
            <span>${this.mode === 'themes'
              ? 'Curated ETF baskets (editable locally — no invented stock memberships).'
              : `Real classifications from ${esc(d?.metadataSource || 'Nasdaq Screener API')} · click any ${this.mode} row to inspect members & leaders.`}</span>
            <span class="num">${rows.length} ${this.mode === 'themes' ? 'themes' : this.mode === 'sector' ? 'sectors' : 'industries'} ranked by ${esc(this.rankBy)} · ${esc(this.horizon)}</span>
          </div>

          <!-- Body: Main Ranked Table + Optional Drill-Down Member Drawer -->
          <div class="th-body">
            ${this.loading && !d ? `<div class="skel">Loading Industry &amp; Themes...</div>`
              : d?.error ? `<div class="err">${esc(d.error)}</div>`
              : this.mode === 'themes' ? this._renderThemesTable(rows) : this._renderGroupsTable(rows)}
            ${isSectorLegacy && this.selectedGroup ? this._renderMemberDrawer(rows.find((g) => g.name === this.selectedGroup)) : ''}
          </div>
        `}
      </div>
    `;

    this._bindEvents(root);
  }

  _renderThemesTable(rows) {
    const customRows = this.customThemes.map((ct) => ({
      id: `custom-${ct.symbol}`,
      name: ct.name,
      symbol: ct.symbol,
      category: 'My Theme',
      custom: true,
      available: false,
    }));
    const allRows = [...rows, ...customRows.filter((c) => !rows.some((r) => r.symbol === c.symbol))];

    return `
      <div class="th-table-wrap">
        <table class="th-table num">
          <thead>
            <tr>
              <th>#</th>
              <th class="l">Theme (ETF Basket)</th>
              <th>Return ${esc(this.horizon)}</th>
              <th>vs RSP</th>
              <th>1W</th>
              <th>1M</th>
              <th>3M</th>
              <th>1Y</th>
              <th>RS</th>
              <th>50 / 200</th>
              <th>Off High</th>
            </tr>
          </thead>
          <tbody>
            ${allRows.map((r, i) => `
              <tr class="th-row" data-sym="${esc(r.symbol)}">
                <td class="muted">${i + 1}</td>
                <td class="l">
                  <div class="th-name-cell">
                    <b>${esc(r.name)}</b>
                    <span class="th-sub">${esc(r.symbol)}${r.price != null ? ` · $${formatPrice(r.price)}` : ''}${r.custom ? ' · Custom' : ''}</span>
                  </div>
                </td>
                <td class="${retTone(r.horizonReturn, 8)}">${r.horizonReturn != null ? formatSignedPct(r.horizonReturn) : '—'}</td>
                <td class="${retTone(r.vsRsp, 8)}">${r.vsRsp != null ? `${r.vsRsp >= 0 ? '+' : ''}${r.vsRsp.toFixed(1)}pp` : '—'}</td>
                <td class="hm-cell ${retTone(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf21, 8)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf63, 15)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf252, 25)}">${r.perf252 != null ? formatSignedPct(r.perf252) : '—'}</td>
                <td><span class="th-rs rs-${rsTone(r.rsScore)}">${r.rsScore ?? '—'}</span></td>
                <td>
                  <span class="ma-dots" title="Above SMA50 / Above SMA200">
                    <span class="ma-dot ${r.above50 === true ? 'on' : r.above50 === false ? 'off' : ''}"></span>
                    <span class="ma-dot ${r.above200 === true ? 'on' : r.above200 === false ? 'off' : ''}"></span>
                  </span>
                </td>
                <td class="muted">${r.offHigh52Pct != null ? r.offHigh52Pct.toFixed(1) + '%' : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  _renderGroupsTable(rows) {
    return `
      <div class="th-table-wrap">
        <table class="th-table num">
          <thead>
            <tr>
              <th>#</th>
              <th class="l">${this.mode === 'sector' ? 'Sector' : 'Industry'}</th>
              <th>Stocks</th>
              <th>Avg ${esc(this.horizon)}</th>
              <th>vs RSP</th>
              <th>1W</th>
              <th>1M</th>
              <th>3M</th>
              <th>RS</th>
              <th>% &gt; 20E</th>
              <th>% &gt; 50D</th>
              <th>Adv / Dec</th>
              <th class="l">Top Leaders</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((g) => `
              <tr class="th-row${this.selectedGroup === g.name ? ' active-row' : ''}" data-grp="${esc(g.name)}">
                <td class="muted">${g.rank}</td>
                <td class="l"><b>${esc(g.name)}</b></td>
                <td class="muted">${g.count}</td>
                <td class="${retTone(g.horizonReturn, 8)}">${g.horizonReturn != null ? formatSignedPct(g.horizonReturn) : '—'}</td>
                <td class="${retTone(g.vsRsp, 8)}">${g.vsRsp != null ? `${g.vsRsp >= 0 ? '+' : ''}${g.vsRsp.toFixed(1)}pp` : '—'}</td>
                <td class="hm-cell ${retTone(g.perf5, 4)}">${g.perf5 != null ? formatSignedPct(g.perf5) : '—'}</td>
                <td class="hm-cell ${retTone(g.perf21, 8)}">${g.perf21 != null ? formatSignedPct(g.perf21) : '—'}</td>
                <td class="hm-cell ${retTone(g.perf63, 15)}">${g.perf63 != null ? formatSignedPct(g.perf63) : '—'}</td>
                <td><span class="th-rs rs-${rsTone(g.avgRsRating)}">${g.avgRsRating ?? '—'}</span></td>
                <td class="${g.aboveEma20Pct >= 60 ? 'loud-up' : g.aboveEma20Pct <= 25 ? 'loud-dn' : 'neutral'}">${g.aboveEma20Pct != null ? g.aboveEma20Pct.toFixed(0) + '%' : '—'}</td>
                <td class="${g.aboveSma50Pct >= 60 ? 'loud-up' : g.aboveSma50Pct <= 25 ? 'loud-dn' : 'neutral'}">${g.aboveSma50Pct != null ? g.aboveSma50Pct.toFixed(0) + '%' : '—'}</td>
                <td class="muted">${g.advancers} / ${g.decliners}</td>
                <td class="l">
                  <div class="th-leaders">
                    ${(g.leaders || []).slice(0, 4).map((l) => `
                      <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}" title="${esc(`${l.name} · RS ${l.rsRating ?? '—'}`)}">
                        ${esc(l.symbol)} <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">${l.rsRating ?? '—'}</span>
                      </button>
                    `).join('')}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  _renderMemberDrawer(group) {
    if (!group) return '';
    const members = group.members || [];
    return `
      <aside class="th-drawer" aria-label="${esc(group.name)} members">
        <div class="th-drawer-head">
          <div>
            <h3>${esc(group.name)}</h3>
            <span class="th-sub num">${group.count} stocks · Avg RS ${group.avgRsRating ?? '—'} · ${group.aboveSma50Pct != null ? group.aboveSma50Pct.toFixed(0) + '% > 50D' : '—'}</span>
          </div>
          <div class="th-drawer-acts">
            <button type="button" class="sc-btn sc-btn-accent" id="th-open-group-ws" title="Open all members in Workspace side list dock">Open in Workspace</button>
            <button type="button" class="icon-btn" id="th-close-drawer" aria-label="Close drawer">${iconSvg('close', { size: 14 })}</button>
          </div>
        </div>
        <div class="th-drawer-list">
          ${members.slice(0, 80).map((m) => `
            <button type="button" class="th-mem-row" data-sym="${esc(m.symbol)}">
              <span class="th-mem-sym"><b>${esc(m.symbol)}</b><span>${esc(m.name)}</span></span>
              <span class="th-mem-vals num">
                <span>${m.price != null ? formatPrice(m.price) : '—'}</span>
                <span class="${retTone(m.chg, 4)}">${m.chg != null ? formatSignedPct(m.chg) : '—'}</span>
                <span class="th-rs rs-${rsTone(m.rsRating)}">${m.rsRating ?? '—'}</span>
              </span>
            </button>
          `).join('')}
        </div>
      </aside>
    `;
  }

  _bindEvents(root) {
    root.querySelectorAll('[data-th-mode]').forEach((b) => {
      b.onclick = () => {
        this.mode = b.dataset.thMode;
        this.selectedGroup = null;
        this.refresh();
      };
    });
    root.querySelectorAll('[data-th-h]').forEach((b) => {
      b.onclick = () => { this.horizon = b.dataset.thH; this.refresh(); };
    });
    root.querySelectorAll('[data-th-rank]').forEach((b) => {
      b.onclick = () => { this.rankBy = b.dataset.thRank; this.refresh(); };
    });

    // Ticket 10: Sector Rotation events
    root.querySelectorAll('[data-rot-bench]').forEach((b) => {
      b.onclick = () => { this.rotBenchmark = b.dataset.rotBench; this.refresh(); };
    });
    root.querySelectorAll('[data-rot-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.rotSort;
        if (this.rotSort === k) this.rotDir = this.rotDir === 'asc' ? 'desc' : 'asc';
        else { this.rotSort = k; this.rotDir = (k === 'rank' || k === 'name' || k === 'quadrant') ? 'asc' : 'desc'; }
        this.render();
      };
    });
    root.querySelectorAll('[data-rot-drill]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-sym]')) return;
        const secName = el.dataset.rotDrill;
        this.mode = 'sector';
        this.selectedGroup = secName;
        this.refresh();
      };
    });
    root.querySelectorAll('[data-rot-open]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-sym]')) return;
        const secName = el.dataset.rotOpen;
        const row = (this.rotData?.rows || []).find((r) => r.name === secName);
        if (row) this.rotationDrawer.openSector(row, this.rotData);
      };
    });

    // Ticket 11: Heating Up scope
    root.querySelectorAll('[data-heat-scope]').forEach((b) => {
      b.onclick = () => { this.heatScope = b.dataset.heatScope; this.refresh(); };
    });

    // Ticket 11: Industry Rotation controls
    root.querySelectorAll('[data-ind-bench]').forEach((b) => {
      b.onclick = () => { this.indBench = b.dataset.indBench; this.refresh(); };
    });
    root.querySelectorAll('[data-ind-view]').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.indView;
        if (v === 'key') { this.indKeyMode = true; this.indTopN = 0; }
        else { this.indKeyMode = false; this.indTopN = Number(v) || 0; }
        this.refresh();
      };
    });
    root.querySelectorAll('[data-ind-minmem]').forEach((b) => {
      b.onclick = () => { this.indMinMembers = Number(b.dataset.indMinmem) || 3; this.refresh(); };
    });
    root.querySelectorAll('[data-ind-quad]').forEach((b) => {
      b.onclick = () => {
        this.indQuadrant = b.dataset.indQuad;
        if (this.indQuadrant !== 'all') this.indKeyMode = false;
        this.refresh();
      };
    });
    root.querySelectorAll('[data-ind-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.indSort;
        if (this.indSort === k) this.indDir = this.indDir === 'asc' ? 'desc' : 'asc';
        else { this.indSort = k; this.indDir = (k === 'rank' || k === 'name' || k === 'quadrant') ? 'asc' : 'desc'; }
        this.render();
      };
    });
    const indSearch = root.querySelector('#ind-rot-search');
    if (indSearch) {
      indSearch.oninput = () => {
        this.indQuery = indSearch.value;
        clearTimeout(this._indTimer);
        this._indTimer = setTimeout(() => {
          const caret = indSearch.selectionStart;
          this.refresh().then(() => {
            const inp = this.root()?.querySelector('#ind-rot-search');
            if (inp) { inp.focus(); try { inp.setSelectionRange(caret, caret); } catch { /* ignore */ } }
          });
        }, 200);
      };
    }

    // Ticket 11: Theme Rotation controls
    root.querySelectorAll('[data-thm-bench]').forEach((b) => {
      b.onclick = () => { this.thmBench = b.dataset.thmBench; this.refresh(); };
    });
    root.querySelectorAll('[data-thm-quad]').forEach((b) => {
      b.onclick = () => { this.thmQuadrant = b.dataset.thmQuad; this.refresh(); };
    });
    root.querySelectorAll('[data-thm-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.thmSort;
        if (this.thmSort === k) this.thmDir = this.thmDir === 'asc' ? 'desc' : 'asc';
        else { this.thmSort = k; this.thmDir = (k === 'rank' || k === 'name' || k === 'symbol' || k === 'quadrant') ? 'asc' : 'desc'; }
        this.render();
      };
    });
    const thmSearch = root.querySelector('#thm-rot-search');
    if (thmSearch) {
      thmSearch.oninput = () => {
        this.thmQuery = thmSearch.value;
        clearTimeout(this._thmTimer);
        this._thmTimer = setTimeout(() => {
          const caret = thmSearch.selectionStart;
          this.refresh().then(() => {
            const inp = this.root()?.querySelector('#thm-rot-search');
            if (inp) { inp.focus(); try { inp.setSelectionRange(caret, caret); } catch { /* ignore */ } }
          });
        }, 200);
      };
    }

    // Ticket 11: Dynamic hover tooltip on RRG dots (so unlabeled dots in All-143 mode stay readable)
    const tipEl = root.querySelector('#rrg-hover-tip');
    if (tipEl) {
      const stage = root.querySelector('.rrg-svg-stage');
      root.querySelectorAll('[data-rrg-tip]').forEach((node) => {
        node.addEventListener('mouseenter', (ev) => {
          tipEl.textContent = node.dataset.rrgTip;
          tipEl.hidden = false;
          if (stage) {
            const rect = stage.getBoundingClientRect();
            const left = Math.min(rect.width - 240, Math.max(8, ev.clientX - rect.left + 12));
            const top = Math.max(6, ev.clientY - rect.top - 30);
            tipEl.style.left = `${left}px`;
            tipEl.style.top = `${top}px`;
          }
        });
        node.addEventListener('mousemove', (ev) => {
          if (stage && !tipEl.hidden) {
            const rect = stage.getBoundingClientRect();
            tipEl.style.left = `${Math.min(rect.width - 240, Math.max(8, ev.clientX - rect.left + 12))}px`;
            tipEl.style.top = `${Math.max(6, ev.clientY - rect.top - 30)}px`;
          }
        });
        node.addEventListener('mouseleave', () => { tipEl.hidden = true; });
      });
    }

    // Ticket 11: Unified click-to-open detail drawer for Industries, Themes, Heating Up, Cooling Down
    root.querySelectorAll('[data-grp-open-kind]').forEach((el) => {
      const openHandler = (e) => {
        if (e.target.closest('[data-sym]')) return;
        const kind = el.dataset.grpOpenKind;
        const id = el.dataset.grpOpenId;
        const pool = [
          ...(this.heatData?.heating || []),
          ...(this.heatData?.cooling || []),
          ...(this.indData?.rows || []),
          ...(this.thmData?.rows || []),
        ];
        const row = pool.find((r) => r.kind === kind && (kind === 'theme' ? r.symbol === id : r.name === id));
        if (!row) return;
        const meta = kind === 'theme' ? (this.thmData || this.heatData || {}) : (this.indData || this.heatData || {});
        const membersP = kind === 'industry' ? this.api.rotationMembers('industry', row.name, 120) : null;
        this.rotationDrawer.openGroupDetail(row, meta, membersP);
      };
      el.onclick = openHandler;
      el.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('[data-sym]')) return;
          e.preventDefault();
          openHandler(e);
        }
      };
    });

    // Ticket 10: ETF Strength events
    root.querySelectorAll('[data-etf-filter]').forEach((b) => {
      b.onclick = () => { this.etfFilter = b.dataset.etfFilter; this.etfExpanded.clear(); this.refresh(); };
    });
    root.querySelectorAll('[data-etf-minrs]').forEach((b) => {
      b.onclick = () => { this.etfMinRs = Number(b.dataset.etfMinrs) || 0; this.refresh(); };
    });
    root.querySelectorAll('[data-etf-dvol]').forEach((b) => {
      b.onclick = () => { this.etfMinDvol = Number(b.dataset.etfDvol) || 0; this.refresh(); };
    });
    root.querySelectorAll('[data-etf-group]').forEach((b) => {
      b.onclick = () => { this.etfGrouped = b.dataset.etfGroup === '1'; this.etfExpanded.clear(); this.refresh(); };
    });
    root.querySelectorAll('[data-etf-expand]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const sym = b.dataset.etfExpand;
        if (this.etfExpanded.has(sym)) this.etfExpanded.delete(sym);
        else this.etfExpanded.add(sym);
        this.render();
      };
    });
    root.querySelectorAll('[data-etf-open]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-sym],[data-flag-sym],[data-etf-expand]')) return;
        const sym = el.dataset.etfOpen;
        const row = (this.etfData?.rows || []).find((r) => r.symbol === sym)
          || (this.etfData?.topRs || []).find((r) => r.symbol === sym)
          || (this.etfData?.levInvTopRs || []).find((r) => r.symbol === sym);
        if (row) this.rotationDrawer.openEtf(row, this.etfData);
        else this.onPickSymbol(sym);
      };
    });
    root.querySelectorAll('[data-etf-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.etfSort;
        if (this.etfSort === k) this.etfDir = this.etfDir === 'asc' ? 'desc' : 'asc';
        else { this.etfSort = k; this.etfDir = (k === 'rank' || k === 'symbol') ? 'asc' : 'desc'; }
        this.refresh();
      };
    });
    const etfSearch = root.querySelector('#etf-search-input');
    if (etfSearch) {
      etfSearch.oninput = () => {
        this.etfQuery = etfSearch.value;
        clearTimeout(this._etfTimer);
        this._etfTimer = setTimeout(() => {
          const caret = etfSearch.selectionStart;
          this.refresh().then(() => {
            const inp = this.root()?.querySelector('#etf-search-input');
            if (inp) { inp.focus(); try { inp.setSelectionRange(caret, caret); } catch { /* ignore */ } }
          });
        }, 200);
      };
    }
    root.querySelectorAll('[data-flag-sym]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const sym = btn.dataset.flagSym;
        if (this.wl && typeof this.wl.add === 'function') {
          await this.wl.add(sym);
          toast(`Added ${sym} to active watchlist`);
        } else {
          this.onPickSymbol(sym);
        }
      };
    });

    root.querySelectorAll('[data-grp]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-sym]')) return;
        this.selectedGroup = this.selectedGroup === el.dataset.grp ? null : el.dataset.grp;
        this.render();
      };
    });
    root.querySelectorAll('[data-sym]').forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        this.onPickSymbol(el.dataset.sym);
      };
    });
    const cls = root.querySelector('#th-close-drawer');
    if (cls) cls.onclick = () => { this.selectedGroup = null; this.render(); };
    const openGrp = root.querySelector('#th-open-group-ws');
    if (openGrp) {
      openGrp.onclick = () => {
        const g = (this.data?.rows || []).find((x) => x.name === this.selectedGroup);
        if (!g?.members?.length) return;
        if (this.onOpenInWorkspace) {
          this.onOpenInWorkspace(g.name, g.members.map((m) => ({
            symbol: m.symbol, name: m.name, price: m.price, changePct: m.chg,
          })), g.members[0].symbol);
          toast(`Loaded ${g.members.length} ${g.name} members into Workspace`);
        } else {
          this.onPickSymbol(g.members[0].symbol);
        }
      };
    }
    const editBtn = root.querySelector('#th-edit-curated');
    if (editBtn) editBtn.onclick = () => this.openCustomThemesDialog();
  }

  openCustomThemesDialog() {
    dialog('My Editable Themes (ETF / Symbol Baskets)', (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-rule-modal';
      const paint = () => {
        body.innerHTML = `
          <div class="sc-rule-desc">Add custom theme labels linked to any US-listed ETF or ticker. Stored locally in <code>7d.themes.custom.v1</code> (never invented).</div>
          <div class="th-custom-add">
            <input id="ct-name" type="text" placeholder="Theme name (e.g. Nuclear)" maxlength="40">
            <input id="ct-sym" type="text" placeholder="Ticker (e.g. OKLO)" maxlength="12" style="text-transform:uppercase;width:110px">
            <button type="button" class="btn-primary" id="ct-add">Add</button>
          </div>
          <div class="sc-saved-list">
            ${!this.customThemes.length ? '<div class="skel">No custom themes added yet.</div>' : this.customThemes.map((t, i) => `
              <div class="saved-scan">
                <span class="nm">${esc(t.name)} <span class="muted">(${esc(t.symbol)})</span></span>
                <button type="button" class="btn-ghost" data-rm-ct="${i}">Remove</button>
              </div>
            `).join('')}
          </div>
        `;
        body.querySelector('#ct-add').onclick = () => {
          const name = body.querySelector('#ct-name').value.trim();
          const sym = body.querySelector('#ct-sym').value.trim().toUpperCase();
          if (!name || !/^[A-Z0-9.\-]{1,12}$/.test(sym)) { toast('Enter a valid name and ticker'); return; }
          this.customThemes.push({ name, symbol: sym });
          saveCustomThemes(this.customThemes);
          paint();
          this.render();
        };
        body.querySelectorAll('[data-rm-ct]').forEach((b) => {
          b.onclick = () => {
            this.customThemes.splice(Number(b.dataset.rmCt), 1);
            saveCustomThemes(this.customThemes);
            paint();
            this.render();
          };
        });
      };
      paint();
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const done = document.createElement('button');
      done.type = 'button';
      done.className = 'btn-ghost';
      done.textContent = 'Done';
      done.onclick = close;
      foot.append(done);
      box.append(body, foot);
    });
  }
}
