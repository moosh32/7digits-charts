// market-env.js — Live Market Environment & Deep Breadth Screen (Reference Screen 2).
// - Deterministic, transparent Regime Banner showing every rule input, threshold, and vote (never a black box)
// - Full-universe Deep Breadth Board: Adv/Dec, Up4/Down4, % > 10E / 20E / 21E / 50D / 200D, New Highs/Lows, A/D line status
// - Index State (SPY/QQQ/IWM): 10E / 21E / 50 distance %, 21E ATR extension, 25D O'Neil distribution days + exact qualifying dates
// - Official U.S. Treasury Daily Yield Curve card (2Y, 10Y, 30Y, 10Y-2Y spread + 90-day SVG sparkline)
// - Sector Participation Matrix (Nasdaq Screener API real classifications) — click leader ticker opens Workspace
import { iconSvg } from './icons.js';
import { formatSnapshotDate, formatSignedPct, formatPrice } from './metrics.js';
import { describeCotVerdict } from '../../worker/lib/cot-engine.mjs';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pctTone(pct) {
  if (typeof pct !== 'number') return 'neutral';
  if (pct >= 60) return 'loud-up';
  if (pct <= 35) return 'loud-dn';
  if (pct >= 50) return 'soft-up';
  if (pct <= 42) return 'soft-dn';
  return 'neutral';
}

function distTone(v) {
  if (typeof v !== 'number') return 'neutral';
  if (v >= 3) return 'loud-up';
  if (v <= -3) return 'loud-dn';
  if (v > 0) return 'soft-up';
  if (v < 0) return 'soft-dn';
  return 'neutral';
}

function sparkSvg(vals, stroke = '#3B82F6', w = 220, h = 42) {
  const clean = vals.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (clean.length < 2) return '';
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const pts = clean.map((v, i) => {
    const x = ((i / (clean.length - 1)) * (w - 4) + 2).toFixed(1);
    const y = (h - 4 - ((v - min) / span) * (h - 8)).toFixed(1);
    return `${x},${y}`;
  }).join(' ');
  const lastX = (w - 2).toFixed(1);
  const lastY = (h - 4 - ((clean[clean.length - 1] - min) / span) * (h - 8)).toFixed(1);
  return `<svg class="me-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <polyline fill="none" stroke="${stroke}" stroke-width="1.6" points="${pts}" />
    <circle cx="${lastX}" cy="${lastY}" r="2.5" fill="${stroke}" />
  </svg>`;
}

