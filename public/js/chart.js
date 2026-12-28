// chart.js — Vela wrapper & multi-pane Workspace Pro host.
// All Vela calls are verified against the real compiled classes in node_modules/@luxalgo/vela/dist/:
//   Vela: constructor, setMarket, setTheme, on, resize, destroy, registerEngine,
//         addIndicator, addNativeIndicator, availableNativeIndicators,
//         renderer.set('priceStyle', ...), drawings.{setTool,getTool,setSnapMode,getSnapMode,
//         setMode,toJSON,fromJSON,select,undo,redo,showToolbar}, drawingTypes().
//   Pine hline(): native primitive (verified NATIVE_CAPABILITIES.hline === 'native') used for
//         manual trade plan Entry/Stop/Target lines with right-axis price labels.
import { Vela, drawingTypes } from '@luxalgo/vela';
import { PineEngine } from '@luxalgo/vela-pinets';
import { iconSvg } from './icons.js';
import { computeSwingHudMetrics, buildPlanOverlayPine, normalizeHudSettings, DEFAULT_HUD_SETTINGS, HUD_ROW_KEYS } from './swing-hud.js';
import { visibleRangeForBars, shiftRangeByBar, barIntervalMs, isScrolledAway, rangeMatches, classifyViewportChange, shouldKeepEnforcing } from './chart-view.js';
import { formatPrice, formatCompact, formatSnapshotDate, getUsMarketSession } from './metrics.js';
import { themeStore, buildVelaTheme } from './theme-store.js';
import { INDICATOR_BY_ID } from './indicators.js';
import { chartSettingsStore, buildChartConfig } from './chart-settings.js';
import { saveDrawingsForSymbol, loadDrawingsForSymbol, extHoursOn } from './chart-tools.js';
import { applyTickToBars } from './live-candle.js';

export const SEVEN_D_THEME = buildVelaTheme({ themeId: 'midnight' });

export const PRICE_STYLES = [
  ['candles', 'Candles'],
  ['bars', 'Bars'],
  ['heikinashi', 'Heikin Ashi'],
  ['line', 'Line'],
  ['area', 'Area'],
];

const TOOL_TYPES = new Set(drawingTypes().map((d) => d.type));
export function drawingToolExists(t) { return TOOL_TYPES.has(t); }

// Built-in indicators render from the Pine catalog (indicators.js);
// native Vela indicators are used only as a fast path for MA/EMA toggles.
const pineSourceFor = (key) => INDICATOR_BY_ID[key]?.source || null;

export class Chart7D {
  constructor(el) {
    this.el = el;
    this.chart = null;
    this.indHandles = {};   // key -> IndicatorHandle
    this.indKind = {};      // key -> 'native' | 'pine'
    this.planHandle = null; // separate Pine hline handle for manual trade plans
    this.nativeMap = {};    // key -> native type string (resolved at runtime)
    this.pineReady = false;
    this.statusEl = document.getElementById('chart-status');
    this.onDrawingsChange = null;
    this.cursorPrice = null; this.cursorTime = null; this.bars = []; this.symbol = null; this.timeframe = 'D';
    this.userAway = false; this.viewToken = 0; this.defaultRange = null; this.applyingView = false;
    this.priceStyle = 'candles';
  }

  status(msg, isErr = false) {
    if (!this.statusEl) return;
    this.statusEl.textContent = msg || '';
    this.statusEl.classList.toggle('err', isErr);
  }

  async create(symbol, timeframe, bars, { priceStyle = 'candles' } = {}) {
    this.symbol = symbol; this.timeframe = timeframe; this.bars = bars || []; this.userAway = false;
    if (this.chart) this.chart.destroy();
    this.indHandles = {};
    this.planHandle = null;
    this.priceStyle = priceStyle || 'candles';
    // visibleRange frames the FIRST paint inside loadMarket (after setBars'
    // fitContent 200-bar default); without it our post-create setVisibleRange
    // races that async load and the 200-bar fit wins live.
    const initialRange = visibleRangeForBars(bars, timeframe);
    this.defaultRange = initialRange;
    this.chart = new Vela(this.el, {
      symbol, timeframe, data: bars, live: false, theme: themeStore.getVelaTheme(),
      ...(initialRange ? { visibleRange: initialRange } : {}),
    });
    try { this.chart.registerEngine('pine', new PineEngine()); this.pineReady = true; }
    catch (e) { console.warn('pine engine failed', e); }
    this.setPriceStyle(this.priceStyle);
    this.applyChartSettings();
    await this.resolveNatives();
    try {
      this.chart.on('drawing:added', () => this.onDrawingsChange && this.onDrawingsChange());
      this.chart.on('drawing:removed', () => this.onDrawingsChange && this.onDrawingsChange());
      this.chart.on('drawing:changed', () => this.onDrawingsChange && this.onDrawingsChange());
    } catch { /* persistence also runs on tab switch */ }
    try {
      const rc = this.chart.renderer || this.chart.rendererControl || this.chart;
      if (typeof rc.onCrosshairMove === 'function') {
        rc.onCrosshairMove((e) => {
          if (e && e.price != null && e.paneKind !== 'study') { this.cursorPrice = e.price; this.cursorTime = e.time ?? null; }
        });
      }
    } catch { /* Alt+A falls back to manual entry */ }
    this.chart.resize();
    try {
      const r = this.chart.renderer;
      if (r && typeof r.onViewportChange === 'function') {
        r.onViewportChange((vr) => {
          try {
            const range = vr || (typeof r.getVisibleRange === 'function' ? r.getVisibleRange() : null);
            const last = this.bars[this.bars.length - 1];
            const kind = classifyViewportChange({
              programmatic: this.applyingView, actual: range,
              wanted: this.defaultRange, intervalMs: barIntervalMs(this.bars, this.timeframe),
            });
            if (kind === 'user') this.userAway = true;
            else if (kind === 'matches-default') this.userAway = false;
            else if (kind === 'unknown' && range && last) this.userAway = isScrolledAway(range, last.time);
          } catch { /* keep last state */ }
        });
      }
    } catch { /* follow-last simply stays on */ }
    this.applyDefaultView();
  }

  // Professional default framing on load / symbol / timeframe change only.
  // Vela renderer.setVisibleRange({from,to} epoch-ms) verified in compiled
  // chunk (same renderer surface as updateBar/applyConfig); guarded so a
  // Vela change degrades to its own default zoom, never a crash. Retried a
  // few frames because pane width can be 0 on first mount.
  applyDefaultView() {
    const token = ++this.viewToken;
    const range = visibleRangeForBars(this.bars, this.timeframe);
    if (!range) return false;
    this.defaultRange = range;
    this.userAway = false;
    const interval = barIntervalMs(this.bars, this.timeframe);
    let stableMatches = 0;
    const attempt = (left) => {
      if (token !== this.viewToken || !this.chart || this.userAway) return;
      try {
        const r = this.chart.renderer;
        if (r && typeof r.setVisibleRange === 'function') {
          this.applyingView = true;
          try { r.setVisibleRange({ ...range }); } finally { this.applyingView = false; }
          const actual = typeof r.getVisibleRange === 'function' ? r.getVisibleRange() : null;
          // Do NOT stop at the first match: Vela's async loadMarket
          // fitContent (200 bars, no viewport event) and layout resizes
          // (barSpacing kept, visible count drifts) land after it.
          stableMatches = actual && rangeMatches(actual, range, interval) ? stableMatches + 1 : 0;
          if (shouldKeepEnforcing({ attemptsLeft: left, stableMatches, userAway: this.userAway })) {
            setTimeout(() => attempt(left - 1), 150);
          }
          return;
        }
      } catch (e) { console.warn('default view failed', e); return; }
      if (left > 0) setTimeout(() => attempt(left - 1), 60);
    };
    attempt(20);
    return true;
  }
  resetView() { return this.applyDefaultView(); }

