// heating-views.js — Pure HTML/SVG renderers for Industry & Theme RRG Rotation Maps
// and the "Heating Up" / "Cooling Down" composite finder.
// Strict rules: zero external deps, zero emoji UI, neutral professional wording,
// every ticker clickable to Workspace via data-sym.
import { formatPrice, formatSignedPct, formatSnapshotDate } from './metrics.js';
import { computeRrgScatterLayout, sortRotationRows } from './rotation-views.js';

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

function heatTone(h) {
  if (h == null) return 'muted';
  if (h >= 75) return 'hot';
  if (h >= 60) return 'warm';
  if (h <= 30) return 'cool';
  return 'neutral';
}

function rankDeltaHtml(delta) {
  if (delta == null || !Number.isFinite(delta)) return '<span class="muted">—</span>';
  if (delta === 0) return '<span class="muted">0</span>';
  if (delta > 0) return `<span class="soft-up">▲+${delta}</span>`;
  return `<span class="soft-dn">▼${delta}</span>`;
}

export function applyTopNFilter(rows, topN = 0) {
  if (!Array.isArray(rows)) return [];
  const n = Number(topN) || 0;
  return n > 0 ? rows.slice(0, n) : rows;
}

function shortGroupLabel(name, maxLen = 18) {
  const s = String(name || '')
    .replace('Computer Communications Equipment', 'Comm. Equip')
    .replace('Computer peripheral equipment', 'Peripherals')
    .replace('Computer Software: Programming Data Processing', 'Data Processing')
    .replace('Computer Software: Prepackaged Software', 'Prepackaged SW')
    .replace('Retail: Computer Software & Peripheral Equipment', 'Retail Tech')
    .replace('Pollution Control Equipment', 'Pollution Ctrl')
    .replace('Ordnance And Accessories', 'Ordnance & Def')
    .replace('Biotechnology: Biological Products (No Diagnostic Substances)', 'Biotech BioProd')
    .replace('Biotechnology: Pharmaceutical Preparations', 'Biotech Pharma')
    .replace('Major Pharmaceuticals', 'Major Pharma')
    .replace('Industrial Machinery/Components', 'Ind Machinery')
    .replace('Electrical Products', 'Electrical Prod')
    .replace('Electronic Components', 'Elec Components')
    .replace('Electronic Data Processing Services', 'EDP Services')
    .replace('Telecommunications Equipment', 'Telecom Equip')
    .replace('Oil & Gas Production', 'Oil & Gas Prod')
    .replace('Integrated oil Companies', 'Integrated Oil')
    .replace('Metal Fabrications', 'Metal Fab')
    .replace('Aerospace & Defense', 'Defense')
    .replace('Quantum Computing', 'Quantum')
    .replace('Cloud Computing', 'Cloud')
    .replace('Lithium & Batteries', 'Lithium')
    .replace('Regional Banks', 'Reg Banks')
    .replace('Bitcoin Spot ETF', 'Bitcoin ETF')
    .replace('20Y+ Treasuries', '20Y+ T-Bonds')
    .replace('China Internet', 'China Net')
    .replace('Metals & Mining', 'Metals/Mine')
    .replace('Uranium & Nuclear', 'Uranium');
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

// Reusable RRG-style SVG map with de-overlapped labels, hover metadata, search highlight, and click-to-open drawer.
function renderGroupRrgSvg(rows, meta, opts = {}) {
  if (!rows?.length) {
    return `<div class="rrg-wrap"><div class="err" style="padding:18px">No groups match the current filter.</div></div>`;
  }
  const kind = opts.kind || 'industry';
  const searchUpper = String(opts.q || '').trim().toUpperCase();
  const maxLabels = rows.length <= 20 ? rows.length : 18;
  const L = computeRrgScatterLayout(rows, 880, 350);
  const qColor = {
    Leading: '#22C55E', Improving: '#3B82F6', Weakening: '#F59E0B', Lagging: '#EF4444', pending: '#58616D',
  };

  // Label priority: search hits first, then highest Heat Score / RS so the map stays readable even at 143 dots.
  const labelRank = [...rows]
    .filter((r) => r.rsRatio != null && r.rsMomentum != null)
    .sort((a, b) => {
      const ah = searchUpper && (a.name.toUpperCase().includes(searchUpper) || (a.symbol || '').toUpperCase().includes(searchUpper)) ? 1 : 0;
      const bh = searchUpper && (b.name.toUpperCase().includes(searchUpper) || (b.symbol || '').toUpperCase().includes(searchUpper)) ? 1 : 0;
      if (ah !== bh) return bh - ah;
      return ((b.heatScore ?? -1) - (a.heatScore ?? -1)) || ((b.rsRating ?? -1) - (a.rsRating ?? -1));
    });
  const showLabelSet = new Set(labelRank.slice(0, maxLabels).map((r) => r.id || r.name));

  // Greedy collision avoidance for placed labels with edge-safe anchor flipping.
  const placed = [];
  const labelPos = new Map();
  const nodesSorted = labelRank
    .filter((r) => showLabelSet.has(r.id || r.name))
    .map((r) => {
      const key = r.id || r.name;
      const lbl = kind === 'theme' && r.symbol ? `${shortGroupLabel(r.name, 14)} (${r.symbol})` : shortGroupLabel(r.name, 16);
      return { r, key, x0: L.xOf(r.rsRatio), y0: L.yOf(r.rsMomentum), lbl };
    })
    .sort((a, b) => a.y0 - b.y0);

  for (const n of nodesSorted) {
    const estW = Math.max(40, n.lbl.length * 4.8);
    const nearRight = n.x0 + 8 + estW > L.width - L.padR - 6;
    const nearLeft = n.x0 - 8 - estW < L.padL + 6;
    const useLeft = nearRight ? true : (nearLeft ? false : n.x0 < L.cx);
    const anchor = useLeft ? 'end' : 'start';
    let lx = useLeft ? n.x0 - 8 : n.x0 + 8;
    if (anchor === 'start') lx = Math.min(L.width - L.padR - estW - 4, Math.max(L.padL + 4, lx));
    else lx = Math.max(L.padL + estW + 4, Math.min(L.width - L.padR - 4, lx));

    const xMin = anchor === 'start' ? lx : lx - estW;
    const xMax = anchor === 'start' ? lx + estW : lx;
    let ly = n.y0 + 3;
    const minGapY = 11.5;
    for (let attempt = 0; attempt < 14; attempt++) {
      const hit = placed.find((p) => !(xMax < p.xMin - 4 || xMin > p.xMax + 4) && Math.abs(ly - p.y) < minGapY);
      if (!hit) break;
      ly = ly >= n.y0 ? hit.y + minGapY : hit.y - minGapY;
      if (ly > L.height - L.padB - 14) ly = n.y0 - minGapY * Math.ceil((attempt + 1) / 2);
      if (ly < L.padT + 22) ly = hit.y + minGapY;
    }
    placed.push({ xMin, xMax, y: ly });
    labelPos.set(n.key, { lx: +lx.toFixed(1), ly: +ly.toFixed(1), anchor, shifted: Math.abs(ly - (n.y0 + 3)) > 6, lbl: n.lbl });
  }

  const hs = meta?.historyStatus || { available: false, days: 0 };
  const title = kind === 'theme' ? 'Theme Basket Rotation Map (32 ETFs)' : `Industry Rotation Map (${rows.length} plotted)`;
  const sub = hs.available
    ? 'Trail from archived daily snapshots · Hover any dot for stats · Click dot for drawer'
    : `History building (${hs.bucketDays ?? hs.days ?? 0}/2 ${kind === 'theme' ? 'theme' : 'industry'} snapshots) · Hover any dot for stats · Click dot for drawer`;

  return `
    <div class="rrg-wrap rrg-full-wrap">
      <div class="rrg-head">
        <div>
          <span class="rrg-title">${esc(title)}</span>
          <span class="rrg-sub">${esc(sub)}</span>
        </div>
        <div class="rrg-legend num">
          <span class="rrg-leg leading">Leading (${meta.quadrantCounts?.Leading || 0})</span>
          <span class="rrg-leg improving">Improving (${meta.quadrantCounts?.Improving || 0})</span>
          <span class="rrg-leg weakening">Weakening (${meta.quadrantCounts?.Weakening || 0})</span>
          <span class="rrg-leg lagging">Lagging (${meta.quadrantCounts?.Lagging || 0})</span>
        </div>
      </div>
      <div class="rrg-svg-stage">
        <div class="rrg-hover-tip num" id="rrg-hover-tip" hidden></div>
        <svg class="rrg-svg" viewBox="0 0 ${L.width} ${L.height}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(title)}">
          <defs><clipPath id="rrg-clip-${kind}"><rect x="${L.padL}" y="${L.padT}" width="${L.plotW}" height="${L.plotH}" /></clipPath></defs>
          <rect x="${L.padL}" y="${L.padT}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(59,130,246,0.05)" />
          <rect x="${L.cx}" y="${L.padT}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(34,197,94,0.05)" />
          <rect x="${L.padL}" y="${L.cy}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(239,68,68,0.05)" />
          <rect x="${L.cx}" y="${L.cy}" width="${L.plotW / 2}" height="${L.plotH / 2}" fill="rgba(245,158,11,0.04)" />
          <line x1="${L.padL}" x2="${L.width - L.padR}" y1="${L.cy}" y2="${L.cy}" stroke="rgba(230,237,243,0.22)" stroke-dasharray="3 3" stroke-width="1" />
          <line x1="${L.cx}" x2="${L.cx}" y1="${L.padT}" y2="${L.height - L.padB}" stroke="rgba(230,237,243,0.22)" stroke-dasharray="3 3" stroke-width="1" />
          <rect x="${L.padL}" y="${L.padT}" width="${L.plotW}" height="${L.plotH}" fill="none" stroke="#1E242D" />
          <text x="${L.padL + 8}" y="${L.padT + 15}" fill="rgba(59,130,246,0.85)" font-size="11" font-weight="500">IMPROVING</text>
          <text x="${L.width - L.padR - 8}" y="${L.padT + 15}" text-anchor="end" fill="rgba(34,197,94,0.85)" font-size="11" font-weight="500">LEADING</text>
          <text x="${L.padL + 8}" y="${L.height - L.padB - 8}" fill="rgba(239,68,68,0.85)" font-size="11" font-weight="500">LAGGING</text>
          <text x="${L.width - L.padR - 8}" y="${L.height - L.padB - 8}" text-anchor="end" fill="rgba(245,158,11,0.8)" font-size="11" font-weight="500">WEAKENING</text>

          <g clip-path="url(#rrg-clip-${kind})">
            ${rows.map((r) => {
              if (!r.trail?.length || r.rsRatio == null || r.rsMomentum == null) return '';
              const col = qColor[r.quadrant] || '#8B949E';
              const pts = [...r.trail, { rsRatio: r.rsRatio, rsMomentum: r.rsMomentum }];
              const poly = pts.map((p) => `${L.xOf(p.rsRatio)},${L.yOf(p.rsMomentum)}`).join(' ');
              return `<polyline points="${poly}" fill="none" stroke="${col}" stroke-opacity="0.52" stroke-width="1.3" />`;
            }).join('')}
          </g>

          ${rows.map((r) => {
            if (r.rsRatio == null || r.rsMomentum == null) return '';
            const key = r.id || r.name;
            const col = qColor[r.quadrant] || '#8B949E';
            const x0 = L.xOf(r.rsRatio), y0 = L.yOf(r.rsMomentum);
            const isMatch = searchUpper && (r.name.toUpperCase().includes(searchUpper) || (r.symbol || '').toUpperCase().includes(searchUpper));
            const pos = labelPos.get(key);
            // Bubble radius scaled gently by up/down volume ratio (or share ratio for themes)
            const udr = typeof r.upDownVolRatio === 'number' && Number.isFinite(r.upDownVolRatio) ? r.upDownVolRatio : 1;
            const baseR = Math.max(3.5, Math.min(8.6, 3.8 + (Math.min(udr, 3.2) - 0.5) * 1.65));
            const rad = isMatch ? Math.max(baseR, 6.8) : (rows.length > 60 && !pos ? Math.min(baseR, 5.2) : baseR);
            const tip = `${r.name}${r.symbol ? ` (${r.symbol})` : ''} · #${r.rank} ${r.quadrant} · RS ${r.rsRating ?? '—'} · Heat ${r.heatScore ?? '—'}${r.relVolShareRatio != null ? ` · Share ${r.relVolShareRatio.toFixed(1)}x` : ''}${r.upDownVolRatio != null && kind === 'industry' ? ` · U/D Vol ${r.upDownVolRatio.toFixed(1)}x` : ''} · 1M ${r.perf21 != null ? r.perf21 + '%' : '—'} · 3M ${r.perf63 != null ? r.perf63 + '%' : '—'}`;
            return `
              <g class="rrg-node ${isMatch ? 'is-match' : ''}" data-grp-open-kind="${kind}" data-grp-open-id="${esc(r.kind === 'theme' ? r.symbol : r.name)}" data-rrg-tip="${esc(tip)}">
                <title>${esc(tip)}</title>
                ${pos?.shifted ? `<line x1="${x0}" y1="${y0}" x2="${pos.lx + (pos.anchor === 'start' ? -2 : 2)}" y2="${pos.ly - 3}" stroke="rgba(230,237,243,0.18)" stroke-width="0.8" />` : ''}
                ${isMatch ? `<circle cx="${x0}" cy="${y0}" r="${rad + 4}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-opacity="0.9" />` : ''}
                <circle cx="${x0}" cy="${y0}" r="${rad.toFixed(1)}" fill="${col}" stroke="var(--bg)" stroke-width="1.2" fill-opacity="${rows.length > 60 && !pos && !isMatch ? '0.68' : '0.94'}" />
                ${pos ? `<text x="${pos.lx}" y="${pos.ly}" text-anchor="${pos.anchor}" fill="${isMatch ? 'var(--accent)' : 'var(--text)'}" font-size="11" font-weight="${isMatch ? '600' : '500'}">${esc(pos.lbl)}</text>` : ''}
              </g>
            `;
          }).join('')}
          <text x="${L.cx}" y="${L.height - 9}" text-anchor="middle" fill="var(--muted)" font-size="11">RS-Ratio vs ${esc(meta.benchmark?.symbol || 'Avg')} (100 = even · bubble = ${kind === 'industry' ? 'up/dn vol' : 'share vs 20d'})</text>
          <text x="14" y="${L.cy}" text-anchor="middle" fill="var(--muted)" font-size="11" transform="rotate(-90 14 ${L.cy})">RS-Momentum (turning thrust ↑)</text>
        </svg>
      </div>
    </div>
  `;
}

function renderQuadFilterChips(quadrant, counts = {}, attrName) {
  const opts = [
    ['all', 'All', (counts.Leading || 0) + (counts.Improving || 0) + (counts.Weakening || 0) + (counts.Lagging || 0)],
    ['Leading', 'Leading', counts.Leading || 0],
    ['Improving', 'Improving', counts.Improving || 0],
    ['Weakening', 'Weakening', counts.Weakening || 0],
    ['Lagging', 'Lagging', counts.Lagging || 0],
  ];
  return opts.map(([id, lbl, cnt]) => `
    <button type="button" class="me-cot-pill ${quadrant === id ? 'is-active' : ''} ${id !== 'all' ? 'q-pill-' + id.toLowerCase() : ''}" ${attrName}="${id}">
      ${lbl} <span class="num muted">${cnt}</span>
    </button>
  `).join('');
}

// ── 1) Industry Rotation Board (143 industries >= 3 stocks, toggleable to 152) ──
export function renderIndustryRotationBoard(data, state = {}) {
  if (!data) return `<div class="skel">Computing industry rotation map &amp; heat scores...</div>`;
  if (data.error) return `<div class="err">${esc(data.error)}</div>`;

  const sortKey = state.indSort || 'rsRating';
  const sortDir = state.indDir || 'desc';
  const rows = sortRotationRows(data.rows || [], sortKey, sortDir);
  const topN = state.indTopN ?? 0;
  const keyMode = state.indKeyMode !== false && !state.indTopN && state.indQuadrant === 'all' && !state.indQuery;
  const minMembers = state.indMinMembers ?? 3;
  const quadrant = state.indQuadrant || 'all';
  const q = state.indQuery || '';
  const hs = data.historyStatus || { available: false, days: 0 };

  const thSort = (k, lbl, align = 'r', title = '') => {
    const active = sortKey === k;
    const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th class="${align === 'l' ? 'l ' : ''}rot-th-sort ${active ? 'is-sort' : ''}" data-ind-sort="${k}" title="${esc(title)}">${esc(lbl)}${arrow}</th>`;
  };

  return `
    <div class="rot-board">
      <div class="rot-verdict-strip num">
        <span class="rot-v-dot"></span>
        <span>${esc(data.verdict || '')}</span>
      </div>

      <div class="rot-bar rot-controls-wrap">
        <div class="sc-seg" role="group" aria-label="Industry benchmark">
          <button type="button" data-ind-bench="ind_avg" class="${data.benchmarkMode === 'ind_avg' ? 'active' : ''}">vs Ind Avg</button>
          <button type="button" data-ind-bench="spy" class="${data.benchmarkMode === 'spy' ? 'active' : ''}">vs SPY</button>
        </div>
        <div class="sc-seg" role="group" aria-label="Industry view subset">
          <button type="button" data-ind-view="key" class="${state.indKeyMode !== false ? 'active' : ''}" title="Top 10 RS + Top 10 Heating Up union">Key (10+10)</button>
          <button type="button" data-ind-view="20" class="${state.indKeyMode === false && topN === 20 ? 'active' : ''}">Top 20</button>
          <button type="button" data-ind-view="40" class="${state.indKeyMode === false && topN === 40 ? 'active' : ''}">Top 40</button>
          <button type="button" data-ind-view="0" class="${state.indKeyMode === false && topN === 0 ? 'active' : ''}">All (${data.totalCount})</button>
        </div>
        <button type="button" class="me-cot-pill ${minMembers === 1 ? 'is-active' : ''}" data-ind-minmem="${minMembers === 3 ? 1 : 3}" title="Visible universe-size chip (zero hidden cuts)">
          ${minMembers === 3 ? `3+ stocks (${data.totalCount}) · show all ${data.totalAllIndustries}` : `All incl. 1-2 stock (${data.totalCount})`}
        </button>
        <input type="search" id="ind-rot-search" class="etf-search rot-search" placeholder="Search / highlight industry or ticker..." value="${esc(q)}" autocomplete="off" />
        <span class="rot-hist-pill ${hs.available ? 'is-ready' : 'is-building'} num">
          ${hs.available ? `Archive: ${hs.days}d` : `History building · ${hs.bucketDays ?? 0}/2`}
        </span>
      </div>

      <div class="etf-chips-row num">
        <span class="th-lbl">Quadrant</span>
        ${renderQuadFilterChips(quadrant, data.quadrantCounts, 'data-ind-quad')}
        <span class="etf-chip-sep"></span>
        <span class="muted" style="font-size:11px">Showing <b>${rows.length}</b> of <b>${data.matchedCount}</b> (${data.totalCount} total · ${esc(data.heatVersion)}${keyMode ? ' · Top 10 RS + Top 10 Heat' : ''})</span>
      </div>

      ${renderGroupRrgSvg(rows, data, { kind: 'industry', q })}

      <div class="th-table-wrap">
        <table class="th-table rot-table num">
          <thead>
            <tr>
              ${thSort('rank', '#')}
              ${thSort('name', 'Industry', 'l')}
              ${thSort('quadrant', 'Quadrant', 'l')}
              ${thSort('rsRating', 'RS', 'r', 'Percentile rank of median 1M/3M + breadth')}
              ${thSort('heatScore', 'Heat', 'r', 'heat-v2-accel 0-100 score (size-damped)')}
              ${thSort('rankChange1d', 'Δ 1D')}
              ${thSort('chg', 'Med 1D')}
              ${thSort('perf21', 'Med 1M')}
              ${thSort('perf63', 'Med 3M')}
              ${thSort('aboveEma20Pct', '% > 20E')}
              ${thSort('aboveSma50Pct', '% > 50D')}
              ${thSort('relVolShareRatio', 'Share/20d', 'r', 'Market $ volume share vs 20d avg share (money rotating in)')}
              ${thSort('atHigh52Count', '52wH')}
              <th class="r">Adv / Dec</th>
              <th class="l">Top 3 Leaders</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="th-row" data-grp-open-kind="industry" data-grp-open-id="${esc(r.name)}">
                <td class="muted">${r.rank ?? '—'}</td>
                <td class="l"><b>${esc(r.name)}</b> <span class="muted" style="font-size:11px">${r.count}${r.count < 12 ? ` · damped` : ''}</span></td>
                <td class="l"><span class="rot-q-pill tone-${quadTone(r.quadrant)}">${esc(r.quadrant)}</span></td>
                <td><span class="rs-pill rs-${rsTone(r.rsRating)}">${r.rsRating ?? '—'}</span></td>
                <td><span class="heat-pill tone-${heatTone(r.heatScore)}">${r.heatScore ?? '—'}</span></td>
                <td>${rankDeltaHtml(r.rankChange1d)}</td>
                <td class="${retTone(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf21, 5)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                <td class="${r.aboveEma20Pct >= 60 ? 'loud-up' : r.aboveEma20Pct <= 35 ? 'loud-dn' : 'muted'}">${r.aboveEma20Pct != null ? Math.round(r.aboveEma20Pct) + '%' : '—'}</td>
                <td class="${r.aboveSma50Pct >= 60 ? 'loud-up' : r.aboveSma50Pct <= 35 ? 'loud-dn' : 'muted'}">${r.aboveSma50Pct != null ? Math.round(r.aboveSma50Pct) + '%' : '—'}</td>
                <td class="${r.relVolShareRatio >= 1.5 ? 'soft-up' : 'muted'}">${r.relVolShareRatio != null ? r.relVolShareRatio.toFixed(1) + 'x' : '—'}</td>
                <td class="${r.atHigh52Count >= 2 ? 'soft-up' : 'muted'}">${r.atHigh52Count || 0}</td>
                <td class="muted">${r.advancers} / ${r.decliners}</td>
                <td class="l">
                  <div class="th-leaders">
                    ${(r.leaders || []).map((l) => `
                      <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}" title="Open ${esc(l.symbol)} chart in Workspace">${esc(l.symbol)} <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">${l.rsRating ?? '—'}</span></button>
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

// ── 2) Theme Basket Rotation Board (32 curated ETFs) ────────────────────────
export function renderThemeRotationBoard(data, state = {}) {
  if (!data) return `<div class="skel">Computing theme basket rotation map...</div>`;
  if (data.error) return `<div class="err">${esc(data.error)}</div>`;

  const sortKey = state.thmSort || 'rsRating';
  const sortDir = state.thmDir || 'desc';
  const rows = sortRotationRows(data.rows || [], sortKey, sortDir);
  const quadrant = state.thmQuadrant || 'all';
  const q = state.thmQuery || '';
  const hs = data.historyStatus || { available: false, days: 0 };

  const thSort = (k, lbl, align = 'r', title = '') => {
    const active = sortKey === k;
    const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th class="${align === 'l' ? 'l ' : ''}rot-th-sort ${active ? 'is-sort' : ''}" data-thm-sort="${k}" title="${esc(title)}">${esc(lbl)}${arrow}</th>`;
  };

  return `
    <div class="rot-board">
      <div class="rot-verdict-strip num">
        <span class="rot-v-dot"></span>
        <span>${esc(data.verdict || '')}</span>
      </div>

      <div class="rot-bar rot-controls-wrap">
        <div class="sc-seg" role="group" aria-label="Theme benchmark">
          <button type="button" data-thm-bench="theme_avg" class="${data.benchmarkMode === 'theme_avg' ? 'active' : ''}">vs Theme Avg</button>
          <button type="button" data-thm-bench="spy" class="${data.benchmarkMode === 'spy' ? 'active' : ''}">vs SPY</button>
        </div>
        <input type="search" id="thm-rot-search" class="etf-search rot-search" placeholder="Search / highlight theme or ETF (BUG, XBI, SMH)..." value="${esc(q)}" autocomplete="off" />
        <span class="rot-hist-pill ${hs.available ? 'is-ready' : 'is-building'} num">
          ${hs.available ? `Archive: ${hs.days}d` : `History building · ${hs.bucketDays ?? 0}/2`}
        </span>
        <span class="rot-note muted">Curated ETF baskets (editable locally — no invented memberships)</span>
      </div>

      <div class="etf-chips-row num">
        <span class="th-lbl">Quadrant</span>
        ${renderQuadFilterChips(quadrant, data.quadrantCounts, 'data-thm-quad')}
      </div>

      ${renderGroupRrgSvg(rows, data, { kind: 'theme', q })}

      <div class="th-table-wrap">
        <table class="th-table rot-table num">
          <thead>
            <tr>
              ${thSort('rank', '#')}
              ${thSort('name', 'Theme Basket', 'l')}
              ${thSort('symbol', 'ETF', 'l')}
              ${thSort('quadrant', 'Quadrant', 'l')}
              ${thSort('rsRating', 'RS')}
              ${thSort('heatScore', 'Heat')}
              ${thSort('rankChange1d', 'Δ 1D')}
              ${thSort('chg', '1D')}
              ${thSort('perf5', '5D')}
              ${thSort('perf21', '1M')}
              ${thSort('perf63', '3M')}
              ${thSort('volRatio50', 'Vol/50d')}
              ${thSort('offHigh52Pct', 'Off 52wH')}
              <th class="l">20E / 50D</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="th-row" data-grp-open-kind="theme" data-grp-open-id="${esc(r.symbol)}">
                <td class="muted">${r.rank ?? '—'}</td>
                <td class="l"><b>${esc(r.name)}</b> <span class="muted" style="font-size:11px">${esc(r.category)}</span></td>
                <td class="l">
                  <button type="button" class="th-ldr-chip" data-sym="${esc(r.symbol)}" title="Open ${esc(r.symbol)} chart in Workspace"><b>${esc(r.symbol)}</b></button>
                </td>
                <td class="l"><span class="rot-q-pill tone-${quadTone(r.quadrant)}">${esc(r.quadrant)}</span></td>
                <td><span class="rs-pill rs-${rsTone(r.rsRating)}">${r.rsRating ?? '—'}</span></td>
                <td><span class="heat-pill tone-${heatTone(r.heatScore)}">${r.heatScore ?? '—'}</span></td>
                <td>${rankDeltaHtml(r.rankChange1d)}</td>
                <td class="${retTone(r.chg, 2)}">${r.chg != null ? formatSignedPct(r.chg) : '—'}</td>
                <td class="${retTone(r.perf5, 4)}">${r.perf5 != null ? formatSignedPct(r.perf5) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf21, 5)}">${r.perf21 != null ? formatSignedPct(r.perf21) : '—'}</td>
                <td class="hm-cell ${retTone(r.perf63, 10)}">${r.perf63 != null ? formatSignedPct(r.perf63) : '—'}</td>
                <td class="${r.volRatio50 >= 1.5 ? 'soft-up' : 'muted'}">${r.volRatio50 != null ? r.volRatio50.toFixed(1) + 'x' : '—'}</td>
                <td class="${r.offHigh52Pct >= -5 ? 'soft-up' : 'muted'}">${r.offHigh52Pct != null ? r.offHigh52Pct.toFixed(1) + '%' : '—'}</td>
                <td class="l">
                  <span class="ma-dots" title="Above EMA20 / Above SMA50">
                    <span class="ma-dot ${r.above20E === true ? 'on' : r.above20E === false ? 'off' : ''}"></span>
                    <span class="ma-dot ${r.above50D === true ? 'on' : r.above50D === false ? 'off' : ''}"></span>
                  </span>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ── 3) "Heating Up" & "Cooling Down" 5-Second Finder Panel ──────────────────
export function renderHeatingUpPanel(data, state = {}) {
  if (!data) return `<div class="skel">Scoring industries &amp; theme baskets for heat signals...</div>`;
  if (data.error) return `<div class="err">${esc(data.error)}</div>`;

  const scope = state.heatScope || 'all';
  const dateStr = data.asOf ? formatSnapshotDate(data.asOf) : '—';
  const hs = data.historyStatus || { available: false, days: 0 };

  return `
    <div class="heat-page">
      <div class="rot-verdict-strip num">
        <span class="rot-v-dot"></span>
        <span>${esc(data.verdict || '')}</span>
      </div>

      <div class="rot-bar rot-controls-wrap">
        <div class="sc-seg" role="group" aria-label="Heating Up scope">
          <button type="button" data-heat-scope="all" class="${scope === 'all' ? 'active' : ''}">All (${(data.industryCount || 0) + (data.themeCount || 0)})</button>
          <button type="button" data-heat-scope="industry" class="${scope === 'industry' ? 'active' : ''}">Industries (${data.industryCount || 0})</button>
          <button type="button" data-heat-scope="theme" class="${scope === 'theme' ? 'active' : ''}">Themes (${data.themeCount || 0})</button>
        </div>
        <span class="rot-hist-pill ${hs.available ? 'is-ready' : 'is-building'} num">
          ${hs.available ? `Archive: ${hs.days}d` : `History building · ${hs.bucketDays ?? 0}/2`}
        </span>
        <span class="rot-note num">EOD Snapshot · ${esc(dateStr)} · <b>${esc(data.heatVersion)}</b></span>
      </div>

      <!-- Primary: Heating Up Ranked List -->
      <section class="heat-section">
        <div class="heat-sec-head">
          <h3>Heating Up</h3>
          <span class="muted">${esc(data.downDayStatus?.note || 'Acceleration-first · Relative $ volume share · Layered leaders')}</span>
        </div>
        <div class="heat-list">
          ${(data.heating || []).map((r, i) => {
            const openId = r.kind === 'theme' ? r.symbol : r.name;
            return `
              <div class="heat-row" data-grp-open-kind="${r.kind}" data-grp-open-id="${esc(openId)}" role="button" tabindex="0">
                <span class="heat-rank num muted">${i + 1}</span>
                <div class="heat-main">
                  <div class="heat-title-line">
                    <b>${esc(r.name)}</b>
                    <span class="heat-kind ${r.kind}">${r.kind === 'theme' ? `THEME · ${esc(r.symbol)}` : `IND · ${r.count}${r.count < 12 ? ` · ${r.sizeFactor}x` : ''}`}</span>
                    <span class="rot-q-pill tone-${quadTone(r.quadrant)}">${esc(r.quadrant)}</span>
                  </div>
                  <div class="heat-drivers">
                    ${(r.drivers || []).map((d) => `<span class="heat-chip tone-${esc(d.tone)}">${esc(d.label)}</span>`).join('')}
                  </div>
                </div>
                <div class="heat-leaders">
                  ${(r.leaders || []).slice(0, 2).map((l) => `
                    <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}" title="Open ${esc(l.symbol)} chart in Workspace">${esc(l.symbol)} <span class="${l.rsRating >= 80 ? 'loud-up' : 'muted'}">${l.rsRating ?? '—'}</span></button>
                  `).join('')}
                </div>
                <div class="heat-score-col num">
                  <div class="heat-bar"><span class="heat-bar-fill tone-${heatTone(r.heatScore)}" style="width:${r.heatScore ?? 0}%"></span></div>
                  <span class="heat-val tone-${heatTone(r.heatScore)}">${r.heatScore ?? '—'}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <!-- Secondary Mirror: Cooling Down -->
      <section class="heat-section heat-cooling-sec">
        <div class="heat-sec-head">
          <h3>Cooling Down</h3>
          <span class="muted">Weakening / Lagging quadrants · Contracting breadth · Low momentum</span>
        </div>
        <div class="heat-cool-grid">
          ${(data.cooling || []).map((r) => {
            const openId = r.kind === 'theme' ? r.symbol : r.name;
            return `
              <div class="heat-cool-card" data-grp-open-kind="${r.kind}" data-grp-open-id="${esc(openId)}" role="button" tabindex="0">
                <div class="heat-cool-top">
                  <span class="heat-cool-name"><b>${esc(r.name)}</b></span>
                  <span class="heat-cool-val num">${r.coolingScore ?? '—'}</span>
                </div>
                <div class="heat-drivers">
                  ${(r.coolingDrivers || []).slice(0, 2).map((d) => `<span class="heat-chip tone-${esc(d.tone)}">${esc(d.label)}</span>`).join('')}
                  ${(r.leaders || []).slice(0, 1).map((l) => `
                    <button type="button" class="th-ldr-chip" data-sym="${esc(l.symbol)}" title="Open ${esc(l.symbol)} chart in Workspace">${esc(l.symbol)}</button>
                  `).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <div class="heat-foot num muted">
        Formula: <b>${esc(data.heatVersion)}</b> — RS Acceleration 25% · Breadth Acceleration 25% (3d 10E/20E slope + 5d Δ when history exists) · Relative $ Volume Share vs 20d 20% · 20d/52w Highs 15% · Layered RS90+/RS75–89 Leaders + EW/CW Divergence 15%. Small groups (n&lt;12) damped via √(n/12). Crowding veto activates at ≥20 archived days (&gt;90th pct share).
      </div>
    </div>
  `;
}
