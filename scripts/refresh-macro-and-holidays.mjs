// refresh-macro-and-holidays.mjs — Fetch real, free official macro & exchange calendar data (zero new accounts):
//   1. Macroeconomic releases from Nasdaq Economic Calendar API
//      NOTE: Empirical offset verified 2026-12-20 — Nasdaq's `date=YYYY-MM-DD` query returns events for
//      (date - 1 day) ET (e.g. querying 2026-12-19 Saturday returns Friday Dec 18 Michigan Sentiment,
//      querying 2026-12-20 Sunday returns 0 events). We shift query dates +1 day and store exact actual ET date.
//   2. Market holidays & early closes from Nasdaq Stock Market Holiday Schedule (2026–2027)
//   3. Official U.S. Treasury Daily Yield Curve XML (2026 series: 3M, 2Y, 5Y, 10Y, 30Y + 10Y–2Y / 10Y–3M spreads)
// Writes to data/ and mirrors to worker-assets/data/. Zero invented data.
// Usage: node scripts/refresh-macro-and-holidays.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const WORKER_DATA_DIR = path.join(ROOT, 'worker-assets', 'data');
const UA = 'Mozilla/5.0';

function writeJsonBoth(filename, obj) {
  const txt = JSON.stringify(obj);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(WORKER_DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, filename), txt);
  fs.writeFileSync(path.join(WORKER_DATA_DIR, filename), txt);
  return txt.length;
}

function addDaysIso(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function decodeHtml(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/&lt;BR\s*\/?&gt;/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#0*39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanVal(raw) {
  const s = decodeHtml(raw);
  return s && s !== '-' ? s : null;
}

// Deterministic, transparent impact classification for macro event names
const HIGH_IMPACT_RE = /\b(CPI|Core CPI|PCE|Core PCE|Nonfarm|Non-Farm|NFP|Payrolls|FOMC|Fed Interest Rate|Interest Rate Decision|GDP|Retail Sales|PPI|Unemployment Rate|ISM Manufacturing|ISM Services|Powell|Consumer Confidence|JOLTS)\b/i;
const MED_IMPACT_RE = /\b(Jobless Claims|Initial Jobless|Durable Goods|Building Permits|Housing Starts|New Home Sales|Existing Home Sales|Pending Home Sales|Industrial Production|PMI|Michigan|Personal Income|Personal Spending|Trade Balance|Factory Orders|ADP|Bill Auction|Note Auction|Bond Auction|Chicago Fed|Richmond Manufacturing|Empire State|Philly Fed|Beige Book|Wholesale Inventories|M2 Money Supply)\b/i;

function classifyImpact(eventName, country) {
  const s = String(eventName || '');
  if (HIGH_IMPACT_RE.test(s)) return country === 'United States' ? 'high' : 'medium';
  if (MED_IMPACT_RE.test(s)) return 'medium';
  return 'low';
}

const MAJOR_COUNTRIES = new Set([
  'United States', 'Euro Area', 'Germany', 'United Kingdom', 'Japan', 'China', 'Canada',
]);

function readLastGoodMacro() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'macro-calendar.json'), 'utf8'));
    return (d && d.byDate && d.totalEvents > 0) ? d : null;
  } catch { return null; }
}

// A thinned upstream response (all dates "fetched", content sparse) must not
// overwrite the last-good calendar nor block a valid snapshot publish.
// 2026-12-29: Nasdaq returned 204 events (66 US) vs 460 (138) the day before.
export function isThinnedMacro(doc, lastGood) {
  if (!doc || !lastGood) return false;
  return doc.totalEvents < lastGood.totalEvents * 0.6
    || doc.usEvents < lastGood.usEvents * 0.6;
}

