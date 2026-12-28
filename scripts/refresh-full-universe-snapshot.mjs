// refresh-full-universe-snapshot.mjs — Upgrade committed EOD snapshot to v6 FULL universe:
//   - Removes ALL price >= $2 and market cap >= $30M hard cuts
//   - Enriches ALL 4,661 existing stocks + fetches ALL remaining missing listed common stocks (target: 5,794)
//   - Enriches ALL missing ETFs that Yahoo can serve
//   - Attaches real Nasdaq Screener sector / industry / marketCap metadata
//   - Records explicit per-symbol exclusions (reason: no_bars | insufficient_history | fetch_error)
//   - Saves old-vs-new comparison JSON (counts by type, exclusions, 56 prebuilt scanners side by side)
// Usage: node scripts/refresh-full-universe-snapshot.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeFeatures } from '../worker/lib/features.mjs';
import { SNAP_VERSION, CANONICAL_UNIVERSE_ID, summarizeExclusions } from '../worker/lib/scan-engine.mjs';
import { setSnapshotProvider } from '../server/scans/snapshot-provider.mjs';
import { listScanners, runScanner } from '../server/scans/definitions.mjs';
import { dropIncompleteSessionBars } from '../worker/lib/session-guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const WORKER_DATA_DIR = path.join(ROOT, 'worker-assets', 'data');
const UA = 'Mozilla/5.0';

const oldSnap = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'scan-snapshot.json'), 'utf8'));
const uni = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'universe.json'), 'utf8'));
const sectorMeta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sector-metadata.json'), 'utf8'));

// 1. Capture OLD baseline counts for all 56 prebuilt scanners BEFORE modifying snapshot
setSnapshotProvider(() => oldSnap);
const oldCounts = {};
for (const s of listScanners().scanners) oldCounts[s.id] = runScanner(s.id).count;

const oldStockCount = Object.keys(oldSnap.feats || {}).length;
const oldEtfCount = Object.keys(oldSnap.etfFeats || {}).length;
const listedStocks = uni.filter((u) => (u.t || 'stock') === 'stock');
const listedEtfs = uni.filter((u) => u.t === 'etf');
console.log(`OLD snapshot (${oldSnap.asOf}): ${oldStockCount} stocks, ${oldEtfCount} ETFs`);
console.log(`Target Nasdaq Trader universe: ${listedStocks.length} listed stocks, ${listedEtfs.length} listed ETFs`);

// 2. Fetch Yahoo daily bars with query1/query2 failover (fast, reliable, no PoW gates)
async function fetchYahooDaily(symbol) {
  const ys = symbol.startsWith('^') || symbol.includes('=') ? symbol : symbol.replace(/\./g, '-');
  let lastReason = 'no_bars';
  for (let i = 0; i < 2; i++) {
    const host = (symbol.charCodeAt(0) + i) % 2 ? 'query1' : 'query2';
    try {
      const r = await fetch(
        `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ys)}?range=6y&interval=1d&includePrePost=false`,
        { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) },
      );
      if (!r.ok) {
        if (r.status === 429) { lastReason = 'fetch_error:yahoo_429'; await new Promise((res) => setTimeout(res, 1200)); continue; }
        return { bars: [], reason: r.status === 404 ? 'no_bars' : `fetch_error:yahoo_${r.status}` };
      }
      const res = (await r.json())?.chart?.result?.[0];
      const ts = res?.timestamp || [];
      const q = res?.indicators?.quote?.[0] || {};
      const bars = [];
      for (let k = 0; k < ts.length; k++) {
        const o = q.open?.[k], h = q.high?.[k], l = q.low?.[k], c = q.close?.[k], v = q.volume?.[k] || 0;
        if (![o, h, l, c].every(Number.isFinite)) continue;
        if (c < 0.0001 && v < 100) continue;
        bars.push({ time: ts[k] * 1000, open: o, high: h, low: l, close: c, volume: v });
      }
      const etf = res?.meta?.instrumentType === 'ETF';
      // Mid-session refresh (delayed cron): today's partial bar must not enter
      // the EOD snapshot — it collapses dollarVolume universe-wide.
      const settled = dropIncompleteSessionBars(bars);
      return { bars: settled, etf, reason: settled.length ? null : 'no_bars' };
    } catch (e) {
      lastReason = `fetch_error:${e.name || 'network'}`;
    }
  }
  return { bars: [], reason: lastReason };
}

async function pool(items, conc, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: conc }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

// 3. Build SPY date-aligned map for RS alignment & persist SPY/QQQ/IWM trailing 120 bars for Market Environment
console.log('Fetching SPY, QQQ, IWM daily bars (6Y range)...');
const [spyRes, qqqRes, iwmRes] = await Promise.all([
  fetchYahooDaily('SPY'),
  fetchYahooDaily('QQQ'),
  fetchYahooDaily('IWM'),
]);
const spyBars = spyRes.bars;
if (!spyBars.length) throw new Error('SPY bars failed');
const spyMap = new Map();
for (const b of spyBars) spyMap.set(new Date(b.time).toISOString().slice(0, 10), b.close);
const spyPerf63 = spyBars.length > 64 ? ((spyBars[spyBars.length - 1].close / spyBars[spyBars.length - 64].close) - 1) * 100 : null;
const sessionAsOf = new Date(spyBars[spyBars.length - 1].time).toISOString();
console.log(`SPY bars: ${spyBars.length}, latest bar: ${sessionAsOf}, spyPerf63: ${spyPerf63?.toFixed(2)}%`);

