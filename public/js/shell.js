// shell.js — Application shell: left icon rail, view router, data-freshness
// indicator + stale banner, and designed institutional placeholder screens.
import { iconSvg } from './icons.js';
import { assessDataFreshness } from './metrics.js';
import { renderThemeControlsHtml, bindThemeControls } from './theme-ui.js';
import { themeStore } from './theme-store.js';

const LS_VIEW = '7d.shell.view.v1';

export const VIEWS = [
  { id: 'game-plan', label: 'Game Plan', short: 'Plan', icon: 'gamePlan', shortcut: 'Alt+1', group: 'primary', live: true },
  { id: 'workspace', label: 'Workspace', short: 'Charts', icon: 'workspace', shortcut: 'Alt+2', group: 'primary', live: true },
  { id: 'screener', label: 'Screener', short: 'Scan', icon: 'screener', shortcut: 'Alt+3', group: 'primary', live: true },
  { id: 'themes', label: 'Industry & Themes', short: 'Themes', icon: 'themes', shortcut: 'Alt+4', group: 'primary', live: true },
  { id: 'calendar', label: 'Calendar', short: 'Calendar', icon: 'calendar', shortcut: 'Alt+5', group: 'primary', live: true },
  { id: 'market-env', label: 'Market Environment', short: 'Macro', icon: 'marketEnv', shortcut: 'Alt+6', group: 'primary', live: true },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: 'settings', shortcut: 'Alt+7', group: 'utility', live: true },
];