  setTheme(velaTheme) {
    try {
      if (this.chart && typeof this.chart.setTheme === 'function') {
        this.chart.setTheme(velaTheme || themeStore.getVelaTheme());
      }
    } catch (e) { console.warn('setTheme failed', e); }
  }

  applyChartSettings(settings = chartSettingsStore.get()) {
    try { this.chart?.renderer?.applyConfig(buildChartConfig(settings)); }
    catch (e) { console.warn('applyChartSettings failed', e); }
  }

  setPriceStyle(style) {
    this.priceStyle = style || 'candles';
    try {
      const rc = this.chart?.renderer;
      if (rc && typeof rc.set === 'function') rc.set('priceStyle', this.priceStyle);
    } catch (e) { console.warn('setPriceStyle failed', e); }
  }

  applyPlanOverlay(symbol, plans) {
    if (this.planHandle) {
      try { this.planHandle.remove(); } catch { /* gone */ }
      this.planHandle = null;
    }
    if (!this.chart || !this.pineReady) return false;
    const pine = buildPlanOverlayPine(symbol, plans);
    if (!pine) return false;
    try {
      this.planHandle = this.chart.addIndicator(pine);
      return true;
    } catch (e) {
      console.warn('plan overlay failed', e);
      return false;
    }
  }

  // Map our toggle keys to real native indicator types, verified at runtime.
  async resolveNatives() {
    this.nativeMap = {};
    try {
      const list = await this.chart.availableNativeIndicators();
      const find = (...needles) => list.find((i) => needles.some((n) => (i.type + ' ' + i.title).toLowerCase().includes(n)));
      const ma = find('sma', 'moving average', ' simple');
      const ema = find('ema', 'exponential');
      if (ma) { this.nativeMap.ma20 = ma.type; this.nativeMap.ma50 = ma.type; }
      if (ema) this.nativeMap.ema20 = ema.type;
    } catch (e) { console.warn('native indicator probe failed', e); }
  }

  async setMarket(symbol, timeframe, bars) {
    this.symbol = symbol; this.timeframe = timeframe; this.bars = bars || []; this.userAway = false;
    const range = visibleRangeForBars(bars, timeframe);
    this.defaultRange = range;
    await this.chart.setMarket({ symbol, timeframe, data: bars, ...(range ? { visibleRange: range } : {}) });
    await this.resolveNatives();
    const keys = Object.keys(this.indHandles);
    this.indHandles = {};
    for (const k of keys) await this.setIndicator(k, true);
    this.chart.resize();
    this.applyDefaultView();
  }

  async setIndicator(key, on) {
    const cur = this.indHandles[key];
    if (!on) {
      if (cur) { try { cur.remove(); } catch { /* gone */ } delete this.indHandles[key]; }
      return;
    }
    if (cur) return;
    const nativeType = this.nativeMap[key];
    try {
      if (nativeType) {
        const inputs = key === 'ma50' ? { length: 50 } : { length: 20 };
        const h = this.chart.addNativeIndicator(nativeType, { inputs });
        this.indHandles[key] = h; this.indKind[key] = 'native';
      } else if (this.pineReady && pineSourceFor(key)) {
        const h = this.chart.addIndicator(pineSourceFor(key));
        this.indHandles[key] = h; this.indKind[key] = 'pine';
      } else {
        return false;
      }
      return true;
    } catch (e) {
      if (nativeType && this.pineReady && pineSourceFor(key)) {
        try {
          const h = this.chart.addIndicator(pineSourceFor(key));
          this.indHandles[key] = h; this.indKind[key] = 'pine'; return true;
        } catch (e2) { console.warn('pine fallback failed', e2); }
      }
      return false;
    }
  }

  clearIndicators() {
    for (const k of Object.keys(this.indHandles)) { try { this.indHandles[k].remove(); } catch { /* */ } }
    this.indHandles = {};
  }

  pineHandles() { return Object.entries(this.indHandles).filter(([, h]) => h.source).map(([k, h]) => ({ key: k, handle: h })); }

  runPine(source) {
    if (!this.pineReady) throw new Error('Pine engine unavailable');
    return this.chart.addIndicator(source);
  }
  clearPine() {
    for (const [k, h] of Object.entries(this.indHandles)) {
      if (h.source) { try { h.remove(); } catch { /* */ } delete this.indHandles[k]; }
    }
  }
  trackPine(key, handle) { this.indHandles[key] = handle; this.indKind[key] = 'pine'; }
  removePineBySource(source) {
    let removed = 0;
    for (const [k, h] of Object.entries(this.indHandles)) {
      if (h.source === source) {
        try { h.remove(); } catch { /* gone */ }
        delete this.indHandles[k]; removed++;
      }
    }
    return removed;
  }

  // ── drawings ──
  armTool(tool) {
    const d = this.chart?.drawings;
    if (!d) return;
    if (tool === 'select') { d.setTool(null); d.setMode(null); }
    else if (tool === 'cross') { d.setTool('crossline'); }
    else d.setTool(drawingToolExists(tool) ? tool : null);
  }
  activeTool() { try { return this.chart.drawings.getTool(); } catch { return null; } }
  toggleMagnet() {
    const d = this.chart.drawings;
    const cur = d.getSnapMode();
    d.setSnapMode(cur === 'off' ? 'weak' : 'off');
    return d.getSnapMode() !== 'off';
  }
  toggleEraser() {
    const d = this.chart.drawings;
    const cur = d.getMode();
    d.setMode(cur === 'eraser' ? null : 'eraser');
    return d.getMode() === 'eraser';
  }
  deselect() { try { this.chart.drawings.select(null); } catch { /* */ } }
  undo() { try { this.chart.drawings.undo(); } catch { /* */ } }
  serializeDrawings() { try { return this.chart.drawings.toJSON(); } catch { return null; } }
  restoreDrawings(json) {
    if (!this.chart) return;
    try { this.chart.drawings.fromJSON(json || { version: 1, drawings: [] }); }
    catch (e) { console.warn('restore drawings failed', e); }
  }

