// alerts.js — EOD alerts UI: create form (also Alt+A at the cursor price),
// management panel (active list, pause/delete, fired history), in-app toast + badge.
// Alerts are evaluated server-side once per daily snapshot (see worker/lib/alerts.mjs).
import { api } from './api.js';
import { toast } from './tabs.js';
import { iconSvg } from './icons.js';
import { extractHlineAlertsFromDrawings } from '../../worker/lib/alerts.mjs';

const $ = (id) => document.getElementById(id);
const LS_SEEN = '7d.alerts.seen';
const LS_NOTIFY = '7d.alerts.notify.v1';
const TYPE_EN = {
  price_up: 'Price crosses above', price_down: 'Price crosses below',
  chg_up: 'Daily gain %', chg_down: 'Daily drop %',
  rel_vol: 'Relative volume (x)', ema_touch: 'EMA touch',
};
const VALUE_HINT = {
  price_up: 'Price level', price_down: 'Price level', chg_up: 'Percent (e.g. 5)', chg_down: 'Percent (e.g. 5)',
  rel_vol: 'Rel Vol (e.g. 2)', ema_touch: 'EMA period (20/50)',
};
const STATUS_EN = { active: 'Active', paused: 'Paused', fired: 'Fired' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtDate = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) + 'Z' : '');

export class AlertsUI {
  constructor(getSymbol, getCursorPrice, opts = {}) {
    this.getSymbol = getSymbol;
    this.getCursorPrice = getCursorPrice;
    this.getDrawings = opts.getDrawings || null;
    this.onOpenTokenModal = opts.onOpenTokenModal || null;
    this.alerts = [];
    this.events = [];
    this.state = null;
    this.tab = 'active';
    this.onBadgeChange = null;
  }

