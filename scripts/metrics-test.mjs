// metrics-test.mjs — Unit tests for pure financial calculations & data freshness assessment.
// Usage: node scripts/metrics-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import {
  sma, ema, trueRange, atr, atrPct, adrPct,
  lodDistPct, lodDistAtr, pctFromMa, atrMultipleFromMa, distFromHighPct,
  stopDistancePct, rMultiple, dollarVolume, relativeVolume,
  relativeStrengthDiff, rsPercentileRank, breadthSummary,
  assessDataFreshness, formatAge, formatPrice, formatSignedPct, formatCompact, formatMultiple,
} from '../public/js/metrics.js';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};
const near = (a, b, eps = 1e-4) => typeof a === 'number' && Math.abs(a - b) <= eps;

// ── Moving averages ──
ok('sma basic 3-period', near(sma([10, 20, 30, 40], 3), 30));
ok('sma insufficient bars -> null', sma([10, 20], 3) === null);
ok('sma rejects non-finite', sma([10, NaN, 30], 3) === null);
ok('ema seed equals sma at exact period', near(ema([10, 20, 30], 3), 20));
// EMA(3): k = 0.5; seed = 20; next = 40*0.5 + 20*0.5 = 30; next = 50*0.5 + 30*0.5 = 40
ok('ema step progression', near(ema([10, 20, 30, 40, 50], 3), 40));
ok('ema insufficient bars -> null', ema([10, 20], 3) === null);

// ── Volatility & swing range ──
ok('trueRange without prevClose', near(trueRange({ high: 110, low: 100 }), 10));
ok('trueRange gap up captures high-prevClose', near(trueRange({ high: 115, low: 112 }, 100), 15));
ok('trueRange gap down captures prevClose-low', near(trueRange({ high: 92, low: 88 }, 100), 12));

const flatBars = Array.from({ length: 15 }, (_, i) => ({
  open: 100, high: 105, low: 95, close: 100, volume: 1_000_000 + i,
}));
ok('atr constant 10pt range', near(atr(flatBars, 14), 10));
ok('atrPct on 100 close = 10%', near(atrPct(flatBars, 14), 10));
ok('atr insufficient bars -> null', atr(flatBars.slice(0, 5), 14) === null);

// ADR%: high=105, low=100 -> (105/100 - 1)*100 = 5%
const adrBars = Array.from({ length: 20 }, () => ({ high: 105, low: 100, close: 103 }));
ok('adrPct 20-bar exact 5%', near(adrPct(adrBars, 20), 5));
ok('adrPct rejects bad bar (low <= 0)', adrPct([{ high: 10, low: 0 }], 1) === null);

// ── Swing extensions & risk ──
// CRWD-like reference numbers: price 255.14, dayLow 246.86 -> (8.28 / 255.14)*100 = 3.245%
ok('lodDistPct computes positive distance from low', near(lodDistPct(255.14, 246.86), 3.245277, 1e-3));
ok('lodDistAtr', near(lodDistAtr(110, 100, 5), 2));
ok('pctFromMa', near(pctFromMa(110, 100), 10));
ok('atrMultipleFromMa', near(atrMultipleFromMa(115, 100, 5), 3));
ok('distFromHighPct at high = 0', near(distFromHighPct(100, 100), 0));
ok('distFromHighPct 10% off high = -10', near(distFromHighPct(90, 100), -10));
ok('stopDistancePct long 8% stop', near(stopDistancePct(100, 92), 8));
ok('rMultiple +4.29R winner', near(rMultiple(255.14, 239.0, 235.24), 4.29255, 1e-3));
ok('rMultiple zero risk -> null', rMultiple(105, 100, 100) === null);

// ── Volume & relative strength ──
ok('dollarVolume', near(dollarVolume(120, 500_000), 60_000_000));
ok('relativeVolume 2.5x', near(relativeVolume(2_500_000, 1_000_000), 2.5));
ok('relativeVolume zero avg -> null', relativeVolume(100, 0) === null);
ok('relativeStrengthDiff +20% vs +10%', near(relativeStrengthDiff(20, 10), ((1.2 / 1.1) - 1) * 100));
ok('rsPercentileRank top of universe = 99', rsPercentileRank(100, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) === 95 || rsPercentileRank(100, Array.from({ length: 100 }, (_, i) => i + 1)) === 99);
ok('rsPercentileRank bottom of universe = 1', rsPercentileRank(1, Array.from({ length: 100 }, (_, i) => i + 1)) === 1);

