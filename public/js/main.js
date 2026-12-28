// main.js — bootstrap for the 7-DIGITS personal trading platform.
import { api } from './api.js';
import { tabsStore, wlStore, scanStore, plansStore } from './state.js';
import { Layout7D } from './chart.js';
import { TabsUI, toast } from './tabs.js';
import { WatchlistUI, wireWatchlistButtons } from './watchlist.js';
import { ScanUI, showScanView, registerScanViewHandler } from './scan.js';
import { SearchUI } from './search.js';
import { AlertsUI } from './alerts.js';
import { PineUI } from './pine.js';
import { IndicatorsUI } from './indicators-ui.js';
import { ChartSettingsUI, chartSettingsStore } from './chart-settings.js';
import { wireShortcuts } from './shortcuts.js';
import { iconSvg } from './icons.js';
import { PlatformShell } from './shell.js';
import { formatPrice, formatSignedPct, liveChangePct } from './metrics.js';
import { createDataAdapters } from './adapters/index.js';
import { GamePlanUI } from './game-plan.js';
import { ThemesUI } from './themes.js';
import { CalendarUI } from './calendar.js';
import { MarketEnvUI } from './market-env.js';
import { CotDrawer } from './cot-drawer.js';
import { FocusDockUI, SymbolSidePanelsUI } from './workspace-panels.js';
import { RightPanelUI, IndustryPeersUI } from './right-panel.js';
import { IndustryScannerUI } from './owner-ui.js';
import { snapshotStore } from './snapshot-store.js';
import { themeStore } from './theme-store.js';
import { ThemeSwitcherPopover } from './theme-ui.js';
import { installA11yGuard } from './a11y-guard.js';
import { ChartToolsUI } from './chart-tools.js';
import { createDxlinkClient } from './dxlink-client.js';
import { formatCountdown } from './live-candle.js';

const $ = (id) => document.getElementById(id);

function hydrateStaticIcons() {
  document.querySelectorAll('.ico-slot[data-icon]').forEach((slot) => {
    const name = slot.dataset.icon;
    const size = Number(slot.dataset.size) || 15;
    const strokeWidth = Number(slot.dataset.stroke) || 1.65;
    slot.innerHTML = iconSvg(name, { size, strokeWidth });
  });
}