  wire() {
    const m = $('alerts-modal');
    $('btn-alerts').onclick = () => this.open();
    m.querySelector('.modal-close').onclick = () => this.close();
    m.addEventListener('click', (e) => { if (e.target === m) this.close(); });
    const cfgBtn = $('al-configure-sync');
    if (cfgBtn) cfgBtn.onclick = () => { this.close(); this.onOpenTokenModal?.(); };
    const stayBtn = $('al-local-dismiss');
    if (stayBtn) stayBtn.onclick = () => this.close();
    $('al-type').onchange = () => this.syncForm();
    $('al-add').onclick = () => this.create();
    $('al-run').onclick = () => this.runNow();
    const notifyBtn = $('al-notify-btn');
    if (notifyBtn) notifyBtn.onclick = () => this.toggleDesktopNotifications();
    const linesBtn = $('al-from-lines');
    if (linesBtn) linesBtn.onclick = () => this.createFromChartLines();
    $('al-clear-hist').onclick = async () => {
      try { await api.alertsHistoryClear(); } catch { /* */ }
      await this.reload(); this.render();
    };
    m.querySelectorAll('.al-tabs button').forEach((b) => {
      b.onclick = () => { this.tab = b.dataset.tab; this.render(); };
    });
    $('al-value').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.create(); });
    this._syncNotifyButton();
    this.poll();
    setInterval(() => this.poll(), 5 * 60 * 1000);
  }

  _notifyOptedIn() {
    try { return localStorage.getItem(LS_NOTIFY) === '1'; } catch { return false; }
  }
  _syncNotifyButton() {
    const btn = $('al-notify-btn');
    if (!btn) return;
    if (typeof Notification === 'undefined') {
      btn.textContent = 'Desktop Alerts: N/A';
      btn.disabled = true;
      return;
    }
    const on = this._notifyOptedIn() && Notification.permission === 'granted';
    btn.textContent = `Desktop Alerts: ${on ? 'On' : Notification.permission === 'denied' ? 'Blocked' : 'Off'}`;
    btn.classList.toggle('is-on', on);
  }
  // Requests browser permission ONLY inside an explicit user click.
  async toggleDesktopNotifications() {
    if (typeof Notification === 'undefined') { toast('Browser does not support desktop notifications'); return; }
    if (this._notifyOptedIn() && Notification.permission === 'granted') {
      try { localStorage.setItem(LS_NOTIFY, '0'); } catch { /* */ }
      this._syncNotifyButton();
      toast('Desktop alerts disabled');
      return;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm === 'granted') {
      try { localStorage.setItem(LS_NOTIFY, '1'); } catch { /* */ }
      toast('Desktop alerts enabled for newly fired EOD alerts');
    } else {
      try { localStorage.setItem(LS_NOTIFY, '0'); } catch { /* */ }
      toast(perm === 'denied' ? 'Browser notifications blocked in site settings' : 'Notification permission dismissed');
    }
    this._syncNotifyButton();
  }
  _maybeDesktopNotify(events) {
    if (!events?.length || !this._notifyOptedIn()) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      const title = `7-DIGITS: ${events.length} EOD Alert${events.length === 1 ? '' : 's'} Fired`;
      const body = events.slice(0, 3).map((e) => e.label).join('\n');
      new Notification(title, { body });
    } catch { /* ignore notification errors in restricted contexts */ }
  }

  async createFromChartLines() {
    if (!api.state.serverOk) { toast('Alerts require server sync bearer token'); return; }
    const sym = this.getSymbol();
    const doc = this.getDrawings ? this.getDrawings() : null;
    let cur = null;
    try { cur = (await api.quote(sym)).price; } catch { /* optional */ }
    const specs = extractHlineAlertsFromDrawings(sym, doc, cur);
    if (!specs.length) {
      toast('No horizontal lines found on the active chart (draw one with H). Trendline-slope alerts are pending.');
      return;
    }
    let created = 0;
    for (const s of specs.slice(0, 5)) {
      try { await api.alertCreate(s); created++; } catch { /* skip invalid */ }
    }
    await this.reload(); this.render();
    toast(`Created ${created} alert${created === 1 ? '' : 's'} from ${sym} horizontal chart line(s)`);
  }

  get isOpen() { return !$('alerts-modal').hidden; }

  syncForm() {
    const t = $('al-type').value;
    const v = $('al-value');
    v.placeholder = VALUE_HINT[t];
    if (t === 'ema_touch') { if (!['20', '50'].includes(v.value)) v.value = '20'; }
  }

  // prefill = { symbol, type, value, note }
  async open(prefill = null, tab = 'active') {
    this.tab = tab;
    const modal = $('alerts-modal');
    this._prevFocus = document.activeElement;
    modal._closeModal = () => this.close();
    modal.hidden = false;
    const localState = $('al-local-state');
    const serverBody = $('al-server-body');
    if (!api.state.serverOk) {
      if (localState) localState.hidden = false;
      if (serverBody) serverBody.hidden = true;
      setTimeout(() => { $('al-configure-sync')?.focus(); }, 30);
      return;
    }
    if (localState) localState.hidden = true;
    if (serverBody) serverBody.hidden = false;
    $('al-symbol').value = (prefill?.symbol || this.getSymbol() || '').toUpperCase();
    if (prefill?.type) $('al-type').value = prefill.type;
    $('al-value').value = prefill?.value != null ? String(prefill.value) : '';
    $('al-note').value = prefill?.note || '';
    this.syncForm();
    this._syncNotifyButton();
    await this.reload();
    this.render();
    this.markSeen();
    setTimeout(() => { const v = $('al-value'); v.focus(); v.select(); }, 30);
  }
  close() {
    const modal = $('alerts-modal');
    if (modal.hidden) return;
    modal.hidden = true;
    if (this._prevFocus && typeof this._prevFocus.focus === 'function') {
      try { this._prevFocus.focus(); } catch { /* ignore */ }
    }
    this._prevFocus = null;
  }

  // Alt+A: alert at the crosshair price of the active chart
  async openAtCursor() {
    const sym = this.getSymbol();
    const cur = this.getCursorPrice();
    let last = null;
    try { last = (await api.quote(sym)).price; } catch { /* */ }
    if (cur == null) { toast('Hover over the chart then press Alt+A — or enter level manually'); return this.open({ symbol: sym }); }
    const price = Math.round(cur * 100) / 100;
    const type = last != null && price < last ? 'price_down' : 'price_up';
    return this.open({ symbol: sym, type, value: price });
  }

  async reload() {
    this.loading = true;
    this.error = null;
    try {
      const [a, h] = await Promise.all([api.alertsList(), api.alertsHistory()]);
      this.alerts = a.alerts || []; this.state = a.state || null; this.snapshotAsOf = a.snapshotAsOf || null;
      this.events = h.events || [];
    } catch (e) {
      this.error = e?.message || 'Failed to load alerts';
    } finally {
      this.loading = false;
    }
  }

  async create() {
    const body = {
      symbol: $('al-symbol').value.trim(), type: $('al-type').value, value: $('al-value').value,
      repeat: $('al-repeat').checked ? 'daily' : 'once', note: $('al-note').value.trim(),
    };
    try {
      const a = await api.alertCreate(body);
      toast(`Alert created: ${a.symbol} · ${TYPE_EN[a.type]} ${a.value}`);
      $('al-value').value = '';
      await this.reload(); this.tab = 'active'; this.render();
    } catch (e) { toast(e.code === 400 ? 'Invalid input — check symbol and threshold' : 'Failed to create alert'); }
  }

  async runNow() {
    $('al-run').disabled = true;
    try {
      const r = await api.alertsEvaluate();
      toast(r.fired ? `${r.fired} alert${r.fired === 1 ? '' : 's'} fired` : `Checked ${r.checked} alerts — none fired (snapshot ${String(r.snapshotAsOf || '').slice(0, 10)})`);
      if (r.fired && r.events?.length) this._maybeDesktopNotify(r.events);
      await this.reload(); this.render();
      if (r.fired) { this.tab = 'history'; this.render(); this.markSeen(); }
    } catch { toast('Alert evaluation failed'); }
    $('al-run').disabled = false;
  }

  render() {
    const m = $('alerts-modal');
    m.querySelectorAll('.al-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    $('al-active').hidden = this.tab !== 'active';
    $('al-history').hidden = this.tab !== 'history';
    $('al-clear-hist').hidden = this.tab !== 'history';
    const nAct = this.alerts.filter((a) => a.status === 'active').length;
    m.querySelector('.al-tabs [data-tab="active"]').textContent = `Alerts (${this.alerts.length})`;
    m.querySelector('.al-tabs [data-tab="history"]').textContent = `History (${this.events.length})`;
    const st = this.state;
    $('al-status').textContent = st
      ? `Last check: ${fmtDate(st.lastRunAt)} · Snapshot ${String(st.snapshotAsOf || '').slice(0, 10)} · ${st.fired} fired · ${nAct} active`
      : `Not yet evaluated · ${nAct} active · Auto-check runs daily after snapshot refresh`;

    const list = $('al-active');
    if (!this.alerts.length) list.innerHTML = '<div class="skel">No alerts yet. Create one above, or press Alt+A on a chart.</div>';
    else {
      list.innerHTML = this.alerts.map((a) => `
        <div class="al-row ${a.status}" data-id="${esc(a.id)}">
          <b class="al-sym">${esc(a.symbol)}</b>
          <span class="al-desc">${esc(TYPE_EN[a.type])} <b class="num">${esc(a.value)}</b>${a.repeat === 'daily' ? ' · daily' : ''}${a.note ? ` · <i>${esc(a.note)}</i>` : ''}</span>
          <span class="al-st st-${a.status}">${STATUS_EN[a.status] || a.status}${a.firedCount ? ` ×${a.firedCount}` : ''}</span>
          <button type="button" class="icon-btn" data-act="toggle" title="${a.status === 'active' ? 'Pause' : 'Resume'}" aria-label="${a.status === 'active' ? 'Pause' : 'Resume'}">${iconSvg(a.status === 'active' ? 'pause' : 'play', { size: 13 })}</button>
          <button type="button" class="icon-btn danger" data-act="del" title="Delete" aria-label="Delete">${iconSvg('trash', { size: 13 })}</button>
        </div>`).join('');
      list.querySelectorAll('.al-row').forEach((row) => {
        const id = row.dataset.id;
        const a = this.alerts.find((x) => x.id === id);
        row.querySelector('[data-act="toggle"]').onclick = async () => {
          await api.alertUpdate(id, { status: a.status === 'active' ? 'paused' : 'active' });
          await this.reload(); this.render();
        };
        row.querySelector('[data-act="del"]').onclick = async () => {
          await api.alertDelete(id); await this.reload(); this.render();
        };
        row.querySelector('.al-sym').onclick = () => { this.close(); this.onPick && this.onPick(a.symbol); };
      });
    }
    const hist = $('al-history');
    if (!this.events.length) hist.innerHTML = '<div class="skel">No alerts have fired yet.</div>';
    else {
      hist.innerHTML = this.events.map((e) => {
        const x = e.actual || {};
        const detail = [x.price != null ? `Close ${x.price}` : '', x.chg != null ? `${x.chg >= 0 ? '+' : ''}${x.chg}%` : '',
          x.relVol != null ? `RVol ${x.relVol}x` : '', x.ema != null ? `EMA ${x.ema}` : ''].filter(Boolean).join(' · ');
        return `<div class="al-row fired"><b class="al-sym">${esc(e.symbol)}</b>
          <span class="al-desc">${esc(e.label)}${e.manual ? ' <i>(manual check)</i>' : ''}<br><small class="num">${esc(detail)}</small></span>
          <span class="al-st">${esc(fmtDate(e.firedAt))}<br><small>Snapshot ${esc(String(e.asOf || '').slice(0, 10))}</small></span></div>`;
      }).join('');
    }
  }

  // ── in-app delivery: poll history, toast unseen fires, badge on the button ──
  seenTs() { try { return localStorage.getItem(LS_SEEN) || ''; } catch { return ''; } }
  markSeen() {
    const newest = this.events[0]?.firedAt;
    if (newest) { try { localStorage.setItem(LS_SEEN, newest); } catch { /* */ } }
    this.paintBadge();
  }
  unseen() { const s = this.seenTs(); return this.events.filter((e) => e.firedAt > s); }
  paintBadge() {
    const n = this.unseen().length;
    const b = $('alerts-badge');
    b.textContent = n; b.hidden = !n;
    if (this.onBadgeChange) this.onBadgeChange(n);
  }
  async poll() {
    if (!api.state.serverOk) return;
    try { this.events = (await api.alertsHistory()).events || []; } catch { return; }
    if (!this.seenTs() && this.events.length && !this._first) {
      // first run on this browser: don't flood with old history
      this._first = true; this.markSeen(); return;
    }
    this._first = true;
    const un = this.unseen();
    this.paintBadge();
    if (un.length && !this.isOpen) {
      toast(`Alert: ${un[0].label}${un.length > 1 ? ` (+${un.length - 1} more)` : ''}`);
      this._maybeDesktopNotify(un);
    }
  }
}