async function fetchMacroCalendarOnce() {
  const todayIso = new Date().toISOString().slice(0, 10);
  // Fetch from -2 days through +28 calendar days (covering current week + 4 weeks ahead)
  const targetDates = [];
  for (let i = -2; i <= 28; i++) {
    const dt = addDaysIso(todayIso, i);
    const wd = new Date(dt + 'T12:00:00Z').getUTCDay();
    if (wd !== 0 && wd !== 6) targetDates.push(dt);
  }

  const byDate = {};
  let totalEvents = 0;
  let usEvents = 0;
  let highImpactCount = 0;
  let failedDates = 0;

  for (const actualDate of targetDates) {
    // Verified Nasdaq API +1 day query offset: querying actualDate + 1 returns actualDate's ET releases.
    const queryDate = addDaysIso(actualDate, 1);
    try {
      const r = await fetch(`https://api.nasdaq.com/api/calendar/economicevents?date=${queryDate}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) { failedDates++; continue; }
      const j = await r.json();
      const rows = j?.data?.rows || [];
      if (!rows.length) continue;

      const list = [];
      const seen = new Set();
      for (const row of rows) {
        const country = decodeHtml(row.country);
        const eventName = decodeHtml(row.eventName);
        if (!eventName) continue;
        // Deduplicate exact same time+country+event
        const time = decodeHtml(row.gmt) || 'TBD';
        const key = `${time}|${country}|${eventName}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const impact = classifyImpact(eventName, country);
        const desc = decodeHtml(row.description).slice(0, 260);
        const ev = {
          date: actualDate,
          time,
          country,
          major: MAJOR_COUNTRIES.has(country),
          eventName,
          impact,
          actual: cleanVal(row.actual),
          consensus: cleanVal(row.consensus),
          previous: cleanVal(row.previous),
          ...(desc ? { description: desc } : {}),
        };
        list.push(ev);
        totalEvents++;
        if (country === 'United States') usEvents++;
        if (impact === 'high') highImpactCount++;
      }
      if (list.length) byDate[actualDate] = list;
    } catch {
      failedDates++;
    }
  }

  const doc = {
    source: 'Nasdaq Economic Calendar',
    asOf: new Date().toISOString(),
    windowStart: targetDates[0],
    windowEnd: targetDates[targetDates.length - 1],
    dateAlignmentNote: 'Nasdaq economicevents query parameter is +1 day ahead of actual ET release date; normalized to actual ET date.',
    impactRule: 'Deterministic keyword classifier (high: CPI/PCE/NFP/FOMC/GDP/Retail/PPI/ISM/Confidence/JOLTS; medium: Claims/Housing/PMI/Auctions/Fed surveys; low: other).',
    datesFetched: targetDates.length - failedDates,
    failedDates,
    totalEvents,
    usEvents,
    highImpactCount,
    byDate,
  };
  return doc;
}

async function fetchMacroCalendar() {
  const lastGood = readLastGoodMacro();
  let doc = await fetchMacroCalendarOnce();
  if (isThinnedMacro(doc, lastGood)) {
    console.warn(`WARNING: macro calendar thinned (${doc.totalEvents} events/${doc.usEvents} US vs last-good ${lastGood.totalEvents}/${lastGood.usEvents}, asOf ${lastGood.asOf}) — retrying once.`);
    const retry = await fetchMacroCalendarOnce();
    if (retry.totalEvents > doc.totalEvents) doc = retry;
  }
  if (isThinnedMacro(doc, lastGood)) {
    const kept = {
      ...lastGood,
      degraded: true,
      degradedNote: `Nasdaq macro calendar thinned on ${new Date().toISOString()}: ${doc.totalEvents} events (${doc.usEvents} US) vs last-good ${lastGood.totalEvents} (${lastGood.usEvents}); kept last-good calendar, asOf unchanged.`,
      lastAttempt: { at: new Date().toISOString(), totalEvents: doc.totalEvents, usEvents: doc.usEvents, failedDates: doc.failedDates },
    };
    const bytes = writeJsonBoth('macro-calendar.json', kept);
    console.warn(`WARNING: macro calendar still thinned after retry — keeping last-good calendar (asOf ${lastGood.asOf}, ${Math.round(bytes / 1024)} KB), marked degraded. Snapshot publish NOT blocked.`);
    return kept;
  }
  const bytes = writeJsonBoth('macro-calendar.json', doc);
  console.log(`macro-calendar.json: ${doc.totalEvents} events (${doc.usEvents} US, ${doc.highImpactCount} high-impact) across ${doc.datesFetched} weekdays (${Math.round(bytes / 1024)} KB)`);
  return doc;
}

const MONTH_MAP = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

function parseUsDate(raw) {
  const m = String(raw || '').trim().match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (!m) return null;
  const mo = MONTH_MAP[m[1].toLowerCase()];
  if (!mo) return null;
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
}

