// chart-tools.js — owner chart tools: crosshair + alert (plus button & drag),
// compare overlay, bar replay, drawings-per-symbol, journal + earnings/news
// timeline marks, extended-hours toggle. Pure helpers exported for tests.
import { toast } from './tabs.js';

export const LS_DRAWINGS = '7d.drawings.bySymbol.v1';
export const LS_JOURNAL = '7d.journal.v1';
export const LS_EXT = '7d.chart.extendedHours.v1';
export const LS_COMPARE = '7d.chart.compare.v1';

const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } };
export const extHoursOn = () => { try { return localStorage.getItem(LS_EXT) === '1'; } catch { return false; } };

// ── pure helpers ──
export function alertTypeFor(price, last) { return last != null && price < last ? 'price_down' : 'price_up'; }
export function round2(v) { return Math.round(v * 100) / 100; }

// Linear price<->y calibration from crosshair samples [{y,price}].
export function fitPriceScale(samples) {
  const s = (samples || []).filter((x) => Number.isFinite(x.y) && Number.isFinite(x.price));
  if (s.length < 2) return null;
  const a = s[0]; const b = s[s.length - 1];
  if (Math.abs(b.y - a.y) < 8 || a.price === b.price) return null;
  const slope = (b.price - a.price) / (b.y - a.y); // price per px (negative)
  return { priceAtY: (y) => a.price + slope * (y - a.y), yAtPrice: (p) => a.y + (p - a.price) / slope, slope };
}

// Align compare bars to base bars by day; return anchored prices:
// baseClose[firstCommon] * (cmpClose/cmpClose[firstCommon]).
export function buildCompareSeries(baseBars, cmpBars) {
  if (!baseBars?.length || !cmpBars?.length) return [];
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const cmpByDay = new Map(cmpBars.map((b) => [day(b.time), b.close]));
  const rows = [];
  for (const b of baseBars) {
    const c = cmpByDay.get(day(b.time));
    if (c != null && c > 0) rows.push({ time: b.time, base: b.close, cmp: c });
  }
  if (rows.length < 2) return [];
  const anchorBase = rows[0].base; const anchorCmp = rows[0].cmp;
  return rows.map((r) => ({ time: r.time, value: anchorBase * (r.cmp / anchorCmp), pct: (r.cmp / anchorCmp - 1) * 100 }));
}

// Pine overlay with hardcoded anchored values (last 300 base bars).
export function buildComparePine(symbol, series, baseBars, color = '#f59e0b') {
  if (!series?.length || !baseBars?.length) return null;
  const tail = baseBars.slice(-300);
  const byTime = new Map(series.map((r) => [r.time, r.value]));
  const vals = tail.map((b) => (byTime.has(b.time) ? byTime.get(b.time).toFixed(4) : 'na'));
  const startIdx = baseBars.length - tail.length;
  return `//@version=6\nindicator("Compare ${symbol}", overlay=true)\nvar float[] vals = array.from(${vals.join(',')})\nidx = bar_index - ${startIdx}\nv = idx >= 0 and idx < array.size(vals) ? array.get(vals, idx) : na\nplot(v, "Compare ${symbol}", color=color.new(${color === '#f59e0b' ? 'color.orange' : 'color.blue'}, 0), linewidth=2)`;
}

export function journalMarks(entries, symbol) {
  return (entries || []).filter((e) => e.symbol === symbol).map((e) => ({
    id: `journal-${e.id}`,
    time: new Date(e.date + 'T16:00:00Z').getTime(),
    title: `${e.side === 'sell' ? 'Sell' : 'Buy'} ${symbol}`,
    glyph: { color: e.side === 'sell' ? '#ef4444' : '#22c55e', letter: e.side === 'sell' ? 'S' : 'B' },
    tooltip: `${e.side} ${e.qty || ''} @ ${e.price} ${e.note || ''}`.trim(),
    group: 'journal',
  }));
}
export function earningsMarks(earningsDoc, symbol) {
  const ev = earningsDoc?.bySymbol?.[symbol];
  if (!ev?.date) return [];
  return [{
    id: `earnings-${symbol}-${ev.date}`,
    time: new Date(ev.date + 'T16:00:00Z').getTime(),
    title: `${symbol} earnings`,
    glyph: { color: '#3b82f6', letter: 'E' },
    tooltip: `Earnings ${ev.date} ${ev.time || ''} EPS est ${ev.epsForecast || 'n/a'}`,
    group: 'earnings',
  }];
}
export function newsMarks(news, symbol) {
  return (news || []).filter((n) => n.time).slice(0, 20).map((n, i) => ({
    id: `news-${symbol}-${n.time}-${i}`,
    time: n.time,
    title: n.title || `${symbol} news`,
    glyph: { color: '#a855f7', letter: 'N' },
    tooltip: n.title || '',
    group: 'news',
  }));
}
export function saveDrawingsForSymbol(symbol, doc) {
  if (!symbol || !doc) return;
  const all = lsGet(LS_DRAWINGS, {});
  all[symbol] = doc; lsSet(LS_DRAWINGS, all);
}
export function loadDrawingsForSymbol(symbol) { return lsGet(LS_DRAWINGS, {})[symbol] || null; }

