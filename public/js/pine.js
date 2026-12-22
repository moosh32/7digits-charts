// pine.js — Pine editor modal: chart overlays + "run as scan" over a symbol list.
//
// Pine-as-scan feasibility (checked 2026-10-12): the snapshot only stores
// per-symbol *features*, not OHLCV history, so a full 4,472-symbol Pine scan
// would need ~4,472 bar fetches — infeasible interactively. The workable
// design is two-stage: numeric pre-scan (or most-liquid list) narrows the
// candidates, then PineTS evaluates the script per symbol (browser-side,
// ~100ms/symbol). Contract: the script's plot named "signal" (else the first
// plot) — last value finite and != 0 means a match.
import { api } from './api.js';
import { toast } from './tabs.js';
import { showScanView } from './scan.js';

const DEFAULT_CODE = `//@version=6
indicator("My Overlay", overlay=true)
// Example: 20-period SMA in #3B82F6 accent
plot(ta.sma(close, 20), "SMA20", color.new(#3b82f6, 0), 2)

// To run as scan: return a plot named "signal" (non-zero = match)
// signal = ta.crossover(ta.sma(close, 20), ta.sma(close, 50)) ? 1 : 0
// plot(signal, "signal")`;

export const LS_PINE_SCRIPTS = '7d.pine.scripts.v1';

export const PINE_PRESETS = Object.freeze([
  {
    id: 'sma20',
    name: 'SMA 20 Overlay',
    code: DEFAULT_CODE,
  },
  {
    id: 'ema_cross',
    name: 'EMA 20 / 50 Crossover',
    code: `//@version=6
indicator("EMA 20/50 Crossover", overlay=true)
fast = ta.ema(close, 20)
slow = ta.ema(close, 50)
plot(fast, "EMA20", color.new(#3b82f6, 0), 2)
plot(slow, "EMA50", color.new(#f59e0b, 0), 2)
// Scan signal: 1 on bullish crossover
signal = ta.crossover(fast, slow) ? 1 : 0
plot(signal, "signal", color.new(#22c55e, 100))`,
  },
  {
    id: 'bbands',
    name: 'Bollinger Bands (20, 2)',
    code: `//@version=6
indicator("Bollinger Bands", overlay=true)
basis = ta.sma(close, 20)
dev = 2.0 * ta.stdev(close, 20)
plot(basis, "Basis", color.new(#8b949e, 0), 1)
plot(basis + dev, "Upper", color.new(#3b82f6, 20), 1)
plot(basis - dev, "Lower", color.new(#3b82f6, 20), 1)`,
  },
  {
    id: 'rsi_zones',
    name: 'RSI 14 Momentum Zones',
    code: `//@version=6
indicator("RSI 14", overlay=false)
r = ta.rsi(close, 14)
plot(r, "RSI", color.new(#3b82f6, 0), 2)
hline(70, "Overbought", color.new(#ef4444, 40))
hline(30, "Oversold", color.new(#22c55e, 40))
signal = ta.crossover(r, 30) ? 1 : 0
plot(signal, "signal", color.new(#22c55e, 100))`,
  },
  {
    id: 'breakout_20d',
    name: '20D High Breakout (Scan)',
    code: `//@version=6
indicator("20D High Breakout", overlay=true)
hh = ta.highest(high[1], 20)
plot(hh, "20D High", color.new(#22c55e, 30), 1)
volAvg = ta.sma(volume, 20)
signal = close > hh and volume > volAvg * 1.5 ? 1 : 0
plot(signal, "signal", color.new(#22c55e, 100))`,
  },
]);

function getStorage(storage) {
  if (storage) return storage;
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function loadSavedPineScripts(storage) {
  const s = getStorage(storage);
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(LS_PINE_SCRIPTS) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && typeof item.name === 'string' && item.name.trim() && typeof item.code === 'string');
  } catch {
    return [];
  }
}

export function savePineScript(name, code, storage) {
  const cleanName = String(name || '').trim().slice(0, 48);
  if (!cleanName) throw new Error('Enter a script name before saving.');
  const cleanCode = String(code ?? '');
  const list = loadSavedPineScripts(storage);
  const now = new Date().toISOString();
  const idx = list.findIndex((item) => item.name.toLowerCase() === cleanName.toLowerCase());
  const entry = { name: cleanName, code: cleanCode, updatedAt: now };
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  const s = getStorage(storage);
  if (s) s.setItem(LS_PINE_SCRIPTS, JSON.stringify(list));
  return list;
}

export function deletePineScript(name, storage) {
  const cleanName = String(name || '').trim().toLowerCase();
  const next = loadSavedPineScripts(storage).filter((item) => item.name.toLowerCase() !== cleanName);
  const s = getStorage(storage);
  if (s) s.setItem(LS_PINE_SCRIPTS, JSON.stringify(next));
  return next;
}

