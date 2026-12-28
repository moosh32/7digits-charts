// session-guard.mjs — EOD snapshot must only contain COMPLETED US sessions.
// Scheduled refresh runs can land mid-session (GitHub cron delays): Yahoo then
// returns a partial bar for today (tiny volume), which poisons dollarVolume /
// RVol / breadth for the whole universe. Drop today's bar until the session
// has closed (16:00 ET + 15m settle buffer; early-close days settle earlier,
// the buffer only delays, never corrupts).
const ET = 'America/New_York';

export function etParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

// Bar timestamps from Yahoo daily chart are session-open instants; their ET
// calendar date is the session date.
export function barEtDate(timeMs) {
  return etParts(new Date(timeMs)).date;
}

export function dropIncompleteSessionBars(bars, now = new Date()) {
  if (!Array.isArray(bars) || !bars.length) return bars || [];
  const { date, minutes } = etParts(now);
  const CLOSE_SETTLED = 16 * 60 + 15;
  if (minutes >= CLOSE_SETTLED) return bars;
  return bars.filter((b) => barEtDate(b.time) !== date);
}
