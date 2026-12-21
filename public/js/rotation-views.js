// rotation-views.js — Pure HTML/SVG renderers for Sector Rotation Board & Full-Universe ETF Strength Tab.
// Zero external dependencies; neutral professional UI.
import { formatPrice, formatSignedPct, formatCompact, formatSnapshotDate } from './metrics.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function retTone(v, strongAt = 5) {
  if (v == null || !Number.isFinite(v)) return 'muted';
  if (v >= strongAt) return 'loud-up';
  if (v <= -strongAt) return 'loud-dn';
  if (v > 0.3) return 'soft-up';
  if (v < -0.3) return 'soft-dn';
  return 'neutral';
}

function rsTone(rs) {
  if (rs == null) return 'pending';
  if (rs >= 80) return 'high';
  if (rs >= 60) return 'mid-high';
  if (rs <= 25) return 'low';
  return 'mid';
}

function quadTone(q) {
  if (q === 'Leading') return 'leading';
  if (q === 'Improving') return 'improving';
  if (q === 'Weakening') return 'weakening';
  if (q === 'Lagging') return 'lagging';
  return 'pending';
}

function rankDeltaHtml(delta) {
  if (delta == null || !Number.isFinite(delta)) return '<span class="muted">—</span>';
  if (delta === 0) return '<span class="muted">0</span>';
  if (delta > 0) return `<span class="soft-up">▲+${delta}</span>`;
  return `<span class="soft-dn">▼${delta}</span>`;
}

// Compute crisp SVG coordinates for RRG quadrant scatter (centered at 100, 100).
export function computeRrgScatterLayout(rows, width = 620, height = 340) {
  const padL = 44, padR = 28, padT = 26, padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const cx = padL + plotW / 2;
  const cy = padT + plotH / 2;

  const xs = [100], ys = [100];
  for (const r of (rows || [])) {
    if (typeof r.rsRatio === 'number') xs.push(r.rsRatio);
    if (typeof r.rsMomentum === 'number') ys.push(r.rsMomentum);
    for (const t of (r.trail || [])) {
      if (typeof t.rsRatio === 'number') xs.push(t.rsRatio);
      if (typeof t.rsMomentum === 'number') ys.push(t.rsMomentum);
    }
  }
  const maxDx = Math.max(...xs.map((v) => Math.abs(v - 100)), 4) * 1.25;
  const maxDy = Math.max(...ys.map((v) => Math.abs(v - 100)), 4) * 1.28;

  const xOf = (v) => +(cx + ((v - 100) / maxDx) * (plotW / 2)).toFixed(1);
  const yOf = (v) => +(cy - ((v - 100) / maxDy) * (plotH / 2)).toFixed(1);

  return { width, height, padL, padR, padT, padB, plotW, plotH, cx, cy, maxDx, maxDy, xOf, yOf };
}