const MAX_SCAN_SYMBOLS = 200;
const FETCH_BATCH = 8;

const PINE_TOKEN_RE = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(indicator|strategy|plot|plotshape|plotchar|hline|fill|bgcolor|barcolor|alertcondition|if|else|for|while|var|varip|true|false|na|and|or|not|input)\b|\b(ta|math|str|color|array|request|syminfo|timeframe|close|open|high|low|volume|time|hl2|hlc3|ohlc4)\b|\b(\d+(?:\.\d+)?)\b/g;

function highlightPineLine(line) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cIdx = line.indexOf('//');
  const codePart = cIdx >= 0 ? line.slice(0, cIdx) : line;
  const commentPart = cIdx >= 0 ? line.slice(cIdx) : '';
  const out = [];
  let last = 0;
  PINE_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = PINE_TOKEN_RE.exec(codePart)) !== null) {
    if (m.index > last) out.push(esc(codePart.slice(last, m.index)));
    const cls = m[1] ? 'pt-str' : m[2] ? 'pt-kw' : m[3] ? 'pt-fn' : 'pt-num';
    out.push(`<span class="${cls}">${esc(m[0])}</span>`);
    last = m.index + m[0].length;
  }
  if (last < codePart.length) out.push(esc(codePart.slice(last)));
  if (commentPart) out.push(`<span class="pt-com">${esc(commentPart)}</span>`);
  return out.join('');
}

export function highlightPine(src) {
  return String(src ?? '').split('\n').map(highlightPineLine).join('\n');
}

export class PineUI {
  constructor(chart7d, getTab, saveTab, getLastScan, onPick) {
    this.c7 = chart7d; this.getTab = getTab; this.saveTab = saveTab;
    this.getLastScan = getLastScan; this.onPick = onPick;
    this.modal = document.getElementById('pine-modal');
    this.code = document.getElementById('pine-code');
    this.gutter = document.getElementById('pine-gutter');
    this.hl = document.getElementById('pine-hl');
    this.err = document.getElementById('pine-error');
    this.prog = document.getElementById('pine-scan-progress');
    this.presetSel = document.getElementById('pine-preset-select');
    this.savedSel = document.getElementById('pine-saved-select');
    this.nameInput = document.getElementById('pine-script-name');
    this.saveBtn = document.getElementById('pine-save-btn');
    this.delBtn = document.getElementById('pine-delete-btn');
    this._scanning = false;
    this.code.value = localStorage.getItem('7d.pine.draft') || DEFAULT_CODE;
    this.code.addEventListener('input', () => {
      localStorage.setItem('7d.pine.draft', this.code.value);
      this.syncEditorChrome();
    });
    this.code.addEventListener('scroll', () => {
      if (this.gutter) this.gutter.scrollTop = this.code.scrollTop;
      if (this.hl) {
        this.hl.scrollTop = this.code.scrollTop;
        this.hl.scrollLeft = this.code.scrollLeft;
      }
    });
    this.renderPresets();
    this.renderSavedList();
    this.syncEditorChrome();
  }

  renderPresets() {
    if (!this.presetSel) return;
    this.presetSel.innerHTML = '<option value="">Choose template...</option>' +
      PINE_PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  }

  renderSavedList(selectedName = '') {
    if (!this.savedSel) return;
    const list = loadSavedPineScripts();
    if (!list.length) {
      this.savedSel.innerHTML = '<option value="">Saved (0)</option>';
      if (this.delBtn) this.delBtn.disabled = true;
      return;
    }
    this.savedSel.innerHTML = `<option value="">Saved (${list.length})</option>` +
      list.map((item) => {
        const esc = item.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        return `<option value="${esc}">${esc}</option>`;
      }).join('');
    if (selectedName) this.savedSel.value = selectedName;
    if (this.delBtn) this.delBtn.disabled = !this.savedSel.value;
  }

  setCode(src) {
    this.code.value = String(src ?? '');
    localStorage.setItem('7d.pine.draft', this.code.value);
    this.syncEditorChrome();
  }

  syncEditorChrome() {
    const val = this.code?.value || '';
    const count = Math.max(1, val.split('\n').length);
    if (this.gutter) {
      const nums = [];
      for (let i = 1; i <= count; i++) nums.push(i);
      this.gutter.textContent = nums.join('\n');
    }
    if (this.hl) {
      this.hl.innerHTML = `${highlightPine(val)}\n`;
    }
  }

