// chart-settings.js — Full chart settings: candle/wick/border colors, canvas
// background, grid, crosshair, price scale, watermark. Persisted, applied live
// to every Vela pane via renderer.applyConfig (verified on RendererControl).
// Pure helpers exported for Node tests (zero DOM required).
import { themeStore } from './theme-store.js';

export const LS_CHART_SETTINGS_KEY = '7d.chart.settings.v1';

const HEX = /^#[0-9a-fA-F]{6}$/;
const color = (v, fb) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fb);
const bool = (v, fb) => (typeof v === 'boolean' ? v : fb);
const num = (v, fb, lo, hi) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : fb);

export function defaultChartSettings(velaTheme = themeStore.getVelaTheme()) {
  return {
    upColor: color(velaTheme.upColor, '#22c55e'),
    downColor: color(velaTheme.downColor, '#ef4444'),
    bodyVisible: true,
    borderVisible: true,
    borderUpColor: color(velaTheme.upColor, '#22c55e'),
    borderDownColor: color(velaTheme.downColor, '#ef4444'),
    wickVisible: true,
    wickUpColor: color(velaTheme.upColor, '#22c55e'),
    wickDownColor: color(velaTheme.downColor, '#ef4444'),
    background: color(velaTheme.background, '#0b0e11'),
    textColor: color(velaTheme.textColor, '#e6edf3'),
    gridVertVisible: true,
    gridHorzVisible: true,
    gridColor: color(velaTheme.gridColor, '#161b22'),
    crosshairColor: color(velaTheme.textColor, '#e6edf3'),
    crosshairWidth: 1,
    crosshairStyle: 'dashed',
    crosshairOpacity: 0.6,
    scaleMode: 'price',
    logScale: false,
    invertScale: false,
    scaleLabelsVisible: true,
    currentPriceLine: true,
    priceLabel: true,
    watermark: true,
  };
}

export function normalizeChartSettings(raw = {}, velaTheme) {
  const d = defaultChartSettings(velaTheme);
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    upColor: color(r.upColor, d.upColor),
    downColor: color(r.downColor, d.downColor),
    bodyVisible: bool(r.bodyVisible, d.bodyVisible),
    borderVisible: bool(r.borderVisible, d.borderVisible),
    borderUpColor: color(r.borderUpColor, d.borderUpColor),
    borderDownColor: color(r.borderDownColor, d.borderDownColor),
    wickVisible: bool(r.wickVisible, d.wickVisible),
    wickUpColor: color(r.wickUpColor, d.wickUpColor),
    wickDownColor: color(r.wickDownColor, d.wickDownColor),
    background: color(r.background, d.background),
    textColor: color(r.textColor, d.textColor),
    gridVertVisible: bool(r.gridVertVisible, d.gridVertVisible),
    gridHorzVisible: bool(r.gridHorzVisible, d.gridHorzVisible),
    gridColor: color(r.gridColor, d.gridColor),
    crosshairColor: color(r.crosshairColor, d.crosshairColor),
    crosshairWidth: num(r.crosshairWidth, d.crosshairWidth, 1, 4),
    crosshairStyle: ['solid', 'dashed', 'dotted'].includes(r.crosshairStyle) ? r.crosshairStyle : d.crosshairStyle,
    crosshairOpacity: num(r.crosshairOpacity, d.crosshairOpacity, 0, 1),
    scaleMode: ['price', 'percent', 'indexed'].includes(r.scaleMode) ? r.scaleMode : d.scaleMode,
    logScale: bool(r.logScale, d.logScale),
    invertScale: bool(r.invertScale, d.invertScale),
    scaleLabelsVisible: bool(r.scaleLabelsVisible, d.scaleLabelsVisible),
    currentPriceLine: bool(r.currentPriceLine, d.currentPriceLine),
    priceLabel: bool(r.priceLabel, d.priceLabel),
    watermark: bool(r.watermark, d.watermark),
  };
}

// Partial Vela ChartConfig (renderer.applyConfig merges it live).
export function buildChartConfig(s) {
  return {
    layout: { background: s.background, textColor: s.textColor },
    grid: {
      vertLines: { visible: s.gridVertVisible, color: s.gridColor },
      horzLines: { visible: s.gridHorzVisible, color: s.gridColor },
    },
    crosshair: {
      color: s.crosshairColor, width: s.crosshairWidth,
      style: s.crosshairStyle, opacity: s.crosshairOpacity,
      labelBackground: s.crosshairColor,
    },
    priceScale: {
      mode: s.scaleMode, log: s.logScale, invert: s.invertScale,
      labelsVisible: s.scaleLabelsVisible,
      currentPriceLine: s.currentPriceLine, priceLabel: s.priceLabel,
    },
    candles: {
      upColor: s.upColor, downColor: s.downColor,
      bodyVisible: s.bodyVisible,
      borderVisible: s.borderVisible,
      borderUpColor: s.borderUpColor, borderDownColor: s.borderDownColor,
      wickVisible: s.wickVisible,
      wickUpColor: s.wickUpColor, wickDownColor: s.wickDownColor,
    },
    bars: { upColor: s.upColor, downColor: s.downColor },
  };
}

