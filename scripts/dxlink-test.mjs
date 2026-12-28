// dxlink-test.mjs — DXLink client tests (mock WebSocket + fake timers, no network).
import { createDxlinkClient } from '../public/js/dxlink-client.js';

let fails = 0, passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

function fakeTimers() {
  let seq = 0; const timers = new Map(); const intervals = new Map();
  return {
    setTimeoutImpl: (fn, ms) => { const id = ++seq; timers.set(id, { fn, ms }); return id; },
    clearTimeoutImpl: (id) => timers.delete(id),
    setIntervalImpl: (fn, ms) => { const id = ++seq; intervals.set(id, { fn, ms }); return id; },
    clearIntervalImpl: (id) => intervals.delete(id),
    runTimeouts: () => { const list = [...timers.values()]; timers.clear(); list.forEach((t) => t.fn()); },
    rafImpl: (fn) => { const id = ++seq; timers.set(id, { fn, ms: 16 }); return id; },
    timeoutDelays: () => [...timers.values()].map((t) => t.ms),
    runIntervals: () => [...intervals.values()].forEach((t) => t.fn()),
    intervalDelays: () => [...intervals.values()].map((t) => t.ms),
  };
}

class MockWS {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; MockWS.instances.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  emit(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  types() { return this.sent.map((m) => m.type); }
}

const grant = async () => ({ token: 'test-quote-token', dxlinkUrl: 'wss://example.invalid/realtime', level: 'api' });
const tick = () => new Promise((r) => setImmediate(r));

async function connectedClient(extra = {}) {
  MockWS.instances = [];
  const timers = fakeTimers();
  let clock = 1_000_000;
  const client = createDxlinkClient({
    fetchQuoteToken: grant, WebSocketImpl: MockWS, now: () => clock, ...timers, ...extra,
  });
  const states = []; const batches = [];
  client.onState((s) => states.push(s));
  client.onTick((b) => batches.push(b));
  client.subscribe(['AAPL', 'MSFT']);
  await tick(); await tick();
  const ws = MockWS.instances[0];
  return { client, ws, timers, states, batches, advance: (ms) => { clock += ms; } };
}

function handshake(ws) {
  ws.open();
  ws.emit({ type: 'AUTH_STATE', channel: 0, state: 'UNAUTHORIZED' });
  ws.emit({ type: 'AUTH_STATE', channel: 0, state: 'AUTHORIZED' });
  ws.emit({ type: 'CHANNEL_OPENED', channel: 1 });
  ws.emit({ type: 'FEED_CONFIG', channel: 1, aggregationPeriod: 0.1, dataFormat: 'COMPACT' });
}

// 1. Handshake order + subscription payload
{
  const { client, ws, timers } = await connectedClient();
  handshake(ws);
  ok('handshake order SETUP→AUTH→CHANNEL_REQUEST→FEED_SETUP→FEED_SUBSCRIPTION',
    JSON.stringify(ws.types()) === JSON.stringify(['SETUP', 'AUTH', 'CHANNEL_REQUEST', 'FEED_SETUP', 'FEED_SUBSCRIPTION']),
    ws.types().join(','));
  const sub = ws.sent.find((m) => m.type === 'FEED_SUBSCRIPTION');
  ok('subscribes Quote+Trade+Summary+TimeAndSale per symbol', sub.add.length === 8 && sub.add.some((a) => a.type === 'Summary' && a.symbol === 'AAPL') && sub.add.some((a) => a.type === 'Trade' && a.symbol === 'AAPL'));
  ok('keepalive interval 30s', timers.intervalDelays().includes(30000));
  ok('stats subscribed=2', client.stats().subscribed === 2);
  client.stop();
}

// 2. COMPACT tick parsing + batching + live state
{
  const { client, ws, timers, states, batches } = await connectedClient();
  handshake(ws);
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Trade', ['Trade', 'AAPL', 210.5, 123456, 1.25, 'Trade', 'MSFT', 430.1, 999, -0.5]] });
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Quote', ['Quote', 'AAPL', 210.4, 210.6]] });
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Summary', ['Summary', 'AAPL', 209.0, 212.0, 208.5, 209.25]] });
  ok('no flush before animation frame', batches.length === 0);
  timers.runTimeouts();
  ok('one frame-coalesced flush', batches.length === 1, String(batches.length));
  const aapl = batches[0].find((t) => t.symbol === 'AAPL');
  ok('trade+quote+summary merged for AAPL', aapl.price === 210.5 && aapl.bid === 210.4 && aapl.ask === 210.6 && aapl.volume === 123456 && aapl.dayOpen === 209.0 && aapl.prevClose === 209.25);
  ok('state live after tick', states.includes('live') && client.state === 'live');
  ok('lastTickAt set', typeof client.stats().lastTickAt === 'number');
  client.stop();
}

// 3. Subscription diffing + cap
{
  const { client, ws } = await connectedClient();
  handshake(ws);
  client.subscribe(['MSFT', 'NVDA']);
  const sub = ws.sent.filter((m) => m.type === 'FEED_SUBSCRIPTION').at(-1);
  ok('diff adds NVDA only', sub.add.length === 4 && sub.add[0].symbol === 'NVDA');
  ok('diff removes AAPL only', sub.remove.length === 4 && sub.remove[0].symbol === 'AAPL');
  const many = Array.from({ length: 500 }, (_, i) => 'S' + i);
  client.subscribe(many);
  ok('cap 200 enforced', client.stats().desired === 200 && client.stats().subscribed === 200);
  client.stop();
}

// 4. Idle transition
{
  const { client, ws, timers, advance } = await connectedClient();
  handshake(ws);
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Trade', ['Trade', 'AAPL', 210.5, 1, 0]] });
  ok('live before idle', client.state === 'live');
  advance(16000);
  timers.runIntervals();
  ok('idle after 15s quiet', client.state === 'idle');
  client.stop();
}

// 5. Reconnect backoff + resubscribe
{
  const { client, ws, timers, states } = await connectedClient();
  handshake(ws);
  ws.close();
  ok('reconnecting after close', client.state === 'reconnecting' && states.includes('reconnecting'));
  ok('first backoff 1s', timers.timeoutDelays().includes(1000), timers.timeoutDelays().join(','));
  timers.runTimeouts();
  await tick(); await tick();
  const ws2 = MockWS.instances[1];
  ok('new socket on reconnect', !!ws2);
  handshake(ws2);
  const sub = ws2.sent.find((m) => m.type === 'FEED_SUBSCRIPTION');
  ok('resubscribes after reconnect', sub && sub.add.length === 8);
  client.stop();
}

// 6. 401 → eod fallback, no retry
{
  MockWS.instances = [];
  const timers = fakeTimers();
  const client = createDxlinkClient({
    fetchQuoteToken: async () => { const e = new Error('unauthorized'); e.code = 401; throw e; },
    WebSocketImpl: MockWS, ...timers,
  });
  client.subscribe(['AAPL']);
  await tick(); await tick();
  ok('401 → eod state', client.state === 'eod');
  ok('401 → no socket, no reconnect timer', MockWS.instances.length === 0 && timers.timeoutDelays().length === 0);
  client.stop();
}

// 7. Garbage ticks never fabricate prices
{
  const { client, ws, timers, batches } = await connectedClient();
  handshake(ws);
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Trade', ['Trade', 'AAPL', 'NaN', 1, 0, 'Trade', 'MSFT', -5, 1, 0]] });
  timers.runTimeouts();
  ok('invalid prices dropped', batches.length === 0);
  client.stop();
}

// 8. TimeAndSale prints preserved, per-event timestamps, FEED_CONFIG parsed
{
  const { client, ws, timers, batches } = await connectedClient();
  handshake(ws);
  ok('FEED_CONFIG aggregationPeriod 0.1 verified', client.stats().aggregationPeriod === 0.1 && client.stats().dataFormat === 'COMPACT');
  const setup = ws.sent.find((m) => m.type === 'FEED_SETUP');
  ok('FEED_SETUP requests 0.1 aggregation + TimeAndSale fields',
    setup.acceptAggregationPeriod === 0.1 && setup.acceptEventFields.TimeAndSale.join() === 'eventType,eventSymbol,price,size,time');
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['TimeAndSale', [
    'TimeAndSale', 'AAPL', 210.5, 100, 999000,
    'TimeAndSale', 'AAPL', 210.6, 250, 999500,
    'TimeAndSale', 'AAPL', 'NaN', 10, 999600,
  ]] });
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['Trade', ['Trade', 'AAPL', 210.6, 5000, 1.3]] });
  timers.runTimeouts();
  const aapl = batches[0].find((t) => t.symbol === 'AAPL');
  ok('prints preserved individually with size+event time',
    aapl.prints.length === 2 && aapl.prints[0].size === 100 && aapl.prints[1].price === 210.6 && aapl.prints[1].at === 999500);
  ok('separate print/trade timestamps', aapl.printAt === 999500 && typeof aapl.tradeAt === 'number' && aapl.tradeAt !== aapl.printAt);
  client.stop();
}

