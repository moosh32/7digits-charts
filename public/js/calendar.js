// calendar.js — Live Macro, Earnings & Market Holidays Calendar (Reference Screen 5).
// Uses real official sources:
//   - Nasdaq Earnings Calendar (/api/earnings)
//   - Nasdaq Economic Calendar (/api/calendar/macro, ET date normalized)
//   - Nasdaq Stock Market Holiday Schedule (/api/calendar/holidays, 2026–2027 closures & 1:00 p.m. early closes)
import { iconSvg } from './icons.js';
import { wlStore } from './state.js';
import { formatCompact, formatSnapshotDate } from './metrics.js';
import { MCAP_BANDS, filterEarningsEvents, filterMacroEvents } from '../../worker/lib/calendar-engine.mjs';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function addDaysIso(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function mondayOfWeek(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.getUTCDay();
  const shift = wd === 0 ? -6 : 1 - wd;
  dt.setUTCDate(dt.getUTCDate() + shift);
  return dt.toISOString().slice(0, 10);
}

function formatDayHeading(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

function formatShortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

function rsTier(rs) {
  if (rs == null) return 'pending';
  if (rs >= 80) return 'high';
  if (rs <= 25) return 'low';
  return 'mid';
}

function impactBars(imp) {
  const filled = imp === 'high' ? 3 : imp === 'medium' ? 2 : 1;
  return `<span class="cal-imp-bars imp-${esc(imp)}" title="${esc(imp)} impact" aria-label="${esc(imp)} impact">
    <i class="${filled >= 1 ? 'on' : ''}"></i><i class="${filled >= 2 ? 'on' : ''}"></i><i class="${filled >= 3 ? 'on' : ''}"></i>
  </span>`;
}

export class CalendarUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.onPickSymbol = opts.onPickSymbol || (() => {});

    this.tab = 'earnings'; // 'earnings' | 'macro' | 'holidays'
    this.view = 'week'; // 'week' | 'month'
    const now = new Date();
    const wd = now.getUTCDay();
    const todayIso = now.toISOString().slice(0, 10);
    // Weekend auto-advance: Sat (+2) / Sun (+1) opens directly on the upcoming trading week.
    this.anchorDate = wd === 6 ? addDaysIso(todayIso, 2) : wd === 0 ? addDaysIso(todayIso, 1) : todayIso;
    // Earnings filters
    this.timing = 'all'; // 'all' | 'BMO' | 'AMC' | 'TBD'
    this.wlOnly = false;
    this.rs80Only = false;
    this.sector = 'all';
    this.mcapBand = 'all';
    // Macro filters
    this.macroImpact = 'medium'; // 'all' | 'medium' | 'high'
    this.macroScope = 'us'; // 'us' | 'major' | 'all'

    this.earnings = null;
    this.macro = null;
    this.holidays = null;
    this.loading = false;
  }

  root() {
    return document.getElementById('calendar-view');
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    try {
      const [earnings, macro, holidays] = await Promise.all([
        this.api.earnings().catch(() => null),
        this.api.macroCalendar().catch(() => null),
        this.api.holidays().catch(() => null),
      ]);
      this.earnings = earnings;
      this.macro = macro;
      this.holidays = holidays;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  _watchlistSet() {
    return new Set((wlStore.lists || []).flatMap((l) => (l.items || []).map((it) => it.symbol)));
  }

  _windowRange() {
    if (this.view === 'month') {
      const start = `${this.anchorDate.slice(0, 7)}-01`;
      const [y, m] = start.split('-').map(Number);
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      return { start, end, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
    }
    const start = mondayOfWeek(this.anchorDate);
    const end = addDaysIso(start, 4);
    return { start, end, label: `${formatShortDate(start)} – ${formatShortDate(end)}, ${end.slice(0, 4)}` };
  }

  _availableSectors() {
    const set = new Set();
    for (const rows of Object.values(this.earnings?.byDate || {})) {
      for (const ev of rows || []) if (ev.sector) set.add(ev.sector);
    }
    return [...set].sort();
  }

  _holidayMap() {
    const map = new Map();
    for (const h of this.holidays?.items || []) map.set(h.date, h);
    return map;
  }

  render() {
    const root = this.root();
    if (!root) return;

    const win = this._windowRange();
    const wlSet = this._watchlistSet();
    const sectors = this._availableSectors();
    const holMap = this._holidayMap();
    const activeDoc = this.tab === 'macro' ? this.macro : this.tab === 'holidays' ? this.holidays : this.earnings;
    const asOfLabel = activeDoc?.asOf ? formatSnapshotDate(activeDoc.asOf) : '—';
    const srcLabel = activeDoc?.source || (this.tab === 'macro' ? 'Nasdaq Economic Calendar' : this.tab === 'holidays' ? 'Nasdaq Stock Market Holiday Schedule' : 'Nasdaq Earnings Calendar');

    root.innerHTML = `
      <div class="cal-page">
        <!-- Top Toolbar -->
        <div class="cal-toolbar">
          <div class="sc-seg" role="tablist" aria-label="Calendar mode">
            <button type="button" data-cal-tab="earnings" class="${this.tab === 'earnings' ? 'active' : ''}">Earnings</button>
            <button type="button" data-cal-tab="macro" class="${this.tab === 'macro' ? 'active' : ''}">Macroeconomics</button>
            <button type="button" data-cal-tab="holidays" class="${this.tab === 'holidays' ? 'active' : ''}">Market Holidays</button>
          </div>

          ${this.tab !== 'holidays' ? `
            <div class="cal-nav">
              <button type="button" class="sc-btn" id="cal-prev" aria-label="Previous period">${iconSvg('chevronLeft', { size: 13 })}</button>
              <span class="cal-range num">${esc(win.label)}</span>
              <button type="button" class="sc-btn" id="cal-next" aria-label="Next period">${iconSvg('chevronRight', { size: 13 })}</button>
              <button type="button" class="sc-btn" id="cal-today">Today</button>
            </div>
            <div class="sc-seg" role="group" aria-label="Time span">
              <button type="button" data-cal-view="week" class="${this.view === 'week' ? 'active' : ''}">Week</button>
              <button type="button" data-cal-view="month" class="${this.view === 'month' ? 'active' : ''}">Month</button>
            </div>
          ` : ''}

          <span class="tb-spacer"></span>
          <span class="cal-src num">
            <span class="source-pill ${activeDoc?.available ? 'state-fresh' : 'state-stale'}">${esc(srcLabel)}</span>
            <span>As of ${esc(asOfLabel)}</span>
          </span>
        </div>

        <!-- Mode-specific Filters -->
        ${this.tab === 'earnings' ? `
          <div class="cal-filters">
            <div class="sc-seg" role="group" aria-label="Report timing">
              ${['all', 'BMO', 'AMC', 'TBD'].map((t) => `<button type="button" data-cal-timing="${t}" class="${this.timing === t ? 'active' : ''}">${t === 'all' ? 'All Times' : t}</button>`).join('')}
            </div>
            <button type="button" class="sc-chip ${this.wlOnly ? 'active' : 'muted'}" id="cal-wl-only">Watchlist Only (${wlSet.size})</button>
            <button type="button" class="sc-chip ${this.rs80Only ? 'active' : 'muted'}" id="cal-rs80">RS 80+</button>
            <select id="cal-sector" class="sc-select" aria-label="Filter by sector">
              <option value="all"${this.sector === 'all' ? ' selected' : ''}>All Sectors</option>
              ${sectors.map((s) => `<option value="${esc(s)}"${this.sector === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
            <select id="cal-mcap" class="sc-select" aria-label="Filter by market cap">
              ${Object.entries(MCAP_BANDS).map(([k, v]) => `<option value="${k}"${this.mcapBand === k ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
            </select>
          </div>
        ` : this.tab === 'macro' ? `
          <div class="cal-filters">
            <div class="sc-seg" role="group" aria-label="Impact filter">
              <button type="button" data-cal-imp="all" class="${this.macroImpact === 'all' ? 'active' : ''}">All</button>
              <button type="button" data-cal-imp="medium" class="${this.macroImpact === 'medium' ? 'active' : ''}">Medium+</button>
              <button type="button" data-cal-imp="high" class="${this.macroImpact === 'high' ? 'active' : ''}">High</button>
            </div>
            <div class="sc-seg" role="group" aria-label="Region scope">
              <button type="button" data-cal-scope="us" class="${this.macroScope === 'us' ? 'active' : ''}">US</button>
              <button type="button" data-cal-scope="major" class="${this.macroScope === 'major' ? 'active' : ''}">Major</button>
              <button type="button" data-cal-scope="all" class="${this.macroScope === 'all' ? 'active' : ''}">All</button>
            </div>
            <span class="cal-filter-note">Times in ET · ${esc(this.macro?.dateAlignmentNote || '')}</span>
          </div>
        ` : ''}

        <!-- Main Body -->
        ${this.loading && !activeDoc ? '<div class="skel">Loading calendar schedules...</div>'
          : this.tab === 'earnings' ? this._renderEarnings(win, wlSet, holMap)
          : this.tab === 'macro' ? this._renderMacro(win, holMap)
          : this._renderHolidays()}
      </div>
    `;

    this._bindEvents(root);
  }

  _renderEarnings(win, wlSet, holMap) {
    if (!this.earnings?.available) {
      return `<div class="gp-pending-box"><div class="gp-pending-src">${iconSvg('database', { size: 14 })} Missing source: <b>Nasdaq Earnings Calendar</b></div><p>${esc(this.earnings?.reason || 'Run node scripts/refresh-metadata-and-earnings.mjs to populate data/earnings.json.')}</p></div>`;
    }
    const dates = Object.keys(this.earnings.byDate || {}).filter((d) => d >= win.start && d <= win.end).sort();
    const groups = [];
    let total = 0, bmo = 0, amc = 0, wlHits = 0;

    for (const dt of dates) {
      const filtered = filterEarningsEvents(this.earnings.byDate[dt] || [], {
        timing: this.timing,
        watchlistOnly: this.wlOnly,
        watchlistSet: wlSet,
        rsMin: this.rs80Only ? 80 : null,
        sector: this.sector,
        mcapBand: this.mcapBand,
      }).sort((a, b) => (wlSet.has(b.symbol) - wlSet.has(a.symbol)) || ((b.marketCap || 0) - (a.marketCap || 0)));
      if (!filtered.length) continue;
      groups.push({ dt, rows: filtered, holiday: holMap.get(dt) || null });
      total += filtered.length;
      for (const r of filtered) {
        if (r.time === 'BMO') bmo++;
        else if (r.time === 'AMC') amc++;
        if (wlSet.has(r.symbol)) wlHits++;
      }
    }

    const kpi = `
      <div class="cal-kpi-row num">
        <div class="cal-kpi"><span class="cal-k">Reports in View</span><span class="cal-v">${total}</span></div>
        <div class="cal-kpi"><span class="cal-k">BMO / AMC</span><span class="cal-v">${bmo} / ${amc}</span></div>
        <div class="cal-kpi"><span class="cal-k">Watchlist Matches</span><span class="cal-v ${wlHits ? 'accent' : ''}">${wlHits}</span></div>
        <div class="cal-kpi"><span class="cal-k">Coverage Window</span><span class="cal-v cal-v-sm">${esc(this.earnings.windowStart)} → ${esc(this.earnings.windowEnd)}</span></div>
      </div>
    `;

    if (!groups.length) {
      return `${kpi}<div class="sc-empty-state">No earnings events match the active filters in ${esc(win.label)}. Try widening to Month view or clearing filters.</div>`;
    }

    return `${kpi}
      <div class="cal-days">
        ${groups.map((g) => `
          <section class="cal-day">
            <div class="cal-day-head">
              <b>${esc(formatDayHeading(g.dt))}</b>
              ${g.holiday ? `<span class="cal-hol-pill">${esc(g.holiday.holiday)}: ${esc(g.holiday.status)}</span>` : ''}
              <span class="tb-spacer"></span>
              <span class="num muted">${g.rows.length}</span>
            </div>
            <div class="cal-table-wrap">
              <table class="cal-table num">
                <thead>
                  <tr>
                    <th class="l">Time</th>
                    <th class="l">Symbol</th>
                    <th class="l">Company</th>
                    <th class="l">Sector</th>
                    <th>RS</th>
                    <th>Market Cap</th>
                    <th>EPS Est</th>
                    <th>Last Chg</th>
                  </tr>
                </thead>
                <tbody>
                  ${g.rows.map((ev) => `
                    <tr class="cal-row" data-sym="${esc(ev.symbol)}">
                      <td class="l"><span class="er-pill${ev.time === 'BMO' || ev.time === 'AMC' ? ' near' : ''}">${esc(ev.time || 'TBD')}</span></td>
                      <td class="l"><b>${esc(ev.symbol)}</b>${wlSet.has(ev.symbol) ? ' <span class="gp-wl-dot" title="In your watchlist"></span>' : ''}</td>
                      <td class="l cal-name" title="${esc(ev.name)}">${esc(ev.name)}</td>
                      <td class="l muted">${esc(ev.sector || 'Pending')}</td>
                      <td><span class="th-rs rs-${rsTier(ev.rsRating)}">${ev.rsRating ?? '—'}</span></td>
                      <td class="muted">${ev.marketCap ? '$' + formatCompact(ev.marketCap) : '—'}</td>
                      <td class="muted">${esc(ev.epsForecast || '—')}</td>
                      <td class="${ev.changePct == null ? 'muted' : ev.changePct >= 4 ? 'loud-up' : ev.changePct <= -4 ? 'loud-dn' : 'neutral'}">${ev.changePct != null ? (ev.changePct >= 0 ? '+' : '') + ev.changePct.toFixed(2) + '%' : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </section>
        `).join('')}
      </div>
    `;
  }

  _renderMacro(win, holMap) {
    if (!this.macro?.available) {
      return `<div class="gp-pending-box"><div class="gp-pending-src">${iconSvg('database', { size: 14 })} Missing source: <b>Nasdaq Economic Calendar</b></div><p>${esc(this.macro?.reason || 'Run node scripts/refresh-macro-and-holidays.mjs to fetch macro events.')}</p></div>`;
    }
    const dates = Object.keys(this.macro.byDate || {}).filter((d) => d >= win.start && d <= win.end).sort();
    const groups = [];
    let total = 0, highCnt = 0;
    let nextHigh = null;

    for (const dt of dates) {
      const filtered = filterMacroEvents(this.macro.byDate[dt] || [], {
        impact: this.macroImpact,
        scope: this.macroScope,
      });
      if (!filtered.length) continue;
      groups.push({ dt, rows: filtered, holiday: holMap.get(dt) || null });
      total += filtered.length;
      for (const r of filtered) {
        if (r.impact === 'high') {
          highCnt++;
          if (!nextHigh && dt >= new Date().toISOString().slice(0, 10)) nextHigh = r;
        }
      }
    }

    const kpi = `
      <div class="cal-kpi-row num">
        <div class="cal-kpi"><span class="cal-k">Releases in View</span><span class="cal-v">${total}</span></div>
        <div class="cal-kpi"><span class="cal-k">High-Impact Releases</span><span class="cal-v ${highCnt ? 'warn' : ''}">${highCnt}</span></div>
        <div class="cal-kpi cal-kpi-wide">
          <span class="cal-k">Next High-Impact</span>
          <span class="cal-v cal-v-sm">${nextHigh ? `${esc(nextHigh.eventName)} · ${esc(formatShortDate(nextHigh.date))} ${esc(nextHigh.time)} ET` : 'None in active view'}</span>
        </div>
      </div>
    `;

    if (!groups.length) {
      return `${kpi}<div class="sc-empty-state">No macro releases match the active filters in ${esc(win.label)}. Try setting Impact to "All" or Region to "Major".</div>`;
    }

    return `${kpi}
      <div class="cal-days">
        ${groups.map((g) => `
          <section class="cal-day">
            <div class="cal-day-head">
              <b>${esc(formatDayHeading(g.dt))}</b>
              ${g.holiday ? `<span class="cal-hol-pill">${esc(g.holiday.holiday)}: ${esc(g.holiday.status)}</span>` : ''}
              <span class="tb-spacer"></span>
              <span class="num muted">${g.rows.length}</span>
            </div>
            <div class="cal-table-wrap">
              <table class="cal-table num">
                <thead>
                  <tr>
                    <th class="l">Time (ET)</th>
                    <th class="l">Region</th>
                    <th class="l">Impact</th>
                    <th class="l">Event</th>
                    <th>Actual</th>
                    <th>Consensus</th>
                    <th>Previous</th>
                  </tr>
                </thead>
                <tbody>
                  ${g.rows.map((ev) => `
                    <tr class="cal-row-static">
                      <td class="l muted">${esc(ev.time || 'TBD')}</td>
                      <td class="l muted">${esc(ev.country === 'United States' ? 'US' : ev.country)}</td>
                      <td class="l">${impactBars(ev.impact)}</td>
                      <td class="l cal-name" title="${esc(ev.description || ev.eventName)}">${esc(ev.eventName)}</td>
                      <td>${esc(ev.actual || '—')}</td>
                      <td class="muted">${esc(ev.consensus || '—')}</td>
                      <td class="muted">${esc(ev.previous || '—')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </section>
        `).join('')}
      </div>
    `;
  }

  _renderHolidays() {
    if (!this.holidays?.available) {
      return `<div class="gp-pending-box"><div class="gp-pending-src">${iconSvg('database', { size: 14 })} Missing source: <b>Nasdaq Stock Market Holiday Schedule</b></div><p>${esc(this.holidays?.reason || 'Run node scripts/refresh-macro-and-holidays.mjs to fetch holidays.')}</p></div>`;
    }
    const today = new Date().toISOString().slice(0, 10);
    const items = this.holidays.items || [];
    return `
      <div class="cal-table-wrap">
        <table class="cal-table num">
          <thead>
            <tr><th class="l">Date</th><th class="l">Holiday / Session</th><th class="l">Market Status</th><th class="l">Timing</th></tr>
          </thead>
          <tbody>
            ${items.map((h) => `
              <tr class="cal-row-static${h.date < today ? ' is-past' : ''}">
                <td class="l"><b>${esc(formatDayHeading(h.date))}</b> <span class="muted">(${esc(h.date)})</span></td>
                <td class="l">${esc(h.holiday)}</td>
                <td class="l"><span class="cal-hol-pill${h.earlyClose ? ' early' : ''}">${esc(h.status)}</span></td>
                <td class="l muted">${h.date < today ? 'Past' : h.date === today ? 'Today' : 'Upcoming'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  _bindEvents(root) {
    root.querySelectorAll('[data-cal-tab]').forEach((b) => {
      b.onclick = () => { this.tab = b.dataset.calTab; this.render(); };
    });
    root.querySelectorAll('[data-cal-view]').forEach((b) => {
      b.onclick = () => { this.view = b.dataset.calView; this.render(); };
    });
    const prev = root.querySelector('#cal-prev');
    if (prev) prev.onclick = () => {
      this.anchorDate = addDaysIso(this.anchorDate, this.view === 'month' ? -30 : -7);
      this.render();
    };
    const next = root.querySelector('#cal-next');
    if (next) next.onclick = () => {
      this.anchorDate = addDaysIso(this.anchorDate, this.view === 'month' ? 30 : 7);
      this.render();
    };
    const today = root.querySelector('#cal-today');
    if (today) today.onclick = () => {
      this.anchorDate = new Date().toISOString().slice(0, 10);
      this.render();
    };
    root.querySelectorAll('[data-cal-timing]').forEach((b) => {
      b.onclick = () => { this.timing = b.dataset.calTiming; this.render(); };
    });
    const wlBtn = root.querySelector('#cal-wl-only');
    if (wlBtn) wlBtn.onclick = () => { this.wlOnly = !this.wlOnly; this.render(); };
    const rsBtn = root.querySelector('#cal-rs80');
    if (rsBtn) rsBtn.onclick = () => { this.rs80Only = !this.rs80Only; this.render(); };
    const secSel = root.querySelector('#cal-sector');
    if (secSel) secSel.onchange = () => { this.sector = secSel.value; this.render(); };
    const mcapSel = root.querySelector('#cal-mcap');
    if (mcapSel) mcapSel.onchange = () => { this.mcapBand = mcapSel.value; this.render(); };

    root.querySelectorAll('[data-cal-imp]').forEach((b) => {
      b.onclick = () => { this.macroImpact = b.dataset.calImp; this.render(); };
    });
    root.querySelectorAll('[data-cal-scope]').forEach((b) => {
      b.onclick = () => { this.macroScope = b.dataset.calScope; this.render(); };
    });

    root.querySelectorAll('[data-sym]').forEach((el) => {
      el.onclick = () => this.onPickSymbol(el.dataset.sym);
    });
  }
}
