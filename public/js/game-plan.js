// game-plan.js — Live Game Plan screen (Ticket 2):
// - Date & US market session header
// - Macro/index ETF proxy tape (no fabricated futures; source + delay labeled)
// - Market Health breadth strip (reusable component)
// - Left column: Watchlist Movers, Manual Trade Plans (Israel's risk-first sizing, NO broker), Alerts Fired
// - Right column: Reports Today & Macro Today (honest pending states when no provider is wired)
import { iconSvg } from './icons.js';
import { renderMarketHealthStrip } from './market-health.js';
import {
  evaluateTradePlan,
  sortPlansByTriggerDistance,
  getUsMarketSession,
  assessDataFreshness,
  formatSnapshotDate,
  formatPrice,
  formatSignedPct,
  formatCompact,
} from './metrics.js';
import { wlStore, plansStore } from './state.js';
import { dialog } from './ux.js';
import { toast } from './tabs.js';
import { planToAlertSpecs } from '../../worker/lib/alerts.mjs';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class GamePlanUI {
  constructor(opts = {}) {
    this.adapters = opts.adapters;
    this.api = opts.api;
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.onOpenTokenModal = opts.onOpenTokenModal || (() => {});
    this.onOpenAlerts = opts.onOpenAlerts || (() => {});
    this.onOpenMarketEnv = opts.onOpenMarketEnv || (() => {});
    this.cotDrawer = opts.cotDrawer || null;
    this.onPlansChange = opts.onPlansChange || (() => {});

    this.breadthEnv = null;
    this.quotesEnv = null;
    this.alertsEnv = null;
    this.reportsEnv = null;
    this.macroEnv = null;
    this.cotData = null;
    this.moverScope = 'active'; // 'active' | 'all'
    this.planFilter = 'live';   // 'live' | 'all'
    this.loading = false;
    this.lastRefreshedAt = null;
  }

  root() {
    return document.getElementById('game-plan-view');
  }

  async refresh({ enrichIndexBars = false } = {}) {
    if (this.loading) return;
    this.loading = true;
    this.render();

    try {
      const syms = this._collectNeededSymbols();
      const [breadthEnv, quotesEnv, alertsEnv, reportsEnv, macroEnv, cotData] = await Promise.all([
        this.adapters.breadth.getSummary({ enrichIndexBars: false }),
        this.adapters.quotes.getBatch(syms, { preferSnapshotFirst: true }),
        this.adapters.alerts.getRecentFired(),
        this.adapters.calendar.getReportsToday(),
        this.adapters.calendar.getMacroToday(),
        this.api?.cot ? this.api.cot().catch(() => null) : Promise.resolve(null),
      ]);
      this.breadthEnv = breadthEnv;
      this.quotesEnv = quotesEnv;
      this.alertsEnv = alertsEnv;
      this.reportsEnv = reportsEnv;
      this.macroEnv = macroEnv;
      this.cotData = cotData;
      this.lastRefreshedAt = new Date();
    } finally {
      this.loading = false;
      this.render();
    }

    // Best-effort bounded live quote & index bar upgrades in background (never blocks UI)
    const syms = this._collectNeededSymbols();
    if (syms.length) {
      this.adapters.quotes.getBatch(syms, { preferSnapshotFirst: false, liveTimeoutMs: 2000 }).then((liveEnv) => {
        if (liveEnv?.ok && liveEnv.status === 'live') {
          this.quotesEnv = liveEnv;
          this.lastRefreshedAt = new Date();
          this.render();
        }
      }).catch(() => { /* keep snapshot */ });
    }
    if (enrichIndexBars && this.breadthEnv?.ok) {
      this.adapters.breadth.getSummary({ enrichIndexBars: true }).then((enriched) => {
        if (enriched?.ok && enriched.source !== this.breadthEnv?.source) {
          this.breadthEnv = enriched;
          this.render();
        }
      }).catch(() => { /* stay on snapshot */ });
    }
  }

  _collectNeededSymbols() {
    const set = new Set();
    for (const l of wlStore.lists || []) {
      for (const item of l.items || []) set.add(item.symbol);
    }
    for (const p of plansStore.plans || []) {
      if (p.symbol) set.add(p.symbol);
    }
    return [...set];
  }

  _watchlistItems() {
    if (this.moverScope === 'all') {
      const seen = new Map();
      for (const l of wlStore.lists || []) {
        for (const it of l.items || []) {
          if (!seen.has(it.symbol)) seen.set(it.symbol, { ...it, listName: l.name });
        }
      }
      return [...seen.values()];
    }
    const active = wlStore.active();
    return (active?.items || []).map((it) => ({ ...it, listName: active.name }));
  }

  _priceMap() {
    const map = {};
    const qData = this.quotesEnv?.data || {};
    for (const [sym, q] of Object.entries(qData)) {
      if (typeof q?.price === 'number') map[sym] = q.price;
    }
    for (const p of this.breadthEnv?.data?.macroProxies || []) {
      if (p.available && typeof p.price === 'number' && map[p.symbol] == null) {
        map[p.symbol] = p.price;
      }
    }
    return map;
  }

  render() {
    const root = this.root();
    if (!root) return;

    const session = getUsMarketSession(new Date());
    const snapAsOf = this.breadthEnv?.asOf || this.quotesEnv?.asOf || null;
    const snapFresh = assessDataFreshness(snapAsOf);
    const updatedStr = this.lastRefreshedAt
      ? this.lastRefreshedAt.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: true }) + ' ET'
      : 'Loading...';

    root.innerHTML = `
      <div class="gp-page">
        <!-- ═══ Date & Session Header ═══ -->
        <header class="gp-header">
          <div class="gp-header-left">
            <h1 class="gp-title">Game Plan</h1>
            <span class="gp-dot">·</span>
            <span class="gp-date">${esc(session.dateLabel)}</span>
            <span class="session-pill state-${session.state}">
              <span class="status-dot ${session.isOpen ? 'dot-fresh' : 'dot-aging'}"></span>
              ${esc(session.label)} · ${esc(session.detail)}
            </span>
          </div>
          <div class="gp-header-right num">
            <span class="gp-meta-item">Snapshot: <b class="state-${snapFresh.status}">${esc(snapFresh.asOfDate ? snapFresh.asOfLabel : 'Unavailable')}</b> (${esc(snapFresh.ageText)})</span>
            <span class="gp-meta-sep"></span>
            <span class="gp-meta-item">Updated ${esc(updatedStr)}</span>
            <button type="button" class="btn-ghost gp-refresh" id="gp-refresh" ${this.loading ? 'disabled' : ''}>
              ${iconSvg('refresh', { size: 13 })}
              <span>${this.loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </div>
        </header>

        <!-- ═══ Macro & Index Proxy Strip ═══ -->
        ${this._renderProxyStrip()}

        <!-- ═══ Market Health Breadth Strip ═══ -->
        ${renderMarketHealthStrip(this.breadthEnv)}

        <!-- ═══ Compact COT Positioning Strip ═══ -->
        ${this._renderCotStrip()}

        <!-- ═══ Two-Column Body ═══ -->
        <div class="gp-grid">
          <div class="gp-col-main">
            ${this._renderWatchlistMovers()}
            ${this._renderManualPlans()}
            ${this._renderAlertsFired()}
          </div>
          <div class="gp-col-side">
            ${this._renderCalendarPanel('Reports Today', 'Watchlists, RS 80+ leaders', this.reportsEnv)}
            ${this._renderCalendarPanel('Macro Calendar Today', 'US high & medium impact · ET', this.macroEnv)}
          </div>
        </div>

        <!-- ═══ Source Provenance Footer ═══ -->
        <footer class="gp-footer num">
          <span><strong>Sources:</strong> Proxies &amp; Breadth: ${esc(this.breadthEnv?.source || 'Unavailable')} (${esc(snapFresh.asOfDate ? formatSnapshotDate(snapFresh.asOfIso) : 'no date')}) · Watchlist Quotes: ${esc(this.quotesEnv?.source || 'Unavailable')} · COT: ${esc(this.cotData?.available ? `CFTC weekly (${this.cotData.latestReportDate || '—'})` : 'Pending')} · Extended-hours: source pending · No broker connection.</span>
        </footer>
      </div>
    `;

    this._bindEvents(root);
  }

  _renderCotStrip() {
    const cot = this.cotData;
    if (!cot?.available || !Array.isArray(cot.instruments) || !cot.instruments.length) return '';
    const keep = new Set(['ES', 'NQ', 'VIX', 'GC', 'DX', 'ZN']);
    const picks = cot.instruments.filter((i) => i.available && keep.has(i.key));
    if (!picks.length) return '';
    const fmtK = (n) => {
      if (typeof n !== 'number') return '—';
      const s = n > 0 ? '+' : n < 0 ? '−' : '';
      const a = Math.abs(n);
      if (a >= 1e6) return `${s}${(a / 1e6).toFixed(2)}M`;
      if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`;
      return `${s}${a}`;
    };
    const repDate = cot.latestReportDate ? formatSnapshotDate(`${cot.latestReportDate}T12:00:00Z`) : '—';
    const ord = (n) => {
      if (typeof n !== 'number') return '—';
      const s = ['th', 'st', 'nd', 'rd'];
      const v = n % 100;
      return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
    };
    return `
      <section class="gp-cot-strip" aria-label="CFTC COT positioning snapshot">
        <div class="gp-cot-head">
          <div class="gp-cot-title">
            <span>CFTC Positioning</span>
            <span class="gp-cot-meta num">Weekly (${esc(repDate)}) · Not real-time · <b>${cot.crowdedCount || 0}</b> crowded · Click any tile for details</span>
          </div>
          <button type="button" class="gp-cot-link" data-open-market-env="1">All 10 COT →</button>
        </div>
        <div class="gp-cot-row num">
          ${picks.map((i) => {
            const isExt = Boolean(i.extreme);
            const toneCls = isExt && i.crowdingTone === 'extreme-long' ? 'loud-up'
              : isExt && i.crowdingTone === 'extreme-short' ? 'loud-dn'
              : 'muted';
            const shortVerdict = !isExt ? 'No crowding' : (i.crowding || 'Crowded');
            return `
              <button type="button" class="gp-cot-tile ${isExt ? `is-extreme tone-${esc(i.crowdingTone)}` : 'is-noise'}" data-cot-key="${esc(i.key)}" title="${esc(`${i.name} (${i.traderGroup}) · ${i.verdict || shortVerdict} · Net ${fmtK(i.net)} · ${i.reportDate}`)}">
                <span class="gp-cot-t-left">
                  <span class="gp-cot-t-key">${esc(i.key)}</span>
                  <span class="gp-cot-t-verdict">${esc(shortVerdict)}</span>
                </span>
                <span class="gp-cot-t-right">
                  <span class="gp-cot-t-big ${toneCls}">${i.percentile3y != null ? ord(i.percentile3y) : '—'}</span>
                  <span class="gp-cot-t-pct">${isExt ? 'EXT' : '3Y pct'}</span>
                </span>
              </button>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  _renderProxyStrip() {
    const proxies = this.breadthEnv?.data?.macroProxies || [];
    const liveQuotes = this.quotesEnv?.data || {};
    if (!proxies.length) {
      return `
        <section class="gp-proxies gp-proxies-empty">
          <div class="gp-empty-inline">${this.loading ? 'Loading macro & index ETF proxies from snapshot...' : 'Macro proxies unavailable — snapshot not loaded.'}</div>
        </section>
      `;
    }

    return `
      <section class="gp-proxies" aria-label="Macro and index ETF proxies">
        ${proxies.map((p) => {
          const lq = liveQuotes[p.symbol];
          const price = typeof lq?.price === 'number' ? lq.price : p.price;
          const chg = typeof lq?.changePct === 'number' ? lq.changePct : p.chg;
          const srcTag = lq?.source === 'Nasdaq Daily Quote' ? 'EOD' : 'Snap';
          const srcFull = lq?.source || p.source;
          const asOf = lq?.asOf || p.asOf;
          const cls = chg == null ? '' : chg > 0 ? 'up' : chg < 0 ? 'dn' : '';
          return `
            <button type="button" class="proxy-tile" data-symbol="${esc(p.symbol)}" title="${esc(`${p.symbol} (${p.name || p.role}) · Source: ${srcFull} · ${asOf ? formatSnapshotDate(asOf) : 'No date'}`)}">
              <div class="proxy-top">
                <span class="proxy-sym">${esc(p.symbol)}</span>
                <span class="proxy-role">${esc(p.role)}</span>
                <span class="proxy-src">${esc(srcTag)}</span>
              </div>
              <div class="proxy-bot num">
                <span class="proxy-px">${price != null ? formatPrice(price) : '—'}</span>
                <span class="proxy-chg ${cls}">${chg != null ? formatSignedPct(chg) : '—'}</span>
              </div>
            </button>
          `;
        }).join('')}
      </section>
    `;
  }

  _renderWatchlistMovers() {
    const items = this._watchlistItems();
    const quotes = this.quotesEnv?.data || {};
    const rows = items.map((it) => {
      const q = quotes[it.symbol];
      return {
        symbol: it.symbol,
        color: it.color,
        listName: it.listName,
        price: q?.price ?? null,
        changePct: q?.changePct ?? null,
        gapPct: q?.gapPct ?? null,
        relVol: q?.relVol ?? null,
        atrPct: q?.atrPct ?? null,
        source: q?.source || 'Unavailable',
        asOf: q?.asOf || null,
      };
    }).sort((a, b) => Math.abs(b.changePct ?? -1) - Math.abs(a.changePct ?? -1));

    const srcLabel = this.quotesEnv?.source || 'EOD Snapshot';
    const asOfLabel = this.quotesEnv?.asOf ? formatSnapshotDate(this.quotesEnv.asOf) : 'No date';

    return `
      <section class="gp-card">
        <div class="gp-card-head">
          <div class="gp-card-title-wrap">
            <h2>Watchlist Movers <span class="gp-count num">${rows.length}</span></h2>
            <span class="gp-sub-note">Last session (${esc(srcLabel)} · ${esc(asOfLabel)}) · <span class="warn-txt">Extended-hours feed pending</span></span>
          </div>
          <div class="gp-card-tools">
            <div class="seg-ctrl" role="group" aria-label="Watchlist scope">
              <button type="button" class="${this.moverScope === 'active' ? 'active' : ''}" data-mover-scope="active">Active List</button>
              <button type="button" class="${this.moverScope === 'all' ? 'active' : ''}" data-mover-scope="all">All Lists</button>
            </div>
          </div>
        </div>

        ${!rows.length ? `
          <div class="gp-empty">No symbols in your watchlist yet. Add tickers in Workspace to track daily movers here.</div>
        ` : `
          <div class="gp-table-wrap">
            <table class="gp-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th class="num-col">Chg %</th>
                  <th class="num-col">Price</th>
                  <th class="num-col">Gap %</th>
                  <th class="num-col">Rel Vol</th>
                  <th class="num-col">ATR %</th>
                  <th class="num-col">Source</th>
                  <th class="act-col"></th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r) => `
                  <tr class="gp-click-row" data-symbol="${esc(r.symbol)}">
                    <td>
                      <span class="sym-cell">
                        <span class="dot ${r.color || ''}" style="${r.color ? '' : 'visibility:hidden'}"></span>
                        <b>${esc(r.symbol)}</b>
                      </span>
                    </td>
                    <td class="num-col ${r.changePct == null ? '' : r.changePct >= 0 ? 'up' : 'dn'}">${r.changePct != null ? formatSignedPct(r.changePct) : '—'}</td>
                    <td class="num-col">${r.price != null ? formatPrice(r.price) : '—'}</td>
                    <td class="num-col ${r.gapPct == null ? '' : r.gapPct >= 0 ? 'up' : 'dn'}">${r.gapPct != null ? formatSignedPct(r.gapPct) : '—'}</td>
                    <td class="num-col ${r.relVol >= 2 ? 'up' : ''}">${r.relVol != null ? r.relVol.toFixed(1) + 'x' : '—'}</td>
                    <td class="num-col">${r.atrPct != null ? r.atrPct.toFixed(1) + '%' : '—'}</td>
                    <td class="num-col"><span class="mini-src" title="${esc(r.source + (r.asOf ? ' · ' + r.asOf : ''))}">${r.source === 'Nasdaq Daily Quote' ? 'Quote' : r.source === 'EOD Snapshot' ? 'Snap' : '—'}</span></td>
                    <td class="act-col">
                      <button type="button" class="row-plan-btn" data-new-plan-sym="${esc(r.symbol)}" title="Create manual trade plan for ${esc(r.symbol)}">+ Plan</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    `;
  }

  _renderManualPlans() {
    const priceMap = this._priceMap();
    const allPlans = plansStore.plans || [];
    const livePlans = allPlans.filter((p) => p.status === 'watching' || p.status === 'triggered');
    const shown = sortPlansByTriggerDistance(
      this.planFilter === 'live' ? livePlans : allPlans,
      priceMap,
    );
    const equity = plansStore.accountEquity;
    const syncLabel = this.api?.state?.serverOk ? 'Server KV synced' : 'localStorage fallback · No broker';

    return `
      <section class="gp-card" id="gp-plans-card">
        <div class="gp-card-head">
          <div class="gp-card-title-wrap">
            <h2>Manual Trade Plans <span class="gp-count num">${livePlans.length}</span></h2>
            <span class="gp-sub-note">Risk-first sizing: shares = (Equity × Risk %) / Stop Dist · ${esc(syncLabel)}</span>
          </div>
          <div class="gp-card-tools">
            <label class="equity-box" title="Manual account equity used to derive position size from Risk %">
              <span>Equity $</span>
              <input id="gp-equity-input" class="num" type="number" min="100" step="1000" value="${esc(equity)}">
            </label>
            <div class="seg-ctrl" role="group" aria-label="Plan filter">
              <button type="button" class="${this.planFilter === 'live' ? 'active' : ''}" data-plan-filter="live">Live (${livePlans.length})</button>
              <button type="button" class="${this.planFilter === 'all' ? 'active' : ''}" data-plan-filter="all">All (${allPlans.length})</button>
            </div>
            <button type="button" class="btn-primary gp-new-plan" id="gp-new-plan">
              ${iconSvg('plus', { size: 13 })}
              <span>New Plan</span>
            </button>
          </div>
        </div>

        ${!shown.length ? `
          <div class="gp-empty">
            No ${this.planFilter === 'live' ? 'active ' : ''}manual plans yet. Define your trigger, stop, and risk % — position size is derived automatically. No broker connection.
          </div>
        ` : `
          <div class="gp-table-wrap">
            <table class="gp-table gp-plans-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th class="num-col">Last</th>
                  <th class="num-col">Trigger / Dist</th>
                  <th class="num-col">Stop / Dist</th>
                  <th class="num-col">Risk % / $</th>
                  <th class="num-col">Shares / Size</th>
                  <th class="num-col">R Target</th>
                  <th class="num-col">Checks</th>
                  <th class="act-col"></th>
                </tr>
              </thead>
              <tbody>
                ${shown.map((p) => {
                  const last = priceMap[p.symbol] ?? null;
                  const ev = evaluateTradePlan(p, last, equity);
                  const chkTotal = (p.checklist || []).length;
                  const chkDone = (p.checklist || []).filter((c) => c.done).length;
                  const trigStr = ev.distToTriggerPct != null
                    ? (ev.distToTriggerPct <= 0 ? 'At trigger' : `${ev.distToTriggerPct.toFixed(1)}% away`)
                    : 'No price';
                  const trigCls = ev.distToTriggerPct != null && ev.distToTriggerPct <= 1.5 ? 'up' : '';
                  const rStr = ev.rToTarget != null ? `${ev.rToTarget.toFixed(2)}R` : '—';
                  const allTargetsTip = (ev.targets || []).filter((t) => t.valid).map((t, i) => `T${i + 1}: $${formatPrice(t.target)} (${t.rMultiple.toFixed(2)}R)`).join(' · ');
                  return `
                    <tr class="gp-click-row" data-symbol="${esc(p.symbol)}" data-plan-id="${esc(p.id)}" title="${esc(p.notes || `${p.symbol} ${p.direction} plan`)}">
                      <td>
                        <div class="plan-sym-cell">
                          <b>${esc(p.symbol)}</b>
                          <span class="dir-badge dir-${p.direction}">${p.direction === 'short' ? 'SHORT' : 'LONG'}</span>
                          <span class="st-badge st-${p.status}">${esc(p.status)}</span>
                        </div>
                      </td>
                      <td class="num-col">${last != null ? formatPrice(last) : '—'}</td>
                      <td class="num-col">
                        <div>${formatPrice(p.entry)}</div>
                        <div class="cell-sub ${trigCls}">${esc(trigStr)}</div>
                      </td>
                      <td class="num-col">
                        <div>${formatPrice(p.stop)}</div>
                        <div class="cell-sub">${ev.valid ? `${ev.stopDistancePct.toFixed(1)}% stop` : 'Invalid'}</div>
                      </td>
                      <td class="num-col">
                        <div>${p.riskPct.toFixed(2)}%</div>
                        <div class="cell-sub">${ev.dollarRisk != null ? '$' + formatCompact(ev.dollarRisk) : '—'}</div>
                      </td>
                      <td class="num-col">
                        <div><b>${ev.shares != null ? ev.shares.toLocaleString('en-US') + ' sh' : '—'}</b></div>
                        <div class="cell-sub">${ev.positionValue != null ? `$${formatCompact(ev.positionValue)} (${ev.positionPct.toFixed(0)}%)` : '—'}</div>
                      </td>
                      <td class="num-col up" title="${esc(allTargetsTip)}">${esc(rStr)}</td>
                      <td class="num-col">
                        <span class="chk-pill ${chkTotal && chkDone === chkTotal ? 'done' : ''}">${chkTotal ? `${chkDone}/${chkTotal}` : '—'}</span>
                      </td>
                      <td class="act-col">
                        <button type="button" class="icon-btn" data-alert-plan="${esc(p.id)}" title="Create EOD alert from entry/stop/target" aria-label="Create plan alert">${iconSvg('bell', { size: 13 })}</button>
                        <button type="button" class="icon-btn" data-edit-plan="${esc(p.id)}" title="Edit plan" aria-label="Edit plan">${iconSvg('edit', { size: 13 })}</button>
                        <button type="button" class="icon-btn danger" data-del-plan="${esc(p.id)}" title="Delete plan" aria-label="Delete plan">${iconSvg('trash', { size: 13 })}</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    `;
  }

  _renderAlertsFired() {
    const env = this.alertsEnv;
    if (!env || env.status === 'pending') {
      return `
        <section class="gp-card">
          <div class="gp-card-head">
            <div class="gp-card-title-wrap">
              <h2>Alerts Fired <span class="gp-count num">0</span></h2>
              <span class="gp-sub-note">EOD alerts since prior close</span>
            </div>
            <span class="pending-chip">Source pending</span>
          </div>
          <div class="gp-pending-box">
            <div class="gp-pending-src">${iconSvg('lock', { size: 14 })} Missing source: <b>${esc(env?.missingSource || 'Server Sync (API Bearer Token)')}</b></div>
            <p>${esc(env?.reason || 'Configure server sync token to evaluate and inspect server-side EOD alerts.')}</p>
            <button type="button" class="btn-ghost" id="gp-alerts-token">Configure Sync Token</button>
          </div>
        </section>
      `;
    }

    if (!env.ok) {
      return `
        <section class="gp-card">
          <div class="gp-card-head">
            <h2>Alerts Fired</h2>
            <span class="source-pill state-stale">Error</span>
          </div>
          <div class="gp-empty">${esc(env.reason || 'Failed to load alerts.')}</div>
        </section>
      `;
    }

    const events = (env.data?.events || []).slice(0, 12);
    const activeCount = env.data?.activeCount || 0;
    const asOfLabel = env.asOf ? formatSnapshotDate(env.asOf) : 'Not evaluated yet';

    return `
      <section class="gp-card">
        <div class="gp-card-head">
          <div class="gp-card-title-wrap">
            <h2>Alerts Fired <span class="gp-count num">${events.length}</span></h2>
            <span class="gp-sub-note">${activeCount} active · ${esc(env.source)} · ${esc(asOfLabel)}</span>
          </div>
          <button type="button" class="btn-ghost" id="gp-open-alerts">Manage Alerts</button>
        </div>
        ${!events.length ? `
          <div class="gp-empty">No EOD alerts fired. ${activeCount} active alert${activeCount === 1 ? '' : 's'} watching.</div>
        ` : `
          <div class="gp-alert-list">
            ${events.map((e) => `
              <div class="gp-alert-row gp-click-row" data-symbol="${esc(e.symbol)}">
                <b class="al-sym">${esc(e.symbol)}</b>
                <span class="al-desc">${esc(e.label)}</span>
                <span class="al-st num">${esc(String(e.firedAt || '').slice(0, 10))}</span>
              </div>
            `).join('')}
          </div>
        `}
      </section>
    `;
  }

  _renderCalendarPanel(title, scopeNote, env) {
    if (env?.ok && env.status === 'live' && env.data?.kind === 'macro') {
      const { date, isToday, items, totalEvents, highImpactCount } = env.data;
      const dateLabel = date ? (isToday ? `Today (${date})` : `Next session (${date})`) : 'No releases scheduled';
      return `
        <section class="gp-card gp-side-card">
          <div class="gp-card-head">
            <div class="gp-card-title-wrap">
              <h2>${esc(title)} <span class="gp-count num">${items.length}</span></h2>
              <span class="gp-sub-note">${esc(dateLabel)} · ${esc(env.source)} · ${highImpactCount || 0} high / ${totalEvents || 0} total</span>
            </div>
            <span class="source-pill state-fresh">Live</span>
          </div>
          ${!items.length ? `<div class="gp-empty">No US high/medium releases scheduled for ${esc(date || 'today')}.</div>` : `
            <div class="gp-alert-list">
              ${items.slice(0, 12).map((ev) => `
                <div class="gp-alert-row" title="${esc(`${ev.eventName} · Prev: ${ev.previous ?? '—'} · Cons: ${ev.consensus ?? '—'} · Actual: ${ev.actual ?? '—'}`)}">
                  <b class="al-sym num">${esc(ev.time || 'TBD')}</b>
                  <span class="al-desc"><span class="cal-imp imp-${esc(ev.impact)}" aria-label="${esc(ev.impact)} impact"></span> ${esc(ev.eventName)}</span>
                  <span class="al-st num">${esc(ev.actual ?? ev.consensus ?? ev.previous ?? '—')}</span>
                </div>
              `).join('')}
            </div>
          `}
        </section>
      `;
    }
    if (env?.ok && env.status === 'live' && env.data?.items) {
      const { date, isToday, items, uniqueSymbols } = env.data;
      const wlSyms = new Set((wlStore.lists || []).flatMap((l) => (l.items || []).map((it) => it.symbol)));
      const sorted = [...items].sort((a, b) => (wlSyms.has(b.symbol) - wlSyms.has(a.symbol)) || ((b.marketCap || 0) - (a.marketCap || 0)));
      const display = sorted.slice(0, 12);
      const dateLabel = date ? (isToday ? `Today (${date})` : `Next session (${date})`) : 'No reports scheduled';
      return `
        <section class="gp-card gp-side-card">
          <div class="gp-card-head">
            <div class="gp-card-title-wrap">
              <h2>${esc(title)} <span class="gp-count num">${items.length}</span></h2>
              <span class="gp-sub-note">${esc(dateLabel)} · ${esc(env.source)} · ${uniqueSymbols || 0} upcoming</span>
            </div>
            <span class="source-pill state-fresh">Live</span>
          </div>
          ${!display.length ? `<div class="gp-empty">No earnings reports listed for ${esc(date || 'today')}.</div>` : `
            <div class="gp-alert-list">
              ${display.map((ev) => `
                <div class="gp-alert-row gp-click-row" data-symbol="${esc(ev.symbol)}" title="${esc(`${ev.symbol} — ${ev.name}${ev.epsForecast ? ' · EPS est ' + ev.epsForecast : ''}`)}">
                  <b class="al-sym">${esc(ev.symbol)}${wlSyms.has(ev.symbol) ? ' <span class="gp-wl-dot" title="In your watchlist">WL</span>' : ''}</b>
                  <span class="al-desc">${esc(ev.name)}</span>
                  <span class="al-st num">${esc(ev.time && ev.time !== 'TBD' ? ev.time : ev.date.slice(5))}</span>
                </div>
              `).join('')}
            </div>
          `}
        </section>
      `;
    }
    return `
      <section class="gp-card gp-side-card">
        <div class="gp-card-head">
          <div class="gp-card-title-wrap">
            <h2>${esc(title)}</h2>
            <span class="gp-sub-note">${esc(scopeNote)}</span>
          </div>
          <span class="pending-chip">Source pending</span>
        </div>
        <div class="gp-pending-box">
          <div class="gp-pending-src">${iconSvg('database', { size: 14 })} Missing source: <b>${esc(env?.missingSource || 'Calendar provider')}</b></div>
          <p>${esc(env?.reason || 'No calendar data source is wired yet. Zero synthetic events are shown.')}</p>
        </div>
      </section>
    `;
  }

  _bindEvents(root) {
    const refreshBtn = root.querySelector('#gp-refresh');
    if (refreshBtn) refreshBtn.onclick = () => this.refresh({ enrichIndexBars: true });

    root.querySelectorAll('[data-open-market-env]').forEach((el) => {
      el.onclick = () => this.onOpenMarketEnv();
    });

    root.querySelectorAll('[data-cot-key]').forEach((el) => {
      el.onclick = () => {
        const key = el.dataset.cotKey;
        const inst = (this.cotData?.instruments || []).find((i) => i.key === key);
        if (inst && this.cotDrawer) {
          this.cotDrawer.open(inst, { source: this.cotData?.source, asOf: this.cotData?.asOf, fromGamePlan: true });
        } else {
          this.onOpenMarketEnv();
        }
      };
    });

    // Proxy tiles & index cells -> open symbol in Workspace
    root.querySelectorAll('[data-symbol]').forEach((el) => {
      if (el.tagName === 'TR') {
        el.onclick = (e) => {
          if (e.target.closest('button')) return;
          this.onPickSymbol(el.dataset.symbol);
        };
      } else {
        el.onclick = () => this.onPickSymbol(el.dataset.symbol);
      }
    });

    // Mover scope toggle
    root.querySelectorAll('[data-mover-scope]').forEach((btn) => {
      btn.onclick = () => {
        this.moverScope = btn.dataset.moverScope;
        this.render();
      };
    });

    // Quick "+ Plan" from mover row
    root.querySelectorAll('[data-new-plan-sym]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        this.openPlanModal(null, btn.dataset.newPlanSym);
      };
    });

    // Account equity input
    const eqInput = root.querySelector('#gp-equity-input');
    if (eqInput) {
      const saveEq = async () => {
        const val = Number(eqInput.value);
        if (Number.isFinite(val) && val > 0 && val !== plansStore.accountEquity) {
          await plansStore.setEquity(val);
          this.render();
          toast(`Account equity updated to $${val.toLocaleString('en-US')}`);
        } else {
          eqInput.value = String(plansStore.accountEquity);
        }
      };
      eqInput.onchange = saveEq;
      eqInput.onkeydown = (e) => { if (e.key === 'Enter') eqInput.blur(); };
    }

    // Plan filter toggle
    root.querySelectorAll('[data-plan-filter]').forEach((btn) => {
      btn.onclick = () => {
        this.planFilter = btn.dataset.planFilter;
        this.render();
      };
    });

    // New / Edit / Delete plan
    const newPlanBtn = root.querySelector('#gp-new-plan');
    if (newPlanBtn) newPlanBtn.onclick = () => this.openPlanModal(null, '');

    root.querySelectorAll('[data-alert-plan]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const plan = plansStore.plans.find((p) => p.id === btn.dataset.alertPlan);
        if (plan) this.openPlanAlertModal(plan);
      };
    });

    root.querySelectorAll('[data-edit-plan]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const plan = plansStore.plans.find((p) => p.id === btn.dataset.editPlan);
        if (plan) this.openPlanModal(plan);
      };
    });

    root.querySelectorAll('[data-del-plan]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const plan = plansStore.plans.find((p) => p.id === btn.dataset.delPlan);
        if (!plan) return;
        if (!confirm(`Delete manual trade plan for ${plan.symbol}?`)) return;
        await plansStore.remove(plan.id);
        this.render();
        this.onPlansChange();
        toast(`Deleted ${plan.symbol} plan`);
      };
    });

    // Alerts buttons
    const tokBtn = root.querySelector('#gp-alerts-token');
    if (tokBtn) tokBtn.onclick = () => this.onOpenTokenModal();
    const openAl = root.querySelector('#gp-open-alerts');
    if (openAl) openAl.onclick = () => this.onOpenAlerts();
  }

  openPlanModal(existing = null, prefillSymbol = '') {
    const isEdit = !!existing;
    const priceMap = this._priceMap();
    const initSym = (existing?.symbol || prefillSymbol || '').toUpperCase();
    const initPx = priceMap[initSym] ?? null;
    const checklist = structuredClone(existing?.checklist || [
      { text: 'Market breadth supports direction', done: false },
      { text: 'Tight setup / clean pivot', done: false },
      { text: 'Volume confirmation at trigger', done: false },
    ]);

    dialog(isEdit ? `Edit Trade Plan — ${existing.symbol}` : 'New Manual Trade Plan (No Broker)', (box, close) => {
      box.classList.add('wide');
      const body = document.createElement('div');
      body.className = 'plan-form';
      body.innerHTML = `
        <div class="pf-grid">
          <label>Symbol
            <input id="pf-sym" type="text" maxlength="12" placeholder="NVDA" value="${esc(initSym)}" style="text-transform:uppercase">
          </label>
          <label>Direction
            <select id="pf-dir">
              <option value="long" ${(existing?.direction || 'long') === 'long' ? 'selected' : ''}>Long</option>
              <option value="short" ${existing?.direction === 'short' ? 'selected' : ''}>Short</option>
            </select>
          </label>
          <label>Status
            <select id="pf-status">
              <option value="watching" ${(existing?.status || 'watching') === 'watching' ? 'selected' : ''}>Watching</option>
              <option value="triggered" ${existing?.status === 'triggered' ? 'selected' : ''}>Triggered</option>
              <option value="invalidated" ${existing?.status === 'invalidated' ? 'selected' : ''}>Invalidated</option>
              <option value="closed" ${existing?.status === 'closed' ? 'selected' : ''}>Closed</option>
            </select>
          </label>
          <label>Entry Trigger ($)
            <input id="pf-entry" class="num" type="number" step="any" placeholder="${initPx ? initPx.toFixed(2) : '100.00'}" value="${existing?.entry ?? ''}">
          </label>
          <label>Stop Loss ($)
            <input id="pf-stop" class="num" type="number" step="any" placeholder="95.00" value="${existing?.stop ?? ''}">
          </label>
          <label>Risk % of Portfolio
            <input id="pf-risk" class="num" type="number" step="0.05" min="0.05" max="100" value="${existing?.riskPct ?? 0.5}">
          </label>
          <label class="pf-span-2">Target Price(s) (comma-separated, optional)
            <input id="pf-targets" class="num" type="text" placeholder="e.g. 115, 130" value="${esc((existing?.targets || []).join(', '))}">
          </label>
          <label>Account Equity ($)
            <input id="pf-equity" class="num" type="number" step="1000" min="100" value="${esc(plansStore.accountEquity)}">
          </label>
        </div>

        <div id="pf-preview" class="pf-preview num"></div>

        <label class="pf-notes-lbl">Notes
          <textarea id="pf-notes" rows="2" maxlength="500" placeholder="Setup context, catalyst, invalidation rules...">${esc(existing?.notes || '')}</textarea>
        </label>

        <div class="pf-checklist">
          <div class="pf-chk-head">
            <span>Pre-Entry Checklist</span>
            <div class="pf-chk-add">
              <input id="pf-chk-new" type="text" maxlength="140" placeholder="Add checklist item...">
              <button type="button" class="btn-ghost" id="pf-chk-add-btn">Add</button>
            </div>
          </div>
          <div id="pf-chk-list" class="pf-chk-list"></div>
        </div>
      `;

      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn-primary';
      saveBtn.textContent = isEdit ? 'Save Changes' : 'Save Plan';
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(saveBtn, cancelBtn);
      box.append(body, foot);

      const q = (sel) => body.querySelector(sel);

      const parseTargets = (raw) => String(raw || '')
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0);

      const renderChecklist = () => {
        const list = q('#pf-chk-list');
        list.innerHTML = '';
        checklist.forEach((item, idx) => {
          const row = document.createElement('div');
          row.className = 'pf-chk-row';
          row.innerHTML = `
            <label><input type="checkbox" ${item.done ? 'checked' : ''}><span>${esc(item.text)}</span></label>
            <button type="button" class="icon-btn danger" title="Remove">${iconSvg('close', { size: 12 })}</button>
          `;
          row.querySelector('input').onchange = (e) => { item.done = e.target.checked; };
          row.querySelector('button').onclick = () => { checklist.splice(idx, 1); renderChecklist(); };
          list.appendChild(row);
        });
      };

      const addChkItem = () => {
        const inp = q('#pf-chk-new');
        const txt = inp.value.trim();
        if (!txt) return;
        checklist.push({ text: txt, done: false });
        inp.value = '';
        renderChecklist();
      };
      q('#pf-chk-add-btn').onclick = addChkItem;
      q('#pf-chk-new').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addChkItem(); } };
      renderChecklist();

      const updatePreview = () => {
        const sym = q('#pf-sym').value.trim().toUpperCase();
        const draft = {
          symbol: sym,
          direction: q('#pf-dir').value,
          entry: Number(q('#pf-entry').value),
          stop: Number(q('#pf-stop').value),
          riskPct: Number(q('#pf-risk').value),
          targets: parseTargets(q('#pf-targets').value),
        };
        const eq = Number(q('#pf-equity').value);
        const curPx = priceMap[sym] ?? null;
        const ev = evaluateTradePlan(draft, curPx, eq);
        const prev = q('#pf-preview');

        if (!sym) {
          prev.className = 'pf-preview num pf-invalid';
          prev.textContent = 'Enter a ticker symbol to preview risk-derived position sizing.';
          saveBtn.disabled = true;
          return;
        }
        if (!ev.valid) {
          prev.className = 'pf-preview num pf-invalid';
          prev.textContent = ev.error;
          saveBtn.disabled = true;
          return;
        }
        const badTarget = ev.targets.find((t) => !t.valid);
        if (badTarget) {
          prev.className = 'pf-preview num pf-invalid';
          prev.textContent = draft.direction === 'long'
            ? 'Targets must be strictly above entry trigger for a long plan.'
            : 'Targets must be strictly below entry trigger for a short plan.';
          saveBtn.disabled = true;
          return;
        }

        saveBtn.disabled = false;
        prev.className = 'pf-preview num pf-valid';
        prev.innerHTML = `
          <div class="pf-prev-item"><span>Derived Shares</span><b>${ev.shares != null ? ev.shares.toLocaleString('en-US') + ' sh' : '—'}</b></div>
          <div class="pf-prev-item"><span>Dollar Risk</span><b>${ev.dollarRisk != null ? '$' + formatPrice(ev.dollarRisk) : '—'}</b></div>
          <div class="pf-prev-item"><span>Position Value</span><b>${ev.positionValue != null ? '$' + formatCompact(ev.positionValue) + ' (' + ev.positionPct.toFixed(1) + '%)' : '—'}</b></div>
          <div class="pf-prev-item"><span>Stop Distance</span><b>${ev.stopDistancePct.toFixed(2)}% ($${formatPrice(ev.stopDistance)})</b></div>
          <div class="pf-prev-item"><span>To Trigger</span><b>${ev.distToTriggerPct != null ? formatSignedPct(ev.distToTriggerPct) : 'No quote'}</b></div>
          <div class="pf-prev-item"><span>R to Target</span><b class="up">${ev.rToTarget != null ? ev.rToTarget.toFixed(2) + 'R' : '—'}</b></div>
        `;
      };

      ['#pf-sym', '#pf-dir', '#pf-entry', '#pf-stop', '#pf-risk', '#pf-targets', '#pf-equity'].forEach((sel) => {
        q(sel).addEventListener('input', updatePreview);
        q(sel).addEventListener('change', updatePreview);
      });
      updatePreview();

      saveBtn.onclick = async () => {
        const eq = Number(q('#pf-equity').value);
        if (Number.isFinite(eq) && eq > 0 && eq !== plansStore.accountEquity) {
          await plansStore.setEquity(eq);
        }
        const payload = {
          symbol: q('#pf-sym').value.trim().toUpperCase(),
          direction: q('#pf-dir').value,
          entry: Number(q('#pf-entry').value),
          stop: Number(q('#pf-stop').value),
          targets: parseTargets(q('#pf-targets').value),
          riskPct: Number(q('#pf-risk').value),
          status: q('#pf-status').value,
          notes: q('#pf-notes').value.trim(),
          checklist,
        };
        try {
          if (isEdit) await plansStore.update(existing.id, payload);
          else await plansStore.create(payload);
          close();
          this.onPlansChange();
          this.refresh({ enrichIndexBars: false });
          toast(isEdit ? `Updated ${payload.symbol} plan` : `Saved ${payload.symbol} plan`);
        } catch (e) {
          toast(e?.message || 'Failed to save plan');
        }
      };
    });
  }

  openPlanAlertModal(plan) {
    const specs = planToAlertSpecs(plan);
    dialog(`Create EOD Alerts — ${plan.symbol} (${plan.direction.toUpperCase()})`, (box, close) => {
      const body = document.createElement('div');
      body.className = 'sc-rule-modal';
      const serverOk = Boolean(this.api?.state?.serverOk);
      body.innerHTML = `
        <div class="sc-rule-desc">
          Select levels from this manual plan to create server-side EOD alerts (evaluated once daily after snapshot refresh — <b>not real-time</b>).
          ${!serverOk ? '<br><b style="color:var(--warn)">Local Mode:</b> Configure Server Sync bearer token to save server-side alerts.' : ''}
        </div>
        <div class="sc-col-picker-grid">
          ${specs.map((s) => `
            <label class="sc-col-opt">
              <input type="checkbox" value="${esc(s.key)}" checked>
              <span>${esc(s.label)}</span>
            </label>
          `).join('')}
        </div>
      `;
      const foot = document.createElement('div');
      foot.className = 'modal-foot';
      const createBtn = document.createElement('button');
      createBtn.className = 'btn-primary';
      createBtn.textContent = 'Create Selected Alerts';
      createBtn.disabled = !serverOk;
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn-ghost';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = close;
      foot.append(createBtn, cancelBtn);
      box.append(body, foot);

      createBtn.onclick = async () => {
        const picked = new Set([...body.querySelectorAll('input:checked')].map((i) => i.value));
        let created = 0;
        for (const s of specs) {
          if (!picked.has(s.key)) continue;
          try {
            await this.api.alertCreate({ symbol: s.symbol, type: s.type, value: s.value, note: s.note });
            created++;
          } catch { /* skip invalid */ }
        }
        close();
        toast(created ? `Created ${created} EOD alert${created === 1 ? '' : 's'} for ${plan.symbol}` : 'No alerts created');
      };
    });
  }
}
