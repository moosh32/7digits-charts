// api.js — 7D API client. Server mode (Bearer) when a token is available and
// protected endpoints answer; otherwise localStorage-only mode (503 fallback).
// Token sources, in order: manual entry (localStorage '7d.api.secret', set from the
// status bar), then /api/config (dev-mock only — the real backend never serves the
// secret to browsers).
const LS_SECRET = '7d.api.secret';
const state = {
  secret: null,
  serverOk: false,   // protected endpoints reachable + authorized
  base: '',
};
try { state.secret = localStorage.getItem(LS_SECRET) || null; } catch { /* */ }

function setSecret(s) {
  state.secret = s || null;
  try {
    if (s) localStorage.setItem(LS_SECRET, s);
    else localStorage.removeItem(LS_SECRET);
  } catch { /* */ }
}

async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.secret) headers.Authorization = `Bearer ${state.secret}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const ctrl = opts.timeoutMs ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs) : null;
  let r;
  try {
    r = await fetch(state.base + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl?.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (r.status === 503 || r.status === 401) {
    const e = new Error(r.status === 503 ? 'server-unavailable' : 'unauthorized');
    e.code = r.status; throw e;
  }
  if (!r.ok) { const e = new Error('http ' + r.status); e.code = r.status; throw e; }
  return r.json();
}

export const api = {
  state,
  setSecret,
  hasManualSecret() { try { return !!localStorage.getItem(LS_SECRET); } catch { return !!state.secret; } },
  async init() {
    if (!state.secret) {
      try {
        const cfg = await req('/api/config');
        if (cfg && cfg.apiSecret) state.secret = cfg.apiSecret;
      } catch { /* no config endpoint — try direct */ }
    }
    try {
      await req('/api/watchlists');   // protected probe
      state.serverOk = true;
    } catch (e) {
      state.serverOk = false;
    }
    return state.serverOk;
  },

  // ── public market endpoints (never need auth) ──
  bars: (symbol, timeframe, opts = {}) => req(`/api/bars?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}${opts.ext ? '&ext=1' : ''}`, opts),
  news: (symbol) => req(`/api/news?symbol=${encodeURIComponent(symbol)}`),
  search: (q, limit = 12) => req(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  quote: (symbol, opts) => req(`/api/quote?symbol=${encodeURIComponent(symbol)}`, opts),
  wlStats: (symbols) => req(`/api/wl-stats?symbols=${symbols.map(encodeURIComponent).join(',')}`),
  symbolInfo: (symbol) => req(`/api/symbol-info?symbol=${encodeURIComponent(symbol)}`),
  symbolPeers: (symbol, sort = 'rs', limit = 120, dir = 'desc') =>
    req(`/api/symbol-peers?symbol=${encodeURIComponent(symbol)}&sort=${encodeURIComponent(sort)}&dir=${dir === 'asc' ? 'asc' : 'desc'}&limit=${limit}`),
  quotes: (symbols, opts) => req(`/api/quotes?symbols=${symbols.map(encodeURIComponent).join(',')}`, opts),
  health: () => req('/api/health'),
  tastyStatus: () => req('/api/tastytrade/status'),
  tastyQuoteToken: () => req('/api/tastytrade/quote-token'),

  // ── scans ──
  scannersList: () => req('/api/scans'),
  scanPrebuilt: (id) => req(`/api/scan/${encodeURIComponent(id)}`),
  scanRun: (criteria, sort, limit, opts = {}) => req('/api/scan/run', {
    method: 'POST',
    body: {
      criteria,
      sort,
      limit,
      ...(opts.orGroups?.length ? { orGroups: opts.orGroups } : {}),
      ...(opts.assetType ? { assetType: opts.assetType } : {}),
      ...(opts.allowEmpty ? { allowEmpty: true } : {}),
    },
  }),
  scansList: () => req('/api/scans/custom'),
  scanSave: (name, criteria, sort, opts = {}) => req('/api/scans/custom', {
    method: 'POST',
    body: {
      name,
      criteria,
      sort,
      ...(opts.orGroups?.length ? { orGroups: opts.orGroups } : {}),
      ...(opts.assetType && opts.assetType !== 'stocks' ? { assetType: opts.assetType } : {}),
    },
  }),
  scanUpdate: (id, patch) => req(`/api/scans/custom/${id}`, { method: 'PUT', body: patch }),
  scanDelete: (id) => req(`/api/scans/custom/${id}`, { method: 'DELETE' }),
  scanRunSaved: (id, limit) => req(`/api/scans/custom/${id}/run`, { method: 'POST', body: { limit } }),

  // ── themes, earnings & exclusions (Ticket 5, additive v1.4) ──
  themesSummary: (opts = {}) => {
    const p = new URLSearchParams();
    if (opts.mode) p.set('mode', opts.mode);
    if (opts.horizon) p.set('horizon', opts.horizon);
    if (opts.rankBy) p.set('rankBy', opts.rankBy);
    if (opts.members) p.set('members', '1');
    if (opts.minMembers != null) p.set('minMembers', String(opts.minMembers));
    return req(`/api/themes/summary?${p.toString()}`);
  },
  sectorRotation: (benchmark = 'sector_avg') => req(`/api/rotation/sectors?benchmark=${encodeURIComponent(benchmark)}`),
  industryRotation: (opts = {}) => {
    const p = new URLSearchParams();
    if (opts.benchmark) p.set('benchmark', opts.benchmark);
    if (opts.minMembers != null) p.set('minMembers', String(opts.minMembers));
    if (opts.topN != null) p.set('topN', String(opts.topN));
    if (opts.keyMode) p.set('keyMode', '1');
    if (opts.quadrant && opts.quadrant !== 'all') p.set('quadrant', opts.quadrant);
    if (opts.q) p.set('q', opts.q);
    return req(`/api/rotation/industries?${p.toString()}`);
  },
  themeRotation: (opts = {}) => {
    const p = new URLSearchParams();
    if (opts.benchmark) p.set('benchmark', opts.benchmark);
    if (opts.quadrant && opts.quadrant !== 'all') p.set('quadrant', opts.quadrant);
    if (opts.q) p.set('q', opts.q);
    return req(`/api/rotation/themes?${p.toString()}`);
  },
  heatingUp: (opts = {}) => {
    const p = new URLSearchParams();
    if (opts.scope) p.set('scope', opts.scope);
    if (opts.minMembers != null) p.set('minMembers', String(opts.minMembers));
    if (opts.limit != null) p.set('limit', String(opts.limit));
    return req(`/api/rotation/heating?${p.toString()}`);
  },
  rotationMembers: (kind, name, limit = 120) =>
    req(`/api/rotation/members?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}&limit=${limit}`),
  etfStrength: (opts = {}) => {
    const p = new URLSearchParams();
    if (opts.filter) p.set('filter', opts.filter);
    if (opts.q) p.set('q', opts.q);
    if (opts.sort) p.set('sort', opts.sort);
    if (opts.dir) p.set('dir', opts.dir);
    if (opts.group != null) p.set('group', opts.group ? '1' : '0');
    if (opts.minDvol != null && opts.minDvol > 0) p.set('minDvol', String(opts.minDvol));
    if (opts.minRs != null && opts.minRs > 0) p.set('minRs', String(opts.minRs));
    if (opts.limit != null) p.set('limit', String(opts.limit));
    return req(`/api/etfs/strength?${p.toString()}`);
  },
  earnings: () => req('/api/earnings'),
  macroCalendar: () => req('/api/calendar/macro'),
  holidays: () => req('/api/calendar/holidays'),
  marketEnv: () => req('/api/market-env'),
  cot: () => req('/api/cot'),
  macroSeries: () => req('/api/macro-series'),
  snapshotExclusions: () => req('/api/snapshot/exclusions'),

  // ── watchlists v2 ──
  wlList: () => req('/api/watchlists'),
  wlCreate: (name) => req('/api/watchlists', { method: 'POST', body: { name } }),
  wlUpdate: (id, patch) => req(`/api/watchlists/${id}`, { method: 'PUT', body: patch }),
  wlDelete: (id) => req(`/api/watchlists/${id}`, { method: 'DELETE' }),

  // ── tabs ──
  tabsGet: () => req('/api/tabs'),
  tabsPut: (tabs, activeId) => req('/api/tabs', { method: 'PUT', body: { tabs, activeId } }),

  // ── breadth ──
  breadthSummary: () => req('/api/breadth/summary'),
  breadthHistory: (exchange = 'nasdaq') => req(`/api/breadth?exchange=${encodeURIComponent(exchange)}`),

  // ── EOD alerts ──
  alertsList: () => req('/api/alerts'),
  alertCreate: (body) => req('/api/alerts', { method: 'POST', body }),
  alertUpdate: (id, patch) => req(`/api/alerts/${id}`, { method: 'PUT', body: patch }),
  alertDelete: (id) => req(`/api/alerts/${id}`, { method: 'DELETE' }),
  alertsHistory: () => req('/api/alerts/history'),
  alertsHistoryClear: () => req('/api/alerts/history', { method: 'DELETE' }),
  alertsEvaluate: (force = false) => req('/api/alerts/evaluate', { method: 'POST', body: { force } }),

  // ── Manual trade plans (NO broker) ──
  plansGet: () => req('/api/plans'),
  plansSettingsPut: (accountEquity) => req('/api/plans/settings', { method: 'PUT', body: { accountEquity } }),
  planCreate: (body) => req('/api/plans', { method: 'POST', body }),
  planUpdate: (id, patch) => req(`/api/plans/${id}`, { method: 'PUT', body: patch }),
  planDelete: (id) => req(`/api/plans/${id}`, { method: 'DELETE' }),
};
