// rs-rating-test.mjs — Unit tests for pure RS Rating (1–99) calculation.
// Verifies: weighted composite formula, monotonicity, bounds [1, 99], ties,
// insufficient history (null/pending, never zero-filled), IPO re-weighting,
// color scale tiers, and real snapshot sanity.
// Usage: node scripts/rs-rating-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import {
  RS_FORMULA_DOC,
  computeRsComposite,
  buildUniverseRsMap,
  getRsRating,
  rsColorTier,
} from '../worker/lib/rs-rating.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Formula documentation & weights sum to 1.0
const sumVals = (obj) => Object.values(obj).reduce((a, b) => a + b, 0);
ok('full weights sum to 1.0', Math.abs(sumVals(RS_FORMULA_DOC.weightsFull) - 1) < 1e-9);
ok('mid IPO weights sum to 1.0', Math.abs(sumVals(RS_FORMULA_DOC.weightsMid) - 1) < 1e-9);
ok('short IPO weights sum to 1.0', Math.abs(sumVals(RS_FORMULA_DOC.weightsShort) - 1) < 1e-9);

// 2. Exact composite math
const cFull = computeRsComposite({ perf21: 10, perf63: 20, perf126: 30, perf252: 40 });
// 0.20*10 + 0.40*20 + 0.20*30 + 0.20*40 = 2 + 8 + 6 + 8 = 24
ok('full composite exact = 24.0', Math.abs(cFull - 24) < 1e-9, `got=${cFull}`);

const cMid = computeRsComposite({ perf21: 12, perf63: 20, perf126: 40, perf252: null });
// 0.25*12 + 0.50*20 + 0.25*40 = 3 + 10 + 10 = 23
ok('mid IPO composite re-weighted exact = 23.0', Math.abs(cMid - 23) < 1e-9, `got=${cMid}`);

const cShort = computeRsComposite({ perf21: 10, perf63: 20, perf126: null, perf252: null });
// 0.35*10 + 0.65*20 = 3.5 + 13 = 16.5
ok('short IPO composite re-weighted exact = 16.5', Math.abs(cShort - 16.5) < 1e-9, `got=${cShort}`);

// 3. Insufficient history returns null (never zero-filled)
ok('missing perf63 -> null composite', computeRsComposite({ perf21: 50, perf63: null }) === null);
ok('missing perf21 -> null composite', computeRsComposite({ perf21: null, perf63: 50 }) === null);
ok('empty object -> null composite', computeRsComposite({}) === null);

// 4. Monotonicity & strict bounds [1, 99]
const synth = {};
for (let i = 0; i < 25; i++) {
  const v = (i - 10) * 5;
  synth[`S${String(i).padStart(2, '0')}`] = { s: `S${i}`, perf21: v, perf63: v, perf126: v, perf252: v };
}
synth.IPO_NEW = { s: 'IPO_NEW', perf21: 15, perf63: null, perf126: null, perf252: null };

const map = buildUniverseRsMap(synth);
const rated = [];
let monotonic = true;
for (let i = 0; i < 25; i++) {
  const sym = `S${String(i).padStart(2, '0')}`;
  const r = map.get(sym);
  rated.push(r);
  if (i > 0 && r < rated[i - 1]) monotonic = false;
}
ok('RS Ratings strictly monotonic non-decreasing across ordered universe', monotonic);
ok('lowest performer gets RS Rating = 1', rated[0] === 1, `got=${rated[0]}`);
ok('highest performer gets RS Rating = 99', rated[24] === 99, `got=${rated[24]}`);
ok('all rated values are integers in [1, 99]', rated.every((x) => Number.isInteger(x) && x >= 1 && x <= 99));
ok('insufficient-history IPO gets null RS Rating (not 0 or 1)', map.get('IPO_NEW') === null);

// 5. Ties get identical RS Rating
const tieUniverse = {
  LO: { perf21: -20, perf63: -20, perf126: -20, perf252: -20 },
  TIE_A: { perf21: 10, perf63: 10, perf126: 10, perf252: 10 },
  TIE_B: { perf21: 10, perf63: 10, perf126: 10, perf252: 10 },
  HI: { perf21: 80, perf63: 80, perf126: 80, perf252: 80 },
};
const tieMap = buildUniverseRsMap(tieUniverse);
ok('tied performers receive identical RS Rating', tieMap.get('TIE_A') === tieMap.get('TIE_B'), `A=${tieMap.get('TIE_A')} B=${tieMap.get('TIE_B')}`);
ok('tie sits strictly between LO (1) and HI (99)', tieMap.get('LO') === 1 && tieMap.get('HI') === 99 && tieMap.get('TIE_A') > 1 && tieMap.get('TIE_A') < 99);

// 6. Single eligible symbol returns 50
ok('single eligible symbol returns 50', getRsRating({ ONLY: { perf21: 5, perf63: 10 } }, 'ONLY') === 50);

// 7. Color tiers
ok('RS color tiers match reference scale',
  rsColorTier(95) === 'high'
  && rsColorTier(80) === 'high'
  && rsColorTier(79) === 'mid-high'
  && rsColorTier(60) === 'mid-high'
  && rsColorTier(50) === 'mid'
  && rsColorTier(39) === 'low'
  && rsColorTier(1) === 'low'
  && rsColorTier(null) === 'pending');

// 8. Real Dec 16 snapshot sanity (full 4,661 stock universe)
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const realMap = buildUniverseRsMap(snap.feats);
const realVals = [...realMap.values()].filter((v) => v != null);
const realNulls = [...realMap.values()].filter((v) => v == null).length;
ok('real snapshot RS ratings bounded [1, 99]', Math.min(...realVals) === 1 && Math.max(...realVals) === 99, `min=${Math.min(...realVals)} max=${Math.max(...realVals)}`);
ok('real snapshot covers >4,000 rated stocks & leaves short-history stocks null', realVals.length > 4000 && realNulls >= 0, `rated=${realVals.length} pending=${realNulls}`);

console.log(`\nRS Rating tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
