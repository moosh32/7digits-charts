// market-health.js — Reusable Market Health Breadth Strip component.
// Shared between Game Plan (Ticket 2) and Industry & Themes (Ticket 5).
// Strictly displays source + asOf provenance and marks unavailable bar-derived metrics as pending.
import { formatSnapshotDate, assessDataFreshness, formatPrice, formatSignedPct } from './metrics.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function maClass(val) {
  if (val === true) return 'up';
  if (val === false) return 'dn';
  return 'pending';
}

function idxDistTip(idx) {
  if (!idx || idx.distributionDays25 == null) return `${idx?.symbol || 'Index'}: pending`;
  const dates = idx.distributionDates?.length ? ` (${idx.distributionDates.map((d) => d.slice(5)).join(', ')})` : '';
  return `${idx.symbol}: ${idx.distributionDays25} dist days${dates}`;
}

function pctTone(pct) {
  if (typeof pct !== 'number') return '';
  if (pct >= 55) return 'up';
  if (pct <= 40) return 'dn';
  return 'warn';
}

// Inline SVG sparkline for cumulative A/D history (when >= 2 history points exist)
// or compact 3-bar SMA participation gauge (20D / 50D / 200D) when history is pending.
function renderBreadthVisual(b) {
  const nasdaqLine = b.history?.nasdaq?.cumulativeLine || [];
  if (nasdaqLine.length >= 2) {
    const vals = nasdaqLine.map((p) => p.cum);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const w = 104, h = 24;
    const pts = vals.map((v, i) => {
      const x = ((i / (vals.length - 1)) * (w - 4) + 2).toFixed(1);
      const y = (h - 3 - ((v - min) / span) * (h - 6)).toFixed(1);
      return `${x},${y}`;
    }).join(' ');
    const rising = vals[vals.length - 1] >= vals[0];
    return `<svg class="mh-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Nasdaq cumulative A/D sparkline">
      <polyline fill="none" stroke="${rising ? 'var(--up)' : 'var(--down)'}" stroke-width="1.5" points="${pts}" />
    </svg>`;
  }

  // Participation bar trio for 20/50/200D (real snapshot data, zero fabricated sparkline)
  const bars = [
    { label: '20D', pct: b.aboveSma20?.pct ?? 0 },
    { label: '50D', pct: b.aboveSma50?.pct ?? 0 },
    { label: '200D', pct: b.aboveSma200?.pct ?? 0 },
  ];
  return `<div class="mh-bars" title="Snapshot % above 20 / 50 / 200-day SMA">
    ${bars.map((bar) => `<div class="mh-bar-track"><div class="mh-bar-fill ${pctTone(bar.pct)}" style="width:${Math.max(2, Math.min(100, bar.pct))}%"></div></div>`).join('')}
  </div>`;
}

function renderIndexCell(idx) {
  if (!idx) return '';
  const e10 = maClass(idx.aboveEma10);
  const e21 = maClass(idx.aboveEma21);
  const s50 = maClass(idx.aboveSma50);
  const tip = [
    `${idx.symbol}: ${idx.price != null ? '$' + idx.price.toFixed(2) : '—'}`,
    `10E: ${idx.ema10 ?? 'pending'}`,
    `21E: ${idx.ema21 ?? 'pending (needs daily bars)'}`,
    `50D: ${idx.sma50 ?? 'pending'}`,
    `Source: ${idx.source || 'EOD Snapshot'}`,
  ].join(' · ');

  return `
    <button type="button" class="mh-cell mh-idx-btn" data-symbol="${esc(idx.symbol)}" title="${esc(tip)}">
      <span class="mh-k">${esc(idx.symbol)} <span class="mh-idx-px num">${idx.price != null ? formatPrice(idx.price) : '—'}</span> <span class="mh-idx-chg num ${idx.chg == null ? '' : idx.chg >= 0 ? 'up' : 'dn'}">${idx.chg != null ? formatSignedPct(idx.chg) : ''}</span></span>
      <span class="mh-ma-row num">
        <span class="ma-pill ${e10}">10E</span>
        <span class="ma-pill ${e21}" title="${idx.aboveEma21 == null ? esc(idx.ema21Reason || 'Requires daily bars') : ''}">21E</span>
        <span class="ma-pill ${s50}">50</span>
      </span>
    </button>
  `;
}