// 9. TradeETH only when extended hours on
{
  const { client, ws, timers, batches } = await connectedClient();
  handshake(ws);
  let sub = ws.sent.filter((m) => m.type === 'FEED_SUBSCRIPTION').at(-1);
  ok('no TradeETH by default', !sub.add.some((a) => a.type === 'TradeETH'));
  client.setExtendedHours(true);
  sub = ws.sent.filter((m) => m.type === 'FEED_SUBSCRIPTION').at(-1);
  ok('EXT on adds TradeETH per symbol', sub.add.length === 2 && sub.add.every((a) => a.type === 'TradeETH'));
  ws.emit({ type: 'FEED_DATA', channel: 1, data: ['TradeETH', ['TradeETH', 'AAPL', 211.0, 1.7, 6000]] });
  timers.runTimeouts();
  const aapl = batches.at(-1).find((t) => t.symbol === 'AAPL');
  ok('TradeETH tick flagged eth with price/change', aapl.price === 211.0 && aapl.change === 1.7 && aapl.eth === true);
  client.setExtendedHours(false);
  sub = ws.sent.filter((m) => m.type === 'FEED_SUBSCRIPTION').at(-1);
  ok('EXT off removes TradeETH', sub.remove.length === 2 && sub.remove.every((a) => a.type === 'TradeETH'));
  client.stop();
}

console.log(`\ndxlink: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