// ── UI ──
export class ChartToolsUI {
  constructor({ api, c7, getTab, reloadChart, alerts }) {
    this.api = api; this.c7 = c7; this.getTab = getTab;
    this.reloadChart = reloadChart; this.alerts = alerts;
    this.samples = []; this.cursor = null; this.alertLines = [];
    this.compare = lsGet(LS_COMPARE, []); this.compareHandles = {};
    this.replayTimer = null;
  }

  wire() {
    const bar = document.createElement('div');
    bar.id = 'chart-tools-bar';
    bar.innerHTML = `
      <button type="button" id="ct-ext" title="Extended hours (pre/post) for intraday — Yahoo includePrePost; daily stays regular session">EXT</button>
      <span class="ct-sep"></span>
      <input id="ct-compare-input" placeholder="Compare e.g. SPY" aria-label="Compare symbol" maxlength="12">
      <button type="button" id="ct-compare-add">+ Compare</button>
      <span id="ct-compare-chips"></span>
      <span class="ct-sep"></span>
      <button type="button" id="ct-replay-start" title="Bar replay from 60 bars ago">▶ Replay</button>
      <button type="button" id="ct-replay-step" hidden>Step</button>
      <button type="button" id="ct-replay-play" hidden>Play</button>
      <select id="ct-replay-speed" hidden aria-label="Replay speed"><option value="2000">0.5x</option><option value="1000" selected>1x</option><option value="400">2.5x</option><option value="150">6x</option></select>
      <button type="button" id="ct-replay-stop" hidden>Stop</button>
      <span id="ct-replay-state" class="num"></span>
      <span class="ct-sep"></span>
      <button type="button" id="ct-journal" title="Trade journal markers on chart">Journal</button>
      <span id="ct-marks-note" title="Earnings + news timeline marks"></span>`;
    document.getElementById('tabstrip')?.appendChild(bar);
    const style = document.createElement('style');
    style.textContent = `
      #chart-tools-bar{display:flex;align-items:center;gap:5px;padding:2px 6px;flex-wrap:wrap}
      #chart-tools-bar button,#chart-tools-bar input,#chart-tools-bar select{font:inherit;font-size:12px;color:var(--muted);background:var(--bg);border:1px solid var(--border);border-radius:4px;padding:2px 7px;height:24px}
      #chart-tools-bar button{cursor:pointer}#chart-tools-bar button.on{color:var(--accent);border-color:var(--accent)}
      #ct-compare-input{width:110px}.ct-sep{width:1px;height:16px;background:var(--border)}
      .ct-chip{border:1px solid var(--border);border-radius:10px;padding:1px 7px;font-size:11px;color:var(--text);cursor:pointer;background:var(--panel)}
      #ct-plus{position:absolute;right:70px;z-index:30;width:22px;height:22px;border-radius:50%;border:1px solid var(--accent);background:var(--panel);color:var(--accent);font-size:15px;line-height:1;cursor:pointer;display:none;align-items:center;justify-content:center;padding:0}
      .ct-alert-line{position:absolute;left:0;right:64px;height:0;border-top:1px dashed #f59e0b;z-index:25;cursor:ns-resize}
      .ct-alert-tag{position:absolute;right:66px;transform:translateY(-50%);background:#f59e0b;color:#111;font-size:10px;font-family:var(--mono);padding:0 4px;border-radius:2px;cursor:ns-resize;z-index:26}
      #ct-journal-panel{position:fixed;right:16px;top:90px;z-index:80;background:var(--panel);border:1px solid var(--border);border-radius:6px;padding:12px;width:300px;box-shadow:0 8px 30px rgba(0,0,0,.5)}
      #ct-journal-panel h3{margin:0 0 8px;font-size:13px;color:var(--text)}
      #ct-journal-panel input,#ct-journal-panel select{width:100%;margin:2px 0 6px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:4px 6px;font:inherit;font-size:12px;box-sizing:border-box}
      .ct-jrow{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);padding:3px 0;border-top:1px solid var(--border)}
    `;
    document.head.appendChild(style);

    const extBtn = bar.querySelector('#ct-ext');
    const paintExt = () => extBtn.classList.toggle('on', extHoursOn());
    paintExt();
    extBtn.onclick = async () => {
      try { localStorage.setItem(LS_EXT, extHoursOn() ? '0' : '1'); } catch { /* */ }
      paintExt();
      toast(extHoursOn() ? 'Extended hours ON (intraday pre/post, Yahoo)' : 'Extended hours OFF (regular session)');
      await this.reloadChart();
      this.refreshOverlays();
    };

    bar.querySelector('#ct-compare-add').onclick = () => this.addCompare(bar.querySelector('#ct-compare-input').value);
    bar.querySelector('#ct-compare-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.addCompare(e.target.value); });
    this.paintCompareChips();

    bar.querySelector('#ct-replay-start').onclick = () => this.replayStart();
    bar.querySelector('#ct-replay-step').onclick = () => { this.activeChart()?.chart?.replay?.step(); this.paintReplay(); };
    bar.querySelector('#ct-replay-play').onclick = (e) => this.replayPlayPause(e.target);
    bar.querySelector('#ct-replay-stop').onclick = () => this.replayStop();
    bar.querySelector('#ct-journal').onclick = () => this.toggleJournal();

    // plus button on crosshair + alert drag lines, attached per pane canvas
    document.addEventListener('pointermove', (e) => this.onPointerMove(e), { passive: true });
  }

  activePane() { return this.c7.panes?.[this.c7.tab?.activePane || 0] || this.c7.panes?.[0]; }
  activeChart() { return this.activePane()?.chart; }

  ensurePlus() {
    const pane = this.activePane(); if (!pane) return null;
    const canvas = pane.el.querySelector('.cell-canvas'); if (!canvas) return null;
    let plus = canvas.querySelector('#ct-plus');
    if (!plus) {
      plus = document.createElement('button');
      plus.type = 'button'; plus.id = 'ct-plus'; plus.textContent = '+';
      plus.title = 'Create price alert at crosshair price';
      plus.setAttribute('aria-label', 'Create alert at crosshair price');
      plus.onclick = (e) => { e.stopPropagation(); this.createAlertAtCursor(); };
      canvas.appendChild(plus);
    }
    return { plus, canvas };
  }

  onPointerMove(e) {
    const pane = this.activePane(); if (!pane) return;
    const canvas = pane.el.querySelector('.cell-canvas'); if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right - 64 && e.clientY >= r.top && e.clientY <= r.bottom;
    const got = this.ensurePlus(); if (!got) return;
    const chart = pane.chart;
    if (!inside || chart.cursorPrice == null) { got.plus.style.display = 'none'; return; }
    const y = e.clientY - r.top;
    this.cursor = { y, price: chart.cursorPrice, time: chart.cursorTime || null };
    this.samples.push({ y, price: chart.cursorPrice });
    if (this.samples.length > 40) this.samples.shift();
    got.plus.style.display = 'flex';
    got.plus.style.top = `${y - 11}px`;
    got.plus.title = `Alert at ${round2(chart.cursorPrice)}`;
    this.paintAlertLines();
  }

  async createAlertAtCursor() {
    const sym = this.getTab()?.symbol;
    const price = this.cursor?.price ?? this.activeChart()?.cursorPrice;
    if (!sym || price == null) { toast('Hover the chart first'); return; }
    let last = null;
    try { last = (await this.api.quote(sym)).price; } catch { /* */ }
    const body = { symbol: sym, type: alertTypeFor(price, last), value: round2(price), repeat: 'once', note: 'Crosshair +' };
    if (this.api.state.serverOk) {
      try { await this.api.alertCreate(body); toast(`Alert ${sym} ${body.type === 'price_up' ? 'above' : 'below'} ${body.value}`); }
      catch { toast('Alert create failed'); return; }
    } else {
      this.alerts?.open({ symbol: sym, type: body.type, value: body.value });
      return;
    }
    await this.loadAlertLines();
  }

  async loadAlertLines() {
    this.alertLines = [];
    if (!this.api.state.serverOk) return;
    try {
      const a = await this.api.alertsList();
      const sym = this.getTab()?.symbol;
      this.alertLines = (a.alerts || []).filter((x) => x.symbol === sym && x.status === 'active' && String(x.type).startsWith('price_'));
    } catch { /* */ }
    this.paintAlertLines(true);
  }

  paintAlertLines(rebuild = false) {
    const pane = this.activePane(); if (!pane) return;
    const canvas = pane.el.querySelector('.cell-canvas'); if (!canvas) return;
    const scale = fitPriceScale(this.samples);
    if (rebuild) canvas.querySelectorAll('.ct-alert-line,.ct-alert-tag').forEach((n) => n.remove());
    if (!scale) return;
    for (const a of this.alertLines) {
      let line = canvas.querySelector(`[data-alert-line="${a.id}"]`);
      let tag = canvas.querySelector(`[data-alert-tag="${a.id}"]`);
      if (!line) {
        line = document.createElement('div'); line.className = 'ct-alert-line'; line.dataset.alertLine = a.id;
        tag = document.createElement('div'); tag.className = 'ct-alert-tag'; tag.dataset.alertTag = a.id;
        canvas.append(line, tag);
        const drag = (ev) => this.dragAlert(ev, a, canvas);
        line.addEventListener('pointerdown', drag); tag.addEventListener('pointerdown', drag);
      }
      const y = scale.yAtPrice(Number(a.value));
      line.style.top = `${y}px`; tag.style.top = `${y}px`;
      tag.textContent = `${round2(Number(a.value))}`;
      const vis = y > 0 && y < canvas.clientHeight;
      line.style.display = vis ? '' : 'none'; tag.style.display = vis ? '' : 'none';
    }
  }

  dragAlert(ev, alert, canvas) {
    ev.preventDefault(); ev.stopPropagation();
    const scale = fitPriceScale(this.samples); if (!scale) return;
    const r = canvas.getBoundingClientRect();
    const move = (e) => {
      const price = round2(scale.priceAtY(e.clientY - r.top));
      alert.value = price;
      this.paintAlertLines();
    };
    const up = async () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      let last = null;
      try { last = (await this.api.quote(alert.symbol)).price; } catch { /* */ }
      try {
        await this.api.alertUpdate(alert.id, { value: alert.value, type: alertTypeFor(alert.value, last) });
        toast(`Alert moved to ${alert.value}`);
      } catch { toast('Alert move failed'); }
      this.loadAlertLines();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  // ── compare ──
  paintCompareChips() {
    const el = document.getElementById('ct-compare-chips'); if (!el) return;
    el.innerHTML = this.compare.map((s) => `<span class="ct-chip" data-cmp="${s}" title="Remove compare">${s} ×</span>`).join(' ');
    el.querySelectorAll('[data-cmp]').forEach((c) => { c.onclick = () => this.removeCompare(c.dataset.cmp); });
  }
  async addCompare(raw) {
    const sym = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z0-9.^=-]{1,12}$/.test(sym)) { toast('Enter a compare symbol'); return; }
    if (!this.compare.includes(sym)) { this.compare.push(sym); lsSet(LS_COMPARE, this.compare); }
    this.paintCompareChips();
    await this.refreshCompare();
  }
  removeCompare(sym) {
    this.compare = this.compare.filter((s) => s !== sym); lsSet(LS_COMPARE, this.compare);
    try { this.compareHandles[sym]?.remove(); } catch { /* */ }
    delete this.compareHandles[sym];
    this.paintCompareChips();
  }
  async refreshCompare() {
    const pane = this.activePane(); const tab = this.getTab();
    if (!pane || !tab || !pane.bars?.length) return;
    for (const sym of this.compare) {
      try {
        const j = await this.api.bars(sym, tab.timeframe, { timeoutMs: 8000 });
        const series = buildCompareSeries(pane.bars, j.bars || []);
        const pine = buildComparePine(sym, series, pane.bars);
        if (!pine) { toast(`Compare ${sym}: no overlapping bars`); continue; }
        try { this.compareHandles[sym]?.remove(); } catch { /* */ }
        this.compareHandles[sym] = pane.chart.runPine(pine);
      } catch { toast(`Compare ${sym} failed to load`); }
    }
  }

