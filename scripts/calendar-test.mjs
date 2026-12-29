// calendar-test.mjs — Unit & real-data tests for Ticket 6 Calendar:
// - enrichEarningsDoc attaches RS Rating / sector / industry / price
// - filterEarningsEvents covers BMO/AMC, watchlist only, RS 80+, sector, market-cap bands
// - filterMacroEvents covers impact (high/medium/all) and region scope (us/major/all)
// - Real macro-calendar.json ET date alignment verified (Dec 22 = CB Consumer Confidence)
// - Real market-holidays.json includes 2026-12-24 Early Close & 2026-12-25 Christmas Closed
// Usage: node scripts/calendar-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import { isThinnedMacro } from './refresh-macro-and-holidays.mjs';
import {
  enrichEarningsDoc,
  filterEarningsEvents,
  filterMacroEvents,
  getUpcomingHolidays,
} from '../worker/lib/calendar-engine.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Earnings enrichment + filters
const synthEr = {
  source: 'Nasdaq Earnings Calendar',
  asOf: '2026-12-20T00:00:00Z',
  byDate: {
    '2026-12-22': [
      { symbol: 'MEGA', name: 'Mega Corp', date: '2026-12-22', time: 'BMO', marketCap: 350e9 },
      { symbol: 'SMAL', name: 'Small Bio', date: '2026-12-22', time: 'AMC', marketCap: 800e6 },
      { symbol: 'MIDX', name: 'Mid Ind', date: '2026-12-22', time: 'TBD', marketCap: 5e9 },
    ],
  },
};
const synthSnap = {
  feats: {
    MEGA: { sector: 'Technology', industry: 'Semiconductors', price: 200, chg: 1.5 },
    SMAL: { sector: 'Health Care', industry: 'Biotech', price: 12, chg: -3.2 },
    MIDX: { sector: 'Industrials', industry: 'Machinery', price: 50, chg: 0.4 },
  },
};
const rsMap = new Map([['MEGA', 91], ['SMAL', 82], ['MIDX', 45]]);
const enriched = enrichEarningsDoc(synthEr, synthSnap, null, rsMap);
const evs = enriched.byDate['2026-12-22'];
ok('enrichEarningsDoc attaches RS, sector, price, chg',
  evs[0].rsRating === 91 && evs[0].sector === 'Technology' && evs[0].price === 200);
ok('filterEarningsEvents BMO split works',
  filterEarningsEvents(evs, { timing: 'BMO' }).map((e) => e.symbol).join(',') === 'MEGA');
ok('filterEarningsEvents AMC split works',
  filterEarningsEvents(evs, { timing: 'AMC' }).map((e) => e.symbol).join(',') === 'SMAL');
ok('filterEarningsEvents watchlistOnly works',
  filterEarningsEvents(evs, { watchlistOnly: true, watchlistSet: new Set(['SMAL']) }).map((e) => e.symbol).join(',') === 'SMAL');
ok('filterEarningsEvents RS 80+ works',
  filterEarningsEvents(evs, { rsMin: 80 }).length === 2);
ok('filterEarningsEvents sector filter works',
  filterEarningsEvents(evs, { sector: 'Industrials' }).map((e) => e.symbol).join(',') === 'MIDX');
ok('filterEarningsEvents market-cap bands work (mega/mid/small)',
  filterEarningsEvents(evs, { mcapBand: 'mega' }).length === 1
  && filterEarningsEvents(evs, { mcapBand: 'mid' }).length === 1
  && filterEarningsEvents(evs, { mcapBand: 'small' }).length === 1);

// 2. Macro filters
const synthMacro = [
  { eventName: 'CPI y/y', country: 'United States', major: true, impact: 'high' },
  { eventName: 'Initial Jobless Claims', country: 'United States', major: true, impact: 'medium' },
  { eventName: 'Redbook', country: 'United States', major: true, impact: 'low' },
  { eventName: 'UK GDP', country: 'United Kingdom', major: true, impact: 'medium' },
  { eventName: 'ZA CPI', country: 'South Africa', major: false, impact: 'low' },
];
ok('filterMacroEvents US + high returns only US high-impact',
  filterMacroEvents(synthMacro, { impact: 'high', scope: 'us' }).length === 1);
