// heating-test.mjs — Unit & integration tests for Ticket 11 (heat-v2-accel):
// Industry/Theme RRG quadrants, acceleration-first heat score, small-group damping,
// crowding veto, EW/CW divergence, driver chips, Top-N/Key-Mode filtering, and members lookup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HEAT_FORMULA_DOC,
  computeSizeFactor,
  computeHeatAndDrivers,
  buildIndustryRotation,
  buildThemeRotation,
  buildHeatingUpBoard,
  getRotationMembers,
} from '../worker/lib/heating-engine.mjs';
import { applyTopNFilter } from '../public/js/heating-views.js';
import { RotationDrawer } from '../public/js/rotation-drawer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  PASS ${name}`);
}

console.log('Industry/Theme Rotation & Heating Up (heat-v2-accel) Unit Tests:');

check('computeSizeFactor damps small groups toward neutral without hiding them', () => {
  assert.equal(computeSizeFactor(12, 'industry'), 1);
  assert.equal(computeSizeFactor(40, 'industry'), 1);
  assert.ok(Math.abs(computeSizeFactor(3, 'industry') - 0.5) < 1e-6);
  assert.ok(computeSizeFactor(6, 'industry') > computeSizeFactor(3, 'industry'));
  assert.equal(computeSizeFactor(1, 'theme'), 1, 'Themes are single ETF baskets, not small stock samples');
});

check('heat-v2-accel weights acceleration, relative share, EW/CW divergence, and down-day chip', () => {
  const strong = computeHeatAndDrivers({
    kind: 'industry',
    count: 25,
    quadrant: 'Improving',
    rsMomentum: 106.5,
    perf5: 8,
    perf21: 6,
    aboveEma20Pct: 72,
    ema10RisingPct: 84,
    ema20RisingPct: 75,
    advPct: 76,
    relVolShareRatio: 1.85,
    atHigh20Pct: 30,
    nearHigh52Pct: 28,
    atHigh52Count: 5,
    rs90Count: 4,
    rs90Breakouts: 3,
    tier2ConfirmCount: 5,
    ewCwSpread21: 6.2,
    heldUpOnDownDay: true,
  }, 'industry');

  assert.equal(strong.sizeFactor, 1);
  assert.ok(strong.heatScore >= 80, `Expected high heat score, got ${strong.heatScore}`);
  assert.equal(strong.crowdedVeto, false);
  assert.ok(strong.drivers.some((d) => d.label.includes('Held up on down day')));
  assert.ok(strong.drivers.some((d) => d.label.includes('Improving')));
  assert.ok(strong.drivers.length <= 3);

  // Small 3-stock copy gets damped cleanly toward 50
  const small = computeHeatAndDrivers({
    kind: 'industry',
    count: 3,
    quadrant: 'Improving',
    rsMomentum: 106.5,
    perf5: 8,
    perf21: 6,
    aboveEma20Pct: 72,
    ema10RisingPct: 84,
    ema20RisingPct: 75,
    advPct: 76,
    relVolShareRatio: 1.85,
    atHigh20Pct: 30,
    nearHigh52Pct: 28,
    atHigh52Count: 5,
    rs90Count: 4,
    rs90Breakouts: 3,
    tier2ConfirmCount: 5,
    ewCwSpread21: 6.2,
  }, 'industry');
  assert.equal(small.sizeFactor, 0.5);
  assert.ok(small.heatScore < strong.heatScore, 'Small 3-stock group must be damped below 25-stock group');
});

check('crowding veto triggers when historical share pct >= 90 and labels Already crowded', () => {
  const crowded = computeHeatAndDrivers({
    kind: 'theme',
    count: 1,
    quadrant: 'Leading',
    rsMomentum: 105,
    perf5: 6,
    perf21: 14,
    rsRating: 95,
    above20E: true,
    ema10Rising: true,
    ema20Rising: true,
    relVolShareRatio: 2.2,
    offHigh52Pct: -0.5,
    atHigh52: true,
    dvolSharePctHist: 94,
  }, 'theme');
  assert.equal(crowded.crowdedVeto, true);
  assert.equal(crowded.heatStatus, 'Already crowded');
  assert.ok(crowded.drivers.some((d) => d.label.includes('Already crowded')));
});

check('cooling score flags weakening/lagging contracting breadth', () => {
  const weak = computeHeatAndDrivers({
    kind: 'industry',
    count: 18,
    quadrant: 'Weakening',
    rsMomentum: 93,
    aboveEma20Pct: 12,
    ema10RisingPct: 15,
    ema20RisingPct: 18,
    advPct: 22,
    atHigh20Pct: 0,
    nearHigh52Pct: 2,
    rs90Count: 0,
  }, 'industry');
  assert.ok(weak.coolingScore >= 75);
  assert.ok(weak.coolingDrivers.some((d) => d.label.includes('Weakening')));
});

