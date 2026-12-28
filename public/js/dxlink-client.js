// dxlink-client.js — tastytrade DXLink live quotes (browser-direct, read-only).
// The quote token is fetched from our Worker (/api/tastytrade/quote-token,
// platform-token protected) and used only for this WebSocket. No prices are
// ever fabricated: ticks come from DXLink events or not at all.
//
// Event model (DeepSeek-reviewed 2026-12-28): Trade is a conflated snapshot
// (last/change/dayVolume) for rows; TimeAndSale is the real print stream and
// drives the forming candle + bar volume; TradeETH carries extended hours;
// Quote is bid/ask; Summary is day O/H/L + prev close. Each event keeps its
// own timestamp. Rendering is coalesced per animation frame — there is no
// data batching delay.
//
// States: 'live' (tick <10s ago), 'idle' (connected, no tick >15s),
// 'reconnecting', 'eod' (no token / 401 / unavailable → EOD snapshot mode).

export const DXLINK_CAP = 200; // max subscribed symbols (active + watchlist + proxies)

// Single source of truth for COMPACT field order. FEED_CONFIG may echo the
// negotiated fields; when it does, those win (see parseFeedConfig).
export const DXLINK_FIELDS = {
  Quote: ['eventType', 'eventSymbol', 'bidPrice', 'askPrice'],
  Trade: ['eventType', 'eventSymbol', 'price', 'dayVolume', 'change'],
  TradeETH: ['eventType', 'eventSymbol', 'price', 'change', 'dayVolume'],
  TimeAndSale: ['eventType', 'eventSymbol', 'price', 'size', 'time'],
  // Summary fields per tastytrade DXLink docs (stream-market-data guide).
  Summary: ['eventType', 'eventSymbol', 'dayOpenPrice', 'dayHighPrice', 'dayLowPrice', 'prevDayClosePrice'],
};
const BASE_TYPES = ['Quote', 'Trade', 'Summary', 'TimeAndSale'];