function renderRrgSvg(rot) {
  const rows = rot?.rows || [];
  if (!rows.length) return `<div class="err">No classified sectors available.</div>`;
  const L = computeRrgScatterLayout(rows);
  const qColor = {
    Leading: '#22C55E', Improving: '#C9A227', Weakening: '#F59E0B', Lagging: '#EF4444', pending: '#71717A',
  };
  const shortNameOf = (name) => name
    .replace('Consumer Discretionary', 'Cons. Disc')
    .replace('Consumer Staples', 'Cons. Stap')
    .replace('Telecommunications', 'Telecom')
    .replace('Basic Materials', 'Materials')
    .replace('Miscellaneous', 'Misc')
    .replace('Health Care', 'Health');

  // Greedy vertical collision avoidance so zero labels overlap.
  const placed = [];
  const labelPos = new Map();
  const nodesSorted = rows
    .filter((r) => r.rsRatio != null && r.rsMomentum != null)
    .map((r) => ({ r, x0: L.xOf(r.rsRatio), y0: L.yOf(r.rsMomentum), lbl: shortNameOf(r.name) }))
    .sort((a, b) => a.y0 - b.y0);

  for (const n of nodesSorted) {
    const rightSide = n.x0 >= L.cx;
    const anchor = rightSide ? 'start' : 'end';
    const lx = rightSide ? Math.min(L.width - L.padR - 58, n.x0 + 8) : Math.max(L.padL + 58, n.x0 - 8);
    const estW = Math.max(40, n.lbl.length * 5.6);
    const xMin = anchor === 'start' ? lx : lx - estW;
    const xMax = anchor === 'start' ? lx + estW : lx;

    let ly = n.y0 + 3;
    const minGapY = 12;
    for (let attempt = 0; attempt < 10; attempt++) {
      const hit = placed.find((p) => !(xMax < p.xMin - 4 || xMin > p.xMax + 4) && Math.abs(ly - p.y) < minGapY);
      if (!hit) break;
      ly = ly >= n.y0 ? hit.y + minGapY : hit.y - minGapY;
      if (ly > L.height - L.padB - 14) ly = n.y0 - minGapY * Math.ceil((attempt + 1) / 2);
      if (ly < L.padT + 22) ly = hit.y + minGapY;
    }
    placed.push({ xMin, xMax, y: ly });
    labelPos.set(n.r.name, { lx: +lx.toFixed(1), ly: +ly.toFixed(1), anchor, shifted: Math.abs(ly - (n.y0 + 3)) > 6 });
  }

  const hs = rot.historyStatus || { available: false, days: 0 };

  return `
    <div class="rrg-wrap">
      <div class="rrg-head">
        <div>
          <span class="rrg-title">Sector Rotation Map (RRG-Style · Median Returns)</span>
          <span class="rrg-sub">${hs.available ? 'Trail from archived daily snapshots · Click any dot for details' : `History building (${hs.days || 1}/2 daily snapshots) — trail activates automatically after next refresh · Click any dot for details`}</span>
        </div>
        <div class="rrg-legend num">
          <span class="rrg-leg leading">Leading (${rot.quadrantCounts?.Leading || 0})</span>
          <span class="rrg-leg improving">Improving (${rot.quadrantCounts?.Improving || 0})</span>
          <span class="rrg-leg weakening">Weakening (${rot.quadrantCounts?.Weakening || 0})</span>
          <span class="rrg-leg lagging">Lagging (${rot.quadrantCounts?.Lagging || 0})</span>
        </div>
      </div>
      <svg class="rrg-svg" viewBox="0 0 ${L.width} ${L.height}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Sector rotation quadrant chart">
        <defs><clipPath id="rrg-plot-clip"><rect x="${L.padL}" y="${L.padT}" width="${L.plotW}" height="${L.plotH}" /></clipPath></defs>
        <rect x="${L.padL}" y="${L.padT}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(201,162,39,0.06)" />
        <rect x="${L.cx}" y="${L.padT}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(34,197,94,0.07)" />
        <rect x="${L.padL}" y="${L.cy}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(239,68,68,0.07)" />
        <rect x="${L.cx}" y="${L.cy}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(245,158,11,0.05)" />
        <line x1="${L.padL}" x2="${L.width - L.padR}" y1="${L.cy}" y2="${L.cy}" stroke="rgba(244,244,245,0.28)" stroke-dasharray="3 3" stroke-width="1" />
        <line x1="${L.cx}" x2="${L.cx}" y1="${L.padT}" y2="${L.height - L.padB}" stroke="rgba(244,244,245,0.28)" stroke-dasharray="3 3" stroke-width="1" />
        <rect x="${L.padL}" y="${L.padT}" width="${L.plotW}" height="${L.plotH}" fill="none" stroke="rgba(255,255,255,0.08)" />
        <text x="${L.padL + 8}" y="${L.padT + 15}" fill="rgba(201,162,39,0.72)" font-size="10" font-weight="700">IMPROVING</text>
        <text x="${L.width - L.padR - 8}" y="${L.padT + 15}" text-anchor="end" fill="rgba(34,197,94,0.82)" font-size="10" font-weight="700">LEADING</text>
        <text x="${L.padL + 8}" y="${L.height - L.padB - 8}" fill="rgba(239,68,68,0.78)" font-size="10" font-weight="700">LAGGING</text>
        <text x="${L.width - L.padR - 8}" y="${L.height - L.padB - 8}" text-anchor="end" fill="rgba(245,158,11,0.72)" font-size="10" font-weight="700">WEAKENING</text>

        <!-- Real archived trails (only rendered when >= 1 prior archived day exists) -->
        <g clip-path="url(#rrg-plot-clip)">
          ${rows.map((r) => {
            if (!r.trail?.length || r.rsRatio == null || r.rsMomentum == null) return '';
            const col = qColor[r.quadrant] || '#A1A1AA';
            const pts = [...r.trail, { rsRatio: r.rsRatio, rsMomentum: r.rsMomentum }];
            const poly = pts.map((p) => `${L.xOf(p.rsRatio)},${L.yOf(p.rsMomentum)}`).join(' ');
            return `
              <polyline points="${poly}" fill="none" stroke="${col}" stroke-opacity="0.58" stroke-width="1.5" />
              ${r.trail.map((p) => `<circle cx="${L.xOf(p.rsRatio)}" cy="${L.yOf(p.rsMomentum)}" r="2.2" fill="${col}" fill-opacity="0.45" />`).join('')}
            `;
          }).join('')}
        </g>

        <!-- Dots + de-overlapped labels -->
        ${rows.map((r) => {
          if (r.rsRatio == null || r.rsMomentum == null) return '';
          const col = qColor[r.quadrant] || '#A1A1AA';
          const x0 = L.xOf(r.rsRatio), y0 = L.yOf(r.rsMomentum);
          const pos = labelPos.get(r.name);
          const shortName = shortNameOf(r.name);
          const tip = `${r.name} · #${r.rank} (${r.quadrant}) · Sector RS ${r.rsRating} · Med 1M ${r.perf21}% · Med 3M ${r.perf63}%`;
          return `
            <g class="rrg-node" data-rot-open="${esc(r.name)}">
              <title>${esc(tip)}</title>
              ${pos?.shifted ? `<line x1="${x0}" y1="${y0}" x2="${pos.lx + (pos.anchor === 'start' ? -2 : 2)}" y2="${pos.ly - 3}" stroke="rgba(255,255,255,0.22)" stroke-width="0.9" />` : ''}
              <circle cx="${x0}" cy="${y0}" r="5" fill="${col}" stroke="#09090B" stroke-width="1.4" />
              ${pos ? `<text x="${pos.lx}" y="${pos.ly}" text-anchor="${pos.anchor}" fill="#E4E4E7" font-size="9.5" font-weight="600">${esc(shortName)}</text>` : ''}
            </g>
          `;
        }).join('')}
        <text x="${L.cx}" y="${L.height - 9}" text-anchor="middle" fill="#A1A1AA" font-size="10">RS-Ratio vs ${esc(rot.benchmark?.symbol || 'Sector Avg')} (100 = even · median 3M/1M →)</text>
        <text x="14" y="${L.cy}" text-anchor="middle" fill="#A1A1AA" font-size="10" transform="rotate(-90 14 ${L.cy})">RS-Momentum (short-term thrust ↑)</text>
      </svg>
    </div>
  `;
}

export function sortRotationRows(rows, key = 'rsRating', dir = 'desc') {
  const mult = dir === 'asc' ? 1 : -1;
  return [...(rows || [])].sort((a, b) => {
    if (key === 'name' || key === 'quadrant') return String(a[key] || '').localeCompare(String(b[key] || '')) * mult;
    const av = a[key], bv = b[key];
    const aOk = typeof av === 'number' && Number.isFinite(av);
    const bOk = typeof bv === 'number' && Number.isFinite(bv);
    if (!aOk && !bOk) return 0;
    if (!aOk) return 1;
    if (!bOk) return -1;
    return (av - bv) * mult;
  });
}

export function renderSectorRotationBoard(rot, state = {}) {
  if (!rot) return `<div class="skel">Computing median-based sector rotation board...</div>`;
  if (rot.error) return `<div class="err">${esc(rot.error)}</div>`;

  const sortKey = state.rotSort || 'rsRating';
  const sortDir = state.rotDir || 'desc';
  const rows = sortRotationRows(rot.rows || [], sortKey, sortDir);
  const benchMode = rot.benchmarkMode || 'sector_avg';
  const hs = rot.historyStatus || { available: false, days: 0 };

  const thSort = (k, lbl, align = 'r', title = '') => {
    const active = sortKey === k;
    const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th class="${align === 'l' ? 'l ' : ''}rot-th-sort ${active ? 'is-sort' : ''}" data-rot-sort="${k}" title="${esc(title)}">${esc(lbl)}${arrow}</th>`;
  };

  return `
    <div class="rot-board">
      <!-- One-sentence Verdict Strip -->
      <div class="rot-verdict-strip num">
        <span class="rot-v-dot"></span>
        <span>${esc(rot.verdict || '')}</span>
      </div>

      <!-- Benchmark Switcher + Honest History Pill -->
      <div class="rot-bar">
        <div class="sc-seg" role="group" aria-label="Rotation benchmark">
          <button type="button" data-rot-bench="sector_avg" class="${benchMode === 'sector_avg' ? 'active' : ''}">vs Sector Avg</button>
          <button type="button" data-rot-bench="spy" class="${benchMode === 'spy' ? 'active' : ''}">vs SPY</button>
        </div>
        <span class="rot-hist-pill ${hs.available ? 'is-ready' : 'is-building'} num">
          ${hs.available ? `Archive: ${hs.days}d (prior ${esc(hs.priorDate)})` : `History building · ${hs.days || 1}/2 daily snapshots`}
        </span>
        <span class="rot-note num">
          <b>${esc(rot.rsVersion)}</b> · ${rot.coveragePct}% classified (${(rot.classifiedCount || 0).toLocaleString('en-US')}/${(rot.totalStocks || 0).toLocaleString('en-US')})
        </span>
      </div>

      <!-- RRG Scatter + Quadrant Summary Cards -->
      <div class="rot-top-grid">
        ${renderRrgSvg(rot)}
        <div class="rot-quad-cards">
          ${['Leading', 'Improving', 'Weakening', 'Lagging'].map((q) => {
            const members = (rot.rows || []).filter((r) => r.quadrant === q);
            return `
              <div class="rot-q-card tone-${quadTone(q)}">
                <div class="rot-q-head">
                  <span class="rot-q-name">${q}</span>
                  <span class="rot-q-cnt num">${members.length}</span>
                </div>
                <div class="rot-q-list">
                  ${members.length ? members.map((m) => `
                    <button type="button" class="rot-q-chip" data-rot-open="${esc(m.name)}">
                      <span>${esc(m.name)}</span>
                      <span class="num muted">${m.rsRating ?? '—'}</span>
                    </button>
                  `).join('') : `<span class="muted" style="font-size:10.5px">None vs ${esc(rot.benchmark?.symbol || 'SPY')}</span>`}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Full Sortable Sector Rotation Table (Median member returns + breadth + SPDR reference) -->
      <div class="th-table-wrap">
        <table class="th-table rot-table num">
          <thead>
            <tr>
              ${thSort('rank', '#')}
              ${thSort('name', 'Sector', 'l')}
              <th class="l" title="Sector SPDR ETF shown as reference (not primary rank driver)">ETF Ref</th>
              ${thSort('quadrant', 'Quadrant', 'l')}
              ${thSort('rsRating', 'RS', 'r', 'Percentile rank of median 1M/3M + breadth')}
              ${thSort('rankChange1d', 'Δ 1D', 'r', 'Archived rank change vs prior snapshot')}
              ${thSort('rankChange1w', 'Δ 1W', 'r', 'Archived rank change vs 5 snapshots ago')}
              ${thSort('chg', 'Med 1D', 'r', 'Median member 1D change (outlier-proof)')}
              ${thSort('perf21', 'Med 1M', 'r', 'Median member 1M change')}
              ${thSort('perf63', 'Med 3M', 'r', 'Median member 3M change')}
              ${thSort('aboveEma20Pct', '% > 20E')}
              ${thSort('aboveSma50Pct', '% > 50D')}
              <th class="r">Adv / Dec</th>
              <th class="l">Top 3 Leaders</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="th-row" data-rot-open="${esc(r.name)}">
                <td class="muted">${r.rank ?? '—'}</td>
                <td class="l"><b>${esc(r.name)}</b> <span class="muted" style="font-size:10px">${r.count}</span></td>
                <td class="l">
                  ${r.etfRef ? `<button type="button" class="th-ldr-chip" data-sym="${esc(r.etfRef.symbol)}" title="Reference ETF (not primary rank driver)">${esc(r.etfRef.symbol)} <span class="${retTone(r.etfRef.chg, 2)}">${r.etfRef.chg != null ? formatSignedPct(r.etfRef.chg) : '—'}</span></button>` : '<span class="muted">—</span>'}
                </td>
                <td class="l"><span class="rot-q-pill tone-${quadTone(r.quadrant)}">${esc(r.quadrant)}</span></td>
                <td><span class="rs-pill rs-${rsTone(r.rsRating)}">${r.rsRating ?? '—'}</span></td>
                <td>${rankDeltaHtml(r.rankChange1d)}</td>
                <td>${rankDeltaHtml(r.rankChange1w)}</td>
                <td class="${retTone(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf21, 5)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                <td class="${r.aboveEma20Pct >= 60 ? 'loud-up' : r.aboveEma20Pct <= 35 ? 'loud-dn' : 'muted'}">${r.aboveEma20Pct != null ? r.aboveEma20Pct.toFixed(0) + '%' : '—'}</td>
                <td class="${r.aboveSma50Pct >= 60 ? 'loud-up' : r.aboveSma50Pct <= 35 ? 'loud-dn' : 'muted'}">${r.aboveSma50Pct != null ? r.aboveSma50Pct.toFixed(0) + '%' : '—'}</td>
                <td class="muted">${r.advancers} / ${r.decliners}</td>
                <td class="l">
                  <div class="th-leaders">
                    ${(r.leaders || []).map((l) => `
                      <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}">${esc(l.symbol)} <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">${l.rsRating ?? '—'}</span></button>
                    `).join('')}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ── B) Full-Universe ETF Strength Tab (Own Lev/Inv RS + Grouping + Visible Chips) ──