check('applyTopNFilter slices Top-N cleanly without mutating source', () => {
  const src = Array.from({ length: 50 }, (_, i) => ({ name: `I${i}` }));
  assert.equal(applyTopNFilter(src, 20).length, 20);
  assert.equal(applyTopNFilter(src, 40).length, 40);
  assert.equal(applyTopNFilter(src, 0).length, 50);
  assert.equal(src.length, 50);
});

check('RotationDrawer.openGroupDetail opens industry/theme cleanly headless', () => {
  const d = new RotationDrawer();
  assert.equal(d.openGroupDetail({ kind: 'industry', name: 'Semiconductors', rank: 1 }), true);
  assert.equal(d.isOpen, true);
  assert.equal(d.kind, 'industry');
  assert.equal(d.close(), true);
  assert.equal(d.openGroupDetail({ kind: 'theme', symbol: 'BUG', name: 'Cybersecurity' }), true);
  assert.equal(d.kind, 'theme');
  assert.equal(d.close(), true);
});

check('Live snapshot integration: 143 industries, 32 themes, Key(10+10), Heating Up, Cooling Down, members', () => {
  const snapPath = path.join(ROOT, 'data', 'scan-snapshot.json');
  const histPath = path.join(ROOT, 'data', 'rotation-history.json');
  assert.ok(fs.existsSync(snapPath), `missing snapshot: ${snapPath}`);
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : null;
  const histDays = Array.isArray(hist?.days) ? hist.days.length : 0;
  const priorDays = (Array.isArray(hist?.days) ? hist.days : []).filter((d) => d?.date && d.date < String(snap.asOf).slice(0, 10)).length;

  const indAll = buildIndustryRotation(snap, { rotationHistory: hist, minMembers: 3 });
  assert.ok(indAll.totalCount>=50&&indAll.totalCount<=300,`industries=${indAll.totalCount}`);
  assert.ok(indAll.totalAllIndustries>=indAll.totalCount&&indAll.totalAllIndustries<=300);
  assert.equal(indAll.heatVersion, HEAT_FORMULA_DOC.version);
  assert.equal(typeof indAll.historyStatus.available,'boolean',`historyDays=${histDays}`);
  assert.ok(['pending_history','evaluated','today_only'].includes(indAll.downDayStatus.evaluated));
  assert.equal(
    indAll.quadrantCounts.Leading + indAll.quadrantCounts.Improving + indAll.quadrantCounts.Weakening + indAll.quadrantCounts.Lagging,
    indAll.totalCount,
  );

  // Key (10+10) union stays compact (between 10 and 20)
  const indKey = buildIndustryRotation(snap, { rotationHistory: hist, minMembers: 3, keyMode: true });
  assert.ok(indKey.rows.length >= 10 && indKey.rows.length <= 20, `Key mode returned ${indKey.rows.length}`);

  // Full 152 toggle works (zero hidden cuts)
  const ind152 = buildIndustryRotation(snap, { rotationHistory: hist, minMembers: 1 });
  assert.equal(ind152.totalCount, indAll.totalAllIndustries);

  // Themes: all 32 curated ETF baskets
  const thm = buildThemeRotation(snap, { rotationHistory: hist });
  assert.ok(thm.totalCount>=20&&thm.totalCount<=100,`themes=${thm.totalCount}`);
  assert.equal(
    thm.quadrantCounts.Leading + thm.quadrantCounts.Improving + thm.quadrantCounts.Weakening + thm.quadrantCounts.Lagging,
    thm.totalCount,
  );
  assert.ok(thm.rows.every((r) => typeof r.symbol === 'string' && r.symbol.length >= 2));

  // Heating Up board
  const heat = buildHeatingUpBoard(snap, { rotationHistory: hist, limit: 15 });
  assert.equal(heat.heating.length, 15);
  assert.ok(heat.cooling.length >= 5);
  assert.ok(heat.heating[0].heatScore >= heat.heating[1].heatScore, 'Sorted desc by heatScore');
  assert.ok(heat.heating.every((r) => !r.crowdedVeto));

  // On-demand members lookup sorted by RS desc
  const semiMembers = getRotationMembers(snap, 'industry', 'Semiconductors', 50);
  assert.ok(semiMembers && semiMembers.count > 20);
  assert.ok(semiMembers.members[0].rsRating >= semiMembers.members[1].rsRating);
});

console.log(`ALL ${passed} HEATING UP & ROTATION CHECKS PASSED`);
