// scan.js — custom scan builder: criteria rows, AND logic, run/save/re-run/delete.
import { api } from './api.js';
import { scanStore, wlStore } from './state.js';
import { resultsCsv } from './ux.js';
import { toast } from './tabs.js';
import { iconSvg } from './icons.js';
import { formatPrice, formatCompact } from './metrics.js';

const FIELDS = [
  ['price', 'Price ($)'],
  ['dollarVolume', 'Dollar Volume'],
  ['avgDollarVolume20', 'Avg Dollar Vol (20D)'],
  ['avgDollarVolume50', 'Avg Dollar Vol (50D)'],
  ['rsPct21', 'RS 1M Rank 0–100 (vs SPY)'],
  ['rsPct63', 'RS 3M Rank 0–100 (vs SPY)'],
  ['atrPct', 'ATR %'],
  ['gapPct', 'Gap %'],
  ['relVolume', 'Relative Volume'],
  ['priceVsSma20Pct', 'Price vs SMA20 %'],
  ['priceVsSma50Pct', 'Price vs SMA50 %'],
  ['priceVsSma200Pct', 'Price vs SMA200 %'],
  ['perf5', '5D Return %'],
  ['perf21', '21D Return %'],
  ['perf63', '63D Return %'],
  ['rs63vsSpy', 'RS vs SPY (63D)'],
  ['marketCap', 'Market Cap'],
  ['avgVolume20', 'Avg Volume (20D)'],
  ['sma20', 'SMA20'],
  ['sma50', 'SMA50'],
  ['sma200', 'SMA200'],
  ['distHigh52Pct', 'Dist from 52w High %'],
  ['pctAboveLow52', '% Above 52w Low'],
  ['newHigh52', 'New 52w High (1=Yes)'],
  ['hve', 'HVE All-Time Vol High (1=Yes)'],
  ['hv1', 'HV1 1-Year Vol High (1=Yes)'],
];
const OPS = [
  ['gt', '>'], ['gte', '>='], ['lt', '<'], ['lte', '<='], ['eq', '='], ['between', 'Between'],
];

let scanViewHandler = null;
export function registerScanViewHandler(fn) {
  scanViewHandler = fn;
}

export class ScanUI {
  constructor(onPick, watchlist) {
    this.onPick = onPick; this.watchlist = watchlist;
    this.criteria = [{ field: 'dollarVolume', op: 'gt', value: '10000000' }, { field: 'price', op: 'gt', value: '5' }];
    this.sort = { field: 'dollarVolume', dir: 'desc' };
    this.lastResult = null;
  }