  // ── replay ──
  paintReplay() {
    const st = this.activeChart()?.chart?.replay?.state;
    const on = !!(st && (st.active || st.playing || st.currentTime));
    for (const id of ['ct-replay-step', 'ct-replay-play', 'ct-replay-speed', 'ct-replay-stop']) {
      const el = document.getElementById(id); if (el) el.hidden = !on;
    }
    const label = document.getElementById('ct-replay-state');
    if (label) label.textContent = on && st.currentTime ? `Replay ${new Date(st.currentTime).toISOString().slice(0, 10)}` : '';
    const play = document.getElementById('ct-replay-play');
    if (play) play.textContent = st?.playing ? 'Pause' : 'Play';
  }
  async replayStart() {
    const pane = this.activePane(); if (!pane?.bars?.length) { toast('No bars loaded'); return; }
    const from = pane.bars[Math.max(0, pane.bars.length - 60)].time;
    try { await pane.chart.chart.replay.start({ from }); } catch (e) { toast('Replay unavailable: ' + e.message); return; }
    this.paintReplay();
    toast('Replay: Step / Play to reveal bars');
  }
  replayPlayPause() {
    const replay = this.activeChart()?.chart?.replay; if (!replay) return;
    if (replay.state?.playing) replay.pause();
    else replay.play(Number(document.getElementById('ct-replay-speed')?.value || 1000));
    setTimeout(() => this.paintReplay(), 50);
  }
  replayStop() { try { this.activeChart()?.chart?.replay?.stop(); } catch { /* */ } setTimeout(() => this.paintReplay(), 50); }

