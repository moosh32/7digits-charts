// Market data: bars / quotes / search over public upstream APIs.
// Web-API only (global fetch) — shared by the worker and usable from node.
import { nasdaqDaily } from './scan-engine.mjs';

export const TF_MAP = {
    '1':  { interval: '1m',  range: '5d'  },
    '5':  { interval: '5m',  range: '1mo' },
    '15': { interval: '15m', range: '1mo' },
    '30': { interval: '30m', range: '3mo' },
    '60': { interval: '1h',  range: '6mo' },
    'D':  { interval: '1d',  range: '5y'  },
    'W':  { interval: '1wk', range: 'max' },
    'M':  { interval: '1mo', range: 'max' },
};
export const TIMEFRAMES = Object.keys(TF_MAP);

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// ---------- tiny TTL cache (per-isolate / per-process) ----------
const cache = new Map();
export const INTRADAY_TTL = 5 * 60 * 1000;
export const DAILY_TTL = 4 * 60 * 60 * 1000;
export const SEARCH_TTL = 60 * 60 * 1000;
export const QUOTE_TTL = 60 * 1000;

export function cacheGet(key) {
    const e = cache.get(key);
    if (e && Date.now() < e.exp) return e.val;
    cache.delete(key);
    return null;
}
export function cacheSet(key, val, ttlMs) {
    if (cache.size > 500) cache.clear();
    cache.set(key, { val, exp: Date.now() + ttlMs });
}

// ---------- Yahoo (primary for intraday, no key) ----------
let yahooCookie = '';

async function yahooGet(host, p) {
    const hosts = host === 'query1.finance.yahoo.com'
        ? ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']
        : [host];
    let lastStatus = 0;
    for (const h of hosts) {
        const attempt = (cookie) => fetch(`https://${h}${p}`, {
            headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        });
        let r = await attempt(yahooCookie);
        if ((r.status === 401 || r.status === 403) && !yahooCookie) {
            try {
                const c = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': 'Mozilla/5.0' } });
                const raw = typeof c.headers.getSetCookie === 'function' ? c.headers.getSetCookie() : [];
                yahooCookie = raw.map((s) => s.split(';')[0]).join('; ');
                if (yahooCookie) r = await attempt(yahooCookie);
            } catch { /* fall through */ }
        }
        if (r.ok) return r.json();
        lastStatus = r.status;
    }
    throw new Error(`yahoo ${lastStatus}`);
}

// Normalize US symbol for Yahoo Finance (e.g. BRK.B -> BRK-B; preserves indexes like ^GSPC).
export function toYahooSymbol(symbol) {
    const s = String(symbol || '').trim().toUpperCase();
    if (!s || s.startsWith('^') || s.includes('=')) return s;
    return s.replace(/\./g, '-');
}

async function yahooBars(symbol, tf, ext = false) {
    const ySym = toYahooSymbol(symbol);
    const j = await yahooGet('query1.finance.yahoo.com',
        `/v8/finance/chart/${encodeURIComponent(ySym)}?interval=${tf.interval}&range=${tf.range}${ext ? '&includePrePost=true' : ''}`);
    const result = j?.chart?.result?.[0];
    const t = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0] || {};
    const bars = [];
    for (let i = 0; i < t.length; i++) {
        const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
        if (o == null || h == null || l == null || c == null) continue;
        bars.push({ time: t[i] * 1000, open: o, high: h, low: l, close: c, volume: q.volume?.[i] ?? 0 });
    }
    if (!bars.length) throw new Error('yahoo: empty');
    return bars;
}

// ---------- Twelve Data (fallback, needs key) ----------
const TD_INTERVAL = { '1': '1min', '5': '5min', '15': '15min', '30': '30min', '60': '1h', D: '1day', W: '1week', M: '1month' };