export function loadChartSettings(storage = null) {
  const st = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  let raw = {};
  try { raw = JSON.parse(st?.getItem(LS_CHART_SETTINGS_KEY) || '{}') || {}; } catch { raw = {}; }
  return normalizeChartSettings(raw);
}

class ChartSettingsStore {
  constructor() { this.settings = null; this._listeners = new Set(); }
  init() { this.settings = loadChartSettings(); this.applyDom(); return this.settings; }
  get() { return { ...(this.settings || this.init()) }; }
  update(patch = {}) {
    this.settings = normalizeChartSettings({ ...this.get(), ...patch });
    try { localStorage.setItem(LS_CHART_SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* ignore */ }
    this.applyDom();
    for (const fn of this._listeners) { try { fn(this.get()); } catch { /* ignore */ } }
    return this.get();
  }
  reset() {
    try { localStorage.removeItem(LS_CHART_SETTINGS_KEY); } catch { /* ignore */ }
    this.settings = defaultChartSettings();
    this.applyDom();
    for (const fn of this._listeners) { try { fn(this.get()); } catch { /* ignore */ } }
    return this.get();
  }
  applyDom() {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('no-watermark', !this.get().watermark);
  }
  onChange(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
}
export const chartSettingsStore = new ChartSettingsStore();

// ── Settings panel UI ──
const ROWS = [
  ['Candles', [
    ['upColor', 'Up candle', 'color'], ['downColor', 'Down candle', 'color'],
    ['bodyVisible', 'Body visible', 'check'],
    ['borderVisible', 'Border visible', 'check'],
    ['borderUpColor', 'Border up', 'color'], ['borderDownColor', 'Border down', 'color'],
    ['wickVisible', 'Wick visible', 'check'],
    ['wickUpColor', 'Wick up', 'color'], ['wickDownColor', 'Wick down', 'color'],
  ]],
  ['Canvas & Grid', [
    ['background', 'Background', 'color'], ['textColor', 'Text / axis', 'color'],
    ['gridVertVisible', 'Vertical grid', 'check'], ['gridHorzVisible', 'Horizontal grid', 'check'],
    ['gridColor', 'Grid color', 'color'], ['watermark', 'Symbol watermark', 'check'],
  ]],
  ['Crosshair', [
    ['crosshairColor', 'Color', 'color'],
    ['crosshairStyle', 'Style', 'select', ['solid', 'dashed', 'dotted']],
    ['crosshairWidth', 'Width', 'range', [1, 4, 1]],
    ['crosshairOpacity', 'Opacity', 'range', [0, 1, 0.1]],
  ]],
  ['Price Scale', [
    ['scaleMode', 'Mode', 'select', ['price', 'percent', 'indexed']],
    ['logScale', 'Logarithmic', 'check'], ['invertScale', 'Invert scale', 'check'],
    ['scaleLabelsVisible', 'Axis labels', 'check'],
    ['currentPriceLine', 'Last price line', 'check'], ['priceLabel', 'Last price label', 'check'],
  ]],
];

export class ChartSettingsUI {
  constructor({ button } = {}) {
    this.btn = button || document.getElementById('btn-chart-settings');
    this.modal = document.getElementById('chart-settings-modal');
    this.body = document.getElementById('chart-settings-body');
  }
  wire() {
    this.btn?.addEventListener('click', () => this.open());
    this.modal?.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
    document.getElementById('chart-settings-close')?.addEventListener('click', () => this.close());
    document.getElementById('chart-settings-reset')?.addEventListener('click', () => {
      chartSettingsStore.reset(); this.render();
    });
  }
  open() {
    if (!this.modal) return;
    this._prevFocus = document.activeElement;
    this.modal._closeModal = () => this.close();
    this.render();
    this.modal.hidden = false;
  }
  close() {
    if (!this.modal || this.modal.hidden) return;
    this.modal.hidden = true;
    this._prevFocus?.focus?.();
  }
  render() {
    const s = chartSettingsStore.get();
    this.body.innerHTML = ROWS.map(([group, rows]) => `
      <div class="cs-group">${group}</div>
      ${rows.map(([key, label, kind, opts]) => {
        let ctl = '';
        if (kind === 'color') ctl = `<input type="color" data-cs="${key}" value="${s[key]}" aria-label="${label} color">`;
        else if (kind === 'check') ctl = `<input type="checkbox" data-cs="${key}" ${s[key] ? 'checked' : ''} aria-label="${label}">`;
        else if (kind === 'select') ctl = `<select data-cs="${key}" aria-label="${label}">${opts.map((o) => `<option value="${o}" ${s[key] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
        else if (kind === 'range') ctl = `<input type="range" data-cs="${key}" min="${opts[0]}" max="${opts[1]}" step="${opts[2]}" value="${s[key]}" aria-label="${label}">`;
        return `<label class="cs-row"><span>${label}</span>${ctl}</label>`;
      }).join('')}`).join('');
    this.body.querySelectorAll('[data-cs]').forEach((el) => {
      el.addEventListener('input', () => {
        const key = el.dataset.cs;
        const val = el.type === 'checkbox' ? el.checked
          : el.type === 'range' ? Number(el.value) : el.value;
        chartSettingsStore.update({ [key]: val });
      });
    });
  }
}
