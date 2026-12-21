// refresh-cot-and-macro.mjs — Fetches real, keyless CFTC COT positioning + official U.S. macro series.
// Writes compact JSONs (well under 100 KB total) to:
//   - data/cot.json            (10 focused instruments, 3Y percentile + 52w sparkline history)
//   - data/macro-series.json   (CPI, Core CPI, Payrolls, Unemployment, Fed Funds EFFR; optional Core PCE & GDP if FRED_API_KEY set)
// Usage: node scripts/refresh-cot-and-macro.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COT_CADENCE_LABEL,
  COT_INSTRUMENTS,
  parseTffSocrataRow,
  parseDisaggSocrataRow,
  parseTffTextLine,
  parseLegacyTextLine,
  buildCotInstrumentSummary,
} from '../worker/lib/cot-engine.mjs';
import {
  parseBlsSeries,
  computeYoyPctSeries,
  computeMomDeltaSeries,
  parseNyFedEffr,
  parseFredObservations,
  makeSeriesCard,
  makePendingSeriesCard,
} from '../worker/lib/macro-series-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const UA = 'Mozilla/5.0 (compatible; 7DigitsCharts/1.0; +https://github.com/moosh32/7digits-charts)';

async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      ...opts,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function fetchText(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

// ── 1. CFTC Commitments of Traders (10 focused instruments, 3Y history) ──
async function fetchCot() {
  const tffInsts = COT_INSTRUMENTS.filter((i) => i.report === 'tff');
  const disaggInsts = COT_INSTRUMENTS.filter((i) => i.report === 'disagg');
  const rowsByCode = new Map(COT_INSTRUMENTS.map((i) => [i.code, []]));
  const sourcesUsed = new Set();

  // Pull 160 weekly rows (~3Y) per instrument via official CFTC Socrata Open Data API.
  const pullSocrata = async (datasetId, insts, parser, tag) => {
    const codeList = insts.map((i) => `'${i.code}'`).join(',');
    const sel = datasetId === 'gpe5-46if'
      ? 'report_date_as_yyyy_mm_dd,cftc_contract_market_code,market_and_exchange_names,open_interest_all,lev_money_positions_long,lev_money_positions_short,change_in_lev_money_long,change_in_lev_money_short'
      : 'report_date_as_yyyy_mm_dd,cftc_contract_market_code,market_and_exchange_names,open_interest_all,m_money_positions_long_all,m_money_positions_short_all,change_in_m_money_long_all,change_in_m_money_short_all';
    // Limit = 165 * number of contracts so every contract gets >= 3 years of weekly rows.
    const cutoffYear = new Date().getUTCFullYear() - 3;
    const cutoffDate = `${cutoffYear}-01-01T00:00:00.000`;
    const url = `https://publicreporting.cftc.gov/resource/${datasetId}.json`
      + `?$select=${encodeURIComponent(sel)}`
      + `&$where=${encodeURIComponent(`cftc_contract_market_code in(${codeList}) AND report_date_as_yyyy_mm_dd >= '${cutoffDate}'`)}`
      + `&$order=${encodeURIComponent('report_date_as_yyyy_mm_dd DESC')}`
      + `&$limit=${insts.length * 180}`;
    const data = await fetchJson(url, {}, 20000);
    if (!Array.isArray(data) || !data.length) throw new Error(`Empty Socrata ${tag}`);
    for (const raw of data) {
      const p = parser(raw);
      if (p && rowsByCode.has(p.code)) rowsByCode.get(p.code).push(p);
    }
    sourcesUsed.add(tag);
  };

  try {
    await pullSocrata('gpe5-46if', tffInsts, parseTffSocrataRow, 'CFTC TFF Futures Only (Socrata)');
  } catch (e) {
    console.warn(`WARN Socrata TFF failed (${e.message}) — falling back to FinFutWk.txt`);
    const txt = await fetchText('https://www.cftc.gov/dea/newcot/FinFutWk.txt');
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const p = parseTffTextLine(line);
      if (p && rowsByCode.has(p.code)) rowsByCode.get(p.code).push(p);
    }
    sourcesUsed.add('CFTC FinFutWk.txt (latest week)');
  }

  try {
    await pullSocrata('72hh-3qpy', disaggInsts, parseDisaggSocrataRow, 'CFTC Disaggregated Futures Only (Socrata)');
  } catch (e) {
    console.warn(`WARN Socrata Disagg failed (${e.message}) — falling back to deafut.txt`);
    const txt = await fetchText('https://www.cftc.gov/dea/newcot/deafut.txt');
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const p = parseLegacyTextLine(line);
      if (p && rowsByCode.has(p.code)) rowsByCode.get(p.code).push(p);
    }
    sourcesUsed.add('CFTC deafut.txt Legacy Non-Comm (latest week)');
  }

  const instruments = COT_INSTRUMENTS.map((meta) => buildCotInstrumentSummary(meta, rowsByCode.get(meta.code)));
  const availableCount = instruments.filter((i) => i.available).length;
  const dates = instruments.map((i) => i.reportDate).filter(Boolean).sort();
  const latestReportDate = dates.length ? dates[dates.length - 1] : null;
  if (!availableCount) throw new Error('COT refresh produced 0 instruments');

  return {
    available: true,
    source: [...sourcesUsed].join(' + '),
    cadence: COT_CADENCE_LABEL,
    asOf: latestReportDate ? `${latestReportDate}T20:30:00.000Z` : new Date().toISOString(),
    latestReportDate,
    fetchedAt: new Date().toISOString(),
    totalInstruments: instruments.length,
    availableCount,
    crowdedCount: instruments.filter((i) => i.extreme).length,
    instruments,
  };
}