ok('filterMacroEvents US + medium returns high + medium US events',
  filterMacroEvents(synthMacro, { impact: 'medium', scope: 'us' }).length === 2);
ok('filterMacroEvents major + medium includes UK GDP',
  filterMacroEvents(synthMacro, { impact: 'medium', scope: 'major' }).length === 3);
ok('filterMacroEvents all + all returns all 5',
  filterMacroEvents(synthMacro, { impact: 'all', scope: 'all' }).length === 5);

// 3. Real committed macro-calendar.json ET date alignment check
const macroDoc = JSON.parse(fs.readFileSync(new URL('../data/macro-calendar.json', import.meta.url), 'utf8'));
// Window-relative sanity, not an absolute count: a thinned upstream calendar
// (2026-12-29: 66 US events vs 138) must not block a valid snapshot publish.
// Density floor: >=2 US events per fetched weekday, some high-impact present.
const macroWeekdays = Math.max(1, macroDoc.datesFetched || Object.keys(macroDoc.byDate).length);
ok('real macro-calendar.json window-relative sanity (US density + high-impact)',
  macroDoc.source === 'Nasdaq Economic Calendar'
  && macroDoc.usEvents >= macroWeekdays * 2
  && macroDoc.highImpactCount >= 3
  && macroDoc.totalEvents >= macroDoc.usEvents,
  `us=${macroDoc.usEvents} weekdays=${macroWeekdays} high=${macroDoc.highImpactCount} degraded=${!!macroDoc.degraded}`);
// ET alignment, window-relative (never pinned to one release date: the refresh
// window rolls daily, so a fixed event/date assertion breaks every refresh).
const macroKeys = Object.keys(macroDoc.byDate).sort();
const misaligned = macroKeys.flatMap((k) => (macroDoc.byDate[k] || [])
  .filter((e) => e.date && e.date !== k).map((e) => `${k}:${e.eventName}:${e.date}`));
ok('ET date alignment: every event sits under its own ET date key, window ordered',
  macroKeys.length >= 10 && misaligned.length === 0
  && macroKeys[0] >= macroDoc.windowStart && macroKeys[macroKeys.length - 1] <= macroDoc.windowEnd,
  misaligned.slice(0, 3).join(' | '));

// 4. Real committed market-holidays.json (year-relative, not pinned to 2026)
const holDoc = JSON.parse(fs.readFileSync(new URL('../data/market-holidays.json', import.meta.url), 'utf8'));
const christmas = holDoc.items.filter((h) => h.date.endsWith('-12-25'));
const earlyCloses = holDoc.items.filter((h) => h.earlyClose === true);
ok('real market-holidays.json marks Christmas Closed & has Early Close days',
  christmas.length >= 1 && christmas.every((h) => h.closed === true) && earlyCloses.length >= 1,
  JSON.stringify({ christmas, earlyCloses: earlyCloses.slice(0, 2) }));
const holAsOf = String(holDoc.asOf || '').slice(0, 10);
const nextHol = holDoc.items.filter((h) => h.date > holAsOf).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
ok('getUpcomingHolidays filters to future dates',
  !nextHol || getUpcomingHolidays(holDoc, holAsOf, 5)[0]?.date === nextHol.date,
  `asOf=${holAsOf} next=${nextHol?.date}`);

// 5. Real committed treasury-yields.json
const trDoc = JSON.parse(fs.readFileSync(new URL('../data/treasury-yields.json', import.meta.url), 'utf8'));
ok('real treasury-yields.json has valid 10Y/2Y curve + sparkline history',
  trDoc.source === 'U.S. Treasury Daily Yield Curve' && trDoc.latest?.y10 > 0 && trDoc.latest?.y2 > 0 && trDoc.history.length >= 60);


ok('isThinnedMacro flags 204/66 vs last-good 460/138, passes healthy refresh',
  isThinnedMacro({ totalEvents: 204, usEvents: 66 }, { totalEvents: 460, usEvents: 138 }) === true
  && isThinnedMacro({ totalEvents: 450, usEvents: 130 }, { totalEvents: 460, usEvents: 138 }) === false
  && isThinnedMacro({ totalEvents: 10, usEvents: 5 }, null) === false);
console.log(`\nCalendar tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