  render() {
    const root = document.getElementById('scan-builder');
    root.innerHTML = '';
    root.appendChild(this.libraryCard());
    const card = el('div', 'scan-card');
    card.innerHTML = '<h3>Custom Scan Builder</h3>';
    const presets = el('div', 'scan-presets');
    presets.append(el('span', 'scan-meta', 'Quick templates:'));
    const base = [{ field: 'price', op: 'gt', value: '5' }, { field: 'avgDollarVolume20', op: 'gte', value: '25000000' }];
    const choices = [
      ['Unusual Volume', [{ field: 'relVolume', op: 'gte', value: '2' }], 'relVolume'],
      ['Near 52w High', [{ field: 'distHigh52Pct', op: 'gte', value: '-5' }, { field: 'perf63', op: 'gte', value: '20' }], 'distHigh52Pct'],
      ['New 52w High', [{ field: 'newHigh52', op: 'eq', value: '1' }], 'relVolume'],
      ['Gap Up 4%+', [{ field: 'gapPct', op: 'gte', value: '4' }], 'gapPct'],
      ['Liquid Momentum', [{ field: 'priceVsSma20Pct', op: 'gt', value: '0' }, { field: 'priceVsSma50Pct', op: 'gt', value: '0' }, { field: 'perf21', op: 'gte', value: '10' }, { field: 'atrPct', op: 'gte', value: '4' }], 'perf21'],
    ];
    for (const [label, criteria, sort] of choices) {
      const b = el('button', 'btn-ghost', label); b.title = 'Loads criteria into the builder for editing before running';
      b.onclick = () => { this.criteria = structuredClone([...base, ...criteria]); this.sort = { field: sort, dir: 'desc' }; this.render(); };
      presets.append(b);
    }
    card.append(presets, el('p', 'ux-hint', 'EOD snapshot criteria evaluated across the full liquid universe. Prebuilt setup scanners are available in the library above.'));
    const rowsBox = el('div'); card.appendChild(rowsBox);
    this.criteria.forEach((c, i) => rowsBox.appendChild(this.critRow(c, i)));

    const add = el('button', 'btn-ghost');
    add.innerHTML = `${iconSvg('plus', { size: 13 })}<span>Add Condition</span>`;
    add.onclick = () => { this.criteria.push({ field: 'price', op: 'gt', value: '' }); this.render(); };
    const actions = el('div', 'scan-actions');
    actions.appendChild(add);

    const sortSel = el('select');
    sortSel.innerHTML = '<option value="">No sort</option>' + FIELDS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    if (this.sort) sortSel.value = this.sort.field;
    const dirSel = el('select');
    dirSel.innerHTML = '<option value="desc">Desc</option><option value="asc">Asc</option>';
    dirSel.value = this.sort?.dir || 'desc';
    const limInp = el('input'); limInp.type = 'number'; limInp.value = '100'; limInp.min = '1'; limInp.max = '500'; limInp.style.width = '72px'; limInp.title = 'Max displayed rows';
    actions.append(' Sort: ', sortSel, dirSel, ' Limit: ', limInp);

    const run = el('button', 'btn-primary');
    run.innerHTML = `${iconSvg('play', { size: 12 })}<span>Run Scan</span>`;
    run.onclick = () => {
      this.sort = sortSel.value ? { field: sortSel.value, dir: dirSel.value } : null;
      this.runScan(+limInp.value || 100);
    };
    actions.appendChild(run);

    const saveName = el('input'); saveName.type = 'text'; saveName.placeholder = 'Save scan name...'; saveName.style.width = '170px';
    const save = el('button', 'btn-ghost', 'Save Scan');
    save.onclick = async () => {
      const name = saveName.value.trim();
      if (!name) { toast('Enter a scan name'); return; }
      if (!this.validCriteria().length) { toast('Add at least one valid condition'); return; }
      await scanStore.saveScan(name, this.validCriteria(), this.sort);
      toast('Scan saved'); this.render();
    };
    actions.append(saveName, save);
    card.appendChild(actions);
    root.appendChild(card);

    // saved scans
    const saved = el('div', 'scan-card');
    saved.innerHTML = '<h3>Saved Scans</h3>';
    if (!scanStore.scans.length) saved.appendChild(el('div', 'skel', 'No saved scans yet.'));
    for (const s of scanStore.scans) {
      const row = el('div', 'saved-scan');
      row.innerHTML = `<span class="nm"></span><span class="scan-meta num">${s.criteria?.length || 0} rules</span>`;
      row.querySelector('.nm').textContent = s.name;
      const rerun = el('button', 'btn-ghost', 'Run');
      rerun.onclick = () => this.runSaved(s);
      const edit = el('button', 'btn-ghost', 'Load');
      edit.onclick = () => { this.criteria = JSON.parse(JSON.stringify(s.criteria || [])); this.sort = s.sort ? { ...s.sort } : null; this.render(); };
      const del = el('button', 'btn-ghost', 'Delete');
      del.onclick = async () => { if (confirm(`Delete saved scan "${s.name}"?`)) { await scanStore.delete(s.id); this.render(); } };
      row.append(rerun, edit, del);
      saved.appendChild(row);
    }
    root.appendChild(saved);
  }

  // ── ready-made scanner library (the server's prebuilt scanners, grouped) ──
  libraryCard() {
    const card = el('div', 'scan-card scan-lib');
    card.innerHTML = '<h3>Prebuilt Scanners</h3>';
    const tabs = el('div', 'lib-groups'), list = el('div', 'lib-list');
    card.append(tabs, list);
    const draw = () => {
      tabs.innerHTML = ''; list.innerHTML = '';
      const lib = this.lib;
      if (!lib) { list.appendChild(el('div', 'skel', 'Loading scanners...')); return; }
      const counts = {};
      for (const g of lib.groups) counts[g.id] = lib.scanners.filter((s) => s.groups.includes(g.id)).length;
      for (const g of lib.groups) {
        if (!counts[g.id]) continue;
        const b = el('button', 'lib-tab' + (g.id === this.libGroup ? ' on' : ''), `${g.name} (${counts[g.id]})`);
        b.onclick = () => { this.libGroup = g.id; draw(); };
        tabs.appendChild(b);
      }
      for (const s of lib.scanners.filter((x) => x.groups.includes(this.libGroup))) {
        const b = el('button', 'lib-chip', s.name);
        b.title = s.desc + (s.approx ? '\nNote: ' + s.approx : '');
        b.onclick = () => this.runPrebuilt(s);
        list.appendChild(b);
      }
    };
    this.libGroup = this.libGroup || 'qullamaggie';
    draw();
    if (!this.lib && !this.libLoading) {
      this.libLoading = true;
      api.scannersList().then((l) => { this.lib = l; draw(); }).catch(() => { list.innerHTML = '<div class="err">Failed to load prebuilt scanners.</div>'; }).finally(() => { this.libLoading = false; });
    }
    return card;
  }

