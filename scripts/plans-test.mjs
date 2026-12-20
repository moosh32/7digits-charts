// plans-test.mjs — Unit tests for Israel's risk-first Manual Trade Plan math & CRUD handlers.
// Usage: node scripts/plans-test.mjs   (no network, no secrets)
import { evaluateTradePlan, sortPlansByTriggerDistance } from '../public/js/metrics.js';
import * as P from '../worker/lib/plans.mjs';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};
const near = (a, b, eps = 1e-4) => typeof a === 'number' && Math.abs(a - b) <= eps;

// ── 1. Long sizing math (Risk % primary, shares derived) ──
// Equity $100,000, Risk 1% = $1,000. Entry $100, Stop $95 -> stopDist $5 -> 200 shares, pos $20,000 (20%)
// Current $98 -> distToTrigger = (100-98)/98 = +2.0408%, distToStopFromCurrent = (98-95)/98 = +3.0612%
// Target $115 -> reward $15 / $5 = 3.0R
const longEval = evaluateTradePlan(
  { symbol: 'NVDA', direction: 'long', entry: 100, stop: 95, targets: [115, 125], riskPct: 1 },
  98,
  100_000,
);
ok('long plan valid', longEval.valid === true);
ok('long dollarRisk = $1,000', near(longEval.dollarRisk, 1000));
ok('long derived shares = 200', longEval.shares === 200);
ok('long stopDistancePct = 5%', near(longEval.stopDistancePct, 5));
ok('long distToTriggerPct = +2.0408%', near(longEval.distToTriggerPct, (2 / 98) * 100, 1e-3));
ok('long distToStopFromCurrentPct = +3.0612%', near(longEval.distToStopFromCurrentPct, (3 / 98) * 100, 1e-3));
ok('long R to targets = 3R and 5R', near(longEval.rToTarget, 3) && near(longEval.targets[1].rMultiple, 5));
ok('long position value = $20,000 (20% of equity)', near(longEval.positionValue, 20_000) && near(longEval.positionPct, 20));

// Fractional share truncation (never exceed risk %)
// Equity $100,000, Risk 0.5% = $500, Entry $50, Stop $47 -> stopDist $3 -> exact 166.666 -> floor 166 shares
const floorEval = evaluateTradePlan(
  { symbol: 'AMD', direction: 'long', entry: 50, stop: 47, targets: [59], riskPct: 0.5 },
  49,
  100_000,
);
ok('shares floor guarantees actualDollarRisk <= dollarRisk', floorEval.shares === 166 && floorEval.actualDollarRisk <= floorEval.dollarRisk);

// ── 2. Short sizing math ──
// Equity $200,000, Risk 0.5% = $1,000. Short Entry $100, Stop $104 -> stopDist $4 -> 250 shares
// Current $102 -> needs to drop to $100 -> distToTrigger = (102-100)/102 = +1.9608%
// Target $88 -> reward $12 / $4 = 3.0R
const shortEval = evaluateTradePlan(
  { symbol: 'TSLA', direction: 'short', entry: 100, stop: 104, targets: [88], riskPct: 0.5 },
  102,
  200_000,
);
ok('short plan valid', shortEval.valid === true);
ok('short dollarRisk = $1,000 & shares = 250', near(shortEval.dollarRisk, 1000) && shortEval.shares === 250);
ok('short stopDistancePct = 4%', near(shortEval.stopDistancePct, 4));
ok('short distToTriggerPct positive above short trigger', near(shortEval.distToTriggerPct, (2 / 102) * 100, 1e-3));
ok('short distToStopFromCurrentPct = (104-102)/102', near(shortEval.distToStopFromCurrentPct, (2 / 102) * 100, 1e-3));
ok('short R to target = 3.0R', near(shortEval.rToTarget, 3.0));