  // Live forming candle from a real DXLink trade tick. Vela's public class
  // has no bar-update method (verified on compiled prototype 2026-12-28:
  // onBar/applyBar/updateBar are undefined on Vela); the renderer reachable
  // via chart.renderer (same surface as renderer.applyConfig/set already in
  // use) exposes updateBar(bar) — compiled chunk: same time replaces last
  // bar, later time appends, earlier ignored, with live-bar glide. Guarded
  // by typeof so a Vela change degrades to static bars, never a crash.
  // Note: renderer-only update does not re-run Pine/native indicators on
  // the forming bar; they refresh on next data load / bar rollover reload.
  applyLiveTick(timeframe, price, atMs, volumeDelta = null) {
    if (!this.chart || !this.bars?.length) return null;
    const st = this.chart.replay?.state;
    if (st && (st.active || st.playing || st.currentTime)) return null; // replay owns the chart
    const res = applyTickToBars(this.bars, timeframe, price, atMs, volumeDelta);
    if (!res) return null;
    try {
      const r = this.chart.renderer;
      if (r && typeof r.updateBar === 'function') r.updateBar({ ...res.bar });
      // Follow the live edge on rollover unless the user scrolled away;
      // shift preserves their exact zoom span.
      if (res.rolled && !this.userAway && r
        && typeof r.getVisibleRange === 'function' && typeof r.setVisibleRange === 'function') {
        const shifted = shiftRangeByBar(r.getVisibleRange(), barIntervalMs(this.bars, timeframe));
        if (shifted) {
          this.applyingView = true;
          try { r.setVisibleRange(shifted); } finally { this.applyingView = false; }
          if (this.defaultRange) this.defaultRange = shiftRangeByBar(this.defaultRange, barIntervalMs(this.bars, timeframe));
        }
      }
    } catch (e) { console.warn('live candle update failed', e); }
    return res;
  }

