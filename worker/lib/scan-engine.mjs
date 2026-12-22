// Scan snapshot builder — Web-API only (global fetch, no node: imports),
// shared by the express server (server/scans/snapshot.mjs wraps it with fs
// save/load) and the Cloudflare worker (returns the snapshot object; the
// worker persists it to KV).
import { computeFeatures } from './features.mjs';
import { resolveIndustry } from './industry-overrides.mjs';
import LEVERAGED_ETFS from './leveraged-etfs.json' with { type: 'json' };

export { computeFeatures };

// Bump when computeFeatures gains/loses fields or the snapshot gains top-level
// fields — forces a rebuild on next start (express) / next asset publish (worker).
export const SNAP_VERSION = 6; // v6: full universe (NO price/mcap hard cuts), real sector/industry, per-symbol exclusions, refreshStatus
export const CANONICAL_UNIVERSE_ID = 'us-full-eod-v6';

const UA = 'Mozilla/5.0';

const num = (s) => parseFloat(String(s).replace(/[$,]/g, ''));
const int = (s) => parseInt(String(s).replace(/,/g, ''), 10) || 0;

const fetchT = (url, opts = {}, ms = 15000) =>
    fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// Retry with backoff — api.nasdaq.com intermittently hangs.
async function fetchRetry(url, opts = {}, ms = 25000, tries = 3) {
    let err;
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetchT(url, opts, ms);
            if (r.ok || (r.status < 500 && r.status !== 429)) return r;
            err = new Error('HTTP ' + r.status);
        } catch (e) { err = e; }
        if (i < tries - 1) await sleep(1500 * 2 ** i);
    }
    throw err;
}

// Circuit breaker: if api.nasdaq.com keeps timing out, go straight to Yahoo fallback.
let nasdaqFails = 0, nasdaqDead = false;

