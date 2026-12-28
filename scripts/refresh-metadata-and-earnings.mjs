// refresh-metadata-and-earnings.mjs — Fetch real, free official metadata:
//   1. Sector / Industry / Market Cap / Country / IPO Year from Nasdaq Screener API (bulk, 1 request)
//   2. Upcoming 21-day Earnings Calendar from Nasdaq Earnings Calendar API
// Writes to data/ and mirrors to worker-assets/data/. Zero invented data.
// Usage: node scripts/refresh-metadata-and-earnings.mjs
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

function parseMoney(s) {
  if (s == null) return 0;
  const n = parseFloat(String(s).replace(/[$,]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

// Nasdaq API intermittently times out (killed the 2026-12-23 refresh).
// Retry with backoff before giving up; caller keeps last-good on failure.
async function fetchWithRetry(url, { tries = 3, timeoutMs = 30000 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) return r;
      lastErr = new Error(`HTTP ${r.status}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { lastErr = e; }
    if (i < tries - 1) await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  throw lastErr;
}

async function fetchSectorMetadata() {
  const url = 'https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true';
  const r = await fetchWithRetry(url);
  const j = await r.json();
  const rows = j?.data?.rows || [];
  const bySymbol = {};
  let withSector = 0;
  let withIndustry = 0;
  for (const row of rows) {
    const sym = String(row.symbol || '').trim().toUpperCase();
    if (!sym || /[^A-Z0-9.\-^=]/.test(sym)) continue;
    const sector = String(row.sector || '').trim() || null;
    const industry = String(row.industry || '').trim() || null;
    const country = String(row.country || '').trim() || null;
    const ipoYear = /^\d{4}$/.test(String(row.ipoyear || '').trim()) ? Number(row.ipoyear) : null;
    const mcap = parseMoney(row.marketCap);
    if (sector) withSector++;
    if (industry) withIndustry++;
    bySymbol[sym] = {
      ...(sector ? { sector } : {}),
      ...(industry ? { industry } : {}),
      ...(mcap > 0 ? { mcap } : {}),
      ...(country ? { country } : {}),
      ...(ipoYear ? { ipoYear } : {}),
    };
  }
  const asOf = new Date().toISOString();
  const doc = {
    source: 'Nasdaq Screener API',
    asOf,
    totalRows: rows.length,
    withSector,
    withIndustry,
    bySymbol,
  };
  const bytes = writeJsonBoth('sector-metadata.json', doc);
  console.log(`sector-metadata.json: ${rows.length} rows, ${withSector} with sector, ${withIndustry} with industry (${Math.round(bytes / 1024)} KB)`);
  return doc;
}

function nextWeekdays(startDate, days = 21) {
  const out = [];
  const d = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
  for (let i = 0; i < days; i++) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function normTiming(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('pre-market') || s.includes('before')) return 'BMO';
  if (s.includes('after-hours') || s.includes('after')) return 'AMC';
  return 'TBD';
}

async function fetchEarningsCalendar() {
  const dates = nextWeekdays(new Date(), 28);
  const bySymbol = {};
  const byDate = {};
  let failedDates = 0;
  let totalEvents = 0;

  for (const dt of dates) {
    try {
      const r = await fetchWithRetry(`https://api.nasdaq.com/api/calendar/earnings?date=${dt}`, { tries: 2, timeoutMs: 15000 });
      const j = await r.json();
      const rows = j?.data?.rows || [];
      if (!rows.length) continue;
      byDate[dt] = [];
      for (const row of rows) {
        const sym = String(row.symbol || '').trim().toUpperCase();
        if (!sym) continue;
        const ev = {
          symbol: sym,
          name: String(row.name || '').trim() || sym,
          date: dt,
          time: normTiming(row.time),
          epsForecast: String(row.epsForecast || '').trim() || null,
          fiscalQuarterEnding: String(row.fiscalQuarterEnding || '').trim() || null,
          marketCap: parseMoney(row.marketCap) || null,
          noOfEsts: Number(row.noOfEsts) || null,
        };
        byDate[dt].push(ev);
        totalEvents++;
        // Keep earliest upcoming date per symbol
        if (!bySymbol[sym] || dt < bySymbol[sym].date) {
          bySymbol[sym] = {
            date: dt,
            time: ev.time,
            epsForecast: ev.epsForecast,
            fiscalQuarterEnding: ev.fiscalQuarterEnding,
            noOfEsts: ev.noOfEsts,
          };
        }
      }
    } catch {
      failedDates++;
    }
  }

  const doc = {
    source: 'Nasdaq Earnings Calendar',
    asOf: new Date().toISOString(),
    windowStart: dates[0],
    windowEnd: dates[dates.length - 1],
    datesFetched: dates.length - failedDates,
    failedDates,
    totalEvents,
    uniqueSymbols: Object.keys(bySymbol).length,
    bySymbol,
    byDate,
  };
  const bytes = writeJsonBoth('earnings.json', doc);
  console.log(`earnings.json: ${totalEvents} events (${doc.uniqueSymbols} symbols) across ${doc.datesFetched}/${dates.length} weekdays (${Math.round(bytes / 1024)} KB)`);
  return doc;
}

const meta = await fetchSectorMetadata();
const earn = await fetchEarningsCalendar();

// Verify coverage against listed common stocks in universe.json
const uni = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'universe.json'), 'utf8'));
const stocks = uni.filter((u) => (u.t || 'stock') === 'stock');
let stockMatched = 0, stockWithSector = 0;
for (const s of stocks) {
  const m = meta.bySymbol[s.s];
  if (m) {
    stockMatched++;
    if (m.sector && m.industry) stockWithSector++;
  }
}
console.log(`Coverage vs ${stocks.length} listed common stocks: matched=${stockMatched}, with sector+industry=${stockWithSector} (${((stockWithSector / stocks.length) * 100).toFixed(1)}%)`);