export function createDxlinkClient({
  fetchQuoteToken,
  WebSocketImpl = typeof WebSocket !== 'undefined' ? WebSocket : null,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  rafImpl = typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame : null,
  cap = DXLINK_CAP,
  extendedHours = false,
} = {}) {
  let ws = null;
  let state = 'eod';
  let desired = new Set();
  let subscribed = new Set();
  let ethSubscribed = new Set();
  let extOn = !!extendedHours;
  let tickCbs = [];
  let stateCbs = [];
  let pending = new Map(); // symbol -> merged state tick (+ prints[] preserved)
  let frameScheduled = false;
  let keepaliveTimer = null;
  let idleTimer = null;
  let reconnectTimer = null;
  let backoffMs = 1000;
  let lastTickAt = null;
  let authed = false;
  let channelOpen = false;
  let feedReady = false; // FEED_CONFIG received — subscriptions only after this
  let feedConfig = null; // negotiated {aggregationPeriod, dataFormat, eventFields}
  let fields = { ...DXLINK_FIELDS };
  let stopped = false;
  let connecting = false;

  const stats = () => ({
    subscribed: subscribed.size, desired: desired.size, lastTickAt, state,
    aggregationPeriod: feedConfig?.aggregationPeriod ?? null,
    dataFormat: feedConfig?.dataFormat ?? null,
    extendedHours: extOn,
  });

  function setState(next) {
    if (state === next) return;
    state = next;
    for (const cb of stateCbs) { try { cb(state, stats()); } catch { /* */ } }
  }

  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  function flush() {
    frameScheduled = false;
    if (!pending.size) return;
    const batch = [...pending.values()];
    pending = new Map();
    for (const cb of tickCbs) { try { cb(batch); } catch { /* */ } }
  }

  // Coalesce rendering to the next animation frame; data itself is never
  // delayed beyond one frame. Prints accumulate, state fields merge.
  function queueTick(tick) {
    const prev = pending.get(tick.symbol) || {};
    const prints = [...(prev.prints || []), ...(tick.prints || [])];
    pending.set(tick.symbol, { ...prev, ...tick, prints });
    lastTickAt = now();
    if (state !== 'live') setState('live');
    if (!frameScheduled) {
      frameScheduled = true;
      if (rafImpl) rafImpl(flush);
      else setTimeoutImpl(flush, 16);
    }
  }

  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const pos = (v) => { const n = num(v); return n != null && n > 0 ? n : null; };
  // Event time (ms epoch) when sane; otherwise receipt time. Never future-dated.
  const eventAt = (v) => {
    const n = num(v);
    const t = now();
    return n != null && n > 0 && n <= t + 60000 ? n : t;
  };

  function parseCompact(data) {
    // COMPACT FEED_DATA: [eventType, [field values..., eventType, values...]]
    if (!Array.isArray(data)) return;
    for (let i = 0; i + 1 < data.length; i += 2) {
      const type = data[i];
      const rows = data[i + 1];
      if (!Array.isArray(rows)) continue;
      const flds = fields[type];
      if (!flds) continue;
      const width = flds.length;
      for (let r = 0; r + width <= rows.length; r += width) {
        const obj = {};
        flds.forEach((f, idx) => { obj[f] = rows[r + idx]; });
        const symbol = obj.eventSymbol;
        if (!symbol || typeof symbol !== 'string') continue;
        const receivedAt = now();
        if (type === 'Trade' || type === 'TradeETH') {
          const price = pos(obj.price);
          if (price == null) continue;
          queueTick({
            symbol, price,
            volume: num(obj.dayVolume),
            change: num(obj.change),
            at: receivedAt, tradeAt: receivedAt, eth: type === 'TradeETH',
            source: 'DXLink',
          });
        } else if (type === 'TimeAndSale') {
          const price = pos(obj.price);
          if (price == null) continue;
          const at = eventAt(obj.time);
          queueTick({
            symbol, at, printAt: at, source: 'DXLink',
            prints: [{ price, size: pos(obj.size), at, receivedAt }],
          });
        } else if (type === 'Summary') {
          const dayOpen = pos(obj.dayOpenPrice), dayHigh = pos(obj.dayHighPrice);
          const dayLow = pos(obj.dayLowPrice), prevClose = pos(obj.prevDayClosePrice);
          if (dayOpen == null && dayHigh == null && dayLow == null && prevClose == null) continue;
          queueTick({ symbol, dayOpen, dayHigh, dayLow, prevClose, at: receivedAt, summaryAt: receivedAt, source: 'DXLink' });
        } else if (type === 'Quote') {
          const bid = pos(obj.bidPrice); const ask = pos(obj.askPrice);
          if (bid == null && ask == null) continue;
          queueTick({ symbol, bid, ask, at: receivedAt, quoteAt: receivedAt, source: 'DXLink' });
        }
      }
    }
  }

  function parseFeedConfig(msg) {
    feedConfig = {
      aggregationPeriod: num(msg.aggregationPeriod),
      dataFormat: typeof msg.dataFormat === 'string' ? msg.dataFormat : null,
      eventFields: msg.eventFields && typeof msg.eventFields === 'object' ? msg.eventFields : null,
    };
    // Negotiated field order wins over our request — COMPACT rows follow it.
    if (feedConfig.eventFields) {
      for (const [type, flds] of Object.entries(feedConfig.eventFields)) {
        if (Array.isArray(flds) && flds.length && flds.every((f) => typeof f === 'string')) fields[type] = flds;
      }
    }
    feedReady = true;
  }

  function syncSubscriptions() {
    if (!authed || !channelOpen || !feedReady) return;
    const add = [...desired].filter((s) => !subscribed.has(s));
    const remove = [...subscribed].filter((s) => !desired.has(s));
    const ethWant = extOn ? desired : new Set();
    const ethAdd = [...ethWant].filter((s) => !ethSubscribed.has(s));
    const ethRemove = [...ethSubscribed].filter((s) => !ethWant.has(s));
    if (!add.length && !remove.length && !ethAdd.length && !ethRemove.length) return;
    const msg = { type: 'FEED_SUBSCRIPTION', channel: 1 };
    const adds = [
      ...add.flatMap((symbol) => BASE_TYPES.map((type) => ({ type, symbol }))),
      ...ethAdd.map((symbol) => ({ type: 'TradeETH', symbol })),
    ];
    const removes = [
      ...remove.flatMap((symbol) => BASE_TYPES.map((type) => ({ type, symbol }))),
      ...ethRemove.map((symbol) => ({ type: 'TradeETH', symbol })),
    ];
    if (adds.length) msg.add = adds;
    if (removes.length) msg.remove = removes;
    send(msg);
    subscribed = new Set(desired);
    ethSubscribed = new Set(ethWant);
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
    authed = false; channelOpen = false; feedReady = false; feedConfig = null;
    fields = { ...DXLINK_FIELDS };
    subscribed = new Set(); ethSubscribed = new Set();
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
          acceptEventFields: { ...DXLINK_FIELDS },
        });
        setState(lastTickAt && now() - lastTickAt < 10000 ? 'live' : 'idle');
        // Subscriptions wait for FEED_CONFIG: sending FEED_SUBSCRIPTION
        // before the feed is configured silently drops the initial batch
        // (observed live 2026-12-28: only later-added symbols ticked).
      } else if (msg.type === 'FEED_CONFIG' && msg.channel === 1) {
        parseFeedConfig(msg);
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
    setExtendedHours(on) {
      const next = !!on;
      if (next === extOn) return stats();
      extOn = next;
      syncSubscriptions();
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