  resize() {
    try { this.chart.resize(); } catch { /* */ }
    // Vela resize keeps barSpacing, so a width change drifts the visible
    // bar count away from the default framing. Re-frame unless user zoomed.
    if (this.defaultRange && !this.userAway && this.chart) {
      try {
        const r = this.chart.renderer;
        const actual = r && typeof r.getVisibleRange === 'function' ? r.getVisibleRange() : null;
        if (actual && !rangeMatches(actual, this.defaultRange, barIntervalMs(this.bars, this.timeframe))) {
          this.applyingView = true;
          try { r.setVisibleRange({ ...this.defaultRange }); } finally { this.applyingView = false; }
        }
      } catch { /* keep current view */ }
    }
  }
  destroy() {
    if (this.planHandle) { try { this.planHandle.remove(); } catch { /* */ } this.planHandle = null; }
    try { this.chart.destroy(); } catch { /* */ }
    this.chart = null;
  }
  on(...a) { return this.chart.on(...a); }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function tfLabel(tf) {
  return tf === '60' ? '1h' : (isNaN(+tf) ? tf : tf + 'm');
}

// ── Swing HUD: one compact draggable panel, top-left by default ──
const HUD_LS_KEY = '7d.swingHud.v1';
let hudSettingsCache = null;
function loadHudSettings() {
  if (hudSettingsCache) return hudSettingsCache;
  try { hudSettingsCache = normalizeHudSettings(JSON.parse(localStorage.getItem(HUD_LS_KEY) || 'null')); }
  catch { hudSettingsCache = normalizeHudSettings(null); }
  return hudSettingsCache;
}
function saveHudSettings(next) {
  hudSettingsCache = normalizeHudSettings(next);
  try { localStorage.setItem(HUD_LS_KEY, JSON.stringify(hudSettingsCache)); } catch { /* private mode */ }
  return hudSettingsCache;
}
const HUD_ROW_LABELS = { adr: 'ADR%', lod: 'LoD dist.', dvol: '$ Vol avg / Cur', atrMult: 'ATR mult', pctMa: '% from MA', atrPct: 'ATR%', plans: 'Plan tags', source: 'Source line' };

function renderHudBlock(hud, activePlans, settings, ui = {}) {
  const rows = settings.rows;
  const per = hud.periods || { ema: 20, atr: 14, adr: 20, vol: 50 };
  const mRow = (label, m) => {
    const isPend = m.status === 'pending';
    const cls = isPend ? 'hud-pending' : (m.value != null && (label.includes('from') || label.includes('mult')) ? (m.value >= 0 ? 'up' : 'dn') : '');
    const tip = isPend ? m.reason : `${m.source || 'Data'}${m.asOf ? ' · ' + formatSnapshotDate(m.asOf) : ''}`;
    return `<div class="hud-row" title="${esc(tip)}"><span class="hud-k">${esc(label)}</span><span class="hud-v num ${cls}">${esc(m.formatted)}</span></div>`;
  };
  const dvolCur = hud.currentDollarVolume;
  const dvol50 = hud.avgDollarVolume50;
  const srcBadge = hud.asOf ? `${hud.source} · ${formatSnapshotDate(hud.asOf)}` : `${hud.source}`;
  const planBadges = (activePlans || []).slice(0, 2).map((pl) => {
    const dir = pl.direction === 'short' ? 'SHORT' : 'LONG';
    const t1 = Array.isArray(pl.targets) && pl.targets.length ? ` · T1 ${formatPrice(Number(pl.targets[0]))}` : '';
    return `<div class="hud-plan-tag num"><span class="dir-${pl.direction}">${dir}</span> Trig ${formatPrice(Number(pl.entry))} · Stop ${formatPrice(Number(pl.stop))}${esc(t1)}</div>`;
  }).join('');

  const body = settings.collapsed ? '' : `
    <div class="hud-body">
      ${rows.adr ? mRow(`ADR% (${per.adr}d)`, hud.adrPct20) : ''}
      ${rows.lod ? mRow('LoD dist.', hud.lodDistPct) : ''}
      ${rows.dvol ? `<div class="hud-row" title="${esc(dvol50.status === 'pending' ? dvol50.reason : `${per.vol}d Avg: ${dvol50.formatted} · Cur: ${dvolCur.formatted} (${dvol50.source})`)}"><span class="hud-k">$ Vol ${per.vol}d / Cur</span><span class="hud-v num ${dvol50.status === 'pending' ? 'hud-pending' : ''}">${esc(dvol50.formatted)} / ${esc(dvolCur.formatted)}</span></div>` : ''}
      ${rows.atrMult ? mRow(`ATR mult (${hud.maLabel})`, hud.atrMultipleFromMa) : ''}
      ${rows.pctMa ? mRow(`% from ${hud.maLabel}`, hud.pctFromMa) : ''}
      ${rows.atrPct ? mRow(`ATR% (${per.atr})`, hud.atrPct14) : ''}
      ${rows.plans ? planBadges : ''}
      ${rows.source ? `<div class="hud-src num">${esc(srcBadge)}</div>` : ''}
    </div>`;

  const settingsPop = ui.settingsOpen ? `
    <div class="hud-settings" data-hud-settings>
      <label>EMA <input type="number" min="2" max="200" step="1" value="${settings.emaPeriod}" data-hud-num="emaPeriod"></label>
      <label>ATR <input type="number" min="2" max="200" step="1" value="${settings.atrPeriod}" data-hud-num="atrPeriod"></label>
      <label>ADR <input type="number" min="2" max="200" step="1" value="${settings.adrPeriod}" data-hud-num="adrPeriod"></label>
      <label>$Vol <input type="number" min="2" max="200" step="1" value="${settings.volPeriod}" data-hud-num="volPeriod"></label>
      <div class="hud-set-rows">${HUD_ROW_KEYS.map((k) => `<label class="hud-check"><input type="checkbox" data-hud-row="${k}" ${rows[k] ? 'checked' : ''}> ${HUD_ROW_LABELS[k]}</label>`).join('')}</div>
      <button type="button" class="hud-reset" data-hud-reset>Reset position &amp; values</button>
    </div>` : '';

  const posStyle = settings.pos ? `left:${Math.max(56, settings.pos.x)}px;top:${settings.pos.y}px` : '';
  return `
  <div class="swing-hud${settings.collapsed ? ' collapsed' : ''}" style="${posStyle}" data-hud-panel>
    <div class="hud-head" data-hud-drag title="Drag to move">
      <span class="hud-grip" aria-hidden="true">::</span><span class="hud-title">Swing</span>
      <button type="button" class="hud-btn" data-hud-gear title="HUD settings" aria-label="HUD settings">${iconSvg('settings', { size: 12 })}</button>
      <button type="button" class="hud-btn" data-hud-collapse title="${settings.collapsed ? 'Show HUD' : 'Hide HUD rows'}" aria-label="Toggle HUD">${iconSvg(settings.collapsed ? 'chevronRight' : 'chevronDown', { size: 12 })}</button>
    </div>
    ${body}${settingsPop}
  </div>`;
}

// Multi-pane Workspace Pro host. Existing tools always address the selected Chart7D.
// Full pane documents stay in the local tab mirror; server tab schema stays v1 compatible.
export class Layout7D {
  constructor(el, api, store, opts = {}) {
    this.el = el; this.api = api; this.store = store;
    this.getPlans = opts.getPlans || (() => []);
    this.getSnapshotMeta = opts.getSnapshotMeta || (() => null);
    this.onLockChange = opts.onLockChange || (() => {});
    this.onFocusChange = opts.onFocusChange || (() => {});
    this.panes = []; this.tab = null; this.generation = 0;
    try {
      const savedClean = localStorage.getItem('7d.ws.cleanChart.v1');
      this.focusMode = savedClean === null ? true : savedClean === '1';
    } catch { this.focusMode = true; }
    document.body.classList.toggle('focus-mode', this.focusMode);
    this.onDrawingsChange = null; this.onSelect = null;

    const style = document.createElement('style');
    style.textContent = `
      #chart {display:grid;gap:2px;direction:ltr;overflow:hidden;padding:2px;background:var(--bg)}
      #chart[data-layout="1"] {grid-template-columns:1fr;grid-template-rows:1fr}
      #chart[data-layout="2h"] {grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:1fr}
      #chart[data-layout="2v"] {grid-template-columns:1fr;grid-template-rows:repeat(2,minmax(0,1fr))}
      #chart[data-layout="4"] {grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr))}
      .chart-cell {display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid var(--border);overflow:hidden;background:var(--bg);position:relative}
      .chart-cell.selected {border-color:var(--accent-dim)}
      #chart[data-layout]:not([data-layout="1"]) .chart-cell:not(.selected) .vela-dtb {display:none !important}
      body.layout-locked .vela-dtb {pointer-events:none;opacity:.35}
      .cell-head {display:flex;align-items:center;gap:5px;padding:0 6px;background:var(--panel);border-bottom:1px solid var(--border);direction:ltr;height:32px;min-height:32px;flex-wrap:nowrap;overflow:hidden}
      .cell-head button,.cell-head input,.cell-head select,#chart-layout,.pane-link,.ws-preset-btn {font:inherit;font-size:12px;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:var(--radius,4px);padding:2px 6px;height:24px;flex-shrink:0;transition:background 100ms ease,color 100ms ease}
      .cell-head input {width:68px;min-width:52px;font-weight:600;letter-spacing:0.2px}
      .cell-head button {cursor:pointer;white-space:nowrap;color:var(--muted)}
      .cell-head button[aria-pressed="true"] {color:var(--accent);border-color:var(--accent)}
      .cell-ohlc {font-size:11px;font-family:var(--mono);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto;font-variant-numeric:tabular-nums}
      .cell-ohlc .up {color:var(--up);font-weight:500}
      .cell-ohlc .dn {color:var(--down);font-weight:500}
      .cell-session-tag {font-size:11px;color:var(--subtle);border:none;padding:0 4px;white-space:nowrap;flex-shrink:0}
      .cell-count {font-size:11px;font-family:var(--mono);color:var(--subtle);margin-left:auto;white-space:nowrap;flex-shrink:0;font-variant-numeric:tabular-nums}
      @media(max-width:1360px){.cell-session-tag{display:none}.cell-head button{padding:2px 5px;font-size:11px}}
      #chart[data-layout="2h"] .cell-ohlc,#chart[data-layout="4"] .cell-ohlc {display:none}
      #chart[data-layout="2h"] .hud-row,#chart[data-layout="4"] .hud-row {font-size:11px;gap:8px}
      .cell-canvas {flex:1;min-height:0;position:relative;overflow:hidden;background:var(--bg)}
      .chart-watermark {position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;pointer-events:none;user-select:none;z-index:4;font-family:inherit;font-weight:600;letter-spacing:0.06em;color:var(--watermark);line-height:1;text-align:center}
      .chart-watermark span {font-size:clamp(42px,6.5vw,84px)}
      .chart-watermark small {font-size:clamp(12px,1.5vw,15px);font-weight:500;letter-spacing:0.16em;color:var(--watermark)}
      #chart[data-layout="2h"] .chart-watermark span,#chart[data-layout="2v"] .chart-watermark span {font-size:clamp(30px,4.2vw,58px)}
      #chart[data-layout="4"] .chart-watermark span {font-size:clamp(24px,3vw,44px)}
      #chart[data-layout="4"] .chart-watermark small {font-size:11px}
      .cell-empty-overlay {position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:24px;text-align:center;background:var(--overlay-bg);z-index:8;pointer-events:none}
      .cell-empty-overlay b {color:var(--text);font-size:13px;font-weight:600}
      .cell-empty-overlay span {color:var(--muted);font-size:12px;max-width:440px;line-height:1.45}
      .swing-hud-layer {position:absolute;inset:0;pointer-events:none;z-index:6}
      .swing-hud {position:absolute;left:56px;top:8px;min-width:190px;max-width:250px;display:flex;flex-direction:column;gap:2px;padding:5px 8px 6px;background:var(--hud-scrim,rgba(0,0,0,0.72));backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border:1px solid var(--border);border-radius:var(--radius,4px);font-family:var(--mono);font-variant-numeric:tabular-nums;pointer-events:auto;user-select:none}
      .swing-hud.collapsed {min-width:0}
      .hud-head {display:flex;align-items:center;gap:4px;cursor:move;touch-action:none}
      .hud-grip {color:var(--subtle);font-size:11px;line-height:1}
      .hud-title {font-size:11px;font-weight:600;color:var(--muted);letter-spacing:.04em;margin-right:auto}
      .hud-btn {font:inherit;font-size:11px;line-height:1;color:var(--muted);background:transparent;border:none;padding:2px 3px;cursor:pointer;border-radius:3px}
      .hud-btn:hover {color:var(--text);background:var(--panel-hover)}
      .hud-body {display:flex;flex-direction:column;gap:2px}
      .hud-row {display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:11px;line-height:1.3}
      .hud-k {color:var(--muted);white-space:nowrap}
      .hud-v {color:var(--text);font-weight:500;text-align:right;white-space:nowrap}
      .hud-v.up {color:var(--up)}
      .hud-v.dn {color:var(--down)}
      .hud-v.hud-pending {color:var(--warn)}
      .hud-src {margin-top:2px;font-size:10px;color:var(--subtle);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .hud-plan-tag {margin-top:2px;font-size:11px;color:var(--text);white-space:nowrap}
      .hud-plan-tag .dir-long {color:var(--up);font-weight:600;margin-right:4px}
      .hud-plan-tag .dir-short {color:var(--down);font-weight:600;margin-right:4px}
      .hud-settings {display:flex;flex-direction:column;gap:5px;margin-top:6px;padding-top:6px;border-top:1px solid var(--border);font-size:11px;color:var(--muted)}
      .hud-settings label {display:flex;align-items:center;justify-content:space-between;gap:8px}
      .hud-settings input[type=number] {width:56px;font:inherit;font-size:11px;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:3px;padding:2px 4px;font-variant-numeric:tabular-nums}
      .hud-set-rows {display:grid;grid-template-columns:1fr 1fr;gap:3px 8px}
      .hud-settings .hud-check {justify-content:flex-start;gap:5px;cursor:pointer;white-space:nowrap}
      .hud-reset {font:inherit;font-size:11px;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:3px;padding:3px 6px;cursor:pointer}
      .hud-reset:hover {color:var(--text)}
      #chart-layout {max-width:130px;padding:0 6px}
      .pane-link,.ws-preset-btn {cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;padding:0 8px;color:var(--muted);transition:background 100ms ease,color 100ms ease}
      .pane-link:hover,.ws-preset-btn:hover {color:var(--text);background:var(--panel-hover)}
      .pane-link.on,.ws-preset-btn.on {color:var(--accent);border-color:var(--accent);background:var(--panel-sel)}
      @media(max-width:900px){.cell-ohlc,.cell-session-tag{display:none}.swing-hud{min-width:150px}}
    `;
    document.head.appendChild(style);

    // Tabstrip Workspace Pro controls: D+W Preset, Layout selector, Link Panes, Fullscreen expand icon, Lock Layout
    const dwBtn = document.createElement('button'); dwBtn.type = 'button';
    dwBtn.className = 'ws-preset-btn';
    dwBtn.id = 'btn-dw-preset';
    dwBtn.innerHTML = `${iconSvg('layout2h', { size: 13 })}<span>D + W</span>`;
    dwBtn.title = 'One-click Swing D+W: synchronized Daily & Weekly charts side by side';

    const select = document.createElement('select');
    select.id = 'chart-layout';
    select.setAttribute('aria-label', 'Chart pane layout');
    select.innerHTML = '<option value="1">1 Pane</option><option value="2h">2 Side-by-Side</option><option value="2v">2 Stacked</option><option value="4">4 Panes</option>';

    const link = document.createElement('button'); link.type = 'button';
    link.className = 'pane-link';
    link.id = 'pane-link';
    link.innerHTML = `${iconSvg('link', { size: 13 })}<span>Link Panes</span>`;
    link.title = 'Same symbol across all panes with independent timeframes';

    const expandBtn = document.createElement('button'); expandBtn.type = 'button';
    expandBtn.className = 'ws-preset-btn' + (this.focusMode ? ' on' : '');
    expandBtn.id = 'btn-focus-mode';
    expandBtn.innerHTML = iconSvg(this.focusMode ? 'minimize' : 'maximize', { size: 13 });
    expandBtn.title = this.focusMode ? 'Restore side dock' : 'Fullscreen chart';
    expandBtn.setAttribute('aria-label', 'Toggle fullscreen chart');
    expandBtn.setAttribute('aria-pressed', String(this.focusMode));

    const lockBtn = document.createElement('button'); lockBtn.type = 'button';
    lockBtn.className = 'ws-preset-btn';
    lockBtn.id = 'btn-lock-layout';
    lockBtn.innerHTML = `${iconSvg('lock', { size: 13 })}<span>Lock</span>`;
    lockBtn.title = 'Lock Layout — prevent accidental layout or drawing edits';

    document.getElementById('tabstrip').append(dwBtn, select, link, expandBtn, lockBtn);

    dwBtn.onclick = async () => {
      if (this.tab?.locked) return;
      await this.toggleDailyWeeklyPreset();
    };
    select.onchange = async () => {
      if (this.tab?.locked) { select.value = this.tab.layout; return; }
      this.capture();
      this.tab.layout = select.value;
      this.tab.preset = select.value === '1' ? 'Single' : (select.value === '2h' ? 'Dual 2H' : select.value === '2v' ? 'Dual 2V' : 'Quad 4P');
      this.tab.activePane = Math.min(this.tab.activePane || 0, this.count(select.value) - 1);
      this.mirror();
      await this.loadTab(this.tab);
      this.store.save();
    };
    link.onclick = async () => {
      if (this.tab?.locked) return;
      this.capture();
      this.tab.paneLinked = !this.tab.paneLinked;
      if (this.tab.paneLinked) for (const p of this.tab.panes) p.symbol = this.tab.symbol;
      await this.loadTab(this.tab);
      this.store.save();
    };
    expandBtn.onclick = () => this.toggleFocusMode();
    lockBtn.onclick = () => this.toggleLockLayout();

    return new Proxy(this, {
      get: (target, key) => {
        if (key in target) { const v = target[key]; return typeof v === 'function' ? v.bind(target) : v; }
        const active = target.activeChart(); const v = active?.[key];
        return typeof v === 'function' ? v.bind(active) : v;
      },
    });
  }