async function boot() {
  themeStore.init();
  hydrateStaticIcons();
  installA11yGuard();

  const serverOk = await api.init();
  const adapters = createDataAdapters(api);

  let openTokenModal = () => {};
  let dxlink = null;
  const paintMode = () => {
    const ok = api.state.serverOk;
    $('sb-mode').textContent = ok ? 'Server Synced' : 'Local Mode';
    $('sb-mode').style.color = ok ? 'var(--up)' : 'var(--muted)';
  };
  paintMode();

  // ── platform shell (left rail, views, freshness indicator & stale banner) ──
  let c7 = null;
  let alerts = null;
  let gamePlan = null;
  let themes = null;
  let calendar = null;
  let marketEnv = null;
  let scan = null;
  let sidePanels = null;
  const shell = new PlatformShell({
    api,
    stores: { tabsStore, wlStore, scanStore, plansStore },
    onViewChange: (viewId) => {
      if (viewId === 'workspace' && c7) setTimeout(() => c7.resize(), 30);
      if (viewId === 'game-plan' && gamePlan) gamePlan.refresh();
      if (viewId === 'themes' && themes) themes.refresh();
      if (viewId === 'calendar' && calendar) calendar.refresh();
      if (viewId === 'market-env' && marketEnv) marketEnv.refresh();
      if (viewId === 'screener' && scan) scan.ensureLoaded();
    },
    onOpenTokenModal: () => openTokenModal(),
    onOpenAlerts: () => alerts?.open(),
    onOpenHelp: () => {
      const h = $('help-modal');
      if (!h) return;
      if (h.hidden) { h._prevFocus = document.activeElement; h.hidden = false; h.querySelector('.modal-close')?.focus(); }
      else { h.hidden = true; h._prevFocus?.focus?.(); }
    },
  });
  shell.init();

  registerScanViewHandler((show) => {
    shell.setView(show ? 'screener' : 'workspace');
  });

  // status-bar click opens the token modal (proper password field so password managers fill it)
  function wireTokenModal() {
    const modal = $('token-modal'), input = $('token-input');
    const clearBtn = $('token-clear');
    const visBtn = $('token-toggle-vis');
    const syncClearBtn = () => {
      if (!clearBtn) return;
      const connected = api.state.serverOk || api.hasManualSecret();
      clearBtn.hidden = !connected;
      clearBtn.disabled = !connected;
    };
    const setVis = (show) => {
      input.type = show ? 'text' : 'password';
      if (visBtn) {
        visBtn.textContent = show ? 'Hide' : 'Show';
        visBtn.setAttribute('aria-label', show ? 'Hide token' : 'Show token');
        visBtn.setAttribute('aria-pressed', String(show));
      }
    };
    if (visBtn) visBtn.onclick = () => setVis(input.type === 'password');
    const genBtn = $('token-generate'), copyBtn = $('token-copy');
    if (genBtn) genBtn.onclick = () => {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      input.value = token;
      api.setSecret(token);
      setVis(true);
      input.focus(); input.select();
      toast('New token generated — copy it into Cloudflare API_SECRET + GitHub SEVEND_API_SECRET, then Save & Connect');
    };
    if (copyBtn) copyBtn.onclick = async () => {
      if (!input.value) { toast('Nothing to copy yet'); return; }
      try { await navigator.clipboard.writeText(input.value); toast('Token copied'); }
      catch { input.focus(); input.select(); toast('Copy blocked — press Ctrl+C'); }
    };
    const open = () => {
      modal._prevFocus = document.activeElement;
      try { input.value = localStorage.getItem('7d.api.secret') || ''; } catch { input.value = ''; }
      setVis(false);
      syncClearBtn();
      modal.hidden = false;
      setTimeout(() => { input.focus(); input.select(); }, 30);
    };
    openTokenModal = open;
    const close = () => {
      if (modal.hidden) return;
      setVis(false);
      modal.hidden = true;
      if (modal._prevFocus && typeof modal._prevFocus.focus === 'function') {
        try { modal._prevFocus.focus(); } catch { /* ignore */ }
      }
      modal._prevFocus = null;
    };
    modal._closeModal = close;
    $('sb-mode').style.cursor = 'pointer';
    $('sb-mode').title = 'Click to configure server sync bearer token';
    $('sb-mode').onclick = open;
    modal.querySelector('.modal-close').onclick = close;
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('token-save').click(); });
    $('token-save').onclick = async () => {
      api.setSecret(input.value.trim() || null);
      const ok = await api.init();
      paintMode(); syncClearBtn(); close();
      if (shell.activeView === 'settings') shell.renderSettingsView();
      if (shell.activeView === 'game-plan' && gamePlan) gamePlan.refresh();
      if (sidePanels) sidePanels.renderAlerts();
      dxlink?.restart();
      toast(ok ? 'Connected to server sync' : 'Local mode — changes saved in browser only');
    };
    clearBtn.onclick = async () => {
      api.setSecret(null); input.value = '';
      await api.init(); paintMode(); syncClearBtn(); close();
      if (shell.activeView === 'settings') shell.renderSettingsView();
      if (shell.activeView === 'game-plan' && gamePlan) gamePlan.refresh();
      if (sidePanels) sidePanels.renderAlerts();
      dxlink?.restart();
      toast('Disconnected — localStorage fallback active');
    };
  }
  wireTokenModal();

  // ── health & canonical snapshot metadata ──
  async function refreshHealth() {
    try {
      const h = await api.health();
      snapshotStore.setMeta(h);
      shell.updateHealth(h);
    } catch {
      snapshotStore.setMeta(null);
      shell.updateHealth(null);
    }
  }
  await refreshHealth();
  setInterval(refreshHealth, 5 * 60 * 1000);

  await Promise.all([tabsStore.load(), wlStore.load(), scanStore.load(), plansStore.load()]);

  // ── chart (Workspace Pro host: D+W preset, Lock Layout, Swing HUD, Plan Overlays) ──
  c7 = new Layout7D($('chart'), api, tabsStore, {
    getPlans: () => plansStore.plans || [],
    getSnapshotMeta: () => snapshotStore.getMeta(),
  });
  const t0 = tabsStore.active();

  const tabs = new TabsUI(c7, api, onTabSwitch);
  c7.onSelect = (t) => { tabs.syncToggles(t); tabs.render(); onTabSwitch(); };
  c7.onSymbol = (sym) => tabs.setSymbol(sym);
  c7.onTimeframe = (tf) => tabs.setTimeframe(tf);
  tabs.render();
  $('tab-link').onclick = () => tabs.toggleLink();
  $('tab-duplicate').onclick = () => tabs.duplicate();
  tabs.syncToggles(t0);
  c7.onDrawingsChange = () => tabs.persistDrawings();

  const pickSymbol = (sym) => {
    shell.setView('workspace');
    setTimeout(() => c7.resize(), 20);
    tabs.setSymbol(sym);
  };

  // ── watchlist + right panel + peers ──
  let focusDock = null;
  let rightPanel = null;
  let peersUI = null;
  const wl = new WatchlistUI(pickSymbol, {
    getActiveSymbol: () => tabsStore.active()?.symbol || null,
    onChange: () => { focusDock?.render(); },
  });
  peersUI = new IndustryPeersUI({
    api,
    onPickSymbol: pickSymbol,
  });
  const industryScanner = new IndustryScannerUI({ api, onPickSymbol: pickSymbol });
  rightPanel = new RightPanelUI({
    onResize: () => setTimeout(() => c7.resize(), 30),
    onTabOpen: (tabId) => {
      if (tabId === 'peers') peersUI.updateSymbol(tabsStore.active()?.symbol);
      if (tabId === 'industries') industryScanner.refresh();
      if (tabId === 'screener' && scan) { scan.ensureLoaded(); scan.renderRightPanel(); }
      if (tabId === 'alerts') sidePanels?.renderAlerts();
      if (tabId === 'details') sidePanels?.renderDetails(false);
    },
  });
  rightPanel.init();
  focusDock = new FocusDockUI({
    api,
    onPick: pickSymbol,
    getQuotes: () => wl.quotes,
    getStats: () => wl.stats,
    getActiveSymbol: () => tabsStore.active()?.symbol || null,
    onResize: () => setTimeout(() => c7.resize(), 30),
  });
  wl.render();
  wl.refreshQuotes();
  setInterval(() => wl.refreshQuotes(), 60000);

  // ── DXLink live quotes (tastytrade, read-only; EOD fallback without token) ──
  const liveSymbols = () => {
    const syms = [tabsStore.active()?.symbol, 'SPY', 'QQQ', 'IWM', 'DIA'];
    for (const list of wlStore.lists || []) for (const item of list.items || []) syms.push(item.symbol);
    return syms.filter(Boolean);
  };
  const flash = (el, dir) => {
    if (!el || !dir) return;
    el.classList.remove('tick-up', 'tick-dn');
    void el.offsetWidth; // restart animation
    el.classList.add(dir > 0 ? 'tick-up' : 'tick-dn');
    setTimeout(() => el.classList.remove('tick-up', 'tick-dn'), 350);
  };
  dxlink = createDxlinkClient({ fetchQuoteToken: () => api.tastyQuoteToken() });
  dxlink.onState((state) => shell.setLiveState(state));
  const lastDayVolume = {}; // symbol -> cumulative dayVolume, for bar volume delta
  const lastLiveTickAt = {}; // symbol -> ms of last DXLink tick (chip freshness guard)
  dxlink.onTick((batch) => {
    for (const tick of batch) {
      if (typeof tick.price !== 'number') continue;
      // Live forming candle on every pane showing this symbol.
      let volDelta = null;
      if (typeof tick.volume === 'number') {
        const prevVol = lastDayVolume[tick.symbol];
        if (typeof prevVol === 'number' && tick.volume >= prevVol) volDelta = tick.volume - prevVol;
        lastDayVolume[tick.symbol] = tick.volume;
      }
      try { c7?.applyLiveTick(tick.symbol, tick.price, tick.at || Date.now(), volDelta); } catch { /* chart not ready */ }
      const prev = wl.quotes[tick.symbol]?.price;
      const dir = typeof prev === 'number' ? Math.sign(tick.price - prev) : 0;
      // Live day change % from the tick's `change` (vs prev close); EOD %
      // stays only until the first live tick for the symbol.
      const chgPct = liveChangePct(tick.price, tick.change);
      lastLiveTickAt[tick.symbol] = tick.at || Date.now();
      wl.quotes[tick.symbol] = { ...(wl.quotes[tick.symbol] || {}), price: tick.price, ...(chgPct != null ? { changePct: chgPct } : {}), source: 'DXLink', asOf: new Date(tick.at).toISOString() };
      document.querySelectorAll(`#wl-items .wl-row[data-symbol="${CSS.escape(tick.symbol)}"], .fd-row[data-symbol="${CSS.escape(tick.symbol)}"]`).forEach((row) => {
        row.querySelectorAll('[data-col="px"] .wl-px-top, [data-col="px"], .wl-px-top, .fd-px').forEach((cell) => {
          if (cell.children.length) return;
          cell.textContent = tick.price.toFixed(2);
          flash(cell, dir);
        });
        if (chgPct != null) {
          row.querySelectorAll('[data-col="chg"], .wl-chg-bot, .fd-chg[data-metric="chg"]').forEach((cell) => {
            cell.textContent = formatSignedPct(chgPct);
            cell.classList.toggle('up', chgPct >= 0);
            cell.classList.toggle('dn', chgPct < 0);
          });
        }
      });
      if (chgPct != null) {
        document.querySelectorAll(`.peer-row[data-peer-sym="${CSS.escape(tick.symbol)}"] .peer-chg[data-metric="chg"]`).forEach((cell) => {
          cell.textContent = formatSignedPct(chgPct);
          cell.classList.toggle('up', chgPct >= 0);
          cell.classList.toggle('dn', chgPct < 0);
        });
      }
      if (tick.symbol === tabsStore.active()?.symbol) {
        const chip = $('quote-chip');
        if (chip) {
          chip.textContent = '';
          const b = document.createElement('b'); b.textContent = tick.symbol;
          const s = document.createElement('span'); s.textContent = ` ${formatPrice(tick.price)}`;
          chip.append(b, s);
          if (chgPct != null) {
            const c = document.createElement('span');
            c.className = chgPct >= 0 ? 'up' : 'dn';
            c.textContent = ` ${formatSignedPct(chgPct)}`;
            chip.append(c);
          }
          chip.title = 'DXLink live';
          flash(s, dir);
        }
      }
    }
  });
  dxlink.subscribe(liveSymbols());
  setInterval(() => dxlink.subscribe(liveSymbols()), 30000);
  // Bar-close countdown next to the quote chip (1s pulse, ET session).
  const paintCountdown = () => {
    const el = $('bar-countdown');
    if (!el) return;
    const tf = c7?.activeTimeframe?.() || 'D';
    el.textContent = formatCountdown(tf, Date.now());
    el.title = tf === 'D'
      ? 'Time to session close 16:00 ET (daily bar)'
      : `Time to ${tf}m bar close (America/New_York session)`;
  };
  paintCountdown();
  setInterval(paintCountdown, 1000);
  wireWatchlistButtons(wl, {
    onToggle: () => rightPanel.toggleCollapse(),
    onClose: () => rightPanel.toggleCollapse(),
  });

  const focusDockBtn = $('btn-focus-dock');
  if (focusDockBtn) focusDockBtn.onclick = () => {
    if (c7.focusMode) c7.toggleFocusMode(false);
    focusDock.toggle();
  };

  // ── shared COT Detail Drawer (opened from Game Plan strip or Market Environment cards) ──
  const cotDrawer = new CotDrawer({
    onPickSymbol: pickSymbol,
    onOpenMarketEnv: () => shell.setView('market-env'),
  });

  // ── game plan (live breadth, proxy tape, movers, manual trade plans) ──
  gamePlan = new GamePlanUI({
    adapters,
    api,
    onPickSymbol: pickSymbol,
    onOpenTokenModal: () => openTokenModal(),
    onOpenAlerts: () => alerts?.open(),
    onOpenMarketEnv: () => shell.setView('market-env'),
    cotDrawer,
    onPlansChange: () => c7.refreshPlanOverlays(),
  });
  gamePlan.render();
  if (shell.activeView === 'game-plan') gamePlan.refresh();

  // ── industry & themes (Rotation Board, Full-Universe ETFs, Themes, Sectors, Industries) ──
  themes = new ThemesUI({
    api,
    adapters,
    wl,
    onPickSymbol: pickSymbol,
    onOpenInWorkspace: (title, rows, firstSymbol) => {
      focusDock.setScanResults(title, rows);
      pickSymbol(firstSymbol || rows[0]?.symbol);
    },
  });
  themes.render();
  if (shell.activeView === 'themes') themes.refresh();

  // ── calendar (live Earnings, Macro, Holidays — Reference Screen 5) ──
  calendar = new CalendarUI({
    api,
    onPickSymbol: pickSymbol,
  });
  calendar.render();
  if (shell.activeView === 'calendar') calendar.refresh();

  // ── market environment (live Regime, Breadth, Index Dist Days, Yields — Reference Screen 2) ──
  marketEnv = new MarketEnvUI({
    api,
    onPickSymbol: pickSymbol,
    cotDrawer,
    onOpenThemes: (mode) => {
      shell.setView('themes');
      themes.setMode(mode || 'rotation');
    },
  });
  marketEnv.render();
  if (shell.activeView === 'market-env') marketEnv.refresh();

  // ── screener pro ──
  scan = new ScanUI(pickSymbol, wl, {
    onOpenInWorkspace: (title, rows, firstSymbol) => {
      focusDock.setScanResults(title, rows);
      pickSymbol(firstSymbol || rows[0]?.symbol);
    },
  });
  scan.render();
  if (shell.activeView === 'screener') scan.ensureLoaded();
  $('btn-scan').onclick = () => {
    const showing = shell.activeView !== 'screener';
    showScanView(showing);
    if (!showing) setTimeout(() => c7.resize(), 30);
  };

  // ── search / command palette (Cmd+K / Ctrl+K) / pine ──
  const search = new SearchUI(pickSymbol, {
    onSelectView: (viewId) => shell.setView(viewId),
    onLoadScreen: (s) => { shell.setView('screener'); scan.loadSavedScreen(s); },
  });
  search.wire();
  const pine = new PineUI(c7, () => tabsStore.active(), () => tabsStore.save(),
    () => scan.lastResult,
    pickSymbol);
  pine.wire();
  const indicatorsUI = new IndicatorsUI({
    c7, tabs, getTab: () => tabsStore.active(), saveTab: () => tabsStore.save(),
  });
  indicatorsUI.wire();
  chartSettingsStore.init();
  new ChartSettingsUI({ button: $('btn-chart-settings') }).wire();
  chartSettingsStore.onChange((settings) => c7?.applyChartSettings(settings));

  // ── EOD alerts + right-rail Active Alerts & Symbol Details drawers ──
  alerts = new AlertsUI(() => tabsStore.active().symbol, () => c7.cursorPrice, {
    getDrawings: () => c7.panes?.[0]?.chart?.serializeDrawings?.() || null,
    onOpenTokenModal: () => openTokenModal(),
  });
  alerts.onPick = pickSymbol;
  alerts.onBadgeChange = (n) => {
    shell.syncAlertsBadge(n);
    rightPanel?.syncAlertsDot(n);
    sidePanels?.renderAlerts();
  };
  alerts.wire();
  const chartTools = new ChartToolsUI({
    api, c7, alerts,
    getTab: () => tabsStore.active(),
    reloadChart: async () => { await c7.loadTab(tabsStore.active()); },
  });
  chartTools.wire();

  sidePanels = new SymbolSidePanelsUI({
    api,
    adapters,
    alerts,
    onOpenTokenModal: () => openTokenModal(),
  });

  // ── timeframe + indicator toggles ──
  document.querySelectorAll('#tf-bar button').forEach((b) => {
    b.onclick = () => { shell.setView('workspace'); c7.resize(); tabs.setTimeframe(b.dataset.tf); };
  });
  document.querySelectorAll('#ind-toggles button').forEach((b) => {
    b.onclick = () => tabs.setIndicatorToggle(b.dataset.ind, !tabsStore.active().indicators?.[b.dataset.ind]);
  });

  // ── tab add ──
  $('tab-add').onclick = () => tabs.add();

  // ── quote chip + side panel sync (canonical EOD Snapshot parity with Screener) ──
  async function refreshQuote() {
    const t = tabsStore.active();
    // Fresh DXLink tick owns the chip; the EOD snapshot must not repaint it.
    if (t && Date.now() - (lastLiveTickAt[t.symbol] || 0) < 30000) return;
    try {
      const batch = await snapshotStore.fetchQuotes(api, [t.symbol]);
      const q = batch?.[t.symbol] || null;
      if (q && typeof q.price === 'number') {
        const chg = typeof q.changePct === 'number' ? q.changePct : null;
        $('quote-chip').innerHTML = `<b>${t.symbol}</b> <span>${formatPrice(q.price)}</span> ${chg != null ? `<span class="${chg >= 0 ? 'up' : 'dn'}">${formatSignedPct(chg)}</span>` : ''}`;
        $('quote-chip').title = `${q.source}${q.asOf ? ' · ' + String(q.asOf).slice(0, 10) : ''}`;
      } else {
        $('quote-chip').textContent = '';
      }
    } catch { $('quote-chip').textContent = ''; }
  }
  async function onTabSwitch() {
    const sym = tabsStore.active()?.symbol;
    wl.setActiveSymbolHighlight();
    focusDock.render();
    sidePanels.updateSymbol(sym);
    peersUI.updateSymbol(sym);
    await refreshQuote();
    chartTools?.refreshOverlays();
  }

  // ── theme switcher & live chart/density sync ──
  const themeSwitcher = new ThemeSwitcherPopover({
    button: $('btn-theme'),
    onDensityChange: (density) => { if (scan && scan.density !== density) scan.setDensity(density); },
  });
  themeSwitcher.wire();
  themeStore.onChange((resolved, velaTheme) => {
    c7?.setTheme(velaTheme);
    if (scan && scan.density !== resolved.density) scan.setDensity(resolved.density);
    if (shell.activeView === 'settings') shell.renderSettingsView();
  });

  const toggleCleanChart = (force) => {
    const next = typeof force === 'boolean' ? force : !document.body.classList.contains('clean-chart');
    document.body.classList.toggle('clean-chart', next);
    if (next) {
      const bd = $('wl-backdrop');
      if (bd) bd.hidden = true;
    }
    rightPanel?.applyState();
    setTimeout(() => c7?.resize(), 30);
    toast(next ? 'Clean chart — press F or Esc to exit' : 'Panels restored');
  };

  // ── shortcuts (Up/Down steps through active Scan list if side dock is on Scan Results, else watchlist) ──
  const stepNav = (delta) => {
    const scanSyms = focusDock.getActiveSymbols();
    if (scanSyms && scanSyms.length) {
      const cur = tabsStore.active()?.symbol;
      const idx = scanSyms.indexOf(cur);
      const nextIdx = idx < 0 ? (delta >= 0 ? 0 : scanSyms.length - 1) : (idx + delta + scanSyms.length) % scanSyms.length;
      const next = scanSyms[nextIdx];
      pickSymbol(next);
      return next;
    }
    return wl.stepSymbol(delta);
  };
  const scanNav = {
    step: (d) => scan?.stepActiveRow?.(d),
    openActive: () => scan?.openActiveRow?.(),
  };
  wireShortcuts({
    shell, search, pine, alerts, chart: c7, tabs,
    wl: { stepSymbol: stepNav },
    themeSwitcher,
    toggleCleanChart,
    scanNav,
    activeTabId: () => tabsStore.activeId,
  });

  // ── responsive rail drawer (<=768px) & topbar overflow menu (<=1024px) ──
  const railToggle = $('btn-rail-toggle');
  const railBackdrop = $('rail-backdrop');
  const setRailOpen = (open) => {
    document.body.classList.toggle('rail-open', open);
    if (railBackdrop) railBackdrop.hidden = !open;
    railToggle?.setAttribute('aria-expanded', String(open));
  };
  railToggle?.addEventListener('click', () => setRailOpen(!document.body.classList.contains('rail-open')));
  railBackdrop?.addEventListener('click', () => setRailOpen(false));
  $('nav-rail')?.addEventListener('click', (e) => {
    if (e.target.closest?.('[data-view], #rail-alerts, #rail-freshness')) setRailOpen(false);
  });

  const ovBtn = $('tb-overflow-btn');
  const ovMenu = $('tb-overflow-menu');
  const setOvOpen = (open) => {
    if (!ovMenu) return;
    ovMenu.hidden = !open;
    ovBtn?.setAttribute('aria-expanded', String(open));
    if (open) {
      ovMenu.querySelectorAll('[data-ov-ind]').forEach((b) => {
        const src = document.querySelector(`#ind-toggles [data-ind="${b.dataset.ovInd}"]`);
        b.classList.toggle('active', !!src?.classList.contains('active'));
      });
    }
  };
  ovBtn?.addEventListener('click', (e) => { e.stopPropagation(); setOvOpen(!!ovMenu?.hidden); });
  ovMenu?.addEventListener('click', (e) => {
    const ind = e.target.closest?.('[data-ov-ind]');
    if (ind) {
      document.querySelector(`#ind-toggles [data-ind="${ind.dataset.ovInd}"]`)?.click();
      ind.classList.toggle('active');
      return;
    }
    const trig = e.target.closest?.('[data-ov-trigger]');
    if (trig) {
      setOvOpen(false);
      document.getElementById(trig.dataset.ovTrigger)?.click();
    }
  });
  document.addEventListener('click', (e) => {
    if (ovMenu && !ovMenu.hidden && !ovMenu.contains(e.target) && e.target !== ovBtn && !ovBtn?.contains(e.target)) {
      setOvOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (ovMenu && !ovMenu.hidden) { setOvOpen(false); e.stopPropagation(); }
    else if (document.body.classList.contains('rail-open')) { setRailOpen(false); e.stopPropagation(); }
  }, true);

  // ── resize / unload ──
  window.addEventListener('resize', () => {
    if (window.innerWidth > 768 && document.body.classList.contains('rail-open')) setRailOpen(false);
    if (window.innerWidth > 1024 && ovMenu && !ovMenu.hidden) setOvOpen(false);
    if (shell.activeView === 'workspace') {
      rightPanel?.applyDetailsHeight(rightPanel.detailsH);
      c7.resize();
    }
  });
  window.addEventListener('beforeunload', () => tabs.persistDrawings());

  // ── clock (US Eastern + Israel) ──
  const tick = () => {
    const now = new Date();
    const et = now.toLocaleTimeString('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const il = now.toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    $('sb-clock').textContent = `${et} ET · ${il} IL`;
  };
  tick();
  setInterval(tick, 1000);

  if (shell.activeView === 'settings') shell.renderSettingsView();
  window.__7d = {
    shell, gamePlan, themes, calendar, marketEnv, adapters, alerts, c7, tabs, wl, focusDock, sidePanels, rightPanel, peersUI, scan, search, pine, api,
    stores: { tabsStore, wlStore, scanStore, plansStore },
  };

  // Load initial chart bars, side panels, and top quote without blocking UI responsiveness
  wl.setActiveSymbolHighlight();
  focusDock.render();
  sidePanels.updateSymbol(t0.symbol);
  peersUI.updateSymbol(t0.symbol);
  refreshQuote();
  setInterval(refreshQuote, 60000);
  await c7.loadTab(t0);
  chartTools.refreshOverlays();
  if (shell.activeView === 'workspace') setTimeout(() => c7.resize(), 40);

  console.info('[7d] ready. server=%s', serverOk);
}

document.addEventListener('DOMContentLoaded', boot);