const PLACEHOLDER_META = {
  'game-plan': {
    eyebrow: 'Ticket 2 · Scheduled Next',
    title: 'Game Plan',
    subtitle: 'Pre-market and end-of-day briefing: futures strip, market health breadth, extended-hours movers, alerts fired overnight, and today\'s macro & earnings catalysts.',
    sourceNote: 'Planned data adapters: index/futures quotes, breadth engine over EOD snapshot, watchlist movers, and EOD alert feed.',
    sections: [
      {
        title: 'Futures & Macro Tape',
        meta: 'ES1! · NQ1! · RTY1! · VIX · CL1! · GC1! · US10Y · DXY · BTC',
        rows: [
          ['Market Strip', '9 macro benchmarks with session change & source badge'],
          ['Session State', 'Explicit pre-market / regular / after-hours / closed badge'],
        ],
      },
      {
        title: 'Market Health Breadth',
        meta: 'Liquid US universe ($5+, 100K+ avg vol)',
        rows: [
          ['Up 4% / Down 4%', 'Daily thrust & 5D / 10D breadth ratio'],
          ['Above 20 · 50 · 200D', 'Participation % with rolling trend sparkline'],
          ['Index Trend & Dist Days', 'SPY, QQQ, IWM vs 10E/21E/50D + 25-day distribution count'],
        ],
      },
      {
        title: 'Watchlist Movers & Catalysts',
        meta: 'Synced with active watchlists & EOD alerts',
        rows: [
          ['Extended-Hours Movers', 'Watchlist gaps & post-close moves sorted by magnitude'],
          ['Overnight Alerts', 'Fired EOD alerts since prior close with direct jump-to-chart'],
          ['Today\'s Reports & Macro', 'Filtered to watchlists, RS 80+ leaders, and high-impact releases'],
        ],
      },
    ],
    actions: [
      { label: 'Open Workspace', view: 'workspace', primary: true },
      { label: 'Open Screener', view: 'screener' },
    ],
  },
  themes: {
    eyebrow: 'Ticket 5 · Roadmap',
    title: 'Industry & Themes',
    subtitle: 'Institutional leadership rotation: persistent market-health strip, equal-weight S&P (RSP) relative performance, theme heatmaps, RS line sparklines, and drill-down to leading constituent stocks.',
    sourceNote: 'Planned data adapters: thematic ETF basket adapter + constituent mapping to EOD snapshot.',
    sections: [
      {
        title: 'Relative Performance & Ranking',
        meta: '1D · 1W · 1M · 3M · 6M · YTD · 1Y',
        rows: [
          ['Ranking Modes', 'Sort by Return, vs RSP (equal-weight), or RS Score (1–99)'],
          ['Leadership Chips', 'Leading & lagging themes with spread in percentage points'],
        ],
      },
      {
        title: 'Theme Matrix & Drill-Down',
        meta: '30+ liquid thematic & sector baskets',
        rows: [
          ['Heatmap Cells', 'Multi-horizon returns (1W, 1M, 3M, YTD), 50/200D dots, % off high'],
          ['RS Line & Rank Delta', '6-month RS sparkline + 1-week rank change'],
          ['Constituent Stocks', 'Click any theme to inspect its highest-RS stocks directly in charts'],
        ],
      },
    ],
    actions: [
      { label: 'Run Screener Now', view: 'screener', primary: true },
      { label: 'Back to Workspace', view: 'workspace' },
    ],
  },
  calendar: {
    eyebrow: 'Ticket 6 · Roadmap',
    title: 'Macro & Earnings Calendar',
    subtitle: 'Chronological weekly schedule combining US/major macroeconomic releases and earnings dates filtered to your watchlists and top-RS leaders.',
    sourceNote: 'Planned data adapters: macro release calendar adapter + earnings calendar adapter with source timestamps.',
    sections: [
      {
        title: 'Macroeconomics View',
        meta: 'Impact filters: All · Medium+ · High · Region: US / Major / All',
        rows: [
          ['Countdown Summary', 'High-impact count for the week + countdown to next release'],
          ['Chronological Tape', 'Grouped by day: Time (ET), Region, Impact bars, Actual / Consensus / Previous'],
        ],
      },
      {
        title: 'Earnings View',
        meta: 'BMO / AMC timing · Watchlist & RS 80+ filter',
        rows: [
          ['Portfolio & Watchlist Scope', 'Highlights names in your lists first, with toggle for full market'],
          ['Jump to Chart', 'Click any ticker row to inspect its daily/weekly setup'],
        ],
      },
    ],
    actions: [
      { label: 'Open Workspace', view: 'workspace', primary: true },
      { label: 'Open Screener', view: 'screener' },
    ],
  },
  'market-env': {
    eyebrow: 'Ticket 6 · Roadmap',
    title: 'Market Environment',
    subtitle: 'Single-page macro regime view: evidence-backed status cards across Growth, Inflation, Labor, Fed & Curve, Long Yields, Dollar, Oil, Gold, and Risk Appetite.',
    sourceNote: 'Contract rule: every regime label is deterministically derived from visible data with explicit source and release date.',
    sections: [
      {
        title: 'Regime Summary Grid',
        meta: '9 macro pillars · zero unbacked commentary',
        rows: [
          ['Macro Pillars', 'Growth, Inflation, Labor, Fed & Curve, Long Yields, Dollar, Oil, Gold, Risk Appetite'],
          ['Evidence Rule', 'Each card displays status badge, two data-backed evidence lines, and source period'],
        ],
      },
      {
        title: 'Underlying Series Sparklines',
        meta: 'Prior-period & YoY deltas',
        rows: [
          ['Economic Growth', 'Real GDP, GDPNow, Chicago Fed Activity, Industrial Production, Retail Sales, Sentiment'],
          ['Inflation & Rates', 'CPI, Core CPI, 3M annualized pace, PCE, Core PCE, 10Y–2Y spread, HY OAS'],
        ],
      },
    ],
    actions: [
      { label: 'Open Workspace', view: 'workspace', primary: true },
      { label: 'Inspect Data Status', view: 'settings' },
    ],
  },
};

export class PlatformShell {
  constructor(opts = {}) {
    this.api = opts.api;
    this.stores = opts.stores;
    this.onViewChange = opts.onViewChange || (() => {});
    this.onOpenTokenModal = opts.onOpenTokenModal || (() => {});
    this.onOpenAlerts = opts.onOpenAlerts || (() => {});
    this.onOpenHelp = opts.onOpenHelp || (() => {});
    this.activeView = this._loadInitialView();
    this.health = null;
    this.freshness = assessDataFreshness(null);
    this.bannerDismissed = true;
    this.bannerExpanded = false;
    this.liveState = 'eod'; // DXLink: live | idle | reconnecting | eod
  }