async function fetchMarketHolidays() {
  const url = 'https://www.nasdaq.com/market-activity/stock-market-holiday-schedule';
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Nasdaq holidays HTTP ${r.status}`);
  const html = await r.text();

  const items = [];
  const seen = new Set();
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...m[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)]
      .map((c) => decodeHtml(c[1]));
    if (cells.length < 3) continue;
    const [holiday, dateRaw, status] = cells;
    const date = parseUsDate(dateRaw);
    if (!date) continue;
    const key = `${date}|${holiday}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const earlyClose = /early|1:00|2:00/i.test(holiday + ' ' + status);
    items.push({
      date,
      holiday,
      status,
      earlyClose,
      closed: !earlyClose,
    });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const doc = {
    source: 'Nasdaq Stock Market Holiday Schedule',
    sourceUrl: url,
    asOf: new Date().toISOString(),
    count: items.length,
    items,
  };
  const bytes = writeJsonBoth('market-holidays.json', doc);
  console.log(`market-holidays.json: ${items.length} holidays/early-closes parsed (${Math.round(bytes / 1024)} KB)`);
  return doc;
}

function xmlNum(block, tag) {
  const m = block.match(new RegExp(`<d:${tag}[^>]*>([^<]+)</d:${tag}>`, 'i'));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

async function fetchTreasuryYields() {
  const year = new Date().getUTCFullYear();
  const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${year}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Treasury XML HTTP ${r.status}`);
  const xml = await r.text();

  const series = [];
  for (const m of xml.matchAll(/<m:properties>([\s\S]*?)<\/m:properties>/g)) {
    const b = m[1];
    const dm = b.match(/<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/i);
    if (!dm) continue;
    const y3m = xmlNum(b, 'BC_3MONTH');
    const y2 = xmlNum(b, 'BC_2YEAR');
    const y5 = xmlNum(b, 'BC_5YEAR');
    const y10 = xmlNum(b, 'BC_10YEAR');
    const y30 = xmlNum(b, 'BC_30YEAR');
    series.push({
      date: dm[1],
      y3m,
      y2,
      y5,
      y10,
      y30,
      spread10y2y: (y10 != null && y2 != null) ? +(y10 - y2).toFixed(2) : null,
      spread10y3m: (y10 != null && y3m != null) ? +(y10 - y3m).toFixed(2) : null,
    });
  }
  series.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const latest = series[series.length - 1] || null;
  const prev1m = series.length > 22 ? series[series.length - 22] : series[0] || null;
  const prev3m = series.length > 64 ? series[series.length - 64] : series[0] || null;

  const doc = {
    source: 'U.S. Treasury Daily Yield Curve',
    sourceUrl: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates',
    asOf: latest ? `${latest.date}T21:00:00.000Z` : new Date().toISOString(),
    fetchedAt: new Date().toISOString(),
    latest,
    delta1m: latest && prev1m ? {
      y10: latest.y10 != null && prev1m.y10 != null ? +(latest.y10 - prev1m.y10).toFixed(2) : null,
      y2: latest.y2 != null && prev1m.y2 != null ? +(latest.y2 - prev1m.y2).toFixed(2) : null,
      spread10y2y: latest.spread10y2y != null && prev1m.spread10y2y != null ? +(latest.spread10y2y - prev1m.spread10y2y).toFixed(2) : null,
    } : null,
    delta3m: latest && prev3m ? {
      y10: latest.y10 != null && prev3m.y10 != null ? +(latest.y10 - prev3m.y10).toFixed(2) : null,
      y2: latest.y2 != null && prev3m.y2 != null ? +(latest.y2 - prev3m.y2).toFixed(2) : null,
      spread10y2y: latest.spread10y2y != null && prev3m.spread10y2y != null ? +(latest.spread10y2y - prev3m.spread10y2y).toFixed(2) : null,
    } : null,
    // Keep trailing 90 sessions for compact sparklines
    history: series.slice(-90),
  };
  const bytes = writeJsonBoth('treasury-yields.json', doc);
  console.log(`treasury-yields.json: ${series.length} sessions, latest=${latest?.date} (10Y=${latest?.y10}%, 2Y=${latest?.y2}%, 10Y-2Y=${latest?.spread10y2y}pp) (${Math.round(bytes / 1024)} KB)`);
  return doc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await Promise.all([
    fetchMacroCalendar(),
    fetchMarketHolidays(),
    fetchTreasuryYields(),
  ]);
}
