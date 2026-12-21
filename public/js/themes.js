// themes.js — Live Industry & Themes Screen (Reference Screen 4):
// - Persistent Market Health breadth strip at top
// - Modes: Leading Themes (curated ETF baskets — editable locally) | Sectors | Industries (real Nasdaq Screener metadata)
// - Horizons: 1D | 1W | 1M | 3M | 6M | 1Y · Rank by: vs RSP | Return | RS score
// - Muted semantic colors (only outliers loud), group breadth (% > 20E / 50D, Adv/Dec), top leaders, drill-down member drawer
// - Clicking any ticker broadcasts across Workspace + Game Plan (Gemini point)
import { iconSvg } from './icons.js';
import { renderMarketHealthStrip } from './market-health.js';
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
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.onOpenInWorkspace = opts.onOpenInWorkspace || null;

    this.mode = 'themes'; // 'themes' | 'sector' | 'industry'
    this.horizon = '1M';
    this.rankBy = 'return'; // 'vsRsp' | 'return' | 'rs'
    this.selectedGroup = null;
    this.data = null;
    this.breadthEnv = null;
    this.loading = false;
    this.customThemes = loadCustomThemes();
  }

  root() {
    return document.getElementById('themes-view');
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    try {
      const [summary, breadthEnv] = await Promise.all([
        this.api.themesSummary({
          mode: this.mode,
          horizon: this.horizon,
          rankBy: this.rankBy,
          members: this.mode !== 'themes',
          minMembers: this.mode === 'industry' ? 3 : 1,
        }),
        this.adapters.breadth.getSummary({ enrichIndexBars: false }),
      ]);
      this.data = summary;
      this.breadthEnv = breadthEnv;
    } catch (e) {
      this.data = { error: e?.message || 'Failed to load Industry & Themes' };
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
    const isGroups = this.mode === 'sector' || this.mode === 'industry';
    const rows = d?.rows || [];
    const dateStr = d?.asOf ? formatSnapshotDate(d.asOf) : '—';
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
            <button type="button" data-th-mode="themes" class="${this.mode === 'themes' ? 'active' : ''}">Leading Themes (ETF)</button>
            <button type="button" data-th-mode="sector" class="${this.mode === 'sector' ? 'active' : ''}">Sectors</button>
            <button type="button" data-th-mode="industry" class="${this.mode === 'industry' ? 'active' : ''}">Industries</button>
          </div>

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

          <span class="tb-spacer"></span>
          ${this.mode === 'themes' ? `<button type="button" class="sc-btn" id="th-edit-curated">${iconSvg('plus', { size: 12 })} Edit My List (${this.customThemes.length})</button>` : ''}
          <span class="th-meta num">
            ${esc(d?.universeId || 'us-full-eod-v6')} · ${esc(dateStr)}${isGroups && d?.coveragePct != null ? ` · ${d.coveragePct}% classified (${(d.classifiedCount || 0).toLocaleString('en-US')}/${(d.totalStocks || 0).toLocaleString('en-US')})` : ''}
          </span>
        </div>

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
          ${isGroups && this.selectedGroup ? this._renderMemberDrawer(rows.find((g) => g.name === this.selectedGroup)) : ''}
        </div>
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
            <button type="button" class="sc-btn sc-btn-gold" id="th-open-group-ws" title="Open all members in Workspace Focus Dock">Open in Workspace</button>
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
      done.className = 'btn-ghost';
      done.textContent = 'Done';
      done.onclick = close;
      foot.append(done);
      box.append(body, foot);
    });
  }
}