  // ── journal + marks ──
  toggleJournal() {
    let panel = document.getElementById('ct-journal-panel');
    if (panel) { panel.remove(); return; }
    const sym = this.getTab()?.symbol || '';
    panel = document.createElement('div'); panel.id = 'ct-journal-panel';
    panel.innerHTML = `<h3>Trade Journal — ${sym}</h3>
      <input type="date" id="ct-j-date" value="${new Date().toISOString().slice(0, 10)}">
      <select id="ct-j-side"><option value="buy">Buy</option><option value="sell">Sell</option></select>
      <input type="number" step="any" id="ct-j-price" placeholder="Price">
      <input type="number" step="any" id="ct-j-qty" placeholder="Qty">
      <input id="ct-j-note" placeholder="Note">
      <button type="button" id="ct-j-add" class="btn-primary">Add marker</button>
      <div id="ct-j-list"></div>
      <div style="font-size:11px;color:var(--subtle);margin-top:6px">Markers: B/S journal · E earnings · N news (Yahoo, if available)</div>`;
    document.body.appendChild(panel);
    const renderList = () => {
      const entries = lsGet(LS_JOURNAL, []).filter((e) => e.symbol === sym);
      panel.querySelector('#ct-j-list').innerHTML = entries.map((e) =>
        `<div class="ct-jrow"><span>${e.date} ${e.side} ${e.qty || ''} @ ${e.price}</span><button type="button" data-del="${e.id}">×</button></div>`).join('') || '<div class="ct-jrow">No entries</div>';
      panel.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = () => { lsSet(LS_JOURNAL, lsGet(LS_JOURNAL, []).filter((x) => String(x.id) !== b.dataset.del)); renderList(); this.refreshMarks(); };
      });
    };
    renderList();
    panel.querySelector('#ct-j-add').onclick = () => {
      const entry = {
        id: Date.now(), symbol: sym,
        date: panel.querySelector('#ct-j-date').value,
        side: panel.querySelector('#ct-j-side').value,
        price: Number(panel.querySelector('#ct-j-price').value),
        qty: Number(panel.querySelector('#ct-j-qty').value) || null,
        note: panel.querySelector('#ct-j-note').value.trim(),
      };
      if (!entry.date || !(entry.price > 0)) { toast('Journal: date + price required'); return; }
      const all = lsGet(LS_JOURNAL, []); all.push(entry); lsSet(LS_JOURNAL, all);
      renderList(); this.refreshMarks(); toast('Journal marker added');
    };
  }

  async refreshMarks() {
    const pane = this.activePane(); const sym = this.getTab()?.symbol;
    const marks = pane?.chart?.chart?.marks;
    if (!marks || !sym) return;
    try {
      marks.defineGroup({ id: 'journal', label: 'Journal' });
      marks.defineGroup({ id: 'earnings', label: 'Earnings' });
      marks.defineGroup({ id: 'news', label: 'News' });
    } catch { /* */ }
    let earnings = null; let news = [];
    try { earnings = await this.api.earnings(); } catch { /* */ }
    try { news = (await this.api.news(sym))?.news || []; } catch { /* honest empty */ }
    const all = [
      ...journalMarks(lsGet(LS_JOURNAL, []), sym),
      ...earningsMarks(earnings, sym),
      ...newsMarks(news, sym),
    ];
    try { marks.set(all); } catch (e) { console.warn('marks failed', e); }
    const note = document.getElementById('ct-marks-note');
    if (note) note.textContent = all.length ? `${all.length} marks` : '';
  }

  async refreshOverlays() {
    this.samples = [];
    await Promise.allSettled([this.loadAlertLines(), this.refreshCompare(), this.refreshMarks()]);
  }
}