const indexBarsDoc = {
  source: 'Yahoo Finance EOD Chart API',
  asOf: sessionAsOf,
  builtAt: new Date().toISOString(),
  symbols: {
    SPY: spyBars.slice(-120),
    QQQ: qqqRes.bars.slice(-120),
    IWM: iwmRes.bars.slice(-120),
  },
};
const idxTxt = JSON.stringify(indexBarsDoc);
fs.writeFileSync(path.join(DATA_DIR, 'index-bars.json'), idxTxt);
fs.writeFileSync(path.join(WORKER_DATA_DIR, 'index-bars.json'), idxTxt);
console.log(`Saved index-bars.json (${Math.round(idxTxt.length / 1024)} KB: SPY=${indexBarsDoc.symbols.SPY.length}, QQQ=${indexBarsDoc.symbols.QQQ.length}, IWM=${indexBarsDoc.symbols.IWM.length})`);

// 4. Refresh FULL listed common-stock universe (NO price/mcap cuts!) for single-snapshot asOf consistency
const metaBySym = sectorMeta.bySymbol || {};
const feats = {};
const exclusions = {};
let done = 0;
let freshCount = 0;

console.log(`Refreshing FULL listed common-stock universe (${listedStocks.length} symbols, 6Y range, NO price/mcap cuts)...`);
const tStart = Date.now();
async function ingestStock(u) {
  const res = await fetchYahooDaily(u.s);
  if (!res.bars.length) {
    exclusions[u.s] = { reason: res.reason || 'no_bars', type: 'stock' };
    return;
  }
  if (res.bars.length < 2) {
    exclusions[u.s] = { reason: 'insufficient_history', type: 'stock', bars: res.bars.length };
    return;
  }
  const m = metaBySym[u.s] || {};
  const mcap = m.mcap || oldSnap.feats?.[u.s]?.mcap || 0;
  const f = computeFeatures(u.s, u.n || oldSnap.feats?.[u.s]?.name || u.s, res.bars, {
    mcap,
    etf: res.etf,
    spy: spyMap,
    sector: m.sector || null,
    industry: m.industry || null,
    minBars: 2,
  });
  if (!f) {
    exclusions[u.s] = { reason: 'insufficient_history', type: 'stock', bars: res.bars.length };
    return;
  }
  feats[u.s] = f;
  delete exclusions[u.s];
  freshCount++;
}
await pool(listedStocks, 28, async (u) => {
  await ingestStock(u);
  done++;
  if (done % 1000 === 0 || done === listedStocks.length) {
    console.log(`  stocks ${done}/${listedStocks.length} (${Math.round((Date.now() - tStart) / 1000)}s)...`);
  }
});
// Retry transient fetch errors once at low concurrency — a single timeout on
// a mega-cap (NVDA) otherwise drops it from the universe and fails parity gates.
const retryStocks = listedStocks.filter((u) => String(exclusions[u.s]?.reason || '').startsWith('fetch_error'));
if (retryStocks.length) {
  console.log(`Retrying ${retryStocks.length} fetch_error stocks at low concurrency...`);
  await pool(retryStocks, 8, ingestStock);
  const stillOut = retryStocks.filter((u) => !feats[u.s]).length;
  console.log(`Retry recovered ${retryStocks.length - stillOut}/${retryStocks.length} stocks`);
}

const listedStockSet = new Set(listedStocks.map((u) => u.s));
const extraOldStocks = Object.keys(oldSnap.feats || {}).filter((s) => !listedStockSet.has(s));
console.log(`Old snapshot symbols outside listedStocks (e.g. preferred/unit/ADR/delisted): ${extraOldStocks.length}`);

// 5. ETFs: keep all existing ETFs + fetch ALL missing listed ETFs (NO price cut!)
//    Also ensure SPY, QQQ, IWM carry fresh 6Y features (including ema21, perf1260).
const etfFeats = {};
for (const [sym, f] of Object.entries(oldSnap.etfFeats || {})) {
  etfFeats[sym] = { ...f };
}
for (const [sym, r] of [['SPY', spyRes], ['QQQ', qqqRes], ['IWM', iwmRes]]) {
  if (r.bars.length >= 2) {
    etfFeats[sym] = computeFeatures(sym, oldSnap.etfFeats?.[sym]?.name || sym, r.bars, { etf: true, minBars: 2 });
  }
}
const missingEtfs = listedEtfs.filter((u) => !etfFeats[u.s] && !feats[u.s]);
console.log(`Fetching ${missingEtfs.length} missing listed ETFs (keeping ${Object.keys(etfFeats).length} existing ETFs)...`);
let edone = 0;
let eFresh = 0;
await pool(missingEtfs, 24, async (u) => {
  const res = await fetchYahooDaily(u.s);
  edone++;
  if (!res.bars.length) {
    exclusions[u.s] = { reason: res.reason || 'no_bars', type: 'etf' };
    return;
  }
  if (res.bars.length < 2) {
    exclusions[u.s] = { reason: 'insufficient_history', type: 'etf', bars: res.bars.length };
    return;
  }
  const f = computeFeatures(u.s, u.n, res.bars, { etf: true, minBars: 2 });
  if (!f) {
    exclusions[u.s] = { reason: 'insufficient_history', type: 'etf', bars: res.bars.length };
    return;
  }
  etfFeats[u.s] = f;
  eFresh++;
});
console.log(`ETFs done: ${eFresh} newly added, ${Object.keys(etfFeats).length} total ETFs`);

