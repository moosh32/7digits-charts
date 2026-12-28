// live-candle.js — pure forming-bar + bar-countdown math (no DOM, no deps).
// All session boundaries are America/New_York (09:30–16:00 regular session).
// Bars are {time(ms epoch), open, high, low, close, volume}. Ticks are real
// DXLink Trade prices only — nothing here fabricates a price.

const TZ = 'America/New_York';
const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

export function etParts(ms) {
  const p = {};
  for (const part of fmt.formatToParts(new Date(ms))) p[part.type] = part.value;
  return {
    weekday: p.weekday, year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour % 24, minute: +p.minute, second: +p.second,
  };
}

// Epoch ms for a wall-clock time in ET on a given ET calendar date.
export function etToMs(year, month, day, hour = 0, minute = 0, second = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const p = etParts(guess);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return guess - (asUtc - guess);
}

export function isTradingDay(ms) {
  const wd = etParts(ms).weekday;
  return wd !== 'Sat' && wd !== 'Sun';
}

// Regular session 09:30–16:00 ET on the ET date containing ms.
export function sessionBounds(ms) {
  const p = etParts(ms);
  return {
    open: etToMs(p.year, p.month, p.day, 9, 30),
    close: etToMs(p.year, p.month, p.day, 16, 0),
    tradingDay: isTradingDay(ms),
  };
}

export function isMarketOpen(ms) {
  const { open, close, tradingDay } = sessionBounds(ms);
  return tradingDay && ms >= open && ms < close;
}

const INTRADAY = { '1': 1, '2': 2, '3': 3, '5': 5, '10': 10, '15': 15, '30': 30, '60': 60, '120': 120, '240': 240 };
export const tfMinutes = (tf) => INTRADAY[String(tf)] ?? null;

// Start (epoch ms) of the bar containing ms for timeframe tf.
// Intraday bars align to the 09:30 ET open (60m: 09:30, 10:30, …; smaller
// frames divide the session evenly from the open). D/W/M return the period
// key start used only for same-period comparison / new-bar time.
export function barStartMs(tf, ms) {
  const p = etParts(ms);
  const mins = tfMinutes(tf);
  if (mins) {
    const open = etToMs(p.year, p.month, p.day, 9, 30);
    const span = mins * 60000;
    if (ms < open) {
      // Extended hours: align backwards from the open so boundaries stay regular.
      return open - Math.ceil((open - ms) / span) * span;
    }
    return open + Math.floor((ms - open) / span) * span;
  }
  if (tf === 'W') {
    // Monday of the ET week containing ms, at session open.
    const dow = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[p.weekday];
    const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - dow));
    return etToMs(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 9, 30);
  }
  if (tf === 'M') return etToMs(p.year, p.month, 1, 9, 30);
  // 'D' and anything else: today's session open.
  return etToMs(p.year, p.month, p.day, 9, 30);
}

// Same period? For D/W/M compare ET calendar period of bar time vs tick time
// (daily bar timestamps from data sources vary: open, midnight, close).
function samePeriod(tf, barMs, tickMs) {
  if (tfMinutes(tf)) return barStartMs(tf, barMs) === barStartMs(tf, tickMs) && barMs <= tickMs;
  const a = etParts(barMs); const b = etParts(tickMs);
  if (tf === 'M') return a.year === b.year && a.month === b.month;
  if (tf === 'W') return barStartMs('W', barMs) <= tickMs && barStartMs('W', tickMs) <= barMs + 7 * 86400000
    && barStartMs('W', barMs) === barStartMs('W', tickMs);
  return a.year === b.year && a.month === b.month && a.day === b.day; // D
}

// Apply a real trade tick to a bars array (mutated in place).
// Returns {bar, rolled} or null when the tick cannot honestly apply
// (no bars, stale tick before last bar, non-positive price).
export function applyTickToBars(bars, tf, price, atMs, volumeDelta = null) {
  if (!Array.isArray(bars) || !bars.length) return null;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(atMs)) return null;
  const last = bars[bars.length - 1];
  if (atMs < last.time && !samePeriod(tf, last.time, atMs)) return null;

  if (samePeriod(tf, last.time, atMs)) {
    last.close = price;
    if (price > last.high) last.high = price;
    if (price < last.low) last.low = price;
    if (Number.isFinite(volumeDelta) && volumeDelta > 0) {
      last.volume = (Number(last.volume) || 0) + volumeDelta;
    }
    return { bar: last, rolled: false };
  }
  // New period: only roll forward, never invent a bar in the past.
  const start = barStartMs(tf, atMs);
  if (start <= last.time && tfMinutes(tf)) return null;
  const bar = {
    time: tfMinutes(tf) ? start : Math.max(start, last.time + 1),
    open: price, high: price, low: price, close: price,
    volume: Number.isFinite(volumeDelta) && volumeDelta > 0 ? volumeDelta : 0,
  };
  bars.push(bar);
  return { bar, rolled: true };
}

// Milliseconds until the current bar closes; null when market closed.
// Intraday: next boundary (capped at session close). D: 16:00 ET close.
// W: Friday 16:00 ET. M: last trading day close approximated by month end
// session close of the last weekday (holidays not modeled — labeled approx).
export function msToBarClose(tf, nowMs) {
  if (!isMarketOpen(nowMs)) return null;
  const { close } = sessionBounds(nowMs);
  const mins = tfMinutes(tf);
  if (mins) {
    const start = barStartMs(tf, nowMs);
    return Math.min(start + mins * 60000, close) - nowMs;
  }
  if (tf === 'W') {
    const p = etParts(nowMs);
    const dow = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[p.weekday];
    const fri = new Date(Date.UTC(p.year, p.month - 1, p.day + (4 - dow)));
    return etToMs(fri.getUTCFullYear(), fri.getUTCMonth() + 1, fri.getUTCDate(), 16, 0) - nowMs;
  }
  if (tf === 'M') {
    const p = etParts(nowMs);
    // Last day of month; walk back to a weekday.
    let d = new Date(Date.UTC(p.year, p.month, 0));
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() - 86400000);
    return etToMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 16, 0) - nowMs;
  }
  return close - nowMs; // D
}

export function formatCountdown(tf, nowMs) {
  const ms = msToBarClose(tf, nowMs);
  if (ms == null || ms < 0) return '--:--';
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
