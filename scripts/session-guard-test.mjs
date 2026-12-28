// session-guard-test.mjs — partial-session bar must never enter EOD snapshot.
import { dropIncompleteSessionBars, etParts } from '../worker/lib/session-guard.mjs';

let passed = 0; let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// Yahoo daily bar timestamps = session open 09:30 ET.
const bar = (iso) => ({ time: Date.parse(iso), open: 1, high: 1, low: 1, close: 1, volume: 1 });
const dec24 = bar('2026-12-24T14:30:00Z'); // 09:30 EST
const dec28 = bar('2026-12-28T14:30:00Z');
const bars = [dec24, dec28];

ok('mid-session (14:41 ET) drops today partial bar',
  dropIncompleteSessionBars(bars, new Date('2026-12-28T19:41:00Z')).length === 1);
ok('pre-market (07:00 ET) drops today bar if present',
  dropIncompleteSessionBars(bars, new Date('2026-12-28T12:00:00Z')).length === 1);
ok('after close+settle (16:30 ET) keeps today bar',
  dropIncompleteSessionBars(bars, new Date('2026-12-28T21:30:00Z')).length === 2);
ok('next morning keeps yesterday completed bar',
  dropIncompleteSessionBars(bars, new Date('2026-12-29T12:00:00Z')).length === 2);
ok('EDT summer session handled (15:00 ET = 19:00Z drops)',
  dropIncompleteSessionBars([bar('2026-07-01T13:30:00Z')], new Date('2026-07-01T19:00:00Z')).length === 0);
ok('empty/null safe',
  dropIncompleteSessionBars([], new Date()).length === 0
  && dropIncompleteSessionBars(null, new Date()).length === 0);
ok('etParts date/minutes sane',
  etParts(new Date('2026-12-28T19:41:00Z')).date === '2026-12-28'
  && etParts(new Date('2026-12-28T19:41:00Z')).minutes === 14 * 60 + 41);

console.log(`\nSession guard tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
