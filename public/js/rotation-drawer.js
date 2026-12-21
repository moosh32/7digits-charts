// rotation-drawer.js — Detail Drawer for Sector Rotation & ETF Strength rows.
// Follows the same accessible drawer pattern as cot-drawer.js (Esc / backdrop close, focus return).
// Zero external dependencies; neutral professional UI.
import { iconSvg } from './icons.js';
import { formatPrice, formatSignedPct, formatCompact, formatSnapshotDate } from './metrics.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function retCls(v, strongAt = 5) {
  if (v == null || !Number.isFinite(v)) return 'muted';
  if (v >= strongAt) return 'loud-up';
  if (v <= -strongAt) return 'loud-dn';
  if (v > 0.2) return 'soft-up';
  if (v < -0.2) return 'soft-dn';
  return 'neutral';
}

export class RotationDrawer {
  constructor(opts = {}) {
    this.onPickSymbol = opts.onPickSymbol || (() => {});
    this.onOpenSectorMembers = opts.onOpenSectorMembers || null;
    this.isOpen = false;
    this.kind = null; // 'sector' | 'etf'
    this._overlay = null;
    this._lastFocus = null;
    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        e.preventDefault();
        this.close();
      }
    };
  }

  openSector(row, rotMeta = {}) {
    if (!row) return false;
    this.kind = 'sector';
    this.isOpen = true;
    if (typeof document === 'undefined') return true;
    this._lastFocus = document.activeElement;
    this._mountSector(row, rotMeta);
    document.addEventListener('keydown', this._onKeyDown);
    return true;
  }

  openEtf(row, etfMeta = {}) {
    if (!row) return false;
    this.kind = 'etf';
    this.isOpen = true;
    if (typeof document === 'undefined') return true;
    this._lastFocus = document.activeElement;
    this._mountEtf(row, etfMeta);
    document.addEventListener('keydown', this._onKeyDown);
    return true;
  }

  openGroupDetail(row, meta = {}, membersPromise = null) {
    if (!row) return false;
    this.kind = row.kind === 'theme' ? 'theme' : 'industry';
    this.isOpen = true;
    if (typeof document === 'undefined') return true;
    this._lastFocus = document.activeElement;
    this._mountGroupDetail(row, meta, membersPromise);
    document.addEventListener('keydown', this._onKeyDown);
    return true;
  }

  close() {
    if (!this.isOpen) return false;
    this.isOpen = false;
    this.kind = null;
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

  _mountOverlay(ariaLabel, innerHtml, onAfterMount) {
    if (this._overlay) this._overlay.remove();
    const overlay = document.createElement('div');
    overlay.className = 'cotd-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', ariaLabel);
    overlay.innerHTML = `<aside class="cotd-panel">${innerHtml}</aside>`;
    document.body.appendChild(overlay);
    this._overlay = overlay;

    overlay.addEventListener('click', (e) => { if (e.target === overlay) this.close(); });
    const cls = overlay.querySelector('[data-rd-close]');
    if (cls) { cls.onclick = () => this.close(); cls.focus(); }
    overlay.querySelectorAll('[data-rd-sym]').forEach((el) => {
      el.onclick = () => {
        const sym = el.dataset.rdSym;
        this.close();
        this.onPickSymbol(sym);
      };
    });
    if (onAfterMount) onAfterMount(overlay);
  }

  _mountSector(r, meta) {
    const hs = meta?.historyStatus || { available: false, days: 0 };
    const dateStr = meta?.asOf ? formatSnapshotDate(meta.asOf) : '—';
    const ref = r.etfRef;
    const html = `
      <header class="cotd-head">
        <div class="cotd-head-main">
          <div class="cotd-title-row">
            <span class="cotd-key">#${r.rank ?? '—'}</span>
            <h2 class="cotd-title">${esc(r.name)}</h2>
            <span class="rot-q-pill tone-${esc(String(r.quadrant || '').toLowerCase())}">${esc(r.quadrant)}</span>
          </div>
          <div class="cotd-sub num">${r.count} stocks · ${esc(meta.rsVersion || 'sector-rot-v1-median-breadth')} · ${esc(dateStr)}</div>
        </div>
        <div class="cotd-head-actions">
          ${this.onOpenSectorMembers ? `<button type="button" class="btn-primary cotd-ws-btn" id="rd-open-members">View Members</button>` : ''}
          ${ref ? `<button type="button" class="btn-ghost" data-rd-sym="${esc(ref.symbol)}">${esc(ref.symbol)} Chart</button>` : ''}
          <button type="button" class="cotd-close" data-rd-close aria-label="Close sector drawer">&times;</button>
        </div>
      </header>
      <div class="cotd-body">
        <section class="cotd-hero">
          <div class="cotd-hero-top">
            <div>
              <div class="cotd-kicker">Median Member Return + Breadth Rank</div>
              <div class="cotd-verdict">${esc(r.quadrant)} · Rank #${r.rank ?? '—'}</div>
              <div class="cotd-hero-stats num">
                <span>Med 1D <b class="${retCls(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</b></span>
                <span>·</span>
                <span>Med 1M <b class="${retCls(r.perf21, 5)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</b></span>
                <span>·</span>
                <span>Med 3M <b class="${retCls(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</b></span>
                <span>·</span>
                <span>Mean 1D <b class="muted">${r.meanChg != null ? formatSignedPct(r.meanChg) : '—'}</b></span>
              </div>
            </div>
            <div class="cotd-pct-big num">
              <span class="cotd-pct-num" style="color:${r.rsRating >= 80 ? '#22C55E' : r.rsRating <= 25 ? '#EF4444' : '#F4F4F5'}">${r.rsRating ?? '—'}</span>
              <span class="cotd-pct-lbl">Sector RS</span>
            </div>
          </div>
        </section>

        <section class="cotd-sec">
          <div class="cotd-sec-head">
            <h3>Internal Breadth &amp; Reference ETF</h3>
            <span class="cotd-sec-meta">Reference ETF shown for context — not the sole rank driver</span>
          </div>
          <div class="cotd-read-grid num">
            <div class="cotd-read-item">
              <span class="cotd-read-k">Breadth (% Above MAs)</span>
              <p class="cotd-read-v">&gt;20E: <b>${r.aboveEma20Pct != null ? r.aboveEma20Pct.toFixed(1) + '%' : '—'}</b> · &gt;50D: <b>${r.aboveSma50Pct != null ? r.aboveSma50Pct.toFixed(1) + '%' : '—'}</b> · &gt;200D: <b>${r.aboveSma200Pct != null ? r.aboveSma200Pct.toFixed(1) + '%' : '—'}</b></p>
            </div>
            <div class="cotd-read-item">
              <span class="cotd-read-k">Reference ETF (${esc(ref?.symbol || 'None')})</span>
              <p class="cotd-read-v">${ref ? `1D <b class="${retCls(ref.chg, 2)}">${formatSignedPct(ref.chg)}</b> · 1M <b class="${retCls(ref.perf21, 5)}">${formatSignedPct(ref.perf21)}</b> · 3M <b class="${retCls(ref.perf63, 10)}">${formatSignedPct(ref.perf63)}</b>` : 'No dedicated SPDR sector ETF.'}</p>
            </div>
          </div>
        </section>

        <section class="cotd-sec">
          <div class="cotd-sec-head">
            <h3>Rotation History</h3>
            <span class="cotd-sec-meta">${hs.available ? `Prior snapshot: ${esc(hs.priorDate)}` : esc(hs.reason || 'History building')}</span>
          </div>
          ${r.trail?.length ? `
            <div class="cotd-table-wrap">
              <table class="cotd-table num">
                <thead><tr><th class="l">Date</th><th>Rank</th><th>RS-Ratio</th><th>RS-Mom</th></tr></thead>
                <tbody>
                  ${[...r.trail].reverse().map((t) => `
                    <tr><td class="l">${esc(t.date)}</td><td>#${t.rank ?? '—'}</td><td>${t.rsRatio}</td><td>${t.rsMomentum}</td></tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : `<div class="cotd-chart-empty">Daily rotation archive started (${hs.days || 1} day recorded). Rank Δ and RRG trail populate automatically as daily refreshes run.</div>`}
        </section>

        <section class="cotd-sec">
          <div class="cotd-sec-head"><h3>Top 3 Sector Leaders (Stock RS)</h3></div>
          <div class="th-leaders">
            ${(r.leaders || []).map((l) => `
              <button type="button" class="th-ldr-chip" data-rd-sym="${esc(l.symbol)}">
                <b>${esc(l.symbol)}</b>
                <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">RS ${l.rsRating ?? '—'}</span>
                <span class="${retCls(l.chg, 2)}">${l.chg != null ? formatSignedPct(l.chg) : '—'}</span>
              </button>
            `).join('')}
          </div>
        </section>
      </div>
    `;
    this._mountOverlay(`${r.name} rotation details`, html, (ov) => {
      const mb = ov.querySelector('#rd-open-members');
      if (mb && this.onOpenSectorMembers) {
        mb.onclick = () => {
          this.close();
          this.onOpenSectorMembers(r.name);
        };
      }
    });
  }

  _mountEtf(r, meta) {
    const dateStr = meta?.asOf ? formatSnapshotDate(meta.asOf) : '—';
    const und = r.underlying;
    const isReset = Boolean(r.levOrInv);
    const badge = r.inverse
      ? `<span class="etf-badge inv">${r.leverageMultiple ? `${r.leverageMultiple}X ` : ''}INV</span>`
      : r.leveraged
        ? `<span class="etf-badge lev">${r.leverageMultiple ? `${r.leverageMultiple}X ` : ''}LEV</span>`
        : `<span class="etf-badge cat">${esc(r.category)}</span>`;
    const sibs = Array.isArray(r.siblings) ? r.siblings : [];

    const html = `
      <header class="cotd-head">
        <div class="cotd-head-main">
          <div class="cotd-title-row">
            <span class="cotd-key">${esc(r.symbol)}</span>
            <h2 class="cotd-title">${esc(r.name)}</h2>
            ${badge}
          </div>
          <div class="cotd-sub num">${esc(meta.rsVersion || 'etf-rs-v1-spy-21-63')} · Cohort: <b>${isReset ? 'Lev/Inv ETFs' : 'Normal ETFs'}</b> · ${esc(dateStr)}</div>
        </div>
        <div class="cotd-head-actions">
          <button type="button" class="btn-primary cotd-ws-btn" data-rd-sym="${esc(r.symbol)}">${iconSvg('workspace', { size: 13 })} Open ${esc(r.symbol)} Chart</button>
          <button type="button" class="cotd-close" data-rd-close aria-label="Close ETF drawer">&times;</button>
        </div>
      </header>
      <div class="cotd-body">
        <section class="cotd-hero">
          <div class="cotd-hero-top">
            <div>
              <div class="cotd-kicker">ETF Relative Strength vs SPY (40% 21D + 60% 63D)</div>
              <div class="cotd-verdict">${r.price != null ? '$' + formatPrice(r.price) : '—'} · 1D <span class="${retCls(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</span> · 5D <span class="${retCls(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</span></div>
              <div class="cotd-hero-stats num">
                <span>$ Vol <b>${r.dollarVolume != null ? '$' + formatCompact(r.dollarVolume) : '—'}</b></span>
                <span>·</span>
                <span>Off 52wH <b>${r.offHigh52Pct != null ? r.offHigh52Pct.toFixed(1) + '%' : '—'}</b></span>
                <span>·</span>
                <span>Rank <b>#${r.rank ?? '—'}</b> (${isReset ? 'lev/inv cohort' : 'normal cohort'})</span>
              </div>
            </div>
            <div class="cotd-pct-big num">
              <span class="cotd-pct-num" style="color:${r.rsRating >= 80 ? '#22C55E' : r.rsRating <= 25 ? '#EF4444' : '#F4F4F5'}">${r.rsRating ?? '—'}</span>
              <span class="cotd-pct-lbl">ETF RS (1–99)</span>
            </div>
          </div>
        </section>

        ${isReset ? `
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>Daily-Reset Context &amp; Underlying Move</h3>
              <span class="etf-badge lev">Daily-reset product</span>
            </div>
            <div class="cotd-read-grid num">
              <div class="cotd-read-item">
                <span class="cotd-read-k">Underlying Reference (${esc(und?.ticker || 'Unmapped')})</span>
                <p class="cotd-read-v">${und
                  ? `1D <b class="${retCls(und.chg, 2)}">${formatSignedPct(und.chg)}</b> · 5D <b class="${retCls(und.perf5, 4)}">${formatSignedPct(und.perf5)}</b> · <button type="button" class="gp-cot-link" data-rd-sym="${esc(und.ticker)}">Open ${esc(und.ticker)} →</button>`
                  : 'No verified underlying ticker mapped in snapshot.'}</p>
              </div>
              <div class="cotd-read-item">
                <span class="cotd-read-k">Multi-Week Path Dependency</span>
                <p class="cotd-read-v">Primary windows: <b>1D / 5D</b>. Longer windows (1M* <b>${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</b>, 3M* <b>${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</b>) reflect daily compounding and volatility decay.</p>
              </div>
            </div>
          </section>
        ` : ''}

        <section class="cotd-sec">
          <div class="cotd-sec-head"><h3>Trailing Returns${isReset ? ' (*daily-reset distorted)' : ''}</h3></div>
          <div class="cotd-table-wrap">
            <table class="cotd-table num">
              <thead><tr><th>1D</th><th>5D (1W)</th><th>1M${isReset ? '*' : ''}</th><th>3M${isReset ? '*' : ''}</th><th>6M${isReset ? '*' : ''}</th><th>1Y${isReset ? '*' : ''}</th></tr></thead>
              <tbody>
                <tr>
                  <td class="${retCls(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</td>
                  <td class="${retCls(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</td>
                  <td class="${retCls(r.perf21, 6)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                  <td class="${retCls(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                  <td class="${retCls(r.perf126, 15)}">${r.perf126 != null ? formatSignedPct(r.perf126) : '—'}</td>
                  <td class="${retCls(r.perf252, 20)}">${r.perf252 != null ? formatSignedPct(r.perf252) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        ${sibs.length ? `
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>Other ${r.inverse ? 'Inverse' : 'Leveraged'} Funds on ${esc(und?.ticker || 'Same Underlying')} (${sibs.length})</h3>
              <span class="cotd-sec-meta">Primary row shows most liquid fund by avg $ volume</span>
            </div>
            <div class="cotd-table-wrap">
              <table class="cotd-table num">
                <thead><tr><th class="l">ETF</th><th>Mult</th><th>1D</th><th>5D</th><th>$ Vol</th></tr></thead>
                <tbody>
                  ${sibs.map((s) => `
                    <tr class="th-row" data-rd-sym="${esc(s.symbol)}">
                      <td class="l"><b>${esc(s.symbol)}</b> <span class="muted" style="font-size:10px">${esc(s.name)}</span></td>
                      <td>${s.leverageMultiple ? `${s.leverageMultiple}x` : '—'}</td>
                      <td class="${retCls(s.chg, 2)}">${s.chg != null ? formatSignedPct(s.chg) : '—'}</td>
                      <td class="${retCls(s.perf5, 4)}">${s.perf5 != null ? formatSignedPct(s.perf5) : '—'}</td>
                      <td class="muted">${s.dollarVolume != null ? '$' + formatCompact(s.dollarVolume) : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </section>
        ` : ''}
      </div>
    `;
    this._mountOverlay(`${r.symbol} ETF details`, html);
  }

  _mountGroupDetail(r, meta, membersPromise) {
    const isTheme = r.kind === 'theme';
    const dateStr = meta?.asOf ? formatSnapshotDate(meta.asOf) : '—';
    const hc = r.heatComponents || {};
    const hs = meta?.historyStatus || { available: false, days: 0 };
    const qTone = String(r.quadrant || '').toLowerCase();

    const html = `
      <header class="cotd-head">
        <div class="cotd-head-main">
          <div class="cotd-title-row">
            <span class="cotd-key">${isTheme ? esc(r.symbol) : `#${r.rank ?? '—'}`}</span>
            <h2 class="cotd-title">${esc(r.name)}</h2>
            <span class="heat-kind ${isTheme ? 'theme' : 'industry'}">${isTheme ? 'THEME' : `IND · ${r.count ?? '—'}`}</span>
            <span class="rot-q-pill tone-${esc(qTone)}">${esc(r.quadrant)}</span>
          </div>
          <div class="cotd-sub num">${isTheme ? `${esc(r.category || 'Curated ETF')} · ` : `${esc(r.sector || '')} · `}${esc(meta.heatVersion || 'heat-v2-accel')} · ${esc(dateStr)}${!isTheme && r.sizeFactor < 1 ? ` · size guard ${r.sizeFactor}x` : ''}</div>
        </div>
        <div class="cotd-head-actions">
          ${isTheme && r.symbol ? `<button type="button" class="btn-primary cotd-ws-btn" data-rd-sym="${esc(r.symbol)}">${iconSvg('workspace', { size: 13 })} Open ${esc(r.symbol)} Chart</button>` : ''}
          ${!isTheme && this.onOpenGroupMembers ? `<button type="button" class="btn-ghost" id="rd-open-grp-ws">Load in Workspace</button>` : ''}
          <button type="button" class="cotd-close" data-rd-close aria-label="Close detail drawer">&times;</button>
        </div>
      </header>
      <div class="cotd-body">
        <section class="cotd-hero">
          <div class="cotd-hero-top">
            <div>
              <div class="cotd-kicker">${isTheme ? 'Curated ETF Basket · Rotation & Heat' : 'Median Member Return + Acceleration Heat'}</div>
              <div class="cotd-verdict">${esc(r.quadrant)} · RS ${r.rsRating ?? '—'} · Heat ${r.heatScore ?? '—'}${r.crowdedVeto ? ' · Already crowded' : ''}</div>
              <div class="cotd-hero-stats num">
                <span>1D <b class="${retCls(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</b></span>
                <span>·</span>
                <span>5D <b class="${retCls(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</b></span>
                <span>·</span>
                <span>1M <b class="${retCls(r.perf21, 5)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</b></span>
                <span>·</span>
                <span>3M <b class="${retCls(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</b></span>
              </div>
              <div class="heat-drivers" style="margin-top:8px">
                ${(r.drivers || []).map((d) => `<span class="heat-chip tone-${esc(d.tone)}">${esc(d.label)}</span>`).join('')}
              </div>
            </div>
            <div class="cotd-pct-big num">
              <span class="cotd-pct-num" style="color:${(r.heatScore ?? 0) >= 75 ? '#22C55E' : (r.heatScore ?? 0) >= 60 ? '#3B82F6' : '#E6EDF3'}">${r.heatScore ?? '—'}</span>
              <span class="cotd-pct-lbl">Heat Score</span>
            </div>
          </div>
        </section>

        <section class="cotd-sec">
          <div class="cotd-sec-head">
            <h3>Heat Score Components (0–100 · heat-v2-accel)</h3>
            <span class="cotd-sec-meta">${esc(hs.available ? `Prior snapshot: ${hs.priorDate}` : `History building (${hs.bucketDays ?? 0}/2)`)}</span>
          </div>
          <div class="heat-comp-grid num">
            ${[
              ['RS Acceleration (25%)', hc.rsAcceleration],
              ['Breadth Slope/Δ (25%)', hc.breadthAcceleration],
              ['$ Vol Share vs 20d (20%)', hc.relVolShare],
              ['20d / 52w Highs (15%)', hc.newHighExpansion],
              ['Layered Leaders (15%)', hc.leaderConfirmation],
            ].map(([lbl, val]) => `
              <div class="heat-comp-item">
                <div class="heat-comp-top"><span>${lbl}</span><b>${val ?? '—'}</b></div>
                <div class="heat-bar"><span class="heat-bar-fill tone-${(val ?? 0) >= 70 ? 'hot' : (val ?? 0) >= 50 ? 'warm' : 'cool'}" style="width:${val ?? 0}%"></span></div>
              </div>
            `).join('')}
          </div>
        </section>

        ${!isTheme ? `
          <section class="cotd-sec">
            <div class="cotd-sec-head">
              <h3>Breadth, Volume Share &amp; Divergence</h3>
              <span class="cotd-sec-meta">${r.count ?? 0} stocks · Share ${r.relVolShareRatio != null ? r.relVolShareRatio.toFixed(1) + 'x vs 20d' : '—'} · ${r.atHigh52Count || 0} at 52wH</span>
            </div>
            <div class="cotd-read-grid num">
              <div class="cotd-read-item">
                <span class="cotd-read-k">Breadth Acceleration</span>
                <p class="cotd-read-v">10E rising (3d): <b>${r.ema10RisingPct != null ? Math.round(r.ema10RisingPct) + '%' : '—'}</b> · 20E rising: <b>${r.ema20RisingPct != null ? Math.round(r.ema20RisingPct) + '%' : '—'}</b> · &gt;20E: <b>${r.aboveEma20Pct != null ? Math.round(r.aboveEma20Pct) + '%' : '—'}</b></p>
              </div>
              <div class="cotd-read-item">
                <span class="cotd-read-k">Layered Leaders &amp; EW−CW</span>
                <p class="cotd-read-v">RS90+ near hi: <b>${r.rs90Breakouts ?? 0}</b> · T2 (RS75–89): <b>${r.tier2ConfirmCount ?? 0}</b> · EW−CW 1M: <b>${r.ewCwSpread21 != null ? (r.ewCwSpread21 >= 0 ? '+' : '') + r.ewCwSpread21.toFixed(1) + 'pp' : '—'}</b></p>
              </div>
            </div>
          </section>
        ` : ''}

        <section class="cotd-sec">
          <div class="cotd-sec-head">
            <h3>${isTheme ? 'Basket ETF Chart Link' : 'Members Sorted by RS (Click any ticker)'}</h3>
            <span class="cotd-sec-meta" id="rd-members-meta">${isTheme ? esc(r.symbol) : 'Loading members...'}</span>
          </div>
          <div id="rd-members-slot">
            ${isTheme ? `
              <div class="th-leaders">
                <button type="button" class="th-ldr-chip" data-rd-sym="${esc(r.symbol)}"><b>${esc(r.symbol)}</b> <span>${r.price != null ? '$' + formatPrice(r.price) : '—'}</span> <span class="${retCls(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</span></button>
              </div>
            ` : `<div class="skel" style="padding:12px">Loading ${esc(r.name)} members...</div>`}
          </div>
        </section>
      </div>
    `;

    this._mountOverlay(`${r.name} details`, html, (ov) => {
      let loadedMembers = [];
      const wsBtn = ov.querySelector('#rd-open-grp-ws');
      if (wsBtn && this.onOpenGroupMembers) {
        wsBtn.onclick = () => {
          this.close();
          this.onOpenGroupMembers(r.name, loadedMembers);
        };
      }
      if (!isTheme && membersPromise) {
        membersPromise.then((res) => {
          if (!this._overlay || this._overlay !== ov) return;
          const slot = ov.querySelector('#rd-members-slot');
          const metaEl = ov.querySelector('#rd-members-meta');
          const list = Array.isArray(res?.members) ? res.members : [];
          loadedMembers = list;
          if (metaEl) metaEl.textContent = `${list.length} of ${res?.count ?? list.length} stocks`;
          if (!slot) return;
          if (!list.length) {
            slot.innerHTML = `<div class="cotd-chart-empty">No member rows returned for this group.</div>`;
            return;
          }
          slot.innerHTML = `
            <div class="cotd-table-wrap">
              <table class="cotd-table num">
                <thead><tr><th class="l">Ticker</th><th>RS</th><th>Price</th><th>1D</th><th>1M</th><th>3M</th><th>RVol</th><th>Off 52wH</th></tr></thead>
                <tbody>
                  ${list.map((m) => `
                    <tr class="th-row" data-rd-sym="${esc(m.symbol)}" title="Open ${esc(m.symbol)} chart in Workspace">
                      <td class="l"><b>${esc(m.symbol)}</b> <span class="muted" style="font-size:10px">${esc(m.name)}</span></td>
                      <td><span class="rs-pill rs-${m.rsRating >= 80 ? 'high' : m.rsRating <= 25 ? 'low' : 'mid'}">${m.rsRating ?? '—'}</span></td>
                      <td>${m.price != null ? formatPrice(m.price) : '—'}</td>
                      <td class="${retCls(m.chg, 2)}">${m.chg != null ? formatSignedPct(m.chg) : '—'}</td>
                      <td class="${retCls(m.perf21, 5)}">${m.perf21 != null ? formatSignedPct(m.perf21) : '—'}</td>
                      <td class="${retCls(m.perf63, 10)}">${m.perf63 != null ? formatSignedPct(m.perf63) : '—'}</td>
                      <td class="${m.rvol50 >= 1.5 ? 'soft-up' : 'muted'}">${m.rvol50 != null ? m.rvol50.toFixed(1) + 'x' : '—'}</td>
                      <td class="${m.offHigh52Pct >= -5 ? 'soft-up' : 'muted'}">${m.offHigh52Pct != null ? m.offHigh52Pct.toFixed(1) + '%' : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `;
          slot.querySelectorAll('[data-rd-sym]').forEach((el) => {
            el.onclick = () => {
              const sym = el.dataset.rdSym;
              this.close();
              this.onPickSymbol(sym);
            };
          });
        }).catch(() => {
          const slot = ov.querySelector('#rd-members-slot');
          if (slot) slot.innerHTML = `<div class="err">Failed to load members.</div>`;
        });
      }
    });
  }
}