// ── 3. Invalid inputs (stop on wrong side, zero distance, bad risk %) ──
ok('rejects long stop == entry (zero distance)', evaluateTradePlan({ direction: 'long', entry: 100, stop: 100, riskPct: 1 }, 100, 100_000).valid === false);
ok('rejects long stop > entry (wrong side)', evaluateTradePlan({ direction: 'long', entry: 100, stop: 105, riskPct: 1 }, 100, 100_000).valid === false);
ok('rejects short stop == entry (zero distance)', evaluateTradePlan({ direction: 'short', entry: 100, stop: 100, riskPct: 1 }, 100, 100_000).valid === false);
ok('rejects short stop < entry (wrong side)', evaluateTradePlan({ direction: 'short', entry: 100, stop: 95, riskPct: 1 }, 100, 100_000).valid === false);
ok('rejects riskPct <= 0 or > 100',
  evaluateTradePlan({ direction: 'long', entry: 100, stop: 95, riskPct: 0 }, 99, 100_000).valid === false &&
  evaluateTradePlan({ direction: 'long', entry: 100, stop: 95, riskPct: 105 }, 99, 100_000).valid === false);
ok('handles missing equity cleanly (shares=null, stopDistancePct still valid)',
  evaluateTradePlan({ direction: 'long', entry: 100, stop: 95, riskPct: 1 }, 98, null).shares === null &&
  near(evaluateTradePlan({ direction: 'long', entry: 100, stop: 95, riskPct: 1 }, 98, null).stopDistancePct, 5));

// ── 4. Sorting by distance to trigger ──
const sorted = sortPlansByTriggerDistance(
  [
    { symbol: 'FAR', direction: 'long', entry: 120, stop: 110, riskPct: 1 },   // 20% away
    { symbol: 'NOPX', direction: 'long', entry: 50, stop: 45, riskPct: 1 },   // no price -> last
    { symbol: 'NEAR', direction: 'long', entry: 101, stop: 95, riskPct: 1 },  // 1% away
    { symbol: 'SHORT', direction: 'short', entry: 97, stop: 102, riskPct: 1 }, // 3% away
  ],
  { FAR: 100, NEAR: 100, SHORT: 100 },
);
ok('sorts plans closest to trigger first, missing price last',
  sorted.map((p) => p.symbol).join(',') === 'NEAR,SHORT,FAR,NOPX',
  sorted.map((p) => p.symbol).join(','));

// ── 5. Backend CRUD handlers (worker/lib/plans.mjs) ──
const mem = new Map();
const store = {
  get: async (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : null),
  set: async (k, v) => { mem.set(k, JSON.stringify(v)); },
  del: async (k) => { mem.delete(k); },
};
const deps = { store };

const init = await P.hPlansGet(deps);
ok('hPlansGet default equity & empty list', init.status === 200 && init.body.accountEquity === 100_000 && init.body.plans.length === 0);

const eqRes = await P.hPlansSettingsPut({ accountEquity: 250_000 }, deps);
ok('hPlansSettingsPut updates equity', eqRes.status === 200 && eqRes.body.accountEquity === 250_000);
ok('hPlansSettingsPut rejects non-positive equity', (await P.hPlansSettingsPut({ accountEquity: -10 }, deps)).status === 400);

const badCreate = await P.hPlansCreate({ symbol: 'NVDA', direction: 'long', entry: 100, stop: 105, riskPct: 1 }, deps);
ok('hPlansCreate rejects wrong-side stop', badCreate.status === 400);

const created = await P.hPlansCreate({
  symbol: 'crwd', direction: 'long', entry: 260, stop: 245, targets: [290, 320], riskPct: 0.75,
  notes: 'Breakout above tight base', status: 'watching',
  checklist: [{ text: 'Volume > 1.5x avg', done: true }, { text: 'SPY above 21E', done: false }],
}, deps);
ok('hPlansCreate stores normalized plan', created.status === 200 && created.body.symbol === 'CRWD' && created.body.checklist.length === 2);

const updated = await P.hPlansUpdate(created.body.id, { status: 'triggered', targets: [300] }, deps);
ok('hPlansUpdate updates status & targets', updated.status === 200 && updated.body.status === 'triggered' && updated.body.targets[0] === 300);

const badUpdate = await P.hPlansUpdate(created.body.id, { stop: 270 }, deps);
ok('hPlansUpdate rejects stop above entry on long', badUpdate.status === 400);

const delRes = await P.hPlansDelete(created.body.id, deps);
ok('hPlansDelete removes plan and 404s on repeat', delRes.status === 200 && (await P.hPlansDelete(created.body.id, deps)).status === 404);

console.log(`\nPlans tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