  setLiveState(state) {
    this.liveState = state || 'eod';
    this.renderFreshness();
  }

  _loadInitialView() {
    try {
      const saved = localStorage.getItem(LS_VIEW);
      if (saved && VIEWS.some((v) => v.id === saved)) return saved;
    } catch { /* ignore */ }
    return 'workspace';
  }

  init() {
    this.renderRail();
    this.applyView(this.activeView, { silent: true });
    this.renderFreshness();
  }

  renderRail() {
    const rail = document.getElementById('nav-rail');
    if (!rail) return;

    const primary = VIEWS.filter((v) => v.group === 'primary');
    const settingsView = VIEWS.find((v) => v.id === 'settings');

    rail.innerHTML = `
      <button type="button" class="rail-brand" id="rail-brand" data-tooltip="7-DIGITS Workspace" title="7-DIGITS Trading Platform — Workspace" aria-label="7-DIGITS Workspace">
        <span class="brand-mark">7D</span>
      </button>
      <nav class="rail-group" aria-label="Primary navigation">
        ${primary.map((v) => `
          <button type="button" class="rail-btn${v.id === this.activeView ? ' active' : ''}${v.live ? '' : ' roadmap'}"
            data-view="${v.id}"
            data-tooltip="${v.label} (${v.shortcut})"
            title="${v.label} (${v.shortcut})${v.live ? '' : ' — Planned'}"
            aria-label="${v.label}"
            aria-current="${v.id === this.activeView ? 'page' : 'false'}">
            ${iconSvg(v.icon, { size: 18, strokeWidth: 1.5 })}
          </button>`).join('')}
      </nav>
      <div class="rail-spacer"></div>
      <div class="rail-group rail-util" aria-label="System utilities">
        <button type="button" class="rail-btn rail-freshness-btn" id="rail-freshness" data-tooltip="Data Status" title="Data freshness status" aria-label="Data freshness status">
          <span class="status-dot dot-missing" id="rail-freshness-dot"></span>
        </button>
        <button type="button" class="rail-btn" id="rail-alerts" data-tooltip="EOD Alerts (Alt+A)" title="EOD Alerts (Alt+A)" aria-label="EOD Alerts">
          ${iconSvg('bell', { size: 18, strokeWidth: 1.5 })}
          <span class="rail-badge" id="rail-alerts-badge" hidden>0</span>
        </button>
        <button type="button" class="rail-btn" id="rail-help" data-tooltip="Shortcuts (?)" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
          ${iconSvg('help', { size: 18, strokeWidth: 1.5 })}
        </button>
        <button type="button" class="rail-btn${settingsView.id === this.activeView ? ' active' : ''}"
          data-view="settings"
          data-tooltip="${settingsView.label} (${settingsView.shortcut})"
          title="${settingsView.label} (${settingsView.shortcut})"
          aria-label="${settingsView.label}"
          aria-current="${settingsView.id === this.activeView ? 'page' : 'false'}">
          ${iconSvg('settings', { size: 18, strokeWidth: 1.5 })}
        </button>
      </div>
    `;

    rail.querySelector('#rail-brand').onclick = () => this.setView('workspace');
    rail.querySelectorAll('[data-view]').forEach((btn) => {
      btn.onclick = () => this.setView(btn.dataset.view);
    });
    rail.querySelector('#rail-freshness').onclick = () => this.setView('settings');
    rail.querySelector('#rail-alerts').onclick = () => this.onOpenAlerts();
    rail.querySelector('#rail-help').onclick = () => this.onOpenHelp();
  }

  setView(viewId) {
    if (!VIEWS.some((v) => v.id === viewId)) return;
    if (viewId === this.activeView) {
      if (viewId === 'settings') this.renderSettingsView();
      return;
    }
    this.activeView = viewId;
    try { localStorage.setItem(LS_VIEW, viewId); } catch { /* ignore */ }
    this.applyView(viewId);
  }