let yahooAuth = null, yahooAuthPromise = null, yahooLogged = false;
async function getYahooAuth() {
    if (yahooAuth) return yahooAuth;
    if (!yahooAuthPromise) yahooAuthPromise = (async () => {
        let cookie = '', crumb = '';
        try {
            const r = await fetchT('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' }, 10000);
            cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
        } catch { /* continue without */ }
        try {
            const r = await fetchT('https://query1.finance.yahoo.com/v1/test/getcrumb',
                { headers: { 'User-Agent': UA, 'Cookie': cookie } }, 10000);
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
    let lastReason = 'no_bars';
    for (let i = 0; i < 3; i++) {
        try {
            const host = (symbol.charCodeAt(0) + i) % 2 ? 'query1' : 'query2';
            const r = await fetchT(
                `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ys)}?range=4y&interval=1d&includePrePost=false${crumb ? '&crumb=' + encodeURIComponent(crumb) : ''}`,
                { headers: { 'User-Agent': UA, 'Accept': 'application/json', ...(cookie ? { 'Cookie': cookie } : {}) } }, 15000);
            if (!r.ok) {
                if (!yahooLogged) { yahooLogged = true; console.log(`yahoo fallback first failure: ${symbol} HTTP ${r.status}`); }
                if (r.status === 429 || r.status === 401) { lastReason = `fetch_error:yahoo_${r.status}`; await sleep(2000 * (i + 1)); continue; }
                return { bars: [], etf: etfFirst, source: 'yahoo', reason: r.status === 404 ? 'no_bars' : `fetch_error:yahoo_${r.status}` };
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
            const etf = etfFirst || res?.meta?.instrumentType === 'ETF';
            return { bars, etf, source: 'yahoo', reason: bars.length ? null : 'no_bars' };
        } catch (e) {
            lastReason = `fetch_error:${e.name || 'network'}`;
            await sleep(500);
        }
    }
    return { bars: [], etf: etfFirst, source: 'yahoo', reason: lastReason };
}

export async function nasdaqDaily(symbol, etfFirst = false) {
    if (!nasdaqDead) {
        const order = etfFirst ? ['etf', 'stocks'] : ['stocks', 'etf'];
        for (const ac of order) {
            try {
                const r = await fetchT(
                    `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${ac}&fromdate=2000-01-01&limit=9999`,
                    { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }, 8000);
                if (!r.ok) continue;
                const rows = (await r.json())?.data?.tradesTable?.rows || [];
                const bars = rows.map((row) => ({
                    time: new Date(row.date + ' 00:00:00 +0000').getTime(),
                    open: num(row.open), high: num(row.high), low: num(row.low),
                    close: num(row.close), volume: int(row.volume),
                })).filter((b) => Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close)
                    && !(b.close < 0.0001 && b.volume < 100));
                if (bars.length) { nasdaqFails = 0; return { bars: bars.reverse(), etf: ac === 'etf', source: 'nasdaq', reason: null }; }
            } catch {
                if (++nasdaqFails >= 8) nasdaqDead = true;
            }
        }
    }
    return yahooDaily(symbol, etfFirst);
}

function parseMoney(s) {
    if (s == null) return 0;
    return parseFloat(String(s).replace(/[$,]/g, '')) || 0;
}

// Bulk sector / industry / market cap metadata from official Nasdaq Screener API (1 request).
export async function fetchSectorMetadataMap() {
    try {
        const r = await fetchRetry(
            'https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true',
            { headers: { 'User-Agent': UA, Accept: 'application/json' } }, 15000, 2);
        if (!r.ok) return { source: null, asOf: null, bySymbol: {} };
        const j = await r.json();
        const rows = j?.data?.rows || [];
        const bySymbol = {};
        for (const row of rows) {
            const sym = String(row.symbol || '').trim().toUpperCase();
            if (!sym || /[^A-Z0-9.\-^=]/.test(sym)) continue;
            const sector = String(row.sector || '').trim() || null;
            const industry = String(row.industry || '').trim() || null;
            const mcap = parseMoney(row.marketCap);
            bySymbol[sym] = { sector, industry, mcap };
        }
        return { source: 'Nasdaq Screener API', asOf: new Date().toISOString(), bySymbol };
    } catch {
        return { source: null, asOf: null, bySymbol: {} };
    }
}

// Nasdaq Trader symbol directory (pipe-delimited official US listing file — NO price/mcap cuts).
async function traderSymbols() {
    const files = [
        ['https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', 'NASDAQ'],
        ['https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt', null],
    ];
    const EXMAP = { N: 'NYSE', A: 'AMEX', P: 'ARCA', Z: 'BATS', V: 'IEX' };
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
            const ex = fixedEx || EXMAP[(c[ix('Exchange')] || '').trim()] || 'US';
            if (!/^[A-Z0-9.\-]{1,12}$/.test(sym)) continue;
            out.push({ s: sym, n: name.replace(/ Common Stock.*$/, ''), price: 0, mcap: 0, e: ex, etf });
        }
    }
    const seen = new Set();
    return out.filter((x) => (seen.has(x.s) ? false : (seen.add(x.s), true)));
}

// FULL listed common stock universe — NO price >= $2 cut, NO market cap >= $30M cut.
// Liquidity and price are user-controlled filters, NEVER universe cuts.
let universeCache = null;
export async function fetchUniverse() {
    if (universeCache) return universeCache;
    try {
        const all = await traderSymbols();
        universeCache = all.filter((x) => !x.etf
            && !/\b(Warrant|Warrants|Rights?|Units?|Preferred|Depositary|Note|Notes)\b/i.test(x.n));
    } catch {
        // Fallback: Nasdaq screener API (still NO price/mcap hard cuts!)
        const meta = await fetchSectorMetadataMap();
        universeCache = Object.entries(meta.bySymbol).map(([s, m]) => ({
            s, n: s, price: 0, mcap: m.mcap || 0, e: 'US', etf: false,
            sector: m.sector || null, industry: m.industry || null,
        }));
    }
    return universeCache;
}