  isDailyWeeklyPreset(t = this.tab) {
    return Boolean(
      t && t.layout === '2h' && t.paneLinked
      && t.panes?.length >= 2 && t.panes[0]?.timeframe === 'D' && t.panes[1]?.timeframe === 'W',
    );
  }

  async toggleDailyWeeklyPreset() {
    if (!this.tab) return;
    this.capture();
    if (this.isDailyWeeklyPreset(this.tab)) {
      this.tab.layout = '1';
      this.tab.preset = 'Single';
      this.tab.activePane = 0;
    } else {
      const sym = this.tab.symbol;
      const baseDoc = this.doc(this.tab);
      this.tab.layout = '2h';
      this.tab.paneLinked = true;
      this.tab.preset = 'Swing D+W';
      this.tab.activePane = 0;
      this.tab.panes = [
        { ...baseDoc, symbol: sym, timeframe: 'D' },
        { ...(this.tab.panes?.[1] || baseDoc), symbol: sym, timeframe: 'W', drawings: this.tab.panes?.[1]?.drawings || null },
      ];
    }
    this.mirror();
    await this.loadTab(this.tab);
    this.store.save();
  }

  toggleFocusMode(force = null) {
    this.focusMode = force != null ? Boolean(force) : !this.focusMode;
    try { localStorage.setItem('7d.ws.cleanChart.v1', this.focusMode ? '1' : '0'); } catch { /* ignore */ }
    document.body.classList.toggle('focus-mode', this.focusMode);
    const btn = document.getElementById('btn-focus-mode');
    if (btn) {
      btn.classList.toggle('on', this.focusMode);
      btn.innerHTML = iconSvg(this.focusMode ? 'minimize' : 'maximize', { size: 13 });
      btn.title = this.focusMode ? 'Restore side dock' : 'Fullscreen chart';
      btn.setAttribute('aria-pressed', String(this.focusMode));
    }
    this.onFocusChange(this.focusMode);
    setTimeout(() => this.resize(), 30);
  }