  applyView(viewId, { silent = false } = {}) {
    this.activeView = viewId;
    const isWorkspace = viewId === 'workspace';
    const isScreener = viewId === 'screener';
    const isGamePlan = viewId === 'game-plan';
    const isThemes = viewId === 'themes';
    const isCalendar = viewId === 'calendar';
    const isMarketEnv = viewId === 'market-env';
    const isShellView = !isWorkspace && !isScreener && !isGamePlan && !isThemes && !isCalendar && !isMarketEnv;

    document.body.dataset.view = viewId;

    // Update rail active states
    document.querySelectorAll('#nav-rail [data-view]').forEach((btn) => {
      const active = btn.dataset.view === viewId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-current', active ? 'page' : 'false');
    });

    // Update view title badge in topbar & active-view h1 (one accurate h1 per active view)
    const viewMeta = VIEWS.find((v) => v.id === viewId);
    const titleEl = document.getElementById('tb-view-title');
    if (titleEl && viewMeta) titleEl.textContent = viewMeta.label;
    const h1El = document.getElementById('active-view-h1');
    if (h1El && viewMeta) {
      const hasOwnH1 = isGamePlan || isMarketEnv || isShellView;
      h1El.textContent = viewMeta.label;
      h1El.hidden = hasOwnH1;
    }

    // Workspace-only chrome controls
    const wsControls = document.getElementById('ws-controls');
    if (wsControls) wsControls.hidden = !isWorkspace;
    const tabstrip = document.getElementById('tabstrip');
    if (tabstrip) tabstrip.hidden = !isWorkspace;

    // Main views
    const chartView = document.getElementById('chart-view');
    const scanView = document.getElementById('scan-view');
    const gamePlanView = document.getElementById('game-plan-view');
    const themesView = document.getElementById('themes-view');
    const calendarView = document.getElementById('calendar-view');
    const marketEnvView = document.getElementById('market-env-view');
    const shellView = document.getElementById('shell-view');
    if (chartView) chartView.hidden = !isWorkspace;
    if (scanView) scanView.hidden = !isScreener;
    if (gamePlanView) gamePlanView.hidden = !isGamePlan;
    if (themesView) themesView.hidden = !isThemes;
    if (calendarView) calendarView.hidden = !isCalendar;
    if (marketEnvView) marketEnvView.hidden = !isMarketEnv;
    if (shellView) shellView.hidden = !isShellView;

    // Watchlist panel, right icon rail & Focus dock sit on the sides in Workspace; full canvas on other views
    const wlPanel = document.getElementById('watchlist-panel');
    if (wlPanel) wlPanel.classList.toggle('view-hidden', !isWorkspace);
    const rightRail = document.getElementById('right-rail');
    if (rightRail) rightRail.classList.toggle('view-hidden', !isWorkspace);
    const wlBtn = document.getElementById('btn-wl');
    if (wlBtn) wlBtn.hidden = !isWorkspace;
    const focusDock = document.getElementById('focus-dock');
    if (focusDock) focusDock.classList.toggle('view-hidden', !isWorkspace);
    const focusBtn = document.getElementById('btn-focus-dock');
    if (focusBtn) focusBtn.hidden = !isWorkspace;

    const btnScan = document.getElementById('btn-scan');
    if (btnScan) btnScan.classList.toggle('active', isScreener);

    if (isShellView) {
      if (viewId === 'settings') this.renderSettingsView();
      else this.renderPlaceholderView(viewId);
    }

    if (!silent) this.onViewChange(viewId);
  }

  updateHealth(health, now = new Date()) {
    this.health = health || null;
    this.freshness = assessDataFreshness(health?.snapshot?.asOf || null, now);
    this.renderFreshness();
    if (this.activeView === 'settings') this.renderSettingsView();
    else if (PLACEHOLDER_META[this.activeView]) this.renderPlaceholderView(this.activeView);
  }

  syncAlertsBadge(count) {
    const railBadge = document.getElementById('rail-alerts-badge');
    if (railBadge) {
      railBadge.textContent = String(count || 0);
      railBadge.hidden = !count;
    }
  }