  async runPrebuilt(s) {
    this.renderResults('<div class="skel">Running ' + escapeHtml(s.name) + '...</div>');
    try {
      const o = await api.scanPrebuilt(s.id);
      const r = {
        prebuilt: true, count: o.count, asOf: o.asOf, desc: o.desc, approx: o.approx,
        tickers: o.rows.map((x) => ({ symbol: x.s, name: x.name, price: x.price, changePct: x.chg, dollarVolume: x.dvolM * 1e6, relVol: x.relVol, detail: x.detail })),
      };
      this.lastResult = r;
      this.renderResultsTable(r, o.name);
    } catch { this.renderResults('<div class="err">Scan failed — please try again.</div>'); }
  }

  validCriteria() {
    return this.criteria
      .map((c) => ({ field: c.field, op: c.op, value: parseFloat(c.value), value2: c.op === 'between' ? parseFloat(c.value2) : undefined }))
      .filter((c) => c.field && c.op && isFinite(c.value) && (c.op !== 'between' || isFinite(c.value2)));
  }

  critRow(c, i) {
    const row = el('div', 'crit-row');
    const f = el('select'); f.innerHTML = FIELDS.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); f.value = c.field;
    const o = el('select'); o.innerHTML = OPS.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); o.value = c.op;
    const v = el('input'); v.type = 'number'; v.step = 'any'; v.placeholder = 'Value'; v.value = c.value ?? ''; v.style.width = '112px';
    const v2 = el('input'); v2.type = 'number'; v2.step = 'any'; v2.placeholder = 'To'; v2.value = c.value2 ?? ''; v2.style.width = '92px';
    v2.style.display = c.op === 'between' ? '' : 'none';
    f.onchange = () => { c.field = f.value; }; o.onchange = () => { c.op = o.value; v2.style.display = o.value === 'between' ? '' : 'none'; };
    v.oninput = () => { c.value = v.value; }; v2.oninput = () => { c.value2 = v2.value; };
    const rm = el('button', 'rm-crit'); rm.innerHTML = iconSvg('close', { size: 13 }); rm.title = 'Remove condition'; rm.setAttribute('aria-label', 'Remove condition');
    rm.onclick = () => { this.criteria.splice(i, 1); this.render(); };
    row.append(f, o, v, v2, rm);
    return row;
  }

  async runScan(limit) {
    const criteria = this.validCriteria();
    if (!criteria.length) { toast('Add at least one valid condition'); return; }
    this.renderResults('<div class="skel">Running scan...</div>');
    try {
      const r = await api.scanRun(criteria, this.sort, limit);
      this.lastResult = r;
      this.renderResultsTable(r, null);
    } catch { this.renderResults('<div class="err">Scan failed — please try again.</div>'); }
  }

  async runSaved(s) {
    this.renderResults('<div class="skel">Running saved scan...</div>');
    try {
      const r = api.state.serverOk
        ? await api.scanRunSaved(s.id, 200)
        : await api.scanRun(s.criteria, s.sort, 200);
      this.lastResult = r;
      this.renderResultsTable(r, s.name);
    } catch { this.renderResults('<div class="err">Scan failed — please try again.</div>'); }
  }

  renderResults(html) { document.getElementById('scan-results').innerHTML = html; }

  renderResultsTable(r, name) {
    const box = document.getElementById('scan-results');
    box.innerHTML = '';
    const card = el('div', 'scan-card');
    const meta = el('div', 'scan-meta num');
    meta.textContent = `${name ? name + ' · ' : ''}${Number(r.count).toLocaleString('en-US')} matches · showing ${r.tickers.length.toLocaleString('en-US')} · Snapshot ${String(r.asOf || '').slice(0, 10)}`;
    card.appendChild(meta);
    if (r.prebuilt && r.desc) card.appendChild(el('p', 'ux-hint', r.desc + (r.approx ? ' · Note: ' + r.approx : '')));
    if (!r.tickers.length) { card.appendChild(el('div', 'skel', 'No matching symbols for these criteria.')); box.appendChild(card); return; }

    const actions = el('div', 'scan-actions');
    const destination = el('select'); destination.setAttribute('aria-label', 'Target watchlist');
    for (const l of wlStore.lists) { const o = el('option', '', l.name); o.value = l.id; destination.append(o); }
    destination.value = wlStore.activeListId || '';
    const add = el('button', 'btn-ghost', `Add ${r.tickers.length} Shown to List`); add.disabled = !wlStore.lists.length;
    add.onclick = async () => { add.disabled = true; try { await this.watchlist?.addMany(r.tickers.map((x) => x.symbol), destination.value); } finally { add.disabled = !wlStore.lists.length; } };
    const csv = el('button', 'btn-ghost');
    csv.innerHTML = `${iconSvg('download', { size: 13 })}<span>Export CSV</span>`;
    csv.onclick = () => {
      const url = URL.createObjectURL(new Blob([resultsCsv(r.tickers)], { type: 'text/csv;charset=utf-8' }));
      const a = el('a'); a.href = url; a.download = '7d-scan-' + String(r.asOf || '').slice(0, 10) + '.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported ${r.tickers.length} rows to CSV`);
    };
    actions.append(destination, add, csv); card.append(actions);

    const t = document.createElement('table'); t.className = 'results';
    t.innerHTML = r.prebuilt ? `<thead><tr>
      <th data-k="symbol">Symbol</th><th>Name</th><th class="num-col" data-k="price">Price</th>
      <th class="num-col" data-k="changePct">Chg %</th><th class="num-col" data-k="dollarVolume" title="20-day Average Dollar Volume">Avg $ Vol</th>
      <th class="num-col" data-k="relVol">Rel Vol</th><th>Detail</th></tr></thead><tbody></tbody>` : `<thead><tr>
      <th data-k="symbol">Symbol</th><th>Name</th><th class="num-col" data-k="price">Price</th>
      <th class="num-col" data-k="changePct">Chg %</th><th class="num-col" data-k="dollarVolume">Dollar Vol</th>
      <th class="num-col" data-k="atrPct">ATR %</th><th class="num-col" data-k="gapPct">Gap %</th>
      <th class="num-col" data-k="distHigh52Pct" title="Distance from 52-week High">52w High %</th></tr></thead><tbody></tbody>`;
    const tb = t.querySelector('tbody');
    const draw = (rows) => {
      tb.innerHTML = '';
      for (const x of rows) {
        const tr = document.createElement('tr');
        const chg = x.changePct;
        if (r.prebuilt) {
          tr.innerHTML = `<td><b>${x.symbol}</b></td><td>${escapeHtml(x.name || '')}</td><td class="num-col">${formatPrice(x.price)}</td>
          <td class="num-col ${chg >= 0 ? 'up' : 'dn'}">${chg == null ? '—' : (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%'}</td><td class="num-col">${formatCompact(x.dollarVolume)}</td>
          <td class="num-col">${x.relVol != null ? x.relVol + 'x' : '—'}</td><td>${escapeHtml(x.detail || '')}</td>`;
          tr.onclick = () => this.onPick && this.onPick(x.symbol); tb.appendChild(tr); continue;
        }
        tr.innerHTML = `<td><b>${x.symbol}</b></td><td>${escapeHtml(x.name || '')}</td>
          <td class="num-col">${formatPrice(x.price)}</td>
          <td class="num-col ${chg >= 0 ? 'up' : 'dn'}">${chg == null ? '—' : (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%'}</td>
          <td class="num-col">${formatCompact(x.dollarVolume)}</td>
          <td class="num-col">${x.atrPct != null ? x.atrPct.toFixed(2) + '%' : '—'}</td>
          <td class="num-col ${x.gapPct >= 0 ? 'up' : 'dn'}">${x.gapPct == null ? '—' : (x.gapPct >= 0 ? '+' : '') + x.gapPct.toFixed(2) + '%'}</td>
          <td class="num-col ${x.newHigh52 ? 'up' : ''}">${x.distHigh52Pct == null ? '—' : x.distHigh52Pct.toFixed(1) + '%'}${x.newHigh52 ? '<span class="nh-badge" title="New 52-week High">NH</span>' : ''}</td>`;
        tr.onclick = () => this.onPick && this.onPick(x.symbol);
        tb.appendChild(tr);
      }
    };
    let dir = 1, lastK = null;
    t.querySelectorAll('th[data-k]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.k;
        dir = lastK === k ? -dir : -1; lastK = k;
        const rows = [...r.tickers].sort((a, b) => dir * ((a[k] ?? 0) - (b[k] ?? 0) || String(a[k] ?? '').localeCompare(String(b[k] ?? ''))));
        draw(rows);
      };
    });
    draw(r.tickers);
    card.appendChild(t); box.appendChild(card);
  }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

export function showScanView(show) {
  if (scanViewHandler) {
    scanViewHandler(!!show);
    return;
  }
  document.getElementById('scan-view').hidden = !show;
  document.getElementById('chart-view').hidden = show;
  document.getElementById('btn-scan').classList.toggle('active', show);
}
