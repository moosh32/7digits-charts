// cot-drawer.js — Reusable COT Detail Drawer ("a whole world" on card click).
// Pure SVG 3-year (156w) net positioning chart with zero line, p10/p90 crowded-zone shading,
// weekly-change histogram bars, interactive hover crosshair, 0-100 percentile gauge,
// Shapiro-style plain-English "How to read this", and last-12-weeks history table.
// Zero external dependencies; keyboard accessible (Esc / backdrop close, focus return).
import { iconSvg } from './icons.js';
import { formatSnapshotDate } from './metrics.js';
import {
  computeGaugeState,
  describeCotVerdict,
  buildHowToRead,
} from '../../worker/lib/cot-engine.mjs';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtCotContracts(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs).toLocaleString('en-US')}`;
}

export function fmtCotExact(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const sign = n < 0 ? '−' : '';
  return `${sign}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

export function fmtCotSignedExact(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

export function fmtCotOrdinal(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = Math.round(n) % 100;
  return `${Math.round(n)}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

// Pure chart geometry helper (unit-testable, zero DOM).
export function computeCotChartGeometry(inst, opts = {}) {
  const width = opts.width || 620;
  const height = opts.height || 236;
  const padL = 56;
  const padR = 14;
  const padT = 14;
  const histH = 40;
  const gapH = 8;
  const padB = 24;
  const plotW = width - padL - padR;
  const priceH = height - padT - histH - gapH - padB;
  const histTop = padT + priceH + gapH;

  const raw = Array.isArray(inst?.history) ? inst.history : [];
  const pts = raw.map((p, idx) => {
    const prevNet = idx > 0 ? Number(raw[idx - 1][1]) : Number(p[1]);
    const net = Number(p[1]);
    const wow = p.length >= 3 && Number.isFinite(Number(p[2])) ? Number(p[2]) : (net - prevNet);
    return { date: String(p[0]), net, wow };
  }).filter((p) => Number.isFinite(p.net));

  if (!pts.length) {
    return { empty: true, width, height, pts: [] };
  }

  const nets = pts.map((p) => p.net);
  const refs = [0];
  if (typeof inst?.p10 === 'number') refs.push(inst.p10);
  if (typeof inst?.p90 === 'number') refs.push(inst.p90);
  let yMin = Math.min(...nets, ...refs);
  let yMax = Math.max(...nets, ...refs);
  const span = (yMax - yMin) || Math.max(Math.abs(yMax), 1);
  const padY = span * 0.08;
  yMin -= padY;
  yMax += padY;

  const xOf = (i) => padL + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW);
  const yOf = (v) => padT + (1 - (v - yMin) / (yMax - yMin)) * priceH;
  const zeroY = yOf(0);
  const p90Y = typeof inst?.p90 === 'number' ? yOf(inst.p90) : null;
  const p10Y = typeof inst?.p10 === 'number' ? yOf(inst.p10) : null;

  const maxAbsWow = Math.max(...pts.map((p) => Math.abs(p.wow || 0)), 1);
  const barW = Math.max(1.5, Math.min(6, (plotW / pts.length) * 0.68));
  const histMidY = histTop + histH / 2;

  const mapped = pts.map((p, i) => ({
    ...p,
    x: +xOf(i).toFixed(1),
    y: +yOf(p.net).toFixed(1),
    barH: +Math.max(1, (Math.abs(p.wow || 0) / maxAbsWow) * (histH / 2 - 2)).toFixed(1),
  }));

  const linePoints = mapped.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPoints = `${mapped[0].x},${Math.min(padT + priceH, Math.max(padT, zeroY)).toFixed(1)} ${linePoints} ${mapped[mapped.length - 1].x},${Math.min(padT + priceH, Math.max(padT, zeroY)).toFixed(1)}`;

  return {
    empty: false,
    width,
    height,
    padL,
    padR,
    padT,
    padB,
    plotW,
    priceH,
    histTop,
    histH,
    histMidY,
    barW,
    yMin,
    yMax,
    zeroY,
    p90Y,
    p10Y,
    pts: mapped,
    linePoints,
    areaPoints,
  };
}

function renderCotChartSvg(inst) {
  const g = computeCotChartGeometry(inst);
  if (g.empty) {
    return `<div class="cotd-chart-empty">No weekly net-position history available.</div>`;
  }
  const stroke = inst.crowdingTone === 'extreme-long' ? '#22C55E'
    : inst.crowdingTone === 'extreme-short' ? '#EF4444'
    : '#C9A227';
  const fill = inst.crowdingTone === 'extreme-long' ? 'rgba(34,197,94,0.10)'
    : inst.crowdingTone === 'extreme-short' ? 'rgba(239,68,68,0.10)'
    : 'rgba(201,162,39,0.08)';

  const last = g.pts[g.pts.length - 1];
  const tickIdxs = g.pts.length >= 4
    ? [0, Math.floor(g.pts.length / 3), Math.floor((g.pts.length * 2) / 3), g.pts.length - 1]
    : [0, g.pts.length - 1];
  const uniqueTicks = [...new Set(tickIdxs)];

  const yTicks = [g.yMax, 0, g.yMin].filter((v, i, a) => i === 0 || Math.abs(v - a[i - 1]) > (g.yMax - g.yMin) * 0.08);
  const yOf = (v) => g.padT + (1 - (v - g.yMin) / (g.yMax - g.yMin)) * g.priceH;

  return `
    <div class="cotd-chart-wrap" id="cotd-chart-wrap">
      <div class="cotd-chart-readout num" id="cotd-chart-readout">
        <span class="muted">Hover chart to inspect week</span>
        <span>Latest <b>${esc(last.date)}</b> · Net <b>${fmtCotContracts(last.net)}</b> · WoW <b>${fmtCotContracts(last.wow)}</b></span>
      </div>
      <svg class="cotd-chart-svg" id="cotd-chart-svg" viewBox="0 0 ${g.width} ${g.height}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Net positioning history chart">
        <!-- Crowded zone shading (top >= 90th pct, bottom <= 10th pct) -->
        ${g.p90Y != null ? `<rect x="${g.padL}" y="${g.padT}" width="${g.plotW}" height="${Math.max(0, g.p90Y - g.padT).toFixed(1)}" fill="rgba(34,197,94,0.09)" />` : ''}
        ${g.p10Y != null ? `<rect x="${g.padL}" y="${g.p10Y.toFixed(1)}" width="${g.plotW}" height="${Math.max(0, g.padT + g.priceH - g.p10Y).toFixed(1)}" fill="rgba(239,68,68,0.09)" />` : ''}

        <!-- p90 / p10 reference lines -->
        ${g.p90Y != null ? `<line x1="${g.padL}" x2="${g.padL + g.plotW}" y1="${g.p90Y.toFixed(1)}" y2="${g.p90Y.toFixed(1)}" stroke="rgba(34,197,94,0.45)" stroke-dasharray="3 3" stroke-width="1" />` : ''}
        ${g.p10Y != null ? `<line x1="${g.padL}" x2="${g.padL + g.plotW}" y1="${g.p10Y.toFixed(1)}" y2="${g.p10Y.toFixed(1)}" stroke="rgba(239,68,68,0.45)" stroke-dasharray="3 3" stroke-width="1" />` : ''}

        <!-- Zero line -->
        <line x1="${g.padL}" x2="${g.padL + g.plotW}" y1="${g.zeroY.toFixed(1)}" y2="${g.zeroY.toFixed(1)}" stroke="rgba(244,244,245,0.38)" stroke-width="1" />

        <!-- Area + Net positioning line -->
        <polygon points="${g.areaPoints}" fill="${fill}" />
        <polyline points="${g.linePoints}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />
        <circle cx="${last.x}" cy="${last.y}" r="3.4" fill="${stroke}" />

        <!-- Weekly change histogram track -->
        <line x1="${g.padL}" x2="${g.padL + g.plotW}" y1="${g.histMidY.toFixed(1)}" y2="${g.histMidY.toFixed(1)}" stroke="rgba(255,255,255,0.12)" stroke-width="1" />
        ${g.pts.map((p) => {
          const up = (p.wow || 0) >= 0;
          const y = up ? g.histMidY - p.barH : g.histMidY;
          return `<rect x="${(p.x - g.barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${g.barW.toFixed(1)}" height="${p.barH}" fill="${up ? 'rgba(34,197,94,0.55)' : 'rgba(239,68,68,0.55)'}" />`;
        }).join('')}

        <!-- Y-axis ticks -->
        ${yTicks.map((v) => {
          const y = yOf(v);
          return `<text x="${g.padL - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#71717A" font-size="9.5" font-family="ui-monospace, monospace">${fmtCotContracts(v)}</text>`;
        }).join('')}
        <text x="${g.padL - 7}" y="${(g.histMidY + 3).toFixed(1)}" text-anchor="end" fill="#52525B" font-size="8.5">WoW</text>

        <!-- Zone labels inside plot -->
        ${g.p90Y != null ? `<text x="${g.padL + 4}" y="${Math.max(g.padT + 10, g.p90Y - 3).toFixed(1)}" fill="rgba(34,197,94,0.8)" font-size="8.5" font-weight="600">90th (${fmtCotContracts(inst.p90)})</text>` : ''}
        ${g.p10Y != null ? `<text x="${g.padL + 4}" y="${Math.min(g.padT + g.priceH - 3, g.p10Y + 10).toFixed(1)}" fill="rgba(239,68,68,0.8)" font-size="8.5" font-weight="600">10th (${fmtCotContracts(inst.p10)})</text>` : ''}

        <!-- X-axis date ticks -->
        ${uniqueTicks.map((idx) => {
          const p = g.pts[idx];
          const anchor = idx === 0 ? 'start' : idx === g.pts.length - 1 ? 'end' : 'middle';
          return `<text x="${p.x}" y="${g.height - 6}" text-anchor="${anchor}" fill="#71717A" font-size="9.5" font-family="ui-monospace, monospace">${p.date.slice(0, 7)}</text>`;
        }).join('')}

        <!-- Hover crosshair -->
        <line id="cotd-xhair" x1="0" x2="0" y1="${g.padT}" y2="${g.histTop + g.histH}" stroke="rgba(201,162,39,0.7)" stroke-width="1" stroke-dasharray="2 2" visibility="hidden" />
        <circle id="cotd-xdot" cx="0" cy="0" r="4" fill="#F4F4F5" stroke="${stroke}" stroke-width="1.8" visibility="hidden" />
      </svg>
    </div>
  `;
}

export class CotDrawer {
  constructor(opts = {}) {
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.onOpenMarketEnv = opts.onOpenMarketEnv || null;
    this.isOpen = false;
    this.activeInst = null;
    this.meta = null;
    this._lastFocus = null;
    this._overlay = null;
    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        e.preventDefault();
        this.close();
      }
    };
  }

  open(inst, meta = {}) {
    if (!inst) return false;
    this.activeInst = inst;
    this.meta = meta || {};
    this.isOpen = true;
    if (typeof document === 'undefined') return true;
    this._lastFocus = document.activeElement;
    this._mount();
    document.addEventListener('keydown', this._onKeyDown);
    return true;
  }

  close() {
    if (!this.isOpen) return false;
    this.isOpen = false;
    this.activeInst = null;
    if (typeof document === 'undefined') return true;
    document.removeEventListener('keydown', this._onKeyDown);
    if (this._overlay) {
      this._overlay.remove();
      this._overlay = null;
    }
    if (this._lastFocus && typeof this._lastFocus.focus === 'function') {
      try { this._lastFocus.focus(); } catch { /* ignore */ }
    }
    return true;
  }

  _mount() {
    if (this._overlay) this._overlay.remove();
    const inst = this.activeInst;
    const meta = this.meta || {};
    const gauge = computeGaugeState(inst.percentile3y);
    const verdict = inst.verdict || describeCotVerdict({ net: inst.net, percentile3y: inst.percentile3y });
    const howToRead = Array.isArray(inst.howToRead) && inst.howToRead.length
      ? inst.howToRead
      : buildHowToRead({
          name: inst.name,
          traderGroup: inst.traderGroup,
          net: inst.net,
          weeklyChange: inst.weeklyChange,
          percentile3y: inst.percentile3y,
          p10: inst.p10,
          p90: inst.p90,
          weeksInHistory: inst.weeksInHistory,
        });
    const recentWeeks = Array.isArray(inst.recentWeeks) ? inst.recentWeeks : [];
    const wks = inst.weeksInHistory || inst.history?.length || 0;
    const horizonTag = wks >= 140 ? `3Y (${wks} weeks)` : `${wks} weeks (partial < 3Y)`;
    const repDate = inst.reportDate ? formatSnapshotDate(`${inst.reportDate}T12:00:00Z`) : '—';
    const isLong = (inst.net ?? 0) >= 0;

    const overlay = document.createElement('div');
    overlay.className = 'cotd-backdrop';
    overlay.id = 'cot-detail-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', `${inst.name} COT positioning details`);

    overlay.innerHTML = `
      <aside class="cotd-panel">
        <!-- Header -->
        <header class="cotd-head">
          <div class="cotd-head-main">
            <div class="cotd-title-row">
              <span class="cotd-key">${esc(inst.key)}</span>
              <h2 class="cotd-title">${esc(inst.name)}</h2>
              ${inst.extreme ? `<span class="me-cot-badge tone-${esc(inst.crowdingTone)}">EXTREME · ${esc(inst.crowding)}</span>` : `<span class="me-cot-badge">NOISE</span>`}
            </div>
            <div class="cotd-sub num">${esc(inst.traderGroup)} · Report ${esc(repDate)} · Weekly CFTC (usually Tue/Wed positions, Fri release · <b>Not real-time</b>)</div>
          </div>
          <div class="cotd-head-actions">
            ${inst.ticker ? `<button type="button" class="btn-primary cotd-ws-btn" id="cotd-open-ws">${iconSvg('workspace', { size: 13 })} Open ${esc(inst.ticker)} Chart</button>` : ''}
            ${this.onOpenMarketEnv && meta.fromGamePlan ? `<button type="button" class="btn-ghost" id="cotd-open-me">All 10 COT</button>` : ''}
            <button type="button" class="cotd-close" id="cotd-close" aria-label="Close COT detail drawer">&times;</button>
          </div>
        </header>

        <div class="cotd-body">
          <!-- Verdict + Percentile Gauge -->
          <section class="cotd-hero ${inst.extreme ? `is-extreme tone-${esc(inst.crowdingTone)}` : ''}">
            <div class="cotd-hero-top">
              <div>
                <div class="cotd-kicker">3-Year Positioning Verdict (Shapiro Crowding Frame)</div>
                <div class="cotd-verdict">${esc(verdict)}</div>
                <div class="cotd-hero-stats num">
                  <span>Net <b class="${isLong ? 'loud-up' : 'loud-dn'}">${fmtCotContracts(inst.net)}</b> (${isLong ? 'Long' : 'Short'})</span>
                  <span>·</span>
                  <span>WoW <b class="${(inst.weeklyChange ?? 0) > 0 ? 'soft-up' : (inst.weeklyChange ?? 0) < 0 ? 'soft-dn' : 'muted'}">${fmtCotContracts(inst.weeklyChange)}</b></span>
                  <span>·</span>
                  <span>OI <b>${fmtCotContracts(inst.openInterest)}</b>${inst.netPctOi != null ? ` (${inst.netPctOi > 0 ? '+' : ''}${inst.netPctOi}%)` : ''}</span>
                </div>
              </div>
              <div class="cotd-pct-big num tone-${esc(gauge.zone)}">
                <span class="cotd-pct-num">${gauge.pct != null ? fmtCotOrdinal(gauge.pct) : '—'}</span>
                <span class="cotd-pct-lbl">pct · ${esc(horizonTag)}</span>
              </div>
            </div>

            <!-- 0-100 Percentile Gauge with crowded zones marked -->
            <div class="cotd-gauge" aria-label="3-year percentile gauge">
              <div class="cotd-gauge-track">
                <span class="cotd-g-zone low" title="Crowded short extreme (0–10th pct)"></span>
                <span class="cotd-g-zone mid" title="Noise / no crowding (11–89th pct)"></span>
                <span class="cotd-g-zone high" title="Crowded long / least-short extreme (90–100th pct)"></span>
                ${gauge.pct != null ? `<span class="cotd-g-needle" style="left:${gauge.pct}%"></span>` : ''}
              </div>
              <div class="cotd-gauge-labels num">
                <span class="loud-dn">0 · Crowded ≤10th</span>
                <span>50th (Median)</span>
                <span class="loud-up">≥90th Crowded · 100</span>
              </div>
            </div>
          </section>

          <!-- 3-Year (156w) Net Positioning Chart -->
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>Net Positioning History · ${esc(horizonTag)}</h3>
              <span class="cotd-sec-meta">Solid line = net contracts · Shaded bands = 10th / 90th pct · Bars = weekly change</span>
            </div>
            ${renderCotChartSvg(inst)}
          </section>

          <!-- Shapiro-style How To Read This -->
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>How to Read This</h3>
              <span class="cotd-sec-meta">Derived from actual CFTC numbers (no fabricated catalysts)</span>
            </div>
            <div class="cotd-read-grid">
              ${howToRead.map((item) => `
                <div class="cotd-read-item">
                  <span class="cotd-read-k">${esc(item.label)}</span>
                  <p class="cotd-read-v">${esc(item.text)}</p>
                </div>
              `).join('')}
            </div>
          </section>

          <!-- Last 12 Weeks History Table -->
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>Last ${recentWeeks.length || 12} Weekly Reports</h3>
              <span class="cotd-sec-meta num">Rolling percentile uses up to 156 prior weeks</span>
            </div>
            ${recentWeeks.length ? `
              <div class="cotd-table-wrap">
                <table class="cotd-table num">
                  <thead>
                    <tr>
                      <th class="l">Report Date</th>
                      <th>Long</th>
                      <th>Short</th>
                      <th>Net</th>
                      <th>WoW Chg</th>
                      <th>3Y Pct</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${recentWeeks.map((r) => {
                      const rowExtreme = r.percentile != null && (r.percentile >= 90 || r.percentile <= 10);
                      const wowCls = (r.weeklyChange ?? 0) > 0 ? 'soft-up' : (r.weeklyChange ?? 0) < 0 ? 'soft-dn' : 'muted';
                      return `
                        <tr class="${rowExtreme ? 'is-row-ext' : ''}">
                          <td class="l">${esc(r.date)}</td>
                          <td>${fmtCotExact(r.long)}</td>
                          <td>${fmtCotExact(r.short)}</td>
                          <td class="${r.net >= 0 ? 'loud-up' : 'loud-dn'}"><b>${fmtCotSignedExact(r.net)}</b></td>
                          <td class="${wowCls}">${fmtCotSignedExact(r.weeklyChange)}</td>
                          <td class="${r.percentile >= 90 ? 'loud-up' : r.percentile <= 10 ? 'loud-dn' : 'muted'}">
                            ${r.percentile != null ? fmtCotOrdinal(r.percentile) : '—'}
                            ${r.windowWeeks && r.windowWeeks < 140 ? `<small class="muted"> (${r.windowWeeks}w)</small>` : ''}
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            ` : `<div class="cotd-chart-empty">Recent weekly rows unavailable. Run: node scripts/refresh-cot-and-macro.mjs</div>`}
          </section>

          <!-- Data Provenance Footer -->
          <footer class="cotd-foot num">
            <strong>Source:</strong> ${esc(meta.source || (inst.report === 'disagg' ? 'CFTC Disaggregated Futures Only' : 'CFTC TFF Futures Only'))} ·
            Contract code <code>${esc(inst.code)}</code> ·
            As of <b>${esc(meta.asOf ? formatSnapshotDate(meta.asOf) : repDate)}</b> ·
            History depth: <b>${wks} weeks</b>${wks < 156 ? ' (showing all available)' : ''}.
          </footer>
        </div>
      </aside>
    `;

    document.body.appendChild(overlay);
    this._overlay = overlay;

    // Bind close / backdrop / workspace / market-env
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.close();
    });
    const closeBtn = overlay.querySelector('#cotd-close');
    if (closeBtn) {
      closeBtn.onclick = () => this.close();
      closeBtn.focus();
    }
    const wsBtn = overlay.querySelector('#cotd-open-ws');
    if (wsBtn) {
      wsBtn.onclick = () => {
        const sym = inst.ticker;
        this.close();
        this.onPickSymbol(sym);
      };
    }
    const meBtn = overlay.querySelector('#cotd-open-me');
    if (meBtn && this.onOpenMarketEnv) {
      meBtn.onclick = () => {
        this.close();
        this.onOpenMarketEnv();
      };
    }

    // Bind interactive hover crosshair on the 156w SVG chart
    this._bindChartHover(overlay, inst);
  }

  _bindChartHover(overlay, inst) {
    const svg = overlay.querySelector('#cotd-chart-svg');
    const readout = overlay.querySelector('#cotd-chart-readout');
    const xhair = overlay.querySelector('#cotd-xhair');
    const xdot = overlay.querySelector('#cotd-xdot');
    if (!svg || !readout || !xhair || !xdot) return;

    const g = computeCotChartGeometry(inst);
    if (g.empty || !g.pts.length) return;
    const defaultHtml = readout.innerHTML;

    const onMove = (e) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((e.clientX - rect.left) / rect.width) * g.width;
      const ratio = Math.max(0, Math.min(1, (svgX - g.padL) / g.plotW));
      const idx = Math.round(ratio * (g.pts.length - 1));
      const p = g.pts[idx];
      if (!p) return;
      xhair.setAttribute('x1', String(p.x));
      xhair.setAttribute('x2', String(p.x));
      xhair.setAttribute('visibility', 'visible');
      xdot.setAttribute('cx', String(p.x));
      xdot.setAttribute('cy', String(p.y));
      xdot.setAttribute('visibility', 'visible');
      const netCls = p.net >= 0 ? 'loud-up' : 'loud-dn';
      const wowCls = (p.wow || 0) > 0 ? 'soft-up' : (p.wow || 0) < 0 ? 'soft-dn' : 'muted';
      readout.innerHTML = `
        <span>Week <b>${esc(p.date)}</b></span>
        <span>Net <b class="${netCls}">${fmtCotExact(p.net)}</b> · WoW <b class="${wowCls}">${fmtCotSignedExact(p.wow)}</b></span>
      `;
    };

    const onLeave = () => {
      xhair.setAttribute('visibility', 'hidden');
      xdot.setAttribute('visibility', 'hidden');
      readout.innerHTML = defaultHtml;
    };

    svg.addEventListener('mousemove', onMove);
    svg.addEventListener('mouseleave', onLeave);
  }
}