  renderFreshness() {
    const f = this.freshness;
    const count = this.health?.snapshot?.count;
    const countText = Number.isFinite(count) ? `${count.toLocaleString('en-US')} symbols` : '';

    // 1. Rail status dot
    const railDot = document.getElementById('rail-freshness-dot');
    const railBtn = document.getElementById('rail-freshness');
    if (railDot) railDot.className = `status-dot dot-${f.status}`;
    if (railBtn) railBtn.title = (this.liveState && this.liveState !== 'eod')
      ? `Live quotes: DXLink ${this.liveState} · EOD snapshot: ${f.label}`
      : `Data status: ${f.label} · ${f.reason}`;

    // 2. Topbar compact freshness pill (always visible, never stale-as-fresh; click toggles freshness detail banner)
    const pill = document.getElementById('freshness-pill');
    if (pill) {
      const live = this.liveState || 'eod';
      const liveLabel = live === 'live' ? 'LIVE · DXLink'
        : live === 'idle' ? 'LIVE · Idle'
        : live === 'reconnecting' ? 'Reconnecting…'
        : `EOD · ${f.asOfDate ? f.asOfLabel : 'No snapshot'}`;
      pill.className = `freshness-pill state-${f.status} live-${live}`;
      pill.title = live === 'eod'
        ? `${f.reason}${countText ? ` · ${countText}` : ''} · Live quotes off (configure Sync Token) (click for details)`
        : `DXLink ${live} · EOD snapshot ${f.asOfDate || 'unavailable'}${countText ? ` · ${countText}` : ''} (click for details)`;
      pill.setAttribute('aria-expanded', String(this.bannerExpanded));
      pill.setAttribute('aria-controls', 'stale-banner');
      pill.innerHTML = `
        <span class="status-dot dot-${live === 'live' ? 'fresh' : live === 'idle' ? 'aging' : f.status}"></span>
        <span class="fp-label">${escapeHtml(liveLabel)}</span>
        ${live !== 'eod' && f.asOfDate ? `<span class="fp-sep">·</span><span class="fp-date num">EOD ${escapeHtml(f.asOfLabel)}</span>` : ''}
      `;
      pill.onclick = () => {
        this.bannerExpanded = !this.bannerExpanded;
        this.bannerDismissed = !this.bannerExpanded;
        this.renderFreshness();
      };
    }

    // 3. Status bar data telemetry
    const sbData = document.getElementById('sb-data');
    if (sbData) {
      sbData.className = `sb-data state-${f.status}`;
      sbData.textContent = f.asOfDate
        ? `EOD Snapshot: ${f.asOfDate} (${f.ageText})${countText ? ` · ${countText}` : ''}`
        : 'EOD Snapshot: unavailable';
    }

    // 4. Stale data banner (collapsed by default to preserve chart height; expanded from topbar pill)
    const banner = document.getElementById('stale-banner');
    if (banner) {
      if (this.bannerExpanded) {
        banner.hidden = false;
        banner.className = `stale-banner state-${f.status}`;
        const heading = f.status === 'missing'
          ? 'Market snapshot unavailable'
          : f.stale
            ? 'Stale EOD snapshot'
            : 'EOD snapshot status';
        banner.innerHTML = `
          <span class="stale-ico">${iconSvg(f.stale ? 'alertTriangle' : 'checkCircle', { size: 15 })}</span>
          <span class="stale-msg">
            <strong>${heading}</strong>
            — ${escapeHtml(f.reason)}${countText ? ` <span class="num">(${escapeHtml(countText)})</span>` : ''}
            ${f.stale ? 'Prices and screener results are not current.' : ''}
          </span>
          <button class="stale-action" id="stale-open-settings" type="button">Data status</button>
          <button class="stale-dismiss" id="stale-dismiss" type="button" title="Collapse banner (status pill remains visible)" aria-label="Collapse freshness banner">${iconSvg('close', { size: 14 })}</button>
        `;
        banner.querySelector('#stale-open-settings').onclick = () => {
          this.bannerExpanded = false;
          this.bannerDismissed = true;
          banner.hidden = true;
          this.setView('settings');
        };
        banner.querySelector('#stale-dismiss').onclick = () => {
          this.bannerExpanded = false;
          this.bannerDismissed = true;
          banner.hidden = true;
          pill?.setAttribute('aria-expanded', 'false');
        };
      } else {
        banner.hidden = true;
      }
    }
  }