export function renderMarketHealthStrip(breadthEnv, opts = {}) {
  const showHeader = opts.showHeader !== false;

  if (!breadthEnv || !breadthEnv.ok || !breadthEnv.data) {
    const reason = breadthEnv?.reason || 'Breadth summary unavailable.';
    return `
      <section class="mh-strip mh-error">
        <div class="mh-head">
          <span class="mh-title">Market Health</span>
          <span class="source-pill state-stale">${esc(breadthEnv?.source || 'Unavailable')}</span>
        </div>
        <div class="mh-pending-body">${esc(reason)}</div>
      </section>
    `;
  }

  const b = breadthEnv.data;
  const fresh = assessDataFreshness(breadthEnv.asOf || b.asOf);
  const sessionLabel = b.asOf ? formatSnapshotDate(b.asOf) : 'Unknown session';
  const r5 = b.history?.nasdaq?.ratio5d;
  const r10 = b.history?.nasdaq?.ratio10d;
  const spyDist = b.indices?.SPY?.distributionDays25;
  const qqqDist = b.indices?.QQQ?.distributionDays25;
  const distAvailable = typeof spyDist === 'number' || typeof qqqDist === 'number';
  const distReason = b.indices?.SPY?.distributionReason || 'Requires 25-session SPY/QQQ daily bars (/api/bars)';

  const netNh = b.netNewHighs;
  const netNhStr = netNh > 0 ? `+${netNh}` : String(netNh);
  const netNhCls = netNh > 0 ? 'up' : netNh < 0 ? 'dn' : '';

  return `
    <section class="mh-strip" aria-label="Market health breadth">
      ${showHeader ? `
        <div class="mh-head">
          <span class="mh-title">Market Health</span>
          <span class="mh-provenance num">
            <span class="source-pill state-${fresh.status}">${esc(breadthEnv.source || b.source)}</span>
            <span>EOD breadth · Session ${esc(sessionLabel)} (${esc(fresh.ageText)}) · index prices live when DXLink connected</span>
          </span>
        </div>` : ''}

      <div class="mh-row">
        <div class="mh-cell" title="Stocks up >= 4% vs down <= -4% in liquid universe">
          <span class="mh-k">Up 4% / Down 4%</span>
          <div class="mh-v num">
            <span class="up">${b.up4.toLocaleString('en-US')}</span>
            <span class="mh-slash">/</span>
            <span class="dn">${b.down4.toLocaleString('en-US')}</span>
          </div>
          <span class="mh-sub num">${b.upDown4Ratio != null ? `Ratio ${b.upDown4Ratio.toFixed(2)}x` : 'Ratio —'}</span>
        </div>

        <div class="mh-cell" title="Advancing vs declining stocks in liquid universe; 5D/10D ratios require /api/breadth daily history">
          <span class="mh-k">Adv / Dec · 5D · 10D</span>
          <div class="mh-v num">
            <span class="up">${b.advancers.toLocaleString('en-US')}</span>
            <span class="mh-slash">/</span>
            <span class="dn">${b.decliners.toLocaleString('en-US')}</span>
          </div>
          <span class="mh-sub num">${r5 != null || r10 != null ? `5D ${r5 ?? '—'} · 10D ${r10 ?? '—'}` : '5D/10D: history pending'}</span>
        </div>

        <div class="mh-cell mh-cell-wide" title="Percentage of liquid universe closing above 20, 50, and 200-day simple moving averages">
          <span class="mh-k">Above 20 · 50 · 200D</span>
          <div class="mh-v-split">
            <div class="mh-v num">
              <span class="${pctTone(b.aboveSma20?.pct)}">${b.aboveSma20?.pct != null ? b.aboveSma20.pct.toFixed(0) : '—'}</span>
              <span class="mh-dot">·</span>
              <span class="${pctTone(b.aboveSma50?.pct)}">${b.aboveSma50?.pct != null ? b.aboveSma50.pct.toFixed(0) : '—'}</span>
              <span class="mh-dot">·</span>
              <span class="${pctTone(b.aboveSma200?.pct)}">${b.aboveSma200?.pct != null ? b.aboveSma200.pct.toFixed(0) + '%' : '—'}</span>
            </div>
            ${renderBreadthVisual(b)}
          </div>
        </div>

        <div class="mh-cell" title="New 52-week highs minus new 52-week lows in liquid universe">
          <span class="mh-k">New 52w Highs − Lows</span>
          <div class="mh-v num">
            <span class="${netNhCls}">${esc(netNhStr)}</span>
          </div>
          <span class="mh-sub num"><span class="up">${b.newHigh52} H</span> · <span class="dn">${b.newLow52} L</span></span>
        </div>

        ${renderIndexCell(b.indices?.SPY)}
        ${renderIndexCell(b.indices?.QQQ)}
        ${renderIndexCell(b.indices?.IWM)}

        <div class="mh-cell mh-cell-dist" title="${esc(distAvailable ? `${idxDistTip(b.indices?.SPY)} · ${idxDistTip(b.indices?.QQQ)}` : distReason)}">
          <span class="mh-k">Distribution Days (25)</span>
          ${distAvailable ? `
            <div class="mh-v num">
              <span>SPY <b class="${spyDist >= 5 ? 'dn' : spyDist >= 3 ? 'warn' : 'up'}">${spyDist ?? '—'}</b></span>
              <span class="mh-dot">·</span>
              <span>QQQ <b class="${qqqDist >= 5 ? 'dn' : qqqDist >= 3 ? 'warn' : 'up'}">${qqqDist ?? '—'}</b></span>
            </div>
            <span class="mh-sub">${esc(b.indices?.SPY?.source || 'Daily bars')}</span>
          ` : `
            <div class="mh-v"><span class="pending-chip">Pending</span></div>
            <span class="mh-sub">Needs 25d SPY/QQQ bars</span>
          `}
        </div>
      </div>

      <div class="mh-foot num">
        <span>${esc(b.universe.label)} · session ${esc(sessionLabel)}</span>
        <span>Source: ${esc(breadthEnv.source || b.source)}</span>
      </div>
    </section>
  `;
}
