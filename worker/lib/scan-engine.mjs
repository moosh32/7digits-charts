// Scan snapshot builder — Web-API only (global fetch, no node: imports),
// shared by the express server (server/scans/snapshot.mjs wraps it with fs
// save/load) and the Cloudflare worker (returns the snapshot object; the
// worker persists it to KV).
import { computeFeatures } from './features.mjs';
import LEVERAGED_ETFS from './leveraged-etfs.json' with { type: 'json' };

export { computeFeatures };

// Bump when computeFeatures gains/loses fields or the snapshot gains top-level
// fields — forces a rebuild on next start (express) / next asset publish (worker).
export const SNAP_VERSION = 5; // v5 adds dvol50 feature; v4 adds top-level spyPerf63 (for rs63vsSpy)

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const num = (s) => parseFloat(String(s).replace(/[$,]/g, ''));
const int = (s) => parseInt(String(s).replace(/,/g, ''), 10) || 0;

const fetchT = (url, opts = {}, ms = 15000) =>
    fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// Retry with backoff — api.nasdaq.com intermittently hangs (Dec 2026: 4 straight
// days of timeouts from GitHub runners killed the daily refresh).
async function fetchRetry(url, opts = {}, ms = 30000, tries = 3) {
    let err;
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetchT(url, opts, ms);
            if (r.ok || (r.status < 500 && r.status !== 429)) return r;
            err = new Error('HTTP ' + r.status);
        } catch (e) { err = e; }
        if (i < tries - 1) await sleep(2000 * 2 ** i);
    }
    throw err;
}

// Circuit breaker: if api.nasdaq.com keeps timing out, stop wasting 15s×2 per
// symbol and go straight to the Yahoo fallback for the rest of the build.
let nasdaqFails = 0, nasdaqDead = false;

// Yahoo chart API fallback for daily bars (4y). Symbol dots become dashes.
// Yahoo now requires cookie+crumb from datacenter IPs (GitHub runners get
// 429/empty without it). Fetch once, reuse for the whole build.
let yahooAuth = null, yahooAuthPromise = null, yahooLogged = false;
async function getYahooAuth() {
    if (yahooAuth) return yahooAuth;
    if (!yahooAuthPromise) yahooAuthPromise = (async () => {
        let cookie = '', crumb = '';
        try {
            const r = await fetchT('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' }, 15000);
            cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
        } catch { /* continue without */ }
        try {
            const r = await fetchT('https://query1.finance.yahoo.com/v1/test/getcrumb',
                { headers: { 'User-Agent': UA, 'Cookie': cookie } }, 15000);
            if (r.ok) crumb = (await r.text()).trim();
        } catch { /* continue without */ }
        yahooAuth = { cookie, crumb };
        return yahooAuth;
    })();
    return yahooAuthPromise;
}

async function yahooDaily(symbol, etfFirst = false) {
    const ys = symbol.replace(/\./g, '-');
    const { cookie, crumb } = await getYahooAuth();
    for (let i = 0; i < 3; i++) {
        try {
            const host = (symbol.charCodeAt(0) + i) % 2 ? 'query1' : 'query2';
            const r = await fetchT(
                `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ys)}?range=4y&interval=1d&includePrePost=false${crumb ? '&crumb=' + encodeURIComponent(crumb) : ''}`,
                { headers: { 'User-Agent': UA, 'Accept': 'application/json', ...(cookie ? { 'Cookie': cookie } : {}) } }, 20000);
            if (!r.ok) {
                if (!yahooLogged) { yahooLogged = true; console.log(`yahoo fallback first failure: ${symbol} HTTP ${r.status} crumb=${crumb ? 'yes' : 'no'}`); }
                if (r.status === 429 || r.status === 401) { await sleep(5000); continue; }
                return { bars: [], etf: etfFirst };
            }
            const res = (await r.json())?.chart?.result?.[0];
            const ts = res?.timestamp || [];
            const q = res?.indicators?.quote?.[0] || {};
            const bars = [];
            for (let k = 0; k < ts.length; k++) {
                const o = q.open?.[k], h = q.high?.[k], l = q.low?.[k], c = q.close?.[k], v = q.volume?.[k] || 0;
                if (![o, h, l, c].every(isFinite)) continue;
                if (c < 0.01 && v < 1000) continue;
                bars.push({ time: ts[k] * 1000, open: o, high: h, low: l, close: c, volume: v });
            }
            const etf = etfFirst || res?.meta?.instrumentType === 'ETF';
            return { bars, etf };
        } catch (e) {
            if (!yahooLogged) { yahooLogged = true; console.log(`yahoo fallback first failure: ${symbol} ${e.message}`); }
            await sleep(1000);
        }
    }
    return { bars: [], etf: etfFirst };
}

