// live-candle-test.mjs — forming-bar + countdown math (offline, fixed clocks).
import {
  etToMs, barStartMs, applyTickToBars, msToBarClose, formatCountdown, isMarketOpen,
} from '../public/js/live-candle.js';

let fails = 0; let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// Monday 2026-12-28, EST (UTC-5). 10:07:30 ET = 15:07:30 UTC.
const t1007 = etToMs(2026, 12, 28, 10, 7, 30);
ok('etToMs EST offset', new Date(t1007).toISOString() === '2026-12-28T15:07:30.000Z', new Date(t1007).toISOString());
// Summer EDT check: 2026-07-01 10:00 ET = 14:00 UTC.
ok('etToMs EDT offset', new Date(etToMs(2026, 7, 1, 10, 0)).toISOString() === '2026-07-01T14:00:00.000Z');
ok('market open Mon 10:07 ET', isMarketOpen(t1007) === true);
ok('market closed Sat', isMarketOpen(etToMs(2026, 12, 26, 11, 0)) === false);
ok('market closed 16:00 ET', isMarketOpen(etToMs(2026, 12, 28, 16, 0)) === false);
ok('market closed pre-open', isMarketOpen(etToMs(2026, 12, 28, 9, 29)) === false);

// Intraday boundaries align to 09:30 open.
ok('5m bar start 10:05', barStartMs('5', t1007) === etToMs(2026, 12, 28, 10, 5));
ok('15m bar start 10:00', barStartMs('15', t1007) === etToMs(2026, 12, 28, 10, 0));
ok('60m bar start 09:30', barStartMs('60', t1007) === etToMs(2026, 12, 28, 9, 30));
ok('60m bar start 10:30 after 10:45', barStartMs('60', etToMs(2026, 12, 28, 10, 45)) === etToMs(2026, 12, 28, 10, 30));
ok('1m bar start 10:07', barStartMs('1', t1007) === etToMs(2026, 12, 28, 10, 7));

// Forming bar update: close/high/low/volume.
{
  const bars = [{ time: etToMs(2026, 12, 28, 10, 5), open: 100, high: 101, low: 99, close: 100.5, volume: 1000 }];
  const r1 = applyTickToBars(bars, '5', 102, t1007, 250);
  ok('tick extends high+close', r1 && !r1.rolled && bars[0].close === 102 && bars[0].high === 102 && bars[0].low === 99);
  ok('tick accumulates volume delta', bars[0].volume === 1250);
  const r2 = applyTickToBars(bars, '5', 98, etToMs(2026, 12, 28, 10, 9, 59));
  ok('tick extends low', bars[0].low === 98 && bars[0].close === 98 && !r2.rolled);
  // Rollover at 10:10 boundary.
  const r3 = applyTickToBars(bars, '5', 99, etToMs(2026, 12, 28, 10, 10, 1), 10);
  ok('rollover creates new bar', r3.rolled && bars.length === 2 && bars[1].time === etToMs(2026, 12, 28, 10, 10)
    && bars[1].open === 99 && bars[1].close === 99 && bars[1].volume === 10);
  ok('stale tick rejected', applyTickToBars(bars, '5', 50, etToMs(2026, 12, 28, 9, 40)) === null);
  ok('bad price rejected', applyTickToBars(bars, '5', 0, t1007) === null && applyTickToBars([], '5', 10, t1007) === null);
}

// Daily: same ET date updates today's bar whatever its timestamp convention.
{
  const bars = [{ time: etToMs(2026, 12, 28, 0, 0), open: 380, high: 390, low: 378, close: 385, volume: 5e6 }];
  const r = applyTickToBars(bars, 'D', 392, t1007);
  ok('daily tick updates today bar in place', r && !r.rolled && bars.length === 1 && bars[0].close === 392 && bars[0].high === 392);
  const r2 = applyTickToBars(bars, 'D', 400, etToMs(2026, 12, 29, 9, 31));
  ok('daily rollover next session', r2.rolled && bars.length === 2 && bars[1].open === 400);
}
// Weekly / monthly same-period update.
{
  const bars = [{ time: etToMs(2026, 12, 28, 9, 30), open: 10, high: 11, low: 9, close: 10, volume: 1 }];
  ok('weekly same week updates', !applyTickToBars(bars, 'W', 12, etToMs(2026, 12, 30, 11, 0)).rolled && bars[0].close === 12);
  ok('monthly same month updates', !applyTickToBars(bars, 'M', 13, etToMs(2026, 12, 31, 11, 0)).rolled && bars[0].close === 13);
}

// Countdown.
ok('5m countdown 02:30 at 10:07:30', formatCountdown('5', t1007) === '02:30', formatCountdown('5', t1007));
ok('1m countdown 00:30', formatCountdown('1', t1007) === '00:30');
ok('60m countdown 22:30', formatCountdown('60', t1007) === '22:30', formatCountdown('60', t1007));
ok('D countdown to 16:00 ET', formatCountdown('D', t1007) === '5:52:30', formatCountdown('D', t1007));
ok('countdown capped at close 15:58 5m', formatCountdown('5', etToMs(2026, 12, 28, 15, 58, 0)) === '02:00');
ok('closed market countdown --:--', formatCountdown('5', etToMs(2026, 12, 26, 11, 0)) === '--:--'
  && msToBarClose('D', etToMs(2026, 12, 28, 17, 0)) === null);
ok('W countdown to Fri close', msToBarClose('W', t1007) === etToMs(2027, 1, 1, 16, 0) - t1007);

console.log(`\nlive-candle: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