  open() {
    this._prevFocus = document.activeElement;
    this.modal._closeModal = () => this.close();
    this.modal.hidden = false;
    this.err.hidden = true;
    this.renderSavedList(this.savedSel?.value || '');
    this.syncEditorChrome();
    setTimeout(() => this.code.focus(), 30);
  }
  close() {
    if (this.modal.hidden) return;
    this.modal.hidden = true;
    if (this._prevFocus && typeof this._prevFocus.focus === 'function') {
      try { this._prevFocus.focus(); } catch { /* ignore */ }
    }
    this._prevFocus = null;
  }

  wire() {
    document.getElementById('btn-pine').onclick = () => this.open();
    document.querySelectorAll('.modal-close').forEach((b) => {
      b.onclick = () => {
        const target = document.getElementById(b.dataset.close);
        if (!target) return;
        if (typeof target._closeModal === 'function') target._closeModal();
        else { target.hidden = true; target._prevFocus?.focus?.(); target._prevFocus = null; }
      };
    });
    if (this.presetSel) {
      this.presetSel.onchange = () => {
        const preset = PINE_PRESETS.find((p) => p.id === this.presetSel.value);
        if (!preset) return;
        this.setCode(preset.code);
        if (this.nameInput && !this.nameInput.value.trim()) this.nameInput.value = preset.name;
        this.err.hidden = true;
        toast(`Loaded preset: ${preset.name}`);
      };
    }
    if (this.savedSel) {
      this.savedSel.onchange = () => {
        const name = this.savedSel.value;
        if (this.delBtn) this.delBtn.disabled = !name;
        if (!name) return;
        const found = loadSavedPineScripts().find((item) => item.name === name);
        if (!found) return;
        this.setCode(found.code);
        if (this.nameInput) this.nameInput.value = found.name;
        this.err.hidden = true;
        toast(`Loaded script: ${found.name}`);
      };
    }
    if (this.saveBtn) {
      this.saveBtn.onclick = () => {
        this.err.hidden = true;
        const name = (this.nameInput?.value || this.savedSel?.value || '').trim();
        try {
          savePineScript(name, this.code.value);
          this.renderSavedList(name);
          if (this.nameInput) this.nameInput.value = name;
          toast(`Saved script: ${name}`);
        } catch (e) {
          this.fail(e?.message || 'Could not save script');
        }
      };
    }
    if (this.delBtn) {
      this.delBtn.onclick = () => {
        const name = (this.savedSel?.value || this.nameInput?.value || '').trim();
        if (!name) return;
        deletePineScript(name);
        if (this.nameInput && this.nameInput.value.trim() === name) this.nameInput.value = '';
        this.renderSavedList('');
        toast(`Deleted script: ${name}`);
      };
    }
    document.getElementById('pine-run').onclick = () => this.run();
    document.getElementById('pine-scan-run').onclick = () => this.runAsScan();
    document.getElementById('pine-clear').onclick = () => {
      this.c7.clearPine();
      const t = this.getTab(); if (t) { t.pine = []; this.saveTab(); }
      toast('Pine overlays cleared');
    };
    this.modal.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
  }

  run() {
    const src = this.code.value;
    this.err.hidden = true;
    try {
      const h = this.c7.runPine(src);
      const key = 'pine-' + Date.now().toString(36);
      this.c7.trackPine(key, h);
      const t = this.getTab();
      if (t) { t.pine = [...(t.pine || []), src]; this.saveTab(); }
      toast('Pine indicator added to chart');
      this.close();
    } catch (e) {
      this.err.textContent = 'Error: ' + (e?.message || e);
      this.err.hidden = false;
    }
  }