  toggleLockLayout(force = null) {
    if (!this.tab) return;
    this.tab.locked = force != null ? Boolean(force) : !this.tab.locked;
    this.applyLockPresentation();
    this.store.save();
    this.onLockChange(this.tab.locked);
  }

  applyLockPresentation() {
    const locked = Boolean(this.tab?.locked);
    document.body.classList.toggle('layout-locked', locked);
    const lockBtn = document.getElementById('btn-lock-layout');
    if (lockBtn) {
      lockBtn.classList.toggle('on', locked);
      lockBtn.setAttribute('aria-pressed', String(locked));
    }
    const sel = document.getElementById('chart-layout');
    if (sel) sel.disabled = locked;
    const dw = document.getElementById('btn-dw-preset');
    if (dw) dw.disabled = locked;
    const pl = document.getElementById('pane-link');
    if (pl) pl.disabled = locked;
    this.panes.forEach((p) => {
      p.input.disabled = locked;
      p.tf.disabled = locked;
      p.styleSel.disabled = locked;
      if (locked) p.chart.armTool('select');
    });
  }

  refreshPlanOverlays() {
    if (!this.tab) return;
    const plans = this.getPlans();
    this.panes.forEach((p, i) => {
      const paneDoc = this.tab.panes?.[i];
      if (!paneDoc) return;
      p.chart.applyPlanOverlay(paneDoc.symbol, plans);
      this.refreshHud(p);
    });
  }

  // Recompute + repaint one pane's HUD from stored bars/info, current
  // settings and the last live tick price for its symbol.
  refreshHud(pane) {
    if (!pane?.hudLayer) return;
    const settings = loadHudSettings();
    const hud = computeSwingHudMetrics(pane.hudBars || [], pane.hudInfo || null, {
      barsSource: pane.hudSource || 'Daily Bars',
      maPeriod: settings.emaPeriod, atrPeriod: settings.atrPeriod,
      adrPeriod: settings.adrPeriod, volPeriod: settings.volPeriod,
      livePrice: pane.livePrice || null,
    });
    pane.lastHud = hud;
    const symPlans = this.getPlans().filter((x) => x.symbol === pane.symbol && (x.status === 'watching' || x.status === 'triggered'));
    pane.hudLayer.innerHTML = renderHudBlock(hud, symPlans, settings, pane.hudUi || {});
  }
  refreshAllHuds() { this.panes.forEach((p) => this.refreshHud(p)); }