// FULL listed ETF universe — NO price hard cut.
export async function fetchEtfUniverse() {
    const all = await traderSymbols();
    const out = all.filter((x) => x.etf).map((x) => ({ s: x.s, n: x.n, price: 0, e: x.e }));
    const have = new Set(out.map((x) => x.s));
    for (const x of LEVERAGED_ETFS) {
        if (!have.has(x.s) && /^[A-Z0-9.\-]{1,12}$/.test(x.s)) {
            out.push({ s: x.s, n: x.n, price: 0, e: 'US' });
            have.add(x.s);
        }
    }
    return out;
}

async function pool(items, conc, fn) {
    const out = [];
    let i = 0;
    const workers = Array.from({ length: conc }, async () => {
        while (i < items.length) {
            const idx = i++;
            try { out[idx] = await fn(items[idx]); } catch (e) { out[idx] = { err: e?.message || 'error', item: items[idx] }; }
        }
    });
    await Promise.all(workers);
    return out;
}

export function summarizeExclusions(exclusions = {}) {
    const byReason = {};
    const byType = {};
    const entries = Object.values(exclusions);
    for (const e of entries) {
        const rk = String(e.reason || 'unknown').split(':')[0];
        byReason[rk] = (byReason[rk] || 0) + 1;
        const tk = e.type || 'stock';
        byType[tk] = (byType[tk] || 0) + 1;
    }
    return { total: entries.length, byReason, byType };
}