function fmtContracts(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${abs.toLocaleString('en-US')}`;
}

function fmtMacroVal(val, unit) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  if (unit === 'K') return `${val > 0 ? '+' : val < 0 ? '−' : ''}${Math.abs(val).toLocaleString('en-US')}K`;
  const s = val.toFixed(2);
  return `${s.endsWith('0') && !s.endsWith('00') ? s : s.endsWith('.00') ? val.toFixed(1) : s}${unit || ''}`;
}

function fmtMacroDelta(delta, deltaUnit) {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const abs = Math.abs(delta);
  if (deltaUnit === 'K') return `${sign}${Math.round(abs)}K MoM`;
  if (deltaUnit === 'pp') return `${sign}${abs.toFixed(2)}pp`;
  return `${sign}${abs.toFixed(2)}${deltaUnit || ''}`;
}

function ordinal(n) {
  if (typeof n !== 'number') return '—';
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export class MarketEnvUI {
  constructor(opts = {}) {
    this.api = opts.api;
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.cotDrawer = opts.cotDrawer || null;
    this.onOpenThemes = opts.onOpenThemes || null;
    this.data = null;
    this.loading = false;
    this.cotFilter = 'all'; // 'all' | 'equity' | 'macro' | 'crowded'
  }

  root() {
    return document.getElementById('market-env-view');
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    try {
      this.data = await this.api.marketEnv();
    } catch (e) {
      this.data = { error: e?.message || 'Failed to load Market Environment' };
    } finally {
      this.loading = false;
      this.render();
    }
  }

  render() {
    const root = this.root();
    if (!root) return;

    const d = this.data;
    if (this.loading && !d) {
      root.innerHTML = `<div class="me-page" aria-busy="true"><div class="me-head"><span class="skel-bar" style="width:220px;height:18px"></span><span class="skel-bar" style="width:140px;height:14px"></span></div><div class="skel">Loading Market Environment &amp; deep breadth...</div></div>`;
      return;
    }
    if (!d || d.error) {
      root.innerHTML = `<div class="me-page"><div class="sc-empty-state sc-err-box"><div class="sc-empty-title">Market Environment unavailable</div><div class="sc-empty-meta">${esc(d?.error || 'Snapshot data unavailable.')}</div><div class="sc-empty-actions"><button type="button" class="btn-primary" id="me-err-retry">Retry</button></div></div></div>`;
      root.querySelector('#me-err-retry')?.addEventListener('click', () => this.refresh(true));
      return;
    }

    const b = d.breadth;
    const reg = d.regime;
    const tr = d.treasury;
    const sectors = d.sectors?.rows || [];
    const dateStr = d.asOf ? formatSnapshotDate(d.asOf) : '—';
    const adLine = b.history?.nasdaq?.cumulativeLine || [];

    root.innerHTML = `
      <div class="me-page">
        <!-- Header -->
        <div class="me-head">
          <div>
            <h1 class="me-title">Market Environment</h1>
            <span class="me-sub num">${esc(d.universeId)} · Session ${esc(dateStr)} · ${esc(b.universe.label)}</span>
          </div>
          <div class="me-head-right">
            <span class="source-pill state-fresh">${esc(d.source)}</span>
            <button type="button" class="sc-btn" id="me-refresh">${iconSvg('refresh', { size: 12 })} Refresh</button>
          </div>
        </div>

        <!-- 1. Transparent Regime Banner + Explicit Rule Votes -->
        <section class="me-regime tone-${esc(reg.tone)}">
          <div class="me-reg-top">
            <div>
              <span class="me-reg-k">Derived Regime (${esc(reg.ruleVersion)})</span>
              <div class="me-reg-status">${esc(reg.status)}</div>
            </div>
            <div class="me-reg-score num">
              <span class="me-score-val">${reg.score ?? '—'}<small>/100</small></span>
              <span class="me-reg-tally"><b class="loud-up">${reg.bulls} bull</b> · <b class="neutral">${reg.neutrals} neutral</b> · <b class="loud-dn">${reg.bears} bear</b></span>
            </div>
          </div>
          <div class="me-rule-grid num">
            ${(reg.rules || []).map((r) => `
              <div class="me-rule-card vote-${esc(r.vote)}" title="${esc(r.detail || '')}">
                <div class="me-rc-head">
                  <span>${esc(r.label)}</span>
                  <span class="me-vote-pill vote-${esc(r.vote)}">${esc(r.vote)}</span>
                </div>
                <div class="me-rc-val">${esc(r.value)}</div>
                <div class="me-rc-thr">Rule: ${esc(r.threshold)}</div>
              </div>
            `).join('')}
          </div>
        </section>

        <!-- 2. Index State Cards: SPY / QQQ / IWM (10E / 21E / 50 dist%, 21E ATR ext, 25D O'Neil Distribution Days) -->
        <section class="me-section">
          <div class="me-sec-head">
            <h2>Index Health &amp; Distribution Days</h2>
            <span class="me-sec-note num">Source: ${esc(d.indexBarsSource || 'EOD Snapshot')} (${d.indexBarsAsOf ? esc(formatSnapshotDate(d.indexBarsAsOf)) : esc(dateStr)}) · ${esc(b.indices?.SPY?.distributionRule || '')}</span>
          </div>
          <div class="me-idx-grid">
            ${['SPY', 'QQQ', 'IWM'].map((sym) => this._renderIndexCard(b.indices?.[sym])).join('')}
          </div>
        </section>

        <!-- 3. Deep Breadth Board + Official U.S. Treasury Yield Curve -->
        <section class="me-two-col">
          <div class="me-panel">
            <div class="me-sec-head">
              <h2>Deep Breadth Board</h2>
              <span class="me-sec-note num">${esc(b.universe.label)}</span>
            </div>
            <div class="me-breadth-grid num">
              <div class="me-b-card">
                <span class="me-b-k">Advancers / Decliners</span>
                <div class="me-b-v"><span class="loud-up">${b.advancers.toLocaleString('en-US')}</span> / <span class="loud-dn">${b.decliners.toLocaleString('en-US')}</span></div>
                <span class="me-b-s">Ratio ${b.advDecRatio != null ? b.advDecRatio.toFixed(2) + 'x' : '—'} · Unch ${b.unchanged}</span>
              </div>
              <div class="me-b-card">
                <span class="me-b-k">Up 4% / Down 4%</span>
                <div class="me-b-v"><span class="loud-up">${b.up4}</span> / <span class="loud-dn">${b.down4}</span></div>
                <span class="me-b-s">Thrust Ratio ${b.upDown4Ratio != null ? b.upDown4Ratio.toFixed(2) + 'x' : '—'}</span>
              </div>
              <div class="me-b-card">
                <span class="me-b-k">New 52w Highs / Lows</span>
                <div class="me-b-v"><span class="${b.netNewHighs > 0 ? 'loud-up' : b.netNewHighs < 0 ? 'loud-dn' : 'neutral'}">${b.netNewHighs >= 0 ? '+' : ''}${b.netNewHighs}</span></div>
                <span class="me-b-s">${b.newHigh52} Highs · ${b.newLow52} Lows</span>
              </div>
              <div class="me-b-card">
                <span class="me-b-k">Cumulative A/D Line</span>
                ${adLine.length >= 2 ? `
                  ${sparkSvg(adLine.map((p) => p.cum), adLine[adLine.length - 1].cum >= adLine[0].cum ? '#22C55E' : '#EF4444', 180, 32)}
                  <span class="me-b-s">${adLine.length} sessions (/api/breadth)</span>
                ` : `
                  <div class="me-b-v"><span class="pending-chip">Pending</span></div>
                  <span class="me-b-s">${esc(d.historyStatus?.reason || 'Requires historical /api/breadth records.')}</span>
                `}
              </div>
            </div>

            <!-- % Above Moving Averages (10E / 20E / 21E / 50D / 200D) -->
            <div class="me-ma-bars num">
              ${[
                ['> 10E EMA', b.aboveEma10],
                ['> 20E EMA', b.aboveEma20],
                ['> 21E EMA', b.aboveEma21],
                ['> 50D SMA', b.aboveSma50],
                ['> 200D SMA', b.aboveSma200],
              ].map(([lbl, stat]) => {
                const p = stat?.pct;
                return `
                  <div class="me-ma-row">
                    <span class="me-ma-l">${lbl}</span>
                    <div class="me-ma-track">
                      <div class="me-ma-fill ${pctTone(p)}" style="width:${p != null ? Math.max(2, Math.min(100, p)) : 0}%"></div>
                    </div>
                    <span class="me-ma-p ${pctTone(p)}">${p != null ? p.toFixed(1) + '%' : '—'}</span>
                    <span class="me-ma-c muted">${stat?.count != null ? `${stat.count.toLocaleString('en-US')}/${stat.total.toLocaleString('en-US')}` : '—'}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Official U.S. Treasury Daily Yield Curve -->
          <div class="me-panel">
            <div class="me-sec-head">
              <h2>Rates &amp; Yield Curve</h2>
              <span class="me-sec-note num">${tr?.source ? `${esc(tr.source)} · ${esc(tr.latest?.date || '')}` : 'Pending'}</span>
            </div>
            ${tr?.latest ? `
              <div class="me-yield-grid num">
                <div class="me-b-card">
                  <span class="me-b-k">10Y Treasury</span>
                  <div class="me-b-v">${tr.latest.y10 != null ? tr.latest.y10.toFixed(2) + '%' : '—'}</div>
                  <span class="me-b-s">${tr.delta1m?.y10 != null ? `${tr.delta1m.y10 >= 0 ? '+' : ''}${Math.round(tr.delta1m.y10 * 100)}bp 1M` : '—'}</span>
                </div>
                <div class="me-b-card">
                  <span class="me-b-k">2Y Treasury</span>
                  <div class="me-b-v">${tr.latest.y2 != null ? tr.latest.y2.toFixed(2) + '%' : '—'}</div>
                  <span class="me-b-s">${tr.delta1m?.y2 != null ? `${tr.delta1m.y2 >= 0 ? '+' : ''}${Math.round(tr.delta1m.y2 * 100)}bp 1M` : '—'}</span>
                </div>
                <div class="me-b-card">
                  <span class="me-b-k">10Y − 2Y Spread</span>
                  <div class="me-b-v ${tr.latest.spread10y2y >= 0 ? 'soft-up' : 'loud-dn'}">${tr.latest.spread10y2y != null ? `${tr.latest.spread10y2y >= 0 ? '+' : ''}${Math.round(tr.latest.spread10y2y * 100)}bp` : '—'}</div>
                  <span class="me-b-s">${tr.latest.spread10y2y >= 0 ? 'Normal slope' : 'Inverted curve'}</span>
                </div>
                <div class="me-b-card">
                  <span class="me-b-k">10Y − 3M Spread</span>
                  <div class="me-b-v ${tr.latest.spread10y3m >= 0 ? 'soft-up' : 'neutral'}">${tr.latest.spread10y3m != null ? `${tr.latest.spread10y3m >= 0 ? '+' : ''}${Math.round(tr.latest.spread10y3m * 100)}bp` : '—'}</div>
                  <span class="me-b-s">3M ${tr.latest.y3m?.toFixed(2) ?? '—'}% · 30Y ${tr.latest.y30?.toFixed(2) ?? '—'}%</span>
                </div>
              </div>
              <div class="me-spark-box">
                <span class="me-b-k">10Y Yield (Trailing ${tr.history?.length || 0} sessions)</span>
                ${sparkSvg((tr.history || []).map((p) => p.y10), '#3B82F6', 420, 56)}
              </div>
            ` : `<div class="gp-pending-box"><p>Treasury yield curve XML not loaded. Run: node scripts/refresh-macro-and-holidays.mjs</p></div>`}
          </div>
        </section>

        <!-- 4. Macro Series Sparklines (BLS v1 + NY Fed EFFR; optional FRED_API_KEY) -->
        ${this._renderMacroSeries(d.macroSeries)}

        <!-- 5. CFTC COT Positioning (Simple, readable cards — weekly cadence) -->
        ${this._renderCotPanel(d.cot)}

        <!-- 6. Sector Participation Matrix (real Nasdaq Screener API classifications) -->
        <section class="me-panel">
          <div class="me-sec-head">
            <div>
              <h2>Sector Participation Matrix</h2>
              <span class="me-sec-note num">Source: ${esc(d.sectors?.metadataSource || 'Nasdaq Screener API')} · ${d.sectors?.coveragePct ?? 0}% classified (${(d.sectors?.classifiedCount || 0).toLocaleString('en-US')}/${(d.sectors?.totalStocks || 0).toLocaleString('en-US')})</span>
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              <button type="button" class="gp-cot-link" data-open-themes="rotation">Rotation Board →</button>
              <button type="button" class="gp-cot-link" data-open-themes="etfs">ETF Strength →</button>
            </div>
          </div>
          <div class="th-table-wrap">
            <table class="th-table num">
              <thead>
                <tr>
                  <th class="l">Sector</th>
                  <th>Stocks</th>
                  <th>1D</th>
                  <th>1W</th>
                  <th>1M</th>
                  <th>3M</th>
                  <th>% &gt; 20E</th>
                  <th>% &gt; 50D</th>
                  <th>% &gt; 200D</th>
                  <th>Adv / Dec</th>
                  <th class="l">Leaders</th>
                </tr>
              </thead>
              <tbody>
                ${sectors.map((s) => `
                  <tr class="th-row-static">
                    <td class="l"><b>${esc(s.name)}</b></td>
                    <td class="muted">${s.count}</td>
                    <td class="${distTone(s.chg)}">${s.chg != null ? formatSignedPct(s.chg) : '—'}</td>
                    <td class="hm-cell ${distTone(s.perf5)}">${s.perf5 != null ? formatSignedPct(s.perf5) : '—'}</td>
                    <td class="hm-cell ${distTone(s.perf21)}">${s.perf21 != null ? formatSignedPct(s.perf21) : '—'}</td>
                    <td class="hm-cell ${distTone(s.perf63)}">${s.perf63 != null ? formatSignedPct(s.perf63) : '—'}</td>
                    <td class="${pctTone(s.aboveEma20Pct)}">${s.aboveEma20Pct != null ? s.aboveEma20Pct.toFixed(0) + '%' : '—'}</td>
                    <td class="${pctTone(s.aboveSma50Pct)}">${s.aboveSma50Pct != null ? s.aboveSma50Pct.toFixed(0) + '%' : '—'}</td>
                    <td class="${pctTone(s.aboveSma200Pct)}">${s.aboveSma200Pct != null ? s.aboveSma200Pct.toFixed(0) + '%' : '—'}</td>
                    <td class="muted">${s.advancers} / ${s.decliners}</td>
                    <td class="l">
                      <div class="th-leaders">
                        ${(s.leaders || []).slice(0, 3).map((l) => `
                          <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}">${esc(l.symbol)} <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">${l.rsRating ?? '—'}</span></button>
                        `).join('')}
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    root.querySelector('#me-refresh')?.addEventListener('click', () => this.refresh());
    root.querySelectorAll('[data-sym]').forEach((el) => {
      el.onclick = () => this.onPickSymbol(el.dataset.sym);
    });
    root.querySelectorAll('[data-cot-filter]').forEach((el) => {
      el.onclick = () => {
        this.cotFilter = el.dataset.cotFilter || 'all';
        this.render();
      };
    });
    root.querySelectorAll('[data-cot-key]').forEach((el) => {
      el.onclick = () => {
        const key = el.dataset.cotKey;
        const inst = (d.cot?.instruments || []).find((i) => i.key === key);
        if (inst && this.cotDrawer) {
          this.cotDrawer.open(inst, { source: d.cot?.source, asOf: d.cot?.asOf, fromGamePlan: false });
        }
      };
    });
    root.querySelectorAll('[data-open-themes]').forEach((el) => {
      el.onclick = () => {
        if (this.onOpenThemes) this.onOpenThemes(el.dataset.openThemes || 'rotation');
      };
    });
  }

  _renderMacroSeries(ms) {
    if (!ms || !Array.isArray(ms.series) || !ms.series.length) {
      return `
        <section class="me-panel">
          <div class="me-sec-head">
            <h2>Macro Indicators</h2>
            <span class="me-sec-note">Source pending</span>
          </div>
          <div class="gp-pending-box"><p>Macro series snapshot not generated yet. Run: node scripts/refresh-cot-and-macro.mjs</p></div>
        </section>
      `;
    }

    return `
      <section class="me-panel">
        <div class="me-sec-head">
          <h2>Macro Indicators</h2>
          <span class="me-sec-note num">Source: ${esc(ms.source || 'BLS + NY Fed')} · ${ms.liveCount}/${ms.series.length} live${ms.pendingCount ? ` · ${ms.pendingCount} pending FRED_API_KEY` : ''}</span>
        </div>
        <div class="me-macro-grid num">
          ${ms.series.map((s) => {
            if (!s.available) {
              return `
                <div class="me-macro-card is-pending" title="${esc(s.reason || '')}">
                  <div class="me-mc-head">
                    <span class="me-b-k">${esc(s.label)}</span>
                    <span class="pending-chip">Pending key</span>
                  </div>
                  <div class="me-mc-val muted">—</div>
                  <div class="me-mc-reason">${esc(s.sourceSeries)} · Set <code>FRED_API_KEY</code></div>
                </div>
              `;
            }
            const vals = (s.history || []).map((p) => p[1]);
            const stroke = s.id === 'payrolls'
              ? (s.latestValue >= 0 ? '#22C55E' : '#EF4444')
              : s.id === 'unemployment' ? '#F59E0B' : '#3B82F6';
            const deltaCls = s.delta == null || s.delta === 0 ? 'muted'
              : (s.id === 'cpi_yoy' || s.id === 'core_cpi_yoy' || s.id === 'unemployment')
                ? (s.delta < 0 ? 'soft-up' : 'soft-dn')
                : (s.delta > 0 ? 'soft-up' : 'soft-dn');
            return `
              <div class="me-macro-card" title="${esc(`${s.source} (${s.sourceSeries}) · As of ${s.latestDate}`)}">
                <div class="me-mc-head">
                  <span class="me-b-k">${esc(s.label)}</span>
                  <span class="me-mc-date">${esc(s.periodLabel)}</span>
                </div>
                <div class="me-mc-val-row">
                  <span class="me-mc-val">${fmtMacroVal(s.latestValue, s.unit)}</span>
                  <span class="me-mc-delta ${deltaCls}">${fmtMacroDelta(s.delta, s.deltaUnit)}</span>
                </div>
                <div class="me-mc-spark">${sparkSvg(vals, stroke, 180, 32)}</div>
                <div class="me-mc-foot">
                  <span>${esc(s.subLabel || s.sourceSeries)}</span>
                  <span class="muted">${esc(s.source)}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  _renderCotPanel(cot) {
    if (!cot || !Array.isArray(cot.instruments) || !cot.instruments.length) {
      return `
        <section class="me-panel">
          <div class="me-sec-head">
            <h2>Speculator Positioning (CFTC COT)</h2>
            <span class="me-sec-note">Source pending</span>
          </div>
          <div class="gp-pending-box"><p>COT snapshot not generated yet. Run: node scripts/refresh-cot-and-macro.mjs</p></div>
        </section>
      `;
    }

    const filter = this.cotFilter || 'all';
    const items = cot.instruments.filter((i) => {
      if (!i.available) return false;
      if (filter === 'equity') return i.group === 'equity' || i.group === 'vol';
      if (filter === 'macro') return i.group === 'commodity' || i.group === 'macro' || i.group === 'rates' || i.group === 'crypto';
      if (filter === 'crowded') return i.extreme;
      return true;
    });
    const repDate = cot.latestReportDate ? formatSnapshotDate(`${cot.latestReportDate}T12:00:00Z`) : '—';

    return `
      <section class="me-panel" id="me-cot-section">
        <div class="me-sec-head me-cot-head">
          <div>
            <h2>Speculator Positioning (CFTC COT)</h2>
            <span class="me-sec-note num">Click any card for 3Y chart, history &amp; Shapiro read · Positions <b>${esc(repDate)}</b> · Weekly (not real-time)</span>
          </div>
          <div class="me-cot-filters">
            ${[
              ['all', `All (${cot.availableCount})`],
              ['crowded', `Crowded (${cot.crowdedCount})`],
              ['equity', 'Indices & Vol'],
              ['macro', 'Metals / Oil / FX / Rates'],
            ].map(([id, lbl]) => `
              <button type="button" class="me-cot-pill ${filter === id ? 'is-active' : ''}" data-cot-filter="${id}">${esc(lbl)}</button>
            `).join('')}
          </div>
        </div>
        <div class="me-cot-grid num">
          ${items.map((i) => this._renderCotCard(i)).join('')}
        </div>
      </section>
    `;
  }

  _renderCotCard(i) {
    const isExt = Boolean(i.extreme);
    const verdict = i.verdict || describeCotVerdict({ net: i.net, percentile3y: i.percentile3y });
    const sparkVals = (i.history || []).slice(-52).map((p) => p[1]);
    const sparkColor = isExt && i.crowdingTone === 'extreme-long' ? '#22C55E'
      : isExt && i.crowdingTone === 'extreme-short' ? '#EF4444'
      : '#52525B';
    const pctCls = isExt && i.crowdingTone === 'extreme-long' ? 'loud-up'
      : isExt && i.crowdingTone === 'extreme-short' ? 'loud-dn'
      : 'muted';
    const chg = i.weeklyChange;
    const chgTxt = chg == null || chg === 0 ? 'flat WoW' : `${chg > 0 ? '▲' : '▼'} ${fmtContracts(chg)} WoW`;

    return `
      <button type="button" class="me-cot-card is-simple ${isExt ? `is-extreme tone-${esc(i.crowdingTone)}` : 'is-noise'}" data-cot-key="${esc(i.key)}" aria-label="${esc(`${i.name}: ${verdict}, ${ordinal(i.percentile3y)} percentile. Click for details.`)}">
        <div class="cot-s-top">
          <div class="cot-s-id">
            <span class="cot-s-key">${esc(i.key)}</span>
            <span class="cot-s-name">${esc(i.name)}</span>
          </div>
          ${isExt ? `<span class="me-cot-badge tone-${esc(i.crowdingTone)}">EXTREME</span>` : ''}
        </div>

        <div class="cot-s-hero">
          <div class="cot-s-verdict ${isExt ? '' : 'is-quiet'}">${esc(verdict)}</div>
          <div class="cot-s-pct ${pctCls}">
            <span class="cot-s-pct-n">${i.percentile3y != null ? ordinal(i.percentile3y) : '—'}</span>
            <span class="cot-s-pct-l">3Y pct</span>
          </div>
        </div>

        <div class="cot-s-spark">${sparkSvg(sparkVals, sparkColor, 200, 26)}</div>

        <div class="cot-s-foot">
          <span>Net ${fmtContracts(i.net)} · ${esc(chgTxt)}</span>
          <span class="cot-s-more">Details →</span>
        </div>
      </button>
    `;
  }

  _renderIndexCard(idx) {
    if (!idx) return '';
    const dCount = idx.distributionDays25;
    const distToneCls = dCount == null ? 'neutral' : dCount >= 5 ? 'loud-dn' : dCount >= 3 ? 'warn' : 'loud-up';
    const ext = idx.extension21Atr;
    const extCls = ext == null ? 'neutral' : ext >= 2.5 ? 'warn' : ext <= -2 ? 'loud-dn' : 'soft-up';

    return `
      <div class="me-idx-card num">
        <div class="me-idx-top">
          <button type="button" class="me-idx-sym" data-sym="${esc(idx.symbol)}">
            <b>${esc(idx.symbol)}</b>
            <span>$${idx.price != null ? formatPrice(idx.price) : '—'}</span>
          </button>
          <span class="me-idx-chg ${distTone(idx.chg)}">${idx.chg != null ? formatSignedPct(idx.chg) : '—'}</span>
        </div>
        <div class="me-idx-mas">
          ${[
            ['10E', idx.ema10, idx.distFromEma10Pct, idx.aboveEma10],
            ['21E', idx.ema21, idx.distFromEma21Pct, idx.aboveEma21],
            ['50D', idx.sma50, idx.distFromSma50Pct, idx.aboveSma50],
          ].map(([lbl, val, pct, above]) => `
            <div class="me-idx-ma">
              <span class="ma-pill ${above === true ? 'up' : above === false ? 'dn' : 'pending'}">${lbl}</span>
              <span class="me-ma-num">${val != null ? formatPrice(val) : '—'}</span>
              <span class="${above === true ? 'soft-up' : above === false ? 'soft-dn' : 'muted'}">${pct != null ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%` : '—'}</span>
            </div>
          `).join('')}
        </div>
        <div class="me-idx-foot">
          <div class="me-idx-stat">
            <span class="me-b-k">21E Ext (ATR)</span>
            <b class="${extCls}">${ext != null ? `${ext >= 0 ? '+' : ''}${ext.toFixed(2)}x` : '—'}</b>
          </div>
          <div class="me-idx-stat">
            <span class="me-b-k">Dist Days (25D)</span>
            <b class="${distToneCls}">${dCount != null ? dCount : 'Pending'}</b>
          </div>
        </div>
        ${idx.distributionDates?.length ? `<div class="me-dist-dates" title="Qualifying distribution sessions (-0.2%+ on higher volume)">${idx.distributionDates.map((dt) => dt.slice(5)).join(' · ')}</div>` : ''}
      </div>
    `;
  }
}