export async function nasdaqDaily(symbol, etfFirst = false) {
    if (!nasdaqDead) {
        const order = etfFirst ? ['etf', 'stocks'] : ['stocks', 'etf'];
        for (const ac of order) {
            try {
                const r = await fetchT(
                    `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${ac}&fromdate=2000-01-01&limit=9999`,
                    { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
                if (!r.ok) continue;
                const rows = (await r.json())?.data?.tradesTable?.rows || [];
            const bars = rows.map((row) => ({
                time: new Date(row.date + ' 00:00:00 +0000').getTime(),
                open: num(row.open), high: num(row.high), low: num(row.low),
                close: num(row.close), volume: int(row.volume),
            })).filter((b) => isFinite(b.time) && isFinite(b.open) && isFinite(b.high) && isFinite(b.low) && isFinite(b.close)
                // drop degenerate placeholder rows (sub-penny print on ~no volume — Nasdaq data glitches)
                && !(b.close < 0.01 && b.volume < 1000));
                if (bars.length) { nasdaqFails = 0; return { bars: bars.reverse(), etf: ac === 'etf' }; }
            } catch {
                if (++nasdaqFails >= 8) nasdaqDead = true;
            }
        }
    }
    return yahooDaily(symbol, etfFirst);
}

async function screenerPage(exchange, offset, limit = 1000) {
    const r = await fetchRetry(
        `https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=${limit}&offset=${offset}&exchange=${exchange}`,
        { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('screener ' + r.status);
    const j = await r.json();
    return { rows: j?.data?.table?.rows || [], total: j?.data?.totalrecords || 0 };
}

function parseMoney(s) {
    if (s == null) return 0;
    return parseFloat(String(s).replace(/[$,]/g, '')) || 0;
}

// Nasdaq Trader symbol directory fallback (pipe-delimited, no price/mcap —
// price filter is applied after bars are fetched, mcap carried from prev).
async function traderSymbols() {
    const files = [
        ['https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', 'NASDAQ'],
        ['https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt', null],
    ];
    const EXMAP = { N: 'NYSE', A: 'AMEX', P: 'NYSE', Z: 'NASDAQ', V: 'AMEX' };
    const out = [];
    for (const [url, fixedEx] of files) {
        const r = await fetchRetry(url, { headers: { 'User-Agent': UA } });
        if (!r.ok) throw new Error('nasdaqtrader ' + r.status);
        const lines = (await r.text()).split('\n');
        const head = lines[0].split('|').map((h) => h.trim());
        const ix = (name) => head.indexOf(name);
        for (const line of lines.slice(1)) {
            const c = line.split('|');
            if (c.length < head.length - 1) continue;
            const sym = (c[ix('NASDAQ Symbol')] || c[ix('Symbol')] || c[0] || '').trim();
            if (!sym || sym.startsWith('File Creation')) continue;
            if ((c[ix('Test Issue')] || '').trim() === 'Y') continue;
            const name = (c[ix('Security Name')] || '').trim();
            const etf = (c[ix('ETF')] || '').trim() === 'Y';
            const ex = fixedEx || EXMAP[(c[ix('Exchange')] || '').trim()] || '';
            if (!/^[A-Z0-9.\-]{1,10}$/.test(sym)) continue;
            out.push({ s: sym, n: name.replace(/ Common Stock.*$/, ''), price: 0, mcap: 0, e: ex, etf });
        }
    }
    const seen = new Set();
    return out.filter((x) => (seen.has(x.s) ? false : (seen.add(x.s), true)));
}

let universeCache = null;
export async function fetchUniverse(keepSymbols = null) {
    if (universeCache) return universeCache;
    try {
        universeCache = await fetchUniverseNasdaq();
    } catch (e) {
        nasdaqDead = true;
        const all = await traderSymbols();
        universeCache = all.filter((x) => !x.etf
            && !/\b(Warrant|Rights?|Units?|Preferred|Depositary)\b/i.test(x.n));
        // With a previous snapshot, refresh only its (already price/mcap
        // filtered) symbols — Yahoo fallback pace cannot carry the full
        // directory inside the workflow timeout. New listings wait for Nasdaq.
        if (keepSymbols?.size > 1000)
            universeCache = universeCache.filter((x) => keepSymbols.has(x.s));
        if (!universeCache.length) throw e;
    }
    return universeCache;
}

async function fetchUniverseNasdaq() {
    const out = [];
    const EX = { nasdaq: 'NASDAQ', nyse: 'NYSE', amex: 'AMEX' };
    for (const ex of ['nasdaq', 'nyse', 'amex']) {
        let offset = 0, total = Infinity;
        while (offset < total) {
            const { rows, total: t } = await screenerPage(ex, offset);
            total = t;
            for (const r of rows) {
                const price = parseMoney(r.lastsale);
                const mcap = parseMoney(r.marketCap);
                if (price >= 2 && mcap >= 30_000_000 && r.symbol && !/[^A-Z0-9.\-]/.test(r.symbol))
                    out.push({ s: r.symbol, n: String(r.name || '').replace(/ Common Stock.*$/, ''), price, mcap, e: EX[ex] });
            }
            offset += rows.length;
            if (!rows.length) break;
        }
    }
    const seen = new Set();
    return out.filter((x) => (seen.has(x.s) ? false : (seen.add(x.s), true)));
}

// ETFs: separate screener (no marketCap column); used only by the liquid-ETF scan.
export async function fetchEtfUniverse(keepSymbols = null) {
    try {
        return await fetchEtfUniverseNasdaq();
    } catch {
        const all = await traderSymbols();
        // Trader directory lists ~5.9k ETFs (mostly illiquid ETNs); when we
        // have a previous snapshot, refresh only those + leveraged list.
        let list = all.filter((x) => x.etf);
        if (keepSymbols?.size) list = list.filter((x) => keepSymbols.has(x.s));
        const out = list.map((x) => ({ s: x.s, n: x.n, price: 0 }));
        const have = new Set(out.map((x) => x.s));
        for (const x of LEVERAGED_ETFS) {
            if (!have.has(x.s) && /^[A-Z0-9.\-]{1,10}$/.test(x.s)) {
                out.push({ s: x.s, n: x.n, price: 10 });
                have.add(x.s);
            }
        }
        if (!out.length) throw new Error('etf universe empty');
        return out;
    }
}

async function fetchEtfUniverseNasdaq() {
    const out = [];
    let offset = 0, total = Infinity;
    while (offset < total) {
        const r = await fetchRetry(
            `https://api.nasdaq.com/api/screener/etf?tableonly=true&limit=1000&offset=${offset}`,
            { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
        if (!r.ok) throw new Error('etf screener ' + r.status);
        const j = await r.json();
        const rows = j?.data?.records?.data?.rows || [];
        total = j?.data?.records?.totalrecords || 0;
        for (const row of rows) {
            const price = parseMoney(row.lastSalePrice);
            if (price >= 2 && row.symbol && !/[^A-Z0-9.\-]/.test(row.symbol))
                out.push({ s: row.symbol, n: String(row.companyName || ''), price });
        }
        offset += rows.length;
        if (!rows.length) break;
    }
    // append curated leveraged ETFs absent from the screener
    const have = new Set(out.map((x) => x.s));
    for (const x of LEVERAGED_ETFS) {
        if (!have.has(x.s) && /^[A-Z0-9.\-]{1,10}$/.test(x.s)) {
            out.push({ s: x.s, n: x.n, price: 10 }); // placeholder; real bars price it
            have.add(x.s);
        }
    }
    const seen = new Set();
    return out.filter((x) => (seen.has(x.s) ? false : (seen.add(x.s), true)));
}

async function pool(items, conc, fn) {
    const out = [];
    let i = 0;
    const workers = Array.from({ length: conc }, async () => {
        while (i < items.length) {
            const idx = i++;
            try { out[idx] = await fn(items[idx]); } catch { out[idx] = null; }
        }
    });
    await Promise.all(workers);
    return out;
}

// Full snapshot build. Pure-ish: performs network fetches, returns the snapshot
// object — the caller decides where to persist it (fs on express, KV on worker).
// `prev` (previous snapshot, optional): symbols that fail this refresh keep
// their last-good features instead of vanishing.
// `log` (optional): line logger.
export async function buildSnapshot(prev = null, log = () => {}, opts = {}) {
    log('scan snapshot refresh: fetching universe…');
    const uniFull = await fetchUniverse(new Set(Object.keys(prev?.feats || {})));
    // opts.limit: smoke-test mode — only process the first N symbols, and the
    // caller should NOT persist the result (it's a partial snapshot).
    const uni = opts.limit ? uniFull.slice(0, opts.limit) : uniFull;
    if (opts.limit) log(`scan snapshot: LIMIT MODE — ${uni.length}/${uniFull.length} symbols (not for publishing)`);
    log('scan snapshot: fetching SPY bars for RS alignment…');
    let spyBars = (await nasdaqDaily('SPY')).bars;
    for (let i = 0; !spyBars.length && i < 5; i++) { await sleep(4000); spyBars = (await nasdaqDaily('SPY')).bars; }
    const spyMap = new Map();
    for (const b of spyBars) spyMap.set(new Date(b.time).toISOString().slice(0, 10), b.close);
    // SPY 63-trading-day performance — basis for the rs63vsSpy custom-scan field
    // (rs63vsSpy = stock perf63 − SPY perf63, in percentage points).
    let spyPerf63 = null;
    if (spyBars.length > 64) {
        const a = spyBars[spyBars.length - 1].close, b = spyBars[spyBars.length - 64].close;
        if (b > 0) spyPerf63 = (a / b - 1) * 100;
    }
    log(`scan snapshot: SPY bars ${spyBars.length}, spyPerf63 ${spyPerf63?.toFixed(2)}, fetching bars…`);
    // Fail fast when both Nasdaq and Yahoo are unreachable from this host —
    // caller (refresh script) falls back to Python/yfinance instead of
    // burning the whole workflow timeout on 4k doomed requests.
    if (!spyBars.length && nasdaqDead && !opts.limit)
        throw new Error('both Nasdaq and Yahoo unreachable from this host');
    const feats = {};
    let done = 0;
    const results = await pool(uni, 24, async (u) => {
        const { bars, etf } = await nasdaqDaily(u.s);
        if (++done % 500 === 0) log(`scan snapshot: ${done}/${uni.length}…`);
        if (!bars.length) return null;
        // fallback universe has no price/mcap: apply the $2 floor from bars,
        // carry mcap from the previous snapshot when available
        if (!u.price && bars[bars.length - 1].close < 2) return null;
        const mcap = u.mcap || prev?.feats?.[u.s]?.mcap || 0;
        return computeFeatures(u.s, u.n, bars, { mcap, etf, spy: spyMap });
    });
    let ok = 0;
    const prevFeats = prev?.feats || {};
    for (const f of results) if (f) { feats[f.s] = f; ok++; }
    // keep last-good features for symbols that failed this refresh
    for (const sym of Object.keys(prevFeats)) if (!feats[sym]) feats[sym] = prevFeats[sym];
    // ETFs (separate universe — only the liquid-ETF scan uses these).
    // If the ETF screener is blocked (403), keep previous ETF feats instead of
    // failing the whole refresh — stocks must not wait on ETFs.
    let etfFeats = {};
    let eok = 0;
    if (nasdaqDead && prev?.etfFeats && Object.keys(prev.etfFeats).length) {
        log('scan snapshot: Nasdaq down — keeping previous ETF feats, skipping ETF bar refresh');
    } else try {
        log('scan snapshot: fetching ETF universe…');
        const keepEtf = new Set(Object.keys(prev?.etfFeats || {}));
        const etfUniFull = (await fetchEtfUniverse(keepEtf)).filter((u) => !feats[u.s]);
        const etfUni = opts.limit ? etfUniFull.slice(0, Math.min(opts.limit, 10)) : etfUniFull;
        log(`scan snapshot: ${etfUni.length} ETFs, fetching bars…`);
        let edone = 0;
        const eresults = await pool(etfUni, 24, async (u) => {
            const { bars } = await nasdaqDaily(u.s, true);
            if (++edone % 500 === 0) log(`scan snapshot ETFs: ${edone}/${etfUni.length}…`);
            if (!bars.length) return null;
            if (!u.price && bars[bars.length - 1].close < 2) return null;
            return computeFeatures(u.s, u.n, bars, { etf: true });
        });
        for (const f of eresults) if (f) { etfFeats[f.s] = f; eok++; }
        log(`scan snapshot: ${eok} ETF feats fresh`);
    } catch (e) {
        log('scan snapshot: ETF universe failed, keeping previous: ' + e.message);
    }
    const prevEtf = prev?.etfFeats || {};
    for (const sym of Object.keys(prevEtf)) if (!etfFeats[sym]) etfFeats[sym] = prevEtf[sym];
    log(`scan snapshot done: ${ok} stocks + ${eok} ETFs`);
    // Never publish a stale snapshot dressed as fresh: if nothing refreshed,
    // fail loudly so the workflow (and its alerts) do not run on old data.
    if (!opts.limit && ok === 0) throw new Error('snapshot refresh produced 0 fresh stocks — all data sources failed');
    return { v: SNAP_VERSION, asOf: new Date().toISOString(), feats, etfFeats, spyPerf63 };
}

// Build snapshot from pre-fetched bars (Python/yfinance fallback path —
// yfinance reaches Yahoo from GitHub runners where raw chart API gets 429).
// barsMap: { SYM: [[timeMs, open, high, low, close, volume], ...] }
export async function buildSnapshotFromBars(prev, barsMap, log = () => {}) {
    const uni = await fetchUniverse(new Set(Object.keys(prev?.feats || {})));
    const spyBars = (barsMap['SPY'] || []).map((a) => ({ time: a[0], open: a[1], high: a[2], low: a[3], close: a[4], volume: a[5] }));
    const spyMap = new Map();
    for (const b of spyBars) spyMap.set(new Date(b.time).toISOString().slice(0, 10), b.close);
    let spyPerf63 = null;
    if (spyBars.length > 64) {
        const a = spyBars[spyBars.length - 1].close, b = spyBars[spyBars.length - 64].close;
        if (b > 0) spyPerf63 = (a / b - 1) * 100;
    }
    log(`snapshot from bars: SPY ${spyBars.length} bars, universe ${uni.length}`);
    const feats = {};
    let ok = 0;
    for (const u of uni) {
        const raw = barsMap[u.s] || barsMap[u.s.replace(/\./g, '-')] || [];
        if (!raw.length) continue;
        const bars = raw.map((a) => ({ time: a[0], open: a[1], high: a[2], low: a[3], close: a[4], volume: a[5] }));
        if (!u.price && bars[bars.length - 1].close < 2) continue;
        const mcap = u.mcap || prev?.feats?.[u.s]?.mcap || 0;
        const f = computeFeatures(u.s, u.n, bars, { mcap, etf: false, spy: spyMap });
        if (f) { feats[f.s] = f; ok++; }
    }
    const prevFeats = prev?.feats || {};
    for (const sym of Object.keys(prevFeats)) if (!feats[sym]) feats[sym] = prevFeats[sym];
    const etfFeats = { ...(prev?.etfFeats || {}) };
    log(`snapshot from bars done: ${ok} fresh stocks, ${Object.keys(etfFeats).length} ETF feats kept`);
    if (ok === 0) throw new Error('snapshot from bars produced 0 fresh stocks');
    return { v: SNAP_VERSION, asOf: new Date().toISOString(), feats, etfFeats, spyPerf63 };
}