// Full snapshot build — NO price or market-cap cuts; records explicit per-symbol exclusions;
// labels partial refreshes honestly so partial data is never presented as full.
export async function buildSnapshot(prev = null, log = () => {}, opts = {}) {
    log('scan snapshot refresh: fetching full US common-stock universe (no price/mcap cuts)...');
    const uniFull = opts.universeList || await fetchUniverse();
    const uni = opts.limit ? uniFull.slice(0, opts.limit) : uniFull;
    const isPartialAttempt = Boolean(opts.limit && opts.limit < uniFull.length);
    if (isPartialAttempt) log(`scan snapshot: PARTIAL MODE — ${uni.length}/${uniFull.length} symbols`);

    const metaRes = opts.sectorMeta || await fetchSectorMetadataMap();
    const metaBySym = metaRes?.bySymbol || {};

    log('scan snapshot: fetching SPY bars for RS alignment...');
    let spyBars = (await nasdaqDaily('SPY')).bars;
    for (let i = 0; !spyBars.length && i < 3; i++) { await sleep(2000); spyBars = (await nasdaqDaily('SPY')).bars; }
    const spyMap = new Map();
    for (const b of spyBars) spyMap.set(new Date(b.time).toISOString().slice(0, 10), b.close);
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
    const exclusions = {};
    let ok = 0;
    let done = 0;
    let keptPrev = 0;

    const conc = opts.concurrency || 24;
    const results = await pool(uni, conc, async (u) => {
        const res = await nasdaqDaily(u.s);
        if (++done % 500 === 0) log(`scan snapshot: ${done}/${uni.length}...`);
        if (!res.bars || !res.bars.length) {
            return { excluded: true, symbol: u.s, type: u.t || 'stock', reason: res.reason || 'no_bars' };
        }
        if (res.bars.length < 2) {
            return { excluded: true, symbol: u.s, type: u.t || 'stock', reason: 'insufficient_history', bars: res.bars.length };
        }
        const m = metaBySym[u.s] || {};
        const mcap = m.mcap || u.mcap || prev?.feats?.[u.s]?.mcap || 0;
        const sector = m.sector || u.sector || prev?.feats?.[u.s]?.sector || null;
        const industry = resolveIndustry(u.s, m.industry || u.industry || prev?.feats?.[u.s]?.industry || null, u.n);
        const feat = computeFeatures(u.s, u.n, res.bars, {
            mcap,
            etf: res.etf,
            spy: spyMap,
            sector,
            industry,
            minBars: 2,
        });
        if (!feat) {
            return { excluded: true, symbol: u.s, type: u.t || 'stock', reason: 'insufficient_history', bars: res.bars.length };
        }
        return { excluded: false, feat };
    });

    const prevFeats = prev?.feats || {};
    for (const r of results) {
        if (!r || r.err) {
            const sym = r?.item?.s;
            if (sym) exclusions[sym] = { reason: 'fetch_error', type: r.item.t || 'stock', detail: r.err || 'unknown' };
            continue;
        }
        if (r.excluded) {
            exclusions[r.symbol] = { reason: r.reason, type: r.type, ...(r.bars != null ? { bars: r.bars } : {}) };
            continue;
        }
        feats[r.feat.s] = r.feat;
        ok++;
    }

    // Preserve last-good features for symbols not yet refreshed in a partial run,
    // or that transiently errored — never silently present a partial refresh as full.
    let fetchErrors = 0;
    for (const e of Object.values(exclusions)) {
        if (String(e.reason).startsWith('fetch_error')) fetchErrors++;
    }
    const isPartial = isPartialAttempt || fetchErrors > Math.max(20, uni.length * 0.02);
    if (isPartial) {
        for (const sym of Object.keys(prevFeats)) {
            if (!feats[sym]) {
                feats[sym] = prevFeats[sym];
                keptPrev++;
            }
        }
    }

    // ETFs
    const etfFeats = {};
    const prevEtf = prev?.etfFeats || {};
    for (const sym of Object.keys(prevEtf)) etfFeats[sym] = prevEtf[sym];

    const exclSummary = summarizeExclusions(exclusions);
    const refreshStatus = isPartial ? 'partial' : 'full';
    log(`scan snapshot done (${refreshStatus}): ${ok} fresh + ${keptPrev} kept prev stocks, ${Object.keys(etfFeats).length} ETFs, ${exclSummary.total} excluded`);

    if (!opts.limit && ok === 0) throw new Error('snapshot refresh produced 0 fresh stocks — all data sources failed');

    return {
        v: SNAP_VERSION,
        universeId: CANONICAL_UNIVERSE_ID,
        refreshStatus,
        partialInfo: isPartial ? {
            attempted: uni.length,
            totalListedStocks: uniFull.length,
            freshSucceeded: ok,
            keptPrev,
            fetchErrors,
            note: 'Partial refresh — unrefreshed symbols retain last-good features until next full run.',
        } : null,
        asOf: new Date().toISOString(),
        metadataSource: metaRes?.source || null,
        metadataAsOf: metaRes?.asOf || null,
        spyPerf63,
        exclusions,
        exclusionsSummary: exclSummary,
        feats,
        etfFeats,
    };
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
        const mcap = u.mcap || prev?.feats?.[u.s]?.mcap || 0;
        const f = computeFeatures(u.s, u.n, bars, { mcap, etf: false, spy: spyMap, sector: prev?.feats?.[u.s]?.sector || null, industry: resolveIndustry(u.s, prev?.feats?.[u.s]?.industry || null, u.n), minBars: 2 });
        if (f) { feats[f.s] = f; ok++; }
    }
    const prevFeats = prev?.feats || {};
    for (const sym of Object.keys(prevFeats)) if (!feats[sym]) feats[sym] = prevFeats[sym];
    const etfFeats = { ...(prev?.etfFeats || {}) };
    log(`snapshot from bars done: ${ok} fresh stocks, ${Object.keys(etfFeats).length} ETF feats kept`);
    if (ok === 0) throw new Error('snapshot from bars produced 0 fresh stocks');
    return { v: SNAP_VERSION, universeId: CANONICAL_UNIVERSE_ID, refreshStatus: 'partial', partialInfo: { note: 'Python/yfinance fallback refresh — unrefreshed symbols retain last-good features.' }, asOf: new Date().toISOString(), spyPerf63, exclusions: {}, feats, etfFeats };
}
