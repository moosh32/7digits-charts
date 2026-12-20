// state.js — Tabs / watchlists / saved scans with server persistence + localStorage mirror.
// Contract: server wins on load; localStorage is the always-written fallback.
import { api } from './api.js';

const LS = {
  tabs: '7d.tabs.v1',        // full tab docs incl. drawings/indicators (server holds minimal)
  watchlists: '7d.watchlists.v1',
  scans: '7d.scans.v1',
  plans: '7d.plans.v1',
};
const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } };

const uid = (p) => p + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);

function defaultTab(symbol = 'NVDA') {
  return {
    id: uid('t'), name: symbol, symbol, timeframe: 'D',
    indicators: { ma20: false, ma50: false, ema20: false, volume: false },
    drawings: null, pine: [],
  };
}

// ═══ Tabs ═══
export const tabsStore = {
  tabs: [], activeId: null,
  _saveT: null,

  async load() {
    const local = read(LS.tabs, null);
    let server = null;
    if (api.state.serverOk) {
      try { server = await api.tabsGet(); } catch { server = null; }
    }
    if (server && Array.isArray(server.tabs) && server.tabs.length) {
      // server wins for the tab list; per-tab detail (drawings/indicators) from localStorage
      const localById = Object.fromEntries((local?.tabs || []).map((t) => [t.id, t]));
      this.tabs = server.tabs.map((t) => ({ ...defaultTab(t.symbol), ...localById[t.id], id: t.id, name: t.name, symbol: t.symbol }));
      this.activeId = server.activeId && this.tabs.some((t) => t.id === server.activeId) ? server.activeId : this.tabs[0].id;
    } else if (local && Array.isArray(local.tabs) && local.tabs.length) {
      this.tabs = local.tabs; this.activeId = local.activeId;
    } else {
      this.tabs = [defaultTab('NVDA'), defaultTab('AAPL')];
      this.activeId = this.tabs[0].id;
    }
    if (!this.tabs.some((t) => t.id === this.activeId)) this.activeId = this.tabs[0].id;
    this.saveLocal();
  },
  active() { return this.tabs.find((t) => t.id === this.activeId) || this.tabs[0]; },
  saveLocal() { write(LS.tabs, { tabs: this.tabs, activeId: this.activeId }); },
  save() {
    this.saveLocal();
    clearTimeout(this._saveT);
    this._saveT = setTimeout(async () => {
      if (!api.state.serverOk) return;
      try {
        await api.tabsPut(this.tabs.map((t) => ({ id: t.id, name: t.name, symbol: t.symbol })), this.activeId);
      } catch { /* stay local */ }
    }, 600);
  },
  add(symbol = 'NVDA') {
    if (this.tabs.length >= 30) return null;
    const t = defaultTab(symbol);
    this.tabs.push(t); this.activeId = t.id; this.save();
    return t;
  },
  close(id) {
    if (this.tabs.length <= 1) { const t = this.tabs[0]; Object.assign(t, defaultTab('NVDA'), { id: t.id }); this.activeId = t.id; this.save(); return; }
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    this.tabs.splice(i, 1);
    if (this.activeId === id) this.activeId = this.tabs[Math.max(0, i - 1)].id;
    this.save();
  },
  rename(id, name) { const t = this.tabs.find((x) => x.id === id); if (t && name.trim()) { t.name = name.trim().slice(0, 40); this.save(); } },
};

// ═══ Watchlists ═══
export const wlStore = {
  lists: [], activeListId: null,
  _saveT: null,

  async load() {
    const local = read(LS.watchlists, null);
    let server = null;
    if (api.state.serverOk) { try { server = await api.wlList(); } catch { server = null; } }
    const doc = (server && server.lists) ? server : local;
    if (doc && Array.isArray(doc.lists) && doc.lists.length) {
      this.lists = doc.lists; this.activeListId = doc.activeListId;
    } else {
      const l = {
        id: uid('wl'),
        name: 'Main Watchlist',
        items: [
          { symbol: 'SPY', color: null, category: 'INDEX' },
          { symbol: 'QQQ', color: null, category: 'INDEX' },
          { symbol: 'IWM', color: null, category: 'INDEX' },
          { symbol: 'NVDA', color: 'green', category: 'FOCUS' },
          { symbol: 'TSLA', color: 'orange', category: 'FOCUS' },
          { symbol: 'AAPL', color: null, category: 'TRACKING' },
          { symbol: 'MSFT', color: null, category: 'TRACKING' },
        ],
      };
      this.lists = [l]; this.activeListId = l.id;
    }
    if (!this.lists.some((l) => l.id === this.activeListId)) this.activeListId = this.lists[0]?.id ?? null;
    this.saveLocal();
  },
  active() { return this.lists.find((l) => l.id === this.activeListId) || this.lists[0]; },
  saveLocal() { write(LS.watchlists, { lists: this.lists, activeListId: this.activeListId }); },
  async save() {
    this.saveLocal();
    clearTimeout(this._saveT);
    const active = this.active();
    this._pendingLists ||= new Map();
    if (active) this._pendingLists.set(active.id, JSON.parse(JSON.stringify(active.items)));
    this._saveT = setTimeout(async () => {
      if (!api.state.serverOk) return;
      const pending = [...this._pendingLists]; this._pendingLists.clear();
      for (const [id, items] of pending) { try { await api.wlUpdate(id, { items }); } catch { /* local only */ } }
    }, 600);
  },
  async create(name) {
    if (api.state.serverOk) { try { const l = await api.wlCreate(name); this.lists.push(l); this.activeListId = l.id; this.saveLocal(); return l; } catch { /* fall through */ } }
    const l = { id: uid('wl'), name: name || 'New Watchlist', items: [] };
    this.lists.push(l); this.activeListId = l.id; this.save();
    return l;
  },
  async rename(id, name) {
    const l = this.lists.find((x) => x.id === id); if (!l || !name.trim()) return;
    l.name = name.trim().slice(0, 60);
    if (api.state.serverOk) { try { await api.wlUpdate(id, { name: l.name }); } catch { /* fall through */ } }
    this.save();
  },
  async remove(id) {
    if (api.state.serverOk) { try { await api.wlDelete(id); } catch { /* fall through */ } }
    this.lists = this.lists.filter((x) => x.id !== id);
    if (this.activeListId === id) this.activeListId = this.lists[0]?.id ?? null;
    this.saveLocal();
  },
};