let fetchErrors = 0;
for (const e of Object.values(exclusions)) {
  if (String(e.reason).startsWith('fetch_error')) fetchErrors++;
}
const isPartial = fetchErrors > Math.max(20, listedStocks.length * 0.02);
const exclSummary = summarizeExclusions(exclusions);

const newSnap = {
  v: SNAP_VERSION,
  universeId: CANONICAL_UNIVERSE_ID,
  refreshStatus: isPartial ? 'partial' : 'full',
  partialInfo: isPartial ? {
    attempted: listedStocks.length,
    totalListedStocks: listedStocks.length,
    freshSucceeded: freshCount,
    keptPrev: 0,
    fetchErrors,
    note: 'Partial refresh — >2% transient fetch errors detected.',
  } : null,
  asOf: sessionAsOf,
  builtAt: new Date().toISOString(),
  historyRange: '6y',
  metadataSource: sectorMeta.source,
  metadataAsOf: sectorMeta.asOf,
  spyPerf63,
  exclusions,
  exclusionsSummary: exclSummary,
  feats,
  etfFeats,
};

// 6. Measure sector/industry & 5Y history coverage on new snapshot
const newStockKeys = Object.keys(feats);
const withSec = newStockKeys.filter((s) => feats[s].sector && feats[s].industry).length;
const with5y = newStockKeys.filter((s) => feats[s].perf1260 != null).length;
const withEma21 = newStockKeys.filter((s) => feats[s].ema21 != null).length;
const sub2 = newStockKeys.filter((s) => feats[s].price < 2).length;
const sub30m = newStockKeys.filter((s) => (feats[s].mcap || 0) > 0 && feats[s].mcap < 30_000_000).length;
const noMcap = newStockKeys.filter((s) => !feats[s].mcap).length;
const short60 = newStockKeys.filter((s) => (feats[s].bars || 0) < 60).length;

// 7. Compute NEW counts for all 56 prebuilt scanners side by side
setSnapshotProvider(() => newSnap);
const comparison = [];
for (const s of listScanners().scanners) {
  const newC = runScanner(s.id).count;
  comparison.push({ id: s.id, name: s.name, old: oldCounts[s.id], new: newC, delta: newC - oldCounts[s.id] });
}

// 8. Save snapshot (compact JSON to keep well below Cloudflare 25 MiB asset limit)
const txt = JSON.stringify(newSnap);
const mb = (txt.length / (1024 * 1024)).toFixed(2);
console.log(`Writing scan-snapshot.json (${mb} MB)...`);
fs.writeFileSync(path.join(DATA_DIR, 'scan-snapshot.json'), txt);
fs.writeFileSync(path.join(WORKER_DATA_DIR, 'scan-snapshot.json'), txt);

const report = {
  oldAsOf: oldSnap.asOf,
  newAsOf: newSnap.asOf,
  builtAt: newSnap.builtAt,
  historyRange: '6y',
  universeId: newSnap.universeId,
  refreshStatus: newSnap.refreshStatus,
  sizeMB: Number(mb),
  listedStocks: listedStocks.length,
  listedEtfs: listedEtfs.length,
  oldStocks: oldStockCount,
  newStocks: newStockKeys.length,
  oldEtfs: oldEtfCount,
  newEtfs: Object.keys(etfFeats).length,
  withPerf1260: with5y,
  withEma21,
  lead5yCount: comparison.find((x) => x.id === 'lead5y')?.new ?? 0,
  sectorIndustryCovered: withSec,
  sectorIndustryPct: Number(((withSec / newStockKeys.length) * 100).toFixed(1)),
  unlockedByRemovingHardCuts: {
    priceBelow2: sub2,
    marketCapBelow30M: sub30m,
    noMarketCap: noMcap,
    recentIpoUnder60Bars: short60,
  },
  extraOldStocksNotCommonListed: extraOldStocks.length,
  exclusionsSummary: exclSummary,
  scannerComparison: comparison,
};
fs.writeFileSync(path.join(DATA_DIR, 'ticket6-snapshot-report.json'), JSON.stringify(report, null, 2));
console.log('\n=== FULL UNIVERSE 6Y REPORT ===');
console.log(JSON.stringify({ ...report, scannerComparison: `${comparison.length} scanners saved to data/ticket6-snapshot-report.json` }, null, 2));