async function twelveDataBars(symbol, tfKey, apiKey) {
    if (!apiKey) throw new Error('no twelvedata key');
    const iv = TD_INTERVAL[tfKey] || '1day';
    const intraday = iv.includes('min') || iv === '1h';
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=${iv}&outputsize=5000&apikey=${apiKey}&timezone=America/New_York`;
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    const j = await r.json();
    const vals = j?.values;
    if (!vals?.length) throw new Error('twelvedata: ' + (j?.message || r.status));
    return vals.map((v) => ({
        time: new Date(intraday ? v.datetime : v.datetime + 'T00:00:00').getTime(),
        open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: +(v.volume || 0),
    })).reverse();
}

function resampleDaily(bars, tfKey) {
    const out = [];
    let cur = null;
    const keyOf = (t) => {
        const d = new Date(t);
        if (tfKey === 'W') {
            const mondayOffset = (d.getUTCDay() + 6) % 7;
            return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - mondayOffset);
        }
        return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    };
    for (const b of bars) {
        const k = keyOf(b.time);
        if (!cur || cur.k !== k) {
            if (cur) out.push(cur.bar);
            cur = { k, bar: { ...b } };
        } else {
            cur.bar.high = Math.max(cur.bar.high, b.high);
            cur.bar.low = Math.min(cur.bar.low, b.low);
            cur.bar.close = b.close;
            cur.bar.volume += b.volume;
        }
    }
    if (cur) out.push(cur.bar);
    return out;
}

function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`${label}: timeout`)), ms);
        promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
}

let nasdaqBackoffUntil = 0;

// Priority: Nasdaq official API for D/W/M (bounded failover) -> TwelveData intraday -> Yahoo.
// Returns bars array (plus non-enumerable .source metadata for handlers).
export async function getBars(symbol, tfKey, twelvedataKey = '', opts = {}) {
    const ext = !!opts.ext && !['D','W','M'].includes(tfKey);
    const tf = TF_MAP[tfKey] || TF_MAP.D;
    const eod = tfKey === 'D' || tfKey === 'W' || tfKey === 'M';
    const errors = [];
    const tag = (bars, source) => { bars._source = source; return bars; };

    if (eod && Date.now() >= nasdaqBackoffUntil) {
        try {
            const { bars } = await withTimeout(nasdaqDaily(symbol), 2500, 'nasdaq');
            if (!bars.length) throw new Error('nasdaq: empty');
            return tag(tfKey === 'D' ? bars : resampleDaily(bars, tfKey), 'Nasdaq EOD');
        } catch (e) {
            if (String(e.message).includes('timeout')) nasdaqBackoffUntil = Date.now() + 60_000;
            errors.push(e.message);
        }
    }
    if (!eod && twelvedataKey && !ext) {
        try {
            return tag(await withTimeout(twelveDataBars(symbol, tfKey, twelvedataKey), 5000, 'twelvedata'), 'Twelve Data');
        } catch (e) { errors.push(e.message); }
    }
    try {
        let yb = await withTimeout(yahooBars(symbol, tf, ext), 6000, 'yahoo');
        if ((tfKey === 'W' || tfKey === 'M') && yb.length >= 2) {
            const avgGapDays = (yb[yb.length - 1].time - yb[0].time) / ((yb.length - 1) * 86_400_000);
            if ((tfKey === 'W' && avgGapDays < 4) || (tfKey === 'M' && avgGapDays < 20)) {
                yb = resampleDaily(yb, tfKey);
            }
        }
        return tag(yb, eod ? 'Yahoo Finance EOD' : (ext ? 'Yahoo Intraday +EXT (pre/post)' : 'Yahoo Finance Intraday'));
    } catch (e) { errors.push(e.message); }
    if (twelvedataKey) return tag(await twelveDataBars(symbol, tfKey, twelvedataKey), 'Twelve Data');
    throw new Error(errors.join(' | ') || 'no data');
}

export function sanitizeSymbol(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9.\-^=]/g, '').slice(0, 12);
}

// ---------- search over the full US symbol universe ----------
// universe: [{s,n,e,t?}] ; etfSet: Set of symbols known to be ETFs (from snapshot).
export function searchUniverse(universe, q, limit = 12, etfSet = null, feats = null, sectorMeta = null) {
    const uq = String(q || '').toUpperCase().trim();
    if (!uq) return [];
    const lim = Math.max(1, Math.min(50, Number(limit) || 12));
    const hits = [];
    for (const it of universe) {
        let score = -1;
        if (it.s === uq) score = 0;
        else if (it.s.startsWith(uq)) score = 1;
        else if (String(it.n || '').toUpperCase().includes(uq)) score = 2;
        if (score >= 0) hits.push([score, it]);
    }
    hits.sort((a, b) => a[0] - b[0] || (a[1].s < b[1].s ? -1 : 1));
    return hits.slice(0, lim).map(([, it]) => {
        const f = feats ? feats[it.s] : null;
        const sector = f?.sector || sectorMeta?.bySymbol?.[it.s]?.sector || null;
        return {
            symbol: it.s,
            name: it.n || f?.name || '',
            exchange: it.e,
            type: it.t || (etfSet && etfSet.has(it.s) ? 'etf' : 'stock'),
            ...(sector ? { sector } : {}),
        };
    });
}

// ---------- quotes (Nasdaq daily bars -> Yahoo EOD fallback; nulls when unavailable) ----------
export async function getQuote(symbol) {
    let bars = null;
    let source = 'Nasdaq EOD';
    try {
        const r = await withTimeout(nasdaqDaily(symbol), 3500, 'nasdaq');
        if (r.bars?.length >= 2) bars = r.bars;
    } catch { /* fall through to Yahoo */ }

    if (!bars) {
        bars = await withTimeout(yahooBars(symbol, { interval: '1d', range: '10d' }), 5000, 'yahoo');
        source = 'Yahoo Finance EOD';
    }
    if (!bars || bars.length < 2) throw new Error('no quote');
    const last = bars[bars.length - 1], prev = bars[bars.length - 2];
    return {
        symbol,
        price: Number.isFinite(last.close) ? +last.close.toFixed(2) : null,
        changePct: prev.close ? +(((last.close - prev.close) / prev.close * 100).toFixed(2)) : null,
        dayHigh: Number.isFinite(last.high) ? +last.high.toFixed(2) : null,
        dayLow: Number.isFinite(last.low) ? +last.low.toFixed(2) : null,
        volume: Number.isFinite(last.volume) ? last.volume : null,
        source,
        asOf: Number.isFinite(last.time) ? new Date(last.time).toISOString() : null,
    };
}

// ---------- news (Yahoo search, honest empty on failure) ----------
export async function getNews(symbol) {
    const ySym = toYahooSymbol(symbol);
    const j = await yahooGet('query1.finance.yahoo.com',
        `/v1/finance/search?q=${encodeURIComponent(ySym)}&newsCount=20&quotesCount=0`);
    return (j?.news || []).map((n) => ({
        title: n.title || '', publisher: n.publisher || '', link: n.link || '',
        time: n.providerPublishTime ? n.providerPublishTime * 1000 : null,
    })).filter((n) => n.time);
}