  // ── Pine as scan ──
  async runAsScan() {
    if (this._scanning) return;
    const code = this.code.value;
    this.err.hidden = true;
    const n = Math.min(MAX_SCAN_SYMBOLS, Math.max(10, parseInt(document.getElementById('pine-scan-n').value, 10) || 100));
    const src = document.getElementById('pine-scan-src').value;

    // 1. candidate symbols
    let cands = [];
    try {
      if (src === 'last') {
        const last = this.getLastScan && this.getLastScan();
        cands = (last?.tickers || []).slice(0, n).map((t) => t.symbol);
        if (!cands.length) { toast('No previous scan results — run a screener scan first or choose "Most liquid"'); return; }
      } else {
        this.progress('Loading most liquid symbols...');
        const r = await api.scanRun(
          [{ field: 'dollarVolume', op: 'gt', value: 0 }],
          { field: 'dollarVolume', dir: 'desc' }, n);
        cands = (r.tickers || []).map((t) => t.symbol);
      }
    } catch { this.fail('Failed to load candidate symbols'); return; }

    // 2. lazy-load PineTS (kept out of the initial bundle)
    let PineTS;
    try {
      ({ PineTS } = await import('pinets'));
    } catch { this.fail('PineTS engine failed to load — check connection'); return; }

    this._scanning = true;
    const matches = [];
    let checked = 0, errors = 0, compileChecked = false;
    try {
      await mapPool(cands, FETCH_BATCH, async (sym) => {
        let bars;
        try {
          const j = await api.bars(sym, 'D');
          bars = (j.bars || []).filter((b) => isFinite(b.close));
          if (bars.length < 30) return; // not enough history for indicators
        } catch { errors++; return; }
        const klines = bars.map((b) => ({
          openTime: b.time, open: b.open, high: b.high, low: b.low, close: b.close,
          volume: b.volume ?? 0, closeTime: b.time + 86399999,
          quoteAssetVolume: 0, numberOfTrades: 0,
          takerBuyBaseAssetVolume: 0, takerBuyQuoteAssetVolume: 0, ignore: 0,
        }));
        let sig;
        try {
          const pts = new PineTS(klines, sym, 'D');
          const ctx = await pts.run(code);
          sig = lastSignal(ctx);
        } catch (e) {
          if (!compileChecked) throw new Error('Pine: ' + (e?.message || e));
          errors++; return;
        }
        compileChecked = true;
        if (sig.match) {
          const last = bars[bars.length - 1], prev = bars[bars.length - 2];
          matches.push({
            symbol: sym,
            price: last.close,
            changePct: prev ? ((last.close / prev.close - 1) * 100) : null,
            signal: sig.value,
          });
        }
        checked++;
        this.progress(`Evaluating ${checked}/${cands.length}... ${matches.length} matches`);
      });
    } catch (e) {
      this._scanning = false;
      this.err.textContent = 'Error: ' + (e?.message || e);
      this.err.hidden = false;
      this.prog.hidden = true;
      return;
    }
    this._scanning = false;
    this.prog.hidden = true;
    this.close();
    this.renderPineResults(matches, cands.length, errors);
    showScanView(true);
    toast(`Pine scan: ${matches.length} matches from ${cands.length} symbols`);
  }

  progress(t) { this.prog.hidden = false; this.prog.textContent = t; }
  fail(t) { this.err.textContent = t; this.err.hidden = false; }

  renderPineResults(matches, checked, errors) {
    const box = document.getElementById('scan-results');
    box.innerHTML = '';
    const card = document.createElement('div'); card.className = 'scan-card';
    const meta = document.createElement('div'); meta.className = 'scan-meta num';
    meta.textContent = `Pine Scan · ${matches.length} matches from ${checked} symbols` +
      (errors ? ` · ${errors} skipped (no bars)` : '');
    card.appendChild(meta);
    if (!matches.length) {
      const d = document.createElement('div'); d.className = 'skel';
      d.textContent = 'No matches — expand candidate count or adjust the script.';
      card.appendChild(d); box.appendChild(card); return;
    }
    const t = document.createElement('table'); t.className = 'results';
    t.innerHTML = `<thead><tr><th>Symbol</th><th class="num-col">Price</th><th class="num-col">Chg %</th><th class="num-col">Signal</th></tr></thead><tbody></tbody>`;
    const tb = t.querySelector('tbody');
    for (const x of matches) {
      const tr = document.createElement('tr');
      const chg = x.changePct;
      tr.innerHTML = `<td><b>${x.symbol}</b></td>
        <td class="num-col">${x.price?.toFixed(2) ?? '—'}</td>
        <td class="num-col ${chg == null ? '' : chg >= 0 ? 'up' : 'dn'}">${chg == null ? '—' : (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%'}</td>
        <td class="num-col">${typeof x.signal === 'number' ? x.signal.toFixed(2) : String(x.signal)}</td>`;
      tr.onclick = () => this.onPick && this.onPick(x.symbol);
      tb.appendChild(tr);
    }
    card.appendChild(t); box.appendChild(card);
  }
}

// last value of the "signal" plot (else the first user plot); match = finite non-zero
function lastSignal(ctx) {
  const plots = ctx?.plots || {};
  const keys = Object.keys(plots).filter((k) => !k.startsWith('__'));
  if (!keys.length) return { match: false };
  const key = keys.find((k) => k.toLowerCase() === 'signal') || keys[0];
  const data = plots[key]?.data;
  if (!Array.isArray(data) || !data.length) return { match: false, key };
  const v = data[data.length - 1]?.value;
  const num = typeof v === 'boolean' ? (v ? 1 : 0) : v;
  const match = typeof num === 'number' && isFinite(num) && num !== 0;
  return { match, key, value: num };
}

async function mapPool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx], idx); }
  }));
}