export function renderEtfStrengthTab(data, state = {}) {
  if (!data) return `<div class="skel">Ranking all 6,040 ETFs by etf-rs-v1-spy-21-63...</div>`;
  if (data.error) return `<div class="err">${esc(data.error)}</div>`;

  const counts = data.counts || {};
  const filter = state.etfFilter || 'all';
  const isLevInvTab = Boolean(data.isLevInvTab);
  const sortKey = state.etfSort || 'rsRating';
  const sortDir = state.etfDir || 'desc';
  const minRs = state.etfMinRs || 0;
  const minDvol = state.etfMinDvol || 0;
  const grouped = state.etfGrouped !== false && isLevInvTab;
  const expanded = state.etfExpanded || new Set();
  const q = state.etfQuery || '';
  const dateStr = data.asOf ? formatSnapshotDate(data.asOf) : '—';

  const filters = [
    ['all', `All (${(counts.all || 0).toLocaleString('en-US')})`],
    ['leveraged', `Leveraged (${counts.leveraged || 0})`],
    ['inverse', `Inverse (${counts.inverse || 0})`],
    ['lev_inv', `Lev + Inv (${counts.lev_inv || 0})`],
    ['sector', `Sector (${counts.sector || 0})`],
    ['theme', `Theme (${counts.theme || 0})`],
    ['country', `Country (${counts.country || 0})`],
    ['bond', `Bond (${counts.bond || 0})`],
    ['commodity', `Commodity (${counts.commodity || 0})`],
  ];

  const thSort = (k, lbl, align = 'r', title = '') => {
    const active = sortKey === k;
    const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th class="${align === 'l' ? 'l ' : ''}rot-th-sort ${active ? 'is-sort' : ''}" data-etf-sort="${k}" title="${esc(title)}">${esc(lbl)}${arrow}</th>`;
  };

  return `
    <div class="etf-tab">
      <!-- One-sentence Verdict Strip -->
      <div class="rot-verdict-strip num">
        <span class="rot-v-dot"></span>
        <span>${esc(data.verdict || '')}</span>
      </div>

      <!-- Compact Top Movers Strips (Zero hidden liquidity cuts) -->
      <div class="etf-movers-grid num">
        <div class="etf-mover-card">
          <div class="etf-mc-head">
            <span>Strongest 10 Normal ETFs (RS)</span>
            <span class="muted">${esc(data.rsVersion)}</span>
          </div>
          <div class="etf-chip-strip">
            ${(data.topRs || []).map((r) => `
              <button type="button" class="etf-m-chip" data-etf-open="${esc(r.symbol)}" title="${esc(r.name)}">
                <b>${esc(r.symbol)}</b>
                <span class="rs-mini">${r.rsRating}</span>
              </button>
            `).join('')}
          </div>
        </div>
        <div class="etf-mover-card">
          <div class="etf-mc-head">
            <span>Strongest 10 Lev/Inv ETFs (Own RS)</span>
            <span class="muted">Grouped by underlying · daily-reset</span>
          </div>
          <div class="etf-chip-strip">
            ${(data.levInvTopRs || []).map((r) => `
              <button type="button" class="etf-m-chip ${r.inverse ? 'is-inv' : 'is-lev'}" data-etf-open="${esc(r.symbol)}" title="${esc(`${r.symbol} · RS ${r.rsRating} (lev/inv cohort)${r.underlying ? ` · Underlying ${r.underlying.ticker}` : ''}`)}">
                <b>${esc(r.symbol)}</b>
                <span class="rs-mini">${r.rsRating}</span>
                <span class="${r.inverse ? 'etf-tag-inv' : 'etf-tag-lev'}">${r.inverse ? 'INV' : 'LEV'}</span>
              </button>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- Filter Pills + Search -->
      <div class="etf-toolbar">
        <div class="etf-filters">
          ${filters.map(([id, lbl]) => `
            <button type="button" class="me-cot-pill ${filter === id ? 'is-active' : ''}" data-etf-filter="${id}">${esc(lbl)}</button>
          `).join('')}
        </div>
        <div class="etf-search-wrap">
          <input type="search" id="etf-search-input" class="etf-search" placeholder="Search ETF, name, or underlying (SNDK, MU, NVDA)..." value="${esc(q)}" autocomplete="off" />
        </div>
      </div>

      <!-- Visible RS Band Chips + Removable Liquidity Chip + Group Toggle (zero hidden filters) -->
      <div class="etf-chips-row num">
        <span class="th-lbl">RS Band</span>
        ${[[0, 'All RS'], [90, 'RS 90+'], [80, 'RS 80+'], [70, 'RS 70+']].map(([val, lbl]) => `
          <button type="button" class="me-cot-pill ${minRs === val ? 'is-active' : ''}" data-etf-minrs="${val}">${lbl}</button>
        `).join('')}
        <span class="etf-chip-sep"></span>
        <button type="button" class="me-cot-pill ${minDvol > 0 ? 'is-active' : ''}" data-etf-dvol="${minDvol > 0 ? 0 : 1000000}">
          ${minDvol > 0 ? '$1M+ Liquidity ×' : '+ Filter $1M+ Liquidity'}
        </button>
        ${isLevInvTab ? `
          <button type="button" class="me-cot-pill ${grouped ? 'is-active' : ''}" data-etf-group="${grouped ? 0 : 1}">
            ${grouped ? 'Grouped by Underlying: On' : 'Show All Duplicates'}
          </button>
        ` : ''}
      </div>

      <div class="etf-meta-line num">
        Showing <b>${data.rows.length.toLocaleString('en-US')}</b> of <b>${data.matchedCount.toLocaleString('en-US')}</b>${data.grouped && data.rawCountBeforeGroup !== data.matchedCount ? ` (${data.rawCountBeforeGroup} funds grouped)` : ''} · ${(data.totalEtfs || 0).toLocaleString('en-US')} total ETFs · ${counts.mappedUnderlyings || 0} underlyings mapped · ${esc(dateStr)}${isLevInvTab ? ' · <b>*1M/3M are daily-reset distorted (1D/5D primary reference)</b>' : ''}
      </div>

      <!-- Full ETF Strength Table -->
      <div class="th-table-wrap etf-table-wrap">
        <table class="th-table etf-table num">
          <thead>
            <tr>
              ${thSort('rank', '#')}
              ${thSort('symbol', 'ETF', 'l')}
              <th class="l">Type</th>
              <th class="l" title="Mapped underlying ticker with 1D / 5D move in the same window">Underlying (1D / 5D)</th>
              ${thSort('rsRating', 'RS', 'r', 'etf-rs-v1-spy-21-63 (40% 21D + 60% 63D vs SPY within cohort)')}
              ${thSort('price', 'Price')}
              ${thSort('chg', '1D')}
              ${thSort('perf5', '5D')}
              ${thSort('perf21', isLevInvTab ? '1M*' : '1M', 'r', isLevInvTab ? 'Daily-reset distorted: path-dependent compounding vs underlying' : '21-session return')}
              ${thSort('perf63', isLevInvTab ? '3M*' : '3M', 'r', isLevInvTab ? 'Daily-reset distorted: path-dependent compounding vs underlying' : '63-session return')}
              ${thSort('dollarVolume', '$ Vol')}
              ${thSort('offHigh52Pct', 'Off 52wH')}
              <th class="l">Flag</th>
            </tr>
          </thead>
          <tbody>
            ${data.rows.map((r) => {
              const und = r.underlying;
              const isReset = Boolean(r.levOrInv);
              const badge = r.inverse
                ? `<span class="etf-badge inv">${r.leverageMultiple ? `${r.leverageMultiple}X ` : ''}INV</span>`
                : r.leveraged
                  ? `<span class="etf-badge lev">${r.leverageMultiple ? `${r.leverageMultiple}X ` : ''}LEV</span>`
                  : `<span class="etf-badge cat">${esc(r.category)}</span>`;
              const hasSibs = Array.isArray(r.siblings) && r.siblings.length > 0;
              const isExp = expanded.has(r.symbol);
              const mainRow = `
                <tr class="th-row" data-etf-open="${esc(r.symbol)}">
                  <td class="muted">${r.rank ?? '—'}</td>
                  <td class="l">
                    <div class="etf-sym-cell">
                      <b>${esc(r.symbol)}</b>
                      ${hasSibs ? `<button type="button" class="etf-grp-btn" data-etf-expand="${esc(r.symbol)}" title="Show ${r.siblings.length} other fund(s) on ${esc(und?.ticker || 'same underlying')}">${isExp ? '−' : '+'}${r.siblings.length}</button>` : ''}
                    </div>
                    <span class="etf-row-name muted" title="${esc(r.name)}">${esc(r.name)}</span>
                  </td>
                  <td class="l">${badge}</td>
                  <td class="l">
                    ${und ? `
                      <button type="button" class="th-ldr-chip etf-und-chip" data-sym="${esc(und.ticker)}" title="Open underlying ${esc(und.ticker)} in Workspace">
                        <b>${esc(und.ticker)}</b>
                        <span class="${retTone(und.chg, 2)}">${und.chg != null ? formatSignedPct(und.chg) : '—'}</span>
                        <span class="muted">/</span>
                        <span class="${retTone(und.perf5, 4)}">${und.perf5 != null ? formatSignedPct(und.perf5) : '—'}</span>
                      </button>
                    ` : `<span class="muted">—</span>`}
                  </td>
                  <td><span class="rs-pill rs-${rsTone(r.rsRating)}" title="${isReset ? 'Ranked vs lev/inv cohort (daily-reset)' : 'Ranked vs normal ETF cohort'}">${r.rsRating ?? '—'}</span></td>
                  <td>${r.price != null ? formatPrice(r.price) : '—'}</td>
                  <td class="${retTone(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</td>
                  <td class="${retTone(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</td>
                  <td class="${isReset ? 'muted' : retTone(r.perf21, 6)}" title="${isReset ? 'Daily-reset distorted' : ''}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                  <td class="${isReset ? 'muted' : retTone(r.perf63, 10)}" title="${isReset ? 'Daily-reset distorted' : ''}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                  <td class="muted">${r.dollarVolume != null ? '$' + formatCompact(r.dollarVolume) : '—'}</td>
                  <td class="${r.offHigh52Pct != null && r.offHigh52Pct >= -5 ? 'soft-up' : 'muted'}">${r.offHigh52Pct != null ? r.offHigh52Pct.toFixed(1) + '%' : '—'}</td>
                  <td class="l"><button type="button" class="etf-flag-btn" data-flag-sym="${esc(r.symbol)}" title="Add ${esc(r.symbol)} to active watchlist">+ WL</button></td>
                </tr>
              `;
              const sibRows = (hasSibs && isExp) ? r.siblings.map((s) => `
                <tr class="th-row etf-sib-row" data-sym="${esc(s.symbol)}">
                  <td class="muted">↳</td>
                  <td class="l"><b>${esc(s.symbol)}</b><span class="etf-row-name muted">${esc(s.name)}</span></td>
                  <td class="l"><span class="etf-badge ${s.inverse ? 'inv' : 'lev'}">${s.leverageMultiple ? `${s.leverageMultiple}X ` : ''}${s.inverse ? 'INV' : 'LEV'}</span></td>
                  <td class="l muted">same (${esc(und?.ticker || '—')})</td>
                  <td class="muted">—</td>
                  <td>${s.price != null ? formatPrice(s.price) : '—'}</td>
                  <td class="${retTone(s.chg, 2)}">${s.chg != null ? formatSignedPct(s.chg) : '—'}</td>
                  <td class="${retTone(s.perf5, 4)}">${s.perf5 != null ? formatSignedPct(s.perf5) : '—'}</td>
                  <td class="muted">${s.perf21 != null ? formatSignedPct(s.perf21) : '—'}</td>
                  <td class="muted">${s.perf63 != null ? formatSignedPct(s.perf63) : '—'}</td>
                  <td class="muted">${s.dollarVolume != null ? '$' + formatCompact(s.dollarVolume) : '—'}</td>
                  <td class="muted">${s.offHigh52Pct != null ? s.offHigh52Pct.toFixed(1) + '%' : '—'}</td>
                  <td class="l"><button type="button" class="etf-flag-btn" data-flag-sym="${esc(s.symbol)}">+ WL</button></td>
                </tr>
              `).join('') : '';
              return mainRow + sibRows;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
