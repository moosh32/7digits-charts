// adapters-test.mjs — Unit tests for the provider-agnostic Data Adapters envelope contract.
// Verifies every payload carries { ok, status, asOf, source, delayed } and pending panels
// explicitly name their missing source without ever fabricating data.
import { createDataAdapters } from '../public/js/adapters/index.js';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// Mock API where live quotes/bars fail, snapshot wlStats & breadthSummary succeed, local mode (serverOk=false)
const mockApi = {
  state: { serverOk: false },
  quotes: async () => { throw new Error('502'); },
  wlStats: async (syms) => Object.fromEntries(syms.map((s) => [s, {
    price: 120.5, changePct: -1.25, gapPct: 0.4, relVol: 1.8, atrPct: 4.5,
    distHigh52Pct: -8.2, newHigh52: false, name: `${s} Corp`, asOf: '2026-12-16T18:02:45.128Z',
  }])),
  bars: async () => { throw new Error('502'); },
  breadthSummary: async () => ({
    asOf: '2026-12-16T18:02:45.128Z',
    source: 'EOD Snapshot',
    delayed: true,
    universe: { eligibleCount: 3102, minPrice: 5, minAvgVol: 100000, label: '3,102 stocks' },
    up4: 112, down4: 264, advancers: 738, decliners: 2327,
    indices: { SPY: { symbol: 'SPY', price: 697.43, aboveEma10: false, aboveEma21: null, aboveSma50: false, distributionDays25: null, distributionReason: 'Requires 25d bars' } },
    macroProxies: [],
  }),
  alertsList: async () => ({ alerts: [], state: null }),
  alertsHistory: async () => ({ events: [] }),
};

const adapters = createDataAdapters(mockApi);

// 1. QuotesAdapter falls back honestly to EOD Snapshot
const qEnv = await adapters.quotes.getBatch(['NVDA', 'AAPL']);
ok('QuotesAdapter returns snapshot envelope on live quote failure',
  qEnv.ok && qEnv.status === 'snapshot' && qEnv.source === 'EOD Snapshot' && qEnv.asOf === '2026-12-16T18:02:45.128Z' && qEnv.delayed === true);
ok('QuotesAdapter preserves per-symbol source + price',
  qEnv.data.NVDA.price === 120.5 && qEnv.data.NVDA.source === 'EOD Snapshot');

// 2. Extended-hours explicitly pending
const extEnv = adapters.quotes.getExtendedHoursMovers();
ok('Extended-hours returns pending envelope naming missing source',
  !extEnv.ok && extEnv.status === 'pending' && typeof extEnv.missingSource === 'string' && extEnv.missingSource.length > 0);

// 3. BarsAdapter error envelope
const barErr = await adapters.bars.getBars('SPY', 'D');
ok('BarsAdapter surfaces error envelope on failure', !barErr.ok && barErr.status === 'error');

// 4. BreadthAdapter keeps snapshot when bars fail, leaves distributionDays25 null
const brEnv = await adapters.breadth.getSummary({ enrichIndexBars: true });
ok('BreadthAdapter returns snapshot envelope with asOf & source',
  brEnv.ok && brEnv.source === 'EOD Snapshot' && brEnv.asOf === '2026-12-16T18:02:45.128Z');
ok('BreadthAdapter does not fabricate distribution days when bars fail',
  brEnv.data.indices.SPY.distributionDays25 === null && brEnv.data.indices.SPY.aboveEma21 === null);

// 5. AlertsAdapter pending in Local Mode
const alPending = await adapters.alerts.getRecentFired();
ok('AlertsAdapter returns pending in local mode naming Bearer token',
  !alPending.ok && alPending.status === 'pending' && alPending.missingSource.includes('Bearer'));

// 6. AlertsAdapter live when server connected
mockApi.state.serverOk = true;
const alLive = await adapters.alerts.getRecentFired();
ok('AlertsAdapter returns live envelope when server synced',
  alLive.ok && alLive.status === 'live' && alLive.source === '7-DIGITS EOD Alerts Store');

// 7. CalendarAdapter reports & macro are strictly pending (zero fabricated events)
const repEnv = await adapters.calendar.getReportsToday();
const macEnv = await adapters.calendar.getMacroToday();
ok('CalendarAdapter.getReportsToday is pending with named missing source',
  !repEnv.ok && repEnv.status === 'pending' && repEnv.data === null && repEnv.missingSource.toLowerCase().includes('earnings'));
ok('CalendarAdapter.getMacroToday is pending with named missing source',
  !macEnv.ok && macEnv.status === 'pending' && macEnv.data === null && macEnv.missingSource.toLowerCase().includes('macro'));

console.log(`\nAdapters tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