  renderPlaceholderView(viewId) {
    const root = document.getElementById('shell-view');
    const meta = PLACEHOLDER_META[viewId];
    if (!root || !meta) return;

    const f = this.freshness;
    const count = this.health?.snapshot?.count;

    root.innerHTML = `
      <div class="shell-page">
        <div class="sp-header">
          <div class="sp-head-left">
            <div class="sp-eyebrow">${escapeHtml(meta.eyebrow)}</div>
            <h1 class="sp-title">${escapeHtml(meta.title)}</h1>
            <p class="sp-sub">${escapeHtml(meta.subtitle)}</p>
          </div>
          <div class="sp-head-meta">
            <div class="sp-stat">
              <span class="sp-stat-k">Snapshot</span>
              <span class="sp-stat-v num state-${f.status}">${escapeHtml(f.asOfDate ? f.asOfLabel : 'Unavailable')}</span>
            </div>
            <div class="sp-stat">
              <span class="sp-stat-k">Freshness</span>
              <span class="sp-stat-v num state-${f.status}">${escapeHtml(f.label)} · ${escapeHtml(f.ageText)}</span>
            </div>
            <div class="sp-stat">
              <span class="sp-stat-k">Universe</span>
              <span class="sp-stat-v num">${Number.isFinite(count) ? count.toLocaleString('en-US') + ' symbols' : '—'}</span>
            </div>
          </div>
        </div>

        <div class="sp-grid">
          ${meta.sections.map((sec) => `
            <section class="sp-card">
              <div class="sp-card-head">
                <h2>${escapeHtml(sec.title)}</h2>
                <span class="sp-card-meta">${escapeHtml(sec.meta)}</span>
              </div>
              <div class="sp-rows">
                ${sec.rows.map(([k, v]) => `
                  <div class="sp-row">
                    <span class="sp-row-k">${escapeHtml(k)}</span>
                    <span class="sp-row-v">${escapeHtml(v)}</span>
                  </div>`).join('')}
              </div>
            </section>`).join('')}
        </div>

        <div class="sp-footer">
          <span class="sp-source">${iconSvg('database', { size: 14 })} ${escapeHtml(meta.sourceNote)}</span>
          <div class="sp-actions">
            ${meta.actions.map((a) => `
              <button type="button" class="${a.primary ? 'btn-primary' : 'btn-ghost'}" data-nav="${a.view}">
                ${escapeHtml(a.label)}
              </button>`).join('')}
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.onclick = () => this.setView(btn.dataset.nav);
    });
  }

  renderSettingsView() {
    const root = document.getElementById('shell-view');
    if (!root) return;

    const f = this.freshness;
    const serverOk = !!this.api?.state?.serverOk;
    const count = this.health?.snapshot?.count;
    const etfCount = this.health?.snapshot?.etfCount;
    const universeId = this.health?.snapshot?.universeId || 'us-eod-legacy';
    const refreshStatus = this.health?.snapshot?.refreshStatus || 'full';
    const exclBy = this.health?.snapshot?.exclusionsByType;
    const exclStock = exclBy?.stock ?? this.health?.snapshot?.exclusionsTotal ?? 0;
    const exclEtf = exclBy?.etf ?? 0;
    const exclTotal = this.health?.snapshot?.exclusionsTotal ?? (exclStock + exclEtf);
    const exclLabel = exclEtf > 0
      ? `${exclStock} stock${exclStock === 1 ? '' : 's'} + ${exclEtf} ETF${exclEtf === 1 ? '' : 's'} excluded (${exclTotal} total)`
      : `${exclTotal} excluded`;
    const metaSource = this.health?.snapshot?.metadataSource || 'Pending';
    const earningsCount = this.health?.earningsCount ?? 0;
    const universeCount = this.health?.universeCount;
    const tabCount = this.stores?.tabsStore?.tabs?.length ?? 0;
    const wlCount = this.stores?.wlStore?.lists?.length ?? 0;
    const wlSymCount = (this.stores?.wlStore?.lists || []).reduce((n, l) => n + (l.items?.length || 0), 0);
    const scanCount = this.stores?.scanStore?.scans?.length ?? 0;
    const planCount = this.stores?.plansStore?.plans?.length ?? 0;
    const equity = this.stores?.plansStore?.accountEquity;
    const pl = (n, s, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;

    root.innerHTML = `
      <div class="shell-page">
        <div class="sp-header">
          <div class="sp-head-left">
            <div class="sp-eyebrow">System & Data Pipeline</div>
            <h1 class="sp-title">Settings</h1>
            <p class="sp-sub">Server sync authentication, EOD snapshot freshness diagnostics, local storage state, and data-adapter configuration. No broker connection or order routing.</p>
          </div>
          <div class="sp-head-meta">
            <div class="sp-stat">
              <span class="sp-stat-k">Sync Mode</span>
              <span class="sp-stat-v ${serverOk ? 'up' : 'warn'}">${serverOk ? 'Server Connected' : 'Local Storage'}</span>
            </div>
            <div class="sp-stat">
              <span class="sp-stat-k">Snapshot Age</span>
              <span class="sp-stat-v num state-${f.status}">${escapeHtml(f.ageText)}</span>
            </div>
          </div>
        </div>

        <div class="sp-grid sp-grid-2">
          <section class="sp-card">
            <div class="sp-card-head">
              <h2>Data Freshness & Snapshot</h2>
              <span class="freshness-badge state-${f.status}">${escapeHtml(f.label)}</span>
            </div>
            <div class="sp-rows">
              <div class="sp-row"><span class="sp-row-k">Canonical Universe</span><span class="sp-row-v num">${escapeHtml(universeId)} · ${escapeHtml(refreshStatus.toUpperCase())}</span></div>
              <div class="sp-row"><span class="sp-row-k">As Of (UTC)</span><span class="sp-row-v num">${escapeHtml(f.asOfIso || 'Pending')}</span></div>
              <div class="sp-row"><span class="sp-row-k">Age</span><span class="sp-row-v num">${escapeHtml(f.ageText)}${f.missedSessions != null ? ` (${f.missedSessions} trading session${f.missedSessions === 1 ? '' : 's'} behind)` : ''}</span></div>
              <div class="sp-row"><span class="sp-row-k">Scanned Snapshot</span><span class="sp-row-v num">${Number.isFinite(count) ? count.toLocaleString('en-US') + ' stocks' : '—'}${Number.isFinite(etfCount) && etfCount ? ' · ' + etfCount.toLocaleString('en-US') + ' ETFs' : ''} — ${escapeHtml(exclLabel)}</span></div>
              <div class="sp-row"><span class="sp-row-k">Searchable US Universe</span><span class="sp-row-v num">${Number.isFinite(universeCount) ? universeCount.toLocaleString('en-US') + ' US-listed symbols' : '—'}</span></div>
              <div class="sp-row"><span class="sp-row-k">Sector / Earnings</span><span class="sp-row-v num">${escapeHtml(metaSource)} · ${earningsCount} upcoming ER</span></div>
            </div>
            <div class="sp-card-actions">
              <button type="button" class="btn-ghost" id="set-recheck">${iconSvg('refresh', { size: 14 })} Re-check Health</button>
              <button type="button" class="btn-ghost" id="set-open-ws">Open Workspace</button>
            </div>
          </section>

          <section class="sp-card">
            <div class="sp-card-head">
              <h2>Server Sync & Storage</h2>
              <span class="sp-card-meta">${serverOk ? 'Bearer Auth Active' : 'Browser Storage'}</span>
            </div>
            <div class="sp-rows">
              <div class="sp-row"><span class="sp-row-k">Sync Status</span><span class="sp-row-v">${serverOk ? 'Synced to server (tabs, watchlists, saved scans, plans, alerts)' : 'Local browser storage (server sync not configured)'}</span></div>
              <div class="sp-row"><span class="sp-row-k">Chart Tabs</span><span class="sp-row-v num">${pl(tabCount, 'tab')}</span></div>
              <div class="sp-row"><span class="sp-row-k">Watchlists</span><span class="sp-row-v num">${pl(wlCount, 'list')} · ${pl(wlSymCount, 'symbol')}</span></div>
              <div class="sp-row"><span class="sp-row-k">Saved Scans</span><span class="sp-row-v num">${pl(scanCount, 'custom scan')}</span></div>
              <div class="sp-row"><span class="sp-row-k">Manual Trade Plans</span><span class="sp-row-v num">${pl(planCount, 'plan')}${equity ? ` · $${equity.toLocaleString('en-US')} equity` : ''}</span></div>
              <div class="sp-row"><span class="sp-row-k">API Contract</span><span class="sp-row-v num">v1.10 compatible</span></div>
            </div>
            <div class="sp-card-actions">
              <button type="button" class="btn-primary" id="set-token">${iconSvg('lock', { size: 14 })} Configure Sync Token</button>
              <button type="button" class="btn-ghost" id="set-alerts">${iconSvg('bell', { size: 14 })} EOD Alerts</button>
            </div>
          </section>
        </div>

        <section class="sp-card th-settings-card">
          <div class="sp-card-head">
            <h2>Appearance &amp; Theme</h2>
            <span class="sp-card-meta">${escapeHtml(themeStore.getResolved().name)} · ${escapeHtml(themeStore.getPrefs().density)}</span>
          </div>
          <div id="set-theme-host">${renderThemeControlsHtml({ compact: false })}</div>
        </section>

        <section class="sp-card">
          <div class="sp-card-head">
            <h2>About · Data Attribution & Risk Disclaimer</h2>
            <span class="sp-card-meta">Personal Research Tool</span>
          </div>
          <div class="sp-rows">
            <div class="sp-row"><span class="sp-row-k">Platform</span><span class="sp-row-v">7-DIGITS Charts — personal trading analysis terminal. Zero broker connection, zero order routing or execution.</span></div>
            <div class="sp-row"><span class="sp-row-k">Market Data Sources</span><span class="sp-row-v">Nasdaq Trader symbol files, Nasdaq Screener &amp; Earnings Calendar, Yahoo Finance EOD bars (separate daily schedule from EOD Snapshot when newer), U.S. Treasury yield curve XML, CFTC weekly Commitments of Traders (Tues positions / Fri release), BLS &amp; NY Fed macro series.</span></div>
            <div class="sp-row"><span class="sp-row-k">Latency &amp; Accuracy</span><span class="sp-row-v">Not real-time. Screener, Watchlist, Topbar, and Symbol Details read the canonical EOD Snapshot for cross-view price parity. Chart bars may reflect a newer trading session and are labeled explicitly when dates differ.</span></div>
            <div class="sp-row"><span class="sp-row-k">Risk Disclaimer</span><span class="sp-row-v">For informational and personal research purposes only. Not investment, financial, or trading advice. All trade plans, sizing formulas, and risk decisions remain solely the user&rsquo;s responsibility.</span></div>
          </div>
        </section>
      </div>
    `;

    bindThemeControls(root.querySelector('#set-theme-host'), {
      onUpdate: () => this.renderSettingsView(),
    });
    root.querySelector('#set-token').onclick = () => this.onOpenTokenModal();
    root.querySelector('#set-alerts').onclick = () => this.onOpenAlerts();
    root.querySelector('#set-open-ws').onclick = () => this.setView('workspace');
    root.querySelector('#set-recheck').onclick = async () => {
      try {
        const h = await this.api.health();
        this.bannerDismissed = false;
        this.updateHealth(h);
      } catch {
        this.bannerDismissed = false;
        this.updateHealth(null);
      }
    };
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