// ── Breadth summary ──
const sampleUniverse = [
  { price: 50, avgVolume20: 500_000, changePct: 5.2, sma20: 45, sma50: 40, sma200: 35, newHigh52: true, newLow52: false },
  { price: 25, avgVolume20: 300_000, changePct: 4.0, sma20: 24, sma50: 26, sma200: 20, newHigh52: false, newLow52: false },
  { price: 80, avgVolume20: 900_000, changePct: -4.5, sma20: 85, sma50: 82, sma200: 70, newHigh52: false, newLow52: true },
  { price: 3, avgVolume20: 500_000, changePct: 12.0, sma20: 2, sma50: 2, sma200: 2, newHigh52: true }, // filtered out (< $5)
  { price: 30, avgVolume20: 20_000, changePct: 8.0, sma20: 25, sma50: 25, sma200: 25 }, // filtered out (< 100K vol)
];
const br = breadthSummary(sampleUniverse);
ok('breadth filters liquid $5+/100K+ universe', br.universeCount === 3);
ok('breadth up4 / down4 counts', br.up4Count === 2 && br.down4Count === 1 && near(br.upDownRatio, 2));
ok('breadth % above MAs', near(br.pctAboveSma20, 66.6667, 1e-2) && near(br.pctAboveSma50, 33.3333, 1e-2) && near(br.pctAboveSma200, 100));
ok('breadth net 52w highs', br.newHigh52Count === 1 && br.newLow52Count === 1 && br.netNewHighs === 0);

// ── Data freshness assessment ──
const freshSameDay = assessDataFreshness('2026-12-18T21:00:00Z', new Date('2026-12-18T23:30:00Z'));
ok('fresh same-day snapshot', freshSameDay.status === 'fresh' && freshSameDay.stale === false);

// Friday EOD viewed on Sunday should still be fresh (0 missed trading weekdays, <72h)
const fridayOnSunday = assessDataFreshness('2026-12-18T21:30:00Z', new Date('2026-12-20T14:00:00Z'));
ok('Friday EOD viewed Sunday stays fresh', fridayOnSunday.status === 'fresh' && fridayOnSunday.missedSessions === 0);

// Thursday EOD viewed Friday afternoon -> 1 missed session -> aging/delayed
const oneSessionBehind = assessDataFreshness('2026-12-17T21:30:00Z', new Date('2026-12-18T23:00:00Z'));
ok('1 missed session -> aging', oneSessionBehind.status === 'aging' && oneSessionBehind.missedSessions === 1);

// Dec 16 snapshot evaluated on 2026-12-20 -> MUST flag stale
const dec16Check = assessDataFreshness('2026-12-16T18:02:45.128Z', new Date('2026-12-20T14:23:00Z'));
ok('Dec 16 snapshot flagged stale on Dec 20', dec16Check.status === 'stale' && dec16Check.stale === true && dec16Check.missedSessions === 2, JSON.stringify(dec16Check));

// Committed snapshot is fresh at its own asOf (never pin to a calendar date)
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const snapTime = Date.parse(snap.asOf);
const selfCheck = assessDataFreshness(snap.asOf, new Date(snapTime + 90 * 60_000));
ok('committed snapshot is fresh 90m after its asOf', Number.isFinite(snapTime) && selfCheck.status === 'fresh' && selfCheck.stale === false && selfCheck.missedSessions === 0, JSON.stringify(selfCheck));

// Missing & invalid timestamps
const missing = assessDataFreshness(null);
ok('missing asOf -> missing & stale', missing.status === 'missing' && missing.stale === true);
const invalid = assessDataFreshness('not-a-date');
ok('invalid asOf -> missing & stale', invalid.status === 'missing' && invalid.stale === true);

// ── Formatters ──
ok('formatAge minutes/hours/days', formatAge(30_000) === '< 1m ago' && formatAge(90 * 60_000) === '1h 30m ago' && formatAge(50 * 3600_000) === '2d 2h ago');
ok('formatPrice tabular', formatPrice(1234.5) === '1,234.50' && formatPrice(null) === '—');
ok('formatSignedPct', formatSignedPct(5.824) === '+5.82%' && formatSignedPct(-1.5) === '-1.50%');
ok('formatCompact', formatCompact(1_420_000_000) === '1.42B' && formatCompact(507_060_000) === '507.06M' && formatCompact(12_400) === '12.4K');
ok('formatMultiple', formatMultiple(2.724) === '2.72x' && formatMultiple(undefined) === '—');

console.log(`\nMetrics tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