// ── 2. Macro Series Sparklines (BLS v1 + NY Fed EFFR + optional FRED API key) ──
async function fetchMacroSeries() {
  const curYear = new Date().getUTCFullYear();
  const startYear = String(curYear - 4); // 4Y window -> 36+ clean YoY monthly points
  const endYear = String(curYear);
  const series = [];
  const sources = [];

  // A. BLS Public API v1 (keyless): CPI, Core CPI, Nonfarm Payrolls, Unemployment Rate
  const blsRes = await fetchJson('https://api.bls.gov/publicAPI/v1/timeseries/data/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      seriesid: ['CUSR0000SA0', 'CUSR0000SA0L1E', 'CES0000000001', 'LNS14000000'],
      startyear: startYear,
      endyear: endYear,
    }),
  }, 20000);
  if (blsRes?.status !== 'REQUEST_SUCCEEDED') {
    throw new Error(`BLS API failed: ${blsRes?.status} ${JSON.stringify(blsRes?.message || [])}`);
  }
  const byId = new Map((blsRes.Results?.series || []).map((s) => [s.seriesID, parseBlsSeries(s)]));
  sources.push('BLS Public API v1');

  series.push(makeSeriesCard({
    id: 'cpi_yoy',
    label: 'CPI Inflation (YoY)',
    unit: '%',
    freq: 'monthly',
    source: 'BLS Public API v1',
    sourceSeries: 'CUSR0000SA0',
    points: computeYoyPctSeries(byId.get('CUSR0000SA0') || [], 36),
    deltaUnit: 'pp',
  }));

  series.push(makeSeriesCard({
    id: 'core_cpi_yoy',
    label: 'Core CPI (YoY)',
    unit: '%',
    freq: 'monthly',
    source: 'BLS Public API v1',
    sourceSeries: 'CUSR0000SA0L1E',
    points: computeYoyPctSeries(byId.get('CUSR0000SA0L1E') || [], 36),
    deltaUnit: 'pp',
  }));

  series.push(makeSeriesCard({
    id: 'payrolls',
    label: 'Nonfarm Payrolls',
    unit: 'K',
    freq: 'monthly',
    source: 'BLS Public API v1',
    sourceSeries: 'CES0000000001',
    points: computeMomDeltaSeries(byId.get('CES0000000001') || [], 36),
    subLabel: 'Monthly change (SA)',
    deltaUnit: 'K',
  }));

  series.push(makeSeriesCard({
    id: 'unemployment',
    label: 'Unemployment Rate',
    unit: '%',
    freq: 'monthly',
    source: 'BLS Public API v1',
    sourceSeries: 'LNS14000000',
    points: (byId.get('LNS14000000') || []).slice(-36),
    subLabel: 'U-3 headline rate (SA)',
    deltaUnit: 'pp',
  }));

  // B. NY Fed Markets API (keyless): EFFR + target range
  try {
    const effrJson = await fetchJson('https://markets.newyorkfed.org/api/rates/unsecured/effr/last/750.json', {}, 15000);
    const effrCard = parseNyFedEffr(effrJson, 36);
    if (effrCard) {
      series.push(effrCard);
      sources.push('NY Fed Markets API');
    }
  } catch (e) {
    console.warn(`WARN NY Fed EFFR failed: ${e.message}`);
    series.push(makePendingSeriesCard({
      id: 'fed_funds',
      label: 'Fed Funds (EFFR)',
      unit: '%',
      freq: 'daily',
      source: 'NY Fed Markets API',
      sourceSeries: 'EFFR',
      status: 'unavailable',
      reason: `NY Fed fetch failed: ${e.message}`,
    }));
  }

  // C. Optional FRED API (Core PCE & Real GDP) — ships dark if FRED_API_KEY is unset.
  const fredKey = (process.env.FRED_API_KEY || '').trim();
  const fredPendingReason = 'Requires free FRED_API_KEY (FRED CSV blocked keyless; BEA anonymous API inactive).';

  if (fredKey) {
    try {
      const pceUrl = `https://api.stlouisfed.org/fred/series/observations?series_id=PCEPILFE&api_key=${encodeURIComponent(fredKey)}&file_type=json&sort_order=desc&limit=54`;
      const pceJson = await fetchJson(pceUrl, {}, 15000);
      const pceYoy = computeYoyPctSeries(parseFredObservations(pceJson), 36);
      series.push(makeSeriesCard({
        id: 'core_pce_yoy',
        label: 'Core PCE (YoY)',
        unit: '%',
        freq: 'monthly',
        source: 'FRED / BEA',
        sourceSeries: 'PCEPILFE',
        points: pceYoy,
        deltaUnit: 'pp',
      }));
      sources.push('FRED API');
    } catch (e) {
      series.push(makePendingSeriesCard({
        id: 'core_pce_yoy',
        label: 'Core PCE (YoY)',
        unit: '%',
        freq: 'monthly',
        source: 'FRED / BEA',
        sourceSeries: 'PCEPILFE',
        status: 'unavailable',
        reason: `FRED fetch failed: ${e.message}`,
      }));
    }

    try {
      const gdpUrl = `https://api.stlouisfed.org/fred/series/observations?series_id=A191RL1Q225SBEA&api_key=${encodeURIComponent(fredKey)}&file_type=json&sort_order=desc&limit=24`;
      const gdpJson = await fetchJson(gdpUrl, {}, 15000);
      const gdpPts = parseFredObservations(gdpJson).slice(-16);
      series.push(makeSeriesCard({
        id: 'gdp_qoq',
        label: 'Real GDP (QoQ SAAR)',
        unit: '%',
        freq: 'quarterly',
        source: 'FRED / BEA',
        sourceSeries: 'A191RL1Q225SBEA',
        points: gdpPts,
        subLabel: 'Annualized quarterly rate',
        deltaUnit: 'pp',
      }));
    } catch (e) {
      series.push(makePendingSeriesCard({
        id: 'gdp_qoq',
        label: 'Real GDP (QoQ SAAR)',
        unit: '%',
        freq: 'quarterly',
        source: 'FRED / BEA',
        sourceSeries: 'A191RL1Q225SBEA',
        status: 'unavailable',
        reason: `FRED fetch failed: ${e.message}`,
      }));
    }
  } else {
    series.push(makePendingSeriesCard({
      id: 'core_pce_yoy',
      label: 'Core PCE (YoY)',
      unit: '%',
      freq: 'monthly',
      source: 'FRED / BEA',
      sourceSeries: 'PCEPILFE',
      status: 'pending_key',
      reason: fredPendingReason,
    }));
    series.push(makePendingSeriesCard({
      id: 'gdp_qoq',
      label: 'Real GDP (QoQ SAAR)',
      unit: '%',
      freq: 'quarterly',
      source: 'FRED / BEA',
      sourceSeries: 'A191RL1Q225SBEA',
      status: 'pending_key',
      reason: fredPendingReason,
    }));
  }

  const dates = series.map((s) => s.latestDate).filter(Boolean).sort();
  return {
    available: true,
    source: sources.join(' + '),
    asOf: dates.length ? `${dates[dates.length - 1]}T14:30:00.000Z` : new Date().toISOString(),
    fetchedAt: new Date().toISOString(),
    fredKeyConfigured: Boolean(fredKey),
    liveCount: series.filter((s) => s.available).length,
    pendingCount: series.filter((s) => !s.available).length,
    series,
  };
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const [cot, macroSeries] = await Promise.all([fetchCot(), fetchMacroSeries()]);

  const cotPath = path.join(DATA_DIR, 'cot.json');
  const macroPath = path.join(DATA_DIR, 'macro-series.json');
  fs.writeFileSync(cotPath, JSON.stringify(cot));
  fs.writeFileSync(macroPath, JSON.stringify(macroSeries));

  const cotBytes = fs.statSync(cotPath).size;
  const macroBytes = fs.statSync(macroPath).size;
  console.log(`OK cot.json: ${cot.availableCount}/${cot.totalInstruments} instruments, latest=${cot.latestReportDate}, crowded=${cot.crowdedCount}, size=${(cotBytes / 1024).toFixed(1)} KB`);
  for (const i of cot.instruments) {
    console.log(`   ${i.key.padEnd(3)} ${i.name.padEnd(18)} net=${String(i.net).padStart(8)} chg=${String(i.weeklyChange).padStart(7)} pct3y=${String(i.percentile3y ?? '—').padStart(3)} wks=${i.weeksInHistory} "${i.summary}"`);
  }
  console.log(`OK macro-series.json: ${macroSeries.liveCount} live, ${macroSeries.pendingCount} pending, fredKey=${macroSeries.fredKeyConfigured}, size=${(macroBytes / 1024).toFixed(1)} KB`);
  for (const s of macroSeries.series) {
    console.log(`   ${s.id.padEnd(13)} ${s.available ? `${s.latestValue}${s.unit} (${s.periodLabel}, ${s.history.length}pts)` : `PENDING (${s.status})`}`);
  }
}

main().catch((e) => {
  console.error('FATAL refresh-cot-and-macro:', e.message);
  process.exit(1);
});