// ═══ Saved scans ═══
export const scanStore = {
  scans: [],
  async load() {
    const local = read(LS.scans, []);
    let server = null;
    if (api.state.serverOk) { try { server = await api.scansList(); } catch { server = null; } }
    this.scans = Array.isArray(server) ? server : local;
  },
  saveLocal() { write(LS.scans, this.scans); },
  async saveScan(name, criteria, sort, opts = {}) {
    if (api.state.serverOk) {
      try { const r = await api.scanSave(name, criteria, sort, opts); this.scans.push(r); this.saveLocal(); return r; }
      catch { /* fall through */ }
    }
    const r = {
      id: uid('sc'),
      name,
      criteria,
      ...(opts.orGroups?.length ? { orGroups: opts.orGroups } : {}),
      ...(opts.assetType && opts.assetType !== 'stocks' ? { assetType: opts.assetType } : {}),
      sort,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.scans.push(r); this.saveLocal(); return r;
  },
  async delete(id) {
    if (api.state.serverOk) { try { await api.scanDelete(id); } catch { /* fall through */ } }
    this.scans = this.scans.filter((x) => x.id !== id);
    this.saveLocal();
  },
};

// ═══ Manual trade plans (NO broker; server KV with localStorage fallback) ═══
export const plansStore = {
  accountEquity: 100_000,
  plans: [],

  async load() {
    const local = read(LS.plans, null);
    let server = null;
    if (api.state.serverOk) {
      try { server = await api.plansGet(); } catch { server = null; }
    }
    const doc = server && Array.isArray(server.plans) ? server : local;
    if (doc && typeof doc === 'object') {
      const eq = Number(doc.accountEquity);
      this.accountEquity = Number.isFinite(eq) && eq > 0 ? eq : 100_000;
      this.plans = Array.isArray(doc.plans) ? doc.plans : [];
    } else {
      this.accountEquity = 100_000;
      this.plans = [];
    }
    this.saveLocal();
  },

  saveLocal() {
    write(LS.plans, { accountEquity: this.accountEquity, plans: this.plans });
  },

  async setEquity(val) {
    const eq = Number(val);
    if (!Number.isFinite(eq) || eq <= 0) return false;
    this.accountEquity = +eq.toFixed(2);
    this.saveLocal();
    if (api.state.serverOk) {
      try { await api.plansSettingsPut(this.accountEquity); } catch { /* stay local */ }
    }
    return true;
  },

  async create(body) {
    if (api.state.serverOk) {
      try {
        const created = await api.planCreate(body);
        this.plans.push(created);
        this.saveLocal();
        return created;
      } catch (e) {
        if (e.code === 400) throw e;
      }
    }
    const now = new Date().toISOString();
    const plan = {
      id: uid('pl'),
      symbol: String(body.symbol || '').trim().toUpperCase(),
      direction: body.direction === 'short' ? 'short' : 'long',
      entry: +Number(body.entry).toFixed(4),
      stop: +Number(body.stop).toFixed(4),
      targets: Array.isArray(body.targets) ? body.targets : [],
      riskPct: +Number(body.riskPct).toFixed(4),
      notes: String(body.notes || '').trim().slice(0, 500),
      status: body.status || 'watching',
      checklist: Array.isArray(body.checklist) ? body.checklist : [],
      createdAt: now,
      updatedAt: now,
    };
    this.plans.push(plan);
    this.saveLocal();
    return plan;
  },

  async update(id, patch) {
    const idx = this.plans.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    if (api.state.serverOk) {
      try {
        const updated = await api.planUpdate(id, patch);
        this.plans[idx] = updated;
        this.saveLocal();
        return updated;
      } catch (e) {
        if (e.code === 400) throw e;
      }
    }
    const updated = {
      ...this.plans[idx],
      ...patch,
      id,
      updatedAt: new Date().toISOString(),
    };
    this.plans[idx] = updated;
    this.saveLocal();
    return updated;
  },

  async remove(id) {
    if (api.state.serverOk) {
      try { await api.planDelete(id); } catch { /* stay local */ }
    }
    this.plans = this.plans.filter((p) => p.id !== id);
    this.saveLocal();
  },
};