  // Drag / collapse / settings wiring for a pane HUD layer (delegated, so
  // innerHTML repaints keep working).
  wireHud(pane) {
    const layer = pane.hudLayer;
    if (!layer || layer.dataset.wired) return;
    layer.dataset.wired = '1';
    pane.hudUi = pane.hudUi || { settingsOpen: false };
    layer.addEventListener('click', (e) => {
      if (e.target.closest('[data-hud-collapse]')) {
        const st = loadHudSettings(); saveHudSettings({ ...st, collapsed: !st.collapsed });
        this.refreshAllHuds();
      } else if (e.target.closest('[data-hud-gear]')) {
        pane.hudUi.settingsOpen = !pane.hudUi.settingsOpen;
        this.refreshHud(pane);
      } else if (e.target.closest('[data-hud-reset]')) {
        saveHudSettings({ ...DEFAULT_HUD_SETTINGS });
        this.refreshAllHuds();
      }
    });
    layer.addEventListener('change', (e) => {
      const num = e.target.closest('[data-hud-num]');
      const row = e.target.closest('[data-hud-row]');
      const st = loadHudSettings();
      if (num) { saveHudSettings({ ...st, [num.dataset.hudNum]: Number(num.value) }); this.refreshAllHuds(); }
      else if (row) { saveHudSettings({ ...st, rows: { ...st.rows, [row.dataset.hudRow]: row.checked } }); this.refreshAllHuds(); }
    });
    layer.addEventListener('pointerdown', (e) => {
      const head = e.target.closest('[data-hud-drag]');
      if (!head || e.target.closest('button,input,label')) return;
      const panel = layer.querySelector('[data-hud-panel]');
      if (!panel) return;
      const layerRect = layer.getBoundingClientRect();
      const rect = panel.getBoundingClientRect();
      const dx = e.clientX - rect.left, dy = e.clientY - rect.top;
      e.preventDefault();
      const tb = layer.parentElement?.querySelector('.vela-dtb');
      const minX = tb ? Math.max(0, tb.getBoundingClientRect().right - layerRect.left + 6) : 56;
      const move = (ev) => {
        const x = Math.min(Math.max(minX, ev.clientX - layerRect.left - dx), Math.max(minX, layerRect.width - rect.width));
        const y = Math.min(Math.max(0, ev.clientY - layerRect.top - dy), Math.max(0, layerRect.height - rect.height));
        panel.style.left = `${x}px`; panel.style.top = `${y}px`;
        panel.dataset.dragX = x; panel.dataset.dragY = y;
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (panel.dataset.dragX != null) {
          const st = loadHudSettings();
          saveHudSettings({ ...st, pos: { x: Number(panel.dataset.dragX), y: Number(panel.dataset.dragY) } });
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  activeChart() { return this.panes[this.tab?.activePane || 0]?.chart; }
  activeTimeframe() { return this.tab?.panes?.[this.tab.activePane || 0]?.timeframe || this.tab?.timeframe || 'D'; }
  // Route a real trade tick to every pane showing that symbol.
  applyLiveTick(symbol, price, atMs, volumeDelta = null) {
    let hit = 0;
    this.panes.forEach((p, i) => {
      const doc = this.tab?.panes?.[i];
      if (!doc || doc.symbol !== symbol) return;
      if (p.chart.applyLiveTick(doc.timeframe, price, atMs, volumeDelta)) hit++;
      if (p.hudLayer) {
        p.livePrice = price;
        const now = Date.now();
        if (!p.hudTickAt || now - p.hudTickAt >= 1000) { p.hudTickAt = now; this.refreshHud(p); }
      }
    });
    return hit;
  }
  resetView() { this.panes.forEach((p) => p.chart.resetView()); }
  count(layout) { return layout === '4' ? 4 : layout === '2h' || layout === '2v' ? 2 : 1; }
  doc(t) {
    return {
      symbol: t.symbol,
      timeframe: t.timeframe || 'D',
      priceStyle: t.priceStyle || 'candles',
      indicators: structuredClone(t.indicators || {}),
      drawings: structuredClone(t.drawings || null),
      pine: [...(t.pine || [])],
    };
  }
  capture() {
    if (!this.tab) return;
    for (let i = 0; i < this.panes.length; i++) {
      const c = this.panes[i].chart;
      if (c.chart && this.tab.panes[i]) this.tab.panes[i].drawings = c.serializeDrawings();
    }
    const i = this.tab.activePane || 0;
    if (this.tab.panes[i]) {
      Object.assign(this.tab.panes[i], this.doc(this.tab), {
        drawings: this.panes[i]?.chart.serializeDrawings() || this.tab.panes[i].drawings,
      });
    }
  }
  serializeDrawings() { this.capture(); return this.activeChart()?.serializeDrawings() || null; }
  mirror() {
    const p = this.tab.panes[this.tab.activePane || 0];
    const old = this.tab.symbol;
    Object.assign(this.tab, this.doc(p));
    if (this.tab.name === old) this.tab.name = p.symbol;
  }
  selectPane(i) {
    if (!this.tab || i === this.tab.activePane) return;
    this.capture(); this.tab.activePane = i; this.mirror();
    this.paint(); this.store.save(); this.onSelect?.(this.tab);
  }
  paint() {
    this.panes.forEach((p, i) => {
      p.el.classList.toggle('selected', i === (this.tab.activePane || 0));
      p.button.setAttribute('aria-pressed', String(i === (this.tab.activePane || 0)));
      p.input.value = this.tab.panes[i].symbol;
      p.tf.value = this.tab.panes[i].timeframe;
      p.styleSel.value = this.tab.panes[i].priceStyle || 'candles';
    });
    document.getElementById('chart-layout').value = this.tab.layout;
    const link = document.getElementById('pane-link');
    link.classList.toggle('on', !!this.tab.paneLinked);
    link.setAttribute('aria-pressed', String(!!this.tab.paneLinked));
    const dwBtn = document.getElementById('btn-dw-preset');
    if (dwBtn) {
      const isDw = this.isDailyWeeklyPreset(this.tab);
      dwBtn.classList.toggle('on', isDw);
      dwBtn.setAttribute('aria-pressed', String(isDw));
    }
    this.applyLockPresentation();
  }

  async loadTab(t) {
    const generation = ++this.generation;
    if (this.tab === t) this.capture();
    const layout = ['1', '2h', '2v', '4'].includes(t.layout) ? t.layout : '1';
    t.layout = layout;
    t.panes ||= [this.doc(t)];
    t.activePane = Math.min(t.activePane || 0, this.count(layout) - 1);
    Object.assign(t.panes[t.activePane] ||= this.doc(t), this.doc(t));
    while (t.panes.length < this.count(layout)) {
      const p = this.doc(t); p.timeframe = ['D', 'W', 'M', 'D'][t.panes.length]; p.drawings = null;
      t.panes.push(p);
    }
    if (t.paneLinked) for (const p of t.panes) p.symbol = t.symbol;

    const activePanes = t.panes.slice(0, this.count(layout));
    const uniqueSyms = [...new Set(activePanes.map((p) => p.symbol))];

    const [barResponses, infoMap] = await Promise.all([
      Promise.all(activePanes.map((p) =>
        this.api.bars(p.symbol, p.timeframe, { timeoutMs: 8000, ext: extHoursOn() }).catch((e) => ({ bars: [], error: true, detail: e?.message || 'Source unavailable' })),
      )),
      Promise.all(uniqueSyms.map((s) => this.api.symbolInfo(s).catch(() => null))).then((arr) =>
        Object.fromEntries(uniqueSyms.map((s, idx) => [s, arr[idx]])),
      ),
    ]);
    if (generation !== this.generation) return;

    this.panes.forEach((p) => p.chart.destroy());
    this.panes = [];
    this.el.replaceChildren();
    this.tab = t;
    this.el.dataset.layout = layout;

    const session = getUsMarketSession(new Date());
    const plans = this.getPlans();

    for (let i = 0; i < this.count(layout); i++) {
      const p = t.panes[i], j = barResponses[i];
      const info = infoMap[p.symbol] || null;
      const bars = j.bars || [];
      const cell = document.createElement('section');
      cell.className = 'chart-cell';
      cell.setAttribute('aria-label', `Pane ${i + 1}`);

      const head = document.createElement('div');
      head.className = 'cell-head';

      const button = document.createElement('button'); button.type = 'button';
      button.textContent = this.isDailyWeeklyPreset(t) ? (i === 0 ? 'Daily' : 'Weekly') : `Pane ${i + 1}`;
      button.title = 'Select pane for editing';

      const input = document.createElement('input');
      input.setAttribute('aria-label', `Pane ${i + 1} symbol`);
      input.maxLength = 16;

      const tf = document.createElement('select');
      tf.setAttribute('aria-label', `Pane ${i + 1} timeframe`);
      tf.innerHTML = ['1', '5', '15', '30', '60', 'D', 'W', 'M'].map((x) => `<option value="${x}">${tfLabel(x)}</option>`).join('');

      const styleSel = document.createElement('select');
      styleSel.setAttribute('aria-label', `Pane ${i + 1} candle style`);
      styleSel.innerHTML = PRICE_STYLES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
      styleSel.value = p.priceStyle || 'candles';

      const ohlc = document.createElement('span');
      ohlc.className = 'cell-ohlc';
      if (bars.length) {
        const last = bars[bars.length - 1];
        const prev = bars.length >= 2 ? bars[bars.length - 2] : null;
        const chg = prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;
        const dateStr = formatSnapshotDate(last.time);
        const chgHtml = chg != null ? ` <span class="${chg >= 0 ? 'up' : 'dn'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>` : '';
        ohlc.innerHTML = `${esc(dateStr)} · O ${formatPrice(last.open)} H ${formatPrice(last.high)} L ${formatPrice(last.low)} C <b>${formatPrice(last.close)}</b>${chgHtml} · V ${formatCompact(last.volume)}`;
      } else {
        ohlc.textContent = info?.name ? info.name : '';
      }

      const sessTag = document.createElement('span');
      sessTag.className = 'cell-session-tag';
      sessTag.textContent = session.label;
      sessTag.title = extHoursOn() ? 'Extended hours ON: intraday includes pre/post (Yahoo); daily = regular session' : 'Regular session. Toggle EXT for pre/post intraday.';
      if (extHoursOn()) sessTag.textContent += ' · EXT';

      const count = document.createElement('span');
      count.className = 'cell-count';
      const srcLabel = j.source || (j.error ? 'Unavailable' : 'Bars');
      const shortSrc = srcLabel.replace('Yahoo Finance EOD', 'Yahoo').replace('Nasdaq Daily Bars', 'Nasdaq');
      const barDate = j.asOf ? formatSnapshotDate(j.asOf) : '';
      const shortDate = barDate ? barDate.replace(/,\s*\d{4}$/, '') : '';
      const snapAsOf = this.getSnapshotMeta?.()?.asOf || null;
      const barDay = j.asOf ? String(j.asOf).slice(0, 10) : '';
      const snapDay = snapAsOf ? String(snapAsOf).slice(0, 10) : '';
      const snapShort = snapAsOf ? formatSnapshotDate(snapAsOf).replace(/,\s*\d{4}$/, '') : '';
      const parityNote = (barDay && snapDay && barDay !== snapDay)
        ? ` · Snap ${snapShort}`
        : '';
      count.textContent = j.error
        ? 'No bars'
        : `${bars.length.toLocaleString('en-US')}b · ${shortSrc}${shortDate ? ' ' + shortDate : ''}${parityNote}`;
      count.title = j.error
        ? 'No historical bars available for this symbol'
        : `${bars.length.toLocaleString('en-US')} bars · ${srcLabel}${barDate ? ' ' + barDate : ''}${barDay && snapDay && barDay !== snapDay ? ` (Snapshot: ${snapDay})` : ''}`;

      const resetBtn = document.createElement('button'); resetBtn.type = 'button';
      resetBtn.innerHTML = iconSvg('refresh', { size: 12 });
      resetBtn.title = 'Reset view (default zoom, last candle)';
      resetBtn.setAttribute('aria-label', 'Reset chart view');
      resetBtn.onclick = () => c.resetView();
      head.append(button, input, tf, styleSel, resetBtn, ohlc, sessTag, count);

      const canvas = document.createElement('div');
      canvas.className = 'cell-canvas';
      cell.append(head, canvas);
      this.el.append(cell);

      const c = new Chart7D(canvas);
      c.statusEl = null;

      let hudLayer = null;
      let lastHud = null;

      this.panes.push({ chart: c, el: cell, button, input, tf, styleSel, hudLayer: null, lastHud: null, bars, symbol: p.symbol, timeframe: p.timeframe });
      const paneEntry = this.panes[this.panes.length - 1];
      cell.addEventListener('pointerdown', () => this.selectPane(i), true);
      button.onclick = () => this.selectPane(i);
      input.onkeydown = async (e) => {
        if (e.key !== 'Enter') return; e.preventDefault();
        if (this.tab?.locked) return;
        const sym = input.value.trim().toUpperCase();
        if (!/^[A-Z0-9.^=-]{1,16}$/.test(sym)) return;
        this.selectPane(i); await this.onSymbol?.(sym);
      };
      tf.onchange = async () => {
        if (this.tab?.locked) { tf.value = p.timeframe; return; }
        const value = tf.value; this.selectPane(i); await this.onTimeframe?.(value);
      };
      styleSel.onchange = () => {
        if (this.tab?.locked) { styleSel.value = p.priceStyle || 'candles'; return; }
        p.priceStyle = styleSel.value;
        if (i === (this.tab.activePane || 0)) this.tab.priceStyle = styleSel.value;
        c.setPriceStyle(styleSel.value);
        this.store.save();
      };

      if (bars.length) {
        await c.create(p.symbol, p.timeframe, bars, { priceStyle: p.priceStyle || 'candles' });
        c.restoreDrawings(loadDrawingsForSymbol(p.symbol) || p.drawings);
        for (const [key, on] of Object.entries(p.indicators || {})) if (on) await c.setIndicator(key, true);
        for (const [n, src] of (p.pine || []).entries()) { try { c.trackPine('pane-pine-' + n, c.runPine(src)); } catch {} }
        c.applyPlanOverlay(p.symbol, plans);
        c.resize(); c.applyDefaultView();
        c.onDrawingsChange = () => { if (this.generation === generation) { saveDrawingsForSymbol(p.symbol, c.serializeDrawings()); this.capture(); this.store.save(); } };
        const wm = document.createElement('div');
        wm.className = 'chart-watermark';
        wm.setAttribute('aria-hidden', 'true');
        wm.innerHTML = `<span>${esc(p.symbol)}</span><small>${esc(tfLabel(p.timeframe))}</small>`;
        canvas.appendChild(wm);
      }

      // Compute & mount Swing Overlay HUD on Daily pane (or single pane) AFTER Vela mounts so it always sits on top
      if (i === 0 || p.timeframe === 'D') {
        hudLayer = document.createElement('div');
        hudLayer.className = 'swing-hud-layer';
        canvas.appendChild(hudLayer);
        paneEntry.hudLayer = hudLayer;
        paneEntry.hudBars = p.timeframe === 'D' ? bars : [];
        paneEntry.hudInfo = info;
        paneEntry.hudSource = j.source || 'Daily Bars';
        paneEntry.livePrice = null;
        this.wireHud(paneEntry);
        this.refreshHud(paneEntry);
        lastHud = paneEntry.lastHud;
      }

      if (j.error || !bars.length) {
        const empty = document.createElement('div');
        empty.className = 'cell-empty-overlay';
        empty.innerHTML = `
          <b>No ${esc(tfLabel(p.timeframe))} bar history available for ${esc(p.symbol)}</b>
          <span>Sources checked: Nasdaq EOD, Yahoo Finance. ${info?.inSnapshot ? 'Symbol is in the EOD snapshot (see Symbol Details).' : 'Symbol is outside the EOD snapshot — try Daily (D) or verify listing support.'}</span>
        `;
        canvas.appendChild(empty);
      }
    }

    this.mirror(); this.paint(); this.resize(); this.store.save();
    const paneCount = this.count(layout);
    const presetName = this.isDailyWeeklyPreset(t) ? 'Swing D+W' : `${paneCount} ${paneCount === 1 ? 'pane' : 'panes'}`;
    const mainSource = barResponses[0]?.source || (barResponses[0]?.error ? 'No bars' : '');
    this.status(`${t.symbol} · ${tfLabel(t.timeframe)} · ${presetName}${mainSource ? ' · ' + mainSource : ''}`);
  }

  status(msg, err = false) {
    const el = document.getElementById('chart-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('err', err);
  }
  setTheme(velaTheme) {
    this.panes.forEach((p) => { p.chart.setTheme(velaTheme); p.chart.applyChartSettings(); });
  }
  applyChartSettings(settings) {
    this.panes.forEach((p) => p.chart.applyChartSettings(settings));
  }
  resize() { this.panes.forEach((p) => p.chart.resize()); }
  destroy() { this.panes.forEach((p) => p.chart.destroy()); this.panes = []; }
}
