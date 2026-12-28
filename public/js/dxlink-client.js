// dxlink-client.js — tastytrade DXLink live quotes (browser-direct, read-only).
// The quote token is fetched from our Worker (/api/tastytrade/quote-token,
// platform-token protected) and used only for this WebSocket. No prices are
// ever fabricated: ticks come from DXLink Quote/Trade events or not at all.
//
// States: 'live' (tick <10s ago), 'idle' (connected, no tick >15s),
// 'reconnecting', 'eod' (no token / 401 / unavailable → EOD snapshot mode).

export const DXLINK_CAP = 200; // max subscribed symbols (active + watchlist + proxies)

const QUOTE_FIELDS = ['eventType', 'eventSymbol', 'bidPrice', 'askPrice'];
const TRADE_FIELDS = ['eventType', 'eventSymbol', 'price', 'dayVolume', 'change'];
// Summary fields per tastytrade DXLink docs (stream-market-data guide).
const SUMMARY_FIELDS = ['eventType', 'eventSymbol', 'dayOpenPrice', 'dayHighPrice', 'dayLowPrice', 'prevDayClosePrice'];

export function createDxlinkClient({
  fetchQuoteToken,
  WebSocketImpl = typeof WebSocket !== 'undefined' ? WebSocket : null,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  batchMs = 220,
  cap = DXLINK_CAP,
} = {}) {
  let ws = null;
  let state = 'eod';
  let desired = new Set();
  let subscribed = new Set();
  let tickCbs = [];
  let stateCbs = [];
  let pending = new Map(); // symbol -> merged tick
  let flushTimer = null;
  let keepaliveTimer = null;
  let idleTimer = null;
  let reconnectTimer = null;
  let backoffMs = 1000;
  let lastTickAt = null;
  let authed = false;
  let channelOpen = false;
  let feedReady = false; // FEED_CONFIG received — subscriptions only after this
  let stopped = false;
  let connecting = false;

  const stats = () => ({ subscribed: subscribed.size, desired: desired.size, lastTickAt, state });

  function setState(next) {
    if (state === next) return;
    state = next;
    for (const cb of stateCbs) { try { cb(state, stats()); } catch { /* */ } }
  }

  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  function flush() {
    flushTimer = null;
    if (!pending.size) return;
    const batch = [...pending.values()];
    pending = new Map();
    for (const cb of tickCbs) { try { cb(batch); } catch { /* */ } }
  }

  function queueTick(tick) {
    const prev = pending.get(tick.symbol) || {};
    pending.set(tick.symbol, { ...prev, ...tick });
    lastTickAt = now();
    if (state !== 'live') setState('live');
    if (!flushTimer) flushTimer = setTimeoutImpl(flush, batchMs);
  }

  function parseCompact(data) {
    // COMPACT FEED_DATA: [eventType, [field values..., eventType, values...]]
    if (!Array.isArray(data)) return;
    for (let i = 0; i + 1 < data.length; i += 2) {
      const type = data[i];
      const rows = data[i + 1];
      if (!Array.isArray(rows)) continue;
      const fields = type === 'Quote' ? QUOTE_FIELDS : type === 'Trade' ? TRADE_FIELDS : type === 'Summary' ? SUMMARY_FIELDS : null;
      if (!fields) continue;
      const width = fields.length;
      for (let r = 0; r + width <= rows.length; r += width) {
        const row = rows.slice(r, r + width);
        const obj = {};
        fields.forEach((f, idx) => { obj[f] = row[idx]; });
        const symbol = obj.eventSymbol;
        if (!symbol || typeof symbol !== 'string') continue;
        if (type === 'Trade') {
          const price = Number(obj.price);
          if (!Number.isFinite(price) || price <= 0) continue;
          queueTick({
            symbol, price,
            volume: Number.isFinite(Number(obj.dayVolume)) ? Number(obj.dayVolume) : null,
            change: Number.isFinite(Number(obj.change)) ? Number(obj.change) : null,
            at: now(), source: 'DXLink',
          });
        } else if (type === 'Summary') {
          const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
          const dayOpen = num(obj.dayOpenPrice), dayHigh = num(obj.dayHighPrice);
          const dayLow = num(obj.dayLowPrice), prevClose = num(obj.prevDayClosePrice);
          if (dayOpen == null && dayHigh == null && dayLow == null && prevClose == null) continue;
          queueTick({ symbol, dayOpen, dayHigh, dayLow, prevClose, at: now(), source: 'DXLink' });
        } else {
          const bid = Number(obj.bidPrice); const ask = Number(obj.askPrice);
          if (!Number.isFinite(bid) && !Number.isFinite(ask)) continue;
          queueTick({
            symbol,
            bid: Number.isFinite(bid) && bid > 0 ? bid : null,
            ask: Number.isFinite(ask) && ask > 0 ? ask : null,
            at: now(), source: 'DXLink',
          });
        }
      }
    }
  }

  function syncSubscriptions() {
    if (!authed || !channelOpen || !feedReady) return;
    const add = [...desired].filter((s) => !subscribed.has(s));
    const remove = [...subscribed].filter((s) => !desired.has(s));
    if (!add.length && !remove.length) return;
    const msg = { type: 'FEED_SUBSCRIPTION', channel: 1 };
    if (add.length) msg.add = add.flatMap((symbol) => [{ type: 'Quote', symbol }, { type: 'Trade', symbol }, { type: 'Summary', symbol }]);
    if (remove.length) msg.remove = remove.flatMap((symbol) => [{ type: 'Quote', symbol }, { type: 'Trade', symbol }, { type: 'Summary', symbol }]);
    send(msg);
    subscribed = new Set(desired);
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    setState('reconnecting');
    const wait = backoffMs;
    backoffMs = Math.min(backoffMs * 2, 30000);
    reconnectTimer = setTimeoutImpl(() => { reconnectTimer = null; connect(); }, wait);
  }

  function cleanupSocket() {
    if (keepaliveTimer) { clearIntervalImpl(keepaliveTimer); keepaliveTimer = null; }
    authed = false; channelOpen = false; feedReady = false; subscribed = new Set();
    if (ws) { try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); } catch { /* */ } ws = null; }
  }

  async function connect() {
    if (stopped || connecting || !WebSocketImpl || typeof fetchQuoteToken !== 'function') {
      if (!WebSocketImpl) setState('eod');
      return;
    }
    connecting = true;
    let grant;
    try {
      grant = await fetchQuoteToken();
    } catch (e) {
      connecting = false;
      // 401/503 = no platform token or not configured → honest EOD mode, no retry loop.
      if (e && (e.code === 401 || e.code === 503)) { setState('eod'); return; }
      scheduleReconnect();
      return;
    }
    connecting = false;
    if (stopped) return;
    if (!grant?.token || !grant?.dxlinkUrl) { setState('eod'); return; }
    cleanupSocket();
    try { ws = new WebSocketImpl(grant.dxlinkUrl); } catch { scheduleReconnect(); return; }
    ws.onopen = () => {
      send({ type: 'SETUP', channel: 0, version: '0.1-DXF-JS/0.3.0', keepaliveTimeout: 60, acceptKeepaliveTimeout: 60 });
      keepaliveTimer = setIntervalImpl(() => send({ type: 'KEEPALIVE', channel: 0 }), 30000);
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'AUTH_STATE' && msg.state === 'UNAUTHORIZED') {
        send({ type: 'AUTH', channel: 0, token: grant.token });
      } else if (msg.type === 'AUTH_STATE' && msg.state === 'AUTHORIZED') {
        authed = true;
        backoffMs = 1000;
        send({ type: 'CHANNEL_REQUEST', channel: 1, service: 'FEED', parameters: { contract: 'AUTO' } });
      } else if (msg.type === 'CHANNEL_OPENED' && msg.channel === 1) {
        channelOpen = true;
        send({
          type: 'FEED_SETUP', channel: 1, acceptAggregationPeriod: 0.1,
          acceptDataFormat: 'COMPACT',
          acceptEventFields: { Quote: QUOTE_FIELDS, Trade: TRADE_FIELDS, Summary: SUMMARY_FIELDS },
        });
        setState(lastTickAt && now() - lastTickAt < 10000 ? 'live' : 'idle');
        // Subscriptions wait for FEED_CONFIG: sending FEED_SUBSCRIPTION
        // before the feed is configured silently drops the initial batch
        // (observed live 2026-12-28: only later-added symbols ticked).
      } else if (msg.type === 'FEED_CONFIG' && msg.channel === 1) {
        feedReady = true;
        syncSubscriptions();
      } else if (msg.type === 'FEED_DATA') {
        parseCompact(msg.data);
      } else if (msg.type === 'ERROR') {
        // e.g. subscription cap / bad symbol — keep socket, drop nothing silently in UI state.
        if (msg.error === 'UNAUTHORIZED') { cleanupSocket(); scheduleReconnect(); }
      }
    };
    ws.onclose = () => { cleanupSocket(); if (!stopped) scheduleReconnect(); };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  }

  // Idle watcher: connected but quiet (market closed / illiquid) → 'idle', not 'live'.
  idleTimer = setIntervalImpl(() => {
    if ((state === 'live') && lastTickAt && now() - lastTickAt > 15000) setState('idle');
  }, 5000);

  return {
    subscribe(symbols = []) {
      const clean = [...new Set((symbols || []).map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].slice(0, cap);
      desired = new Set(clean);
      if (!ws && !connecting && !stopped) connect();
      else syncSubscriptions();
      return stats();
    },
    onTick(cb) { tickCbs.push(cb); return () => { tickCbs = tickCbs.filter((f) => f !== cb); }; },
    onState(cb) { stateCbs.push(cb); try { cb(state, stats()); } catch { /* */ } return () => { stateCbs = stateCbs.filter((f) => f !== cb); }; },
    restart() {
      stopped = false; backoffMs = 1000;
      if (reconnectTimer) { clearTimeoutImpl(reconnectTimer); reconnectTimer = null; }
      cleanupSocket();
      connect();
    },
    stop() {
      stopped = true;
      if (reconnectTimer) { clearTimeoutImpl(reconnectTimer); reconnectTimer = null; }
      if (idleTimer) { clearIntervalImpl(idleTimer); idleTimer = null; }
      cleanupSocket();
      setState('eod');
    },
    stats,
    get state() { return state; },
  };
}
