// Custom scan builder over the full snapshot universe (stocks and/or ETFs).
// Contract: POST /api/scan/run {criteria:[{field,op,value,value2?}], orGroups?:[[...]], assetType?:'stocks'|'etfs'|'all', sort?, limit?}
// Backwards compatible with frozen API contract v1; additive v1.3 adds OR blocks,
// Stocks/ETFs toggle, RS Rating (1–99), APTR/ADR/EMA20/1W/1M/3M/6M/1Y fields, and provenance.
import { getRsRating, RS_FORMULA_DOC } from './rs-rating.mjs';
import { getEarningsProximity } from './themes-engine.mjs';
import { resolveIndustry } from './industry-overrides.mjs';

const pctAbove = (price, base) =>
    (price != null && base != null && base !== 0) ? (price / base - 1) * 100 : null;

// Universe percentile rank (0-100) of a single perf feature across the scanned universe.
const _pctCache = new WeakMap();
function universePct(feats, key, f) {
    const v = f[key];
    if (v == null || !feats) return null;
    let c = _pctCache.get(feats);
    if (!c) { c = {}; _pctCache.set(feats, c); }
    let arr = c[key];
    if (!arr) {
        arr = Object.values(feats).map((x) => x[key]).filter((x) => x != null && Number.isFinite(x)).sort((p, q) => p - q);
        c[key] = arr;
    }
    if (arr.length < 2) return null;
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; }
    return (lo / (arr.length - 1)) * 100;
}

// Documented field catalog (label, unit, formula). Missing values always resolve to null (never zero-filled).
export const FIELD_DEFS = Object.freeze({
    price:             { label: 'Price ($)', unit: '$', desc: 'Last EOD session close price in USD.' },
    changePct:         { label: 'Change %', unit: '%', desc: 'Daily % change vs previous close: (close / prevClose - 1) × 100.' },
    marketCap:         { label: 'Market Cap', unit: '$', desc: 'Equity market capitalization in USD (0/missing treated as unavailable).' },
    volume:            { label: 'Volume', unit: 'sh', desc: 'Last EOD session share volume.' },
    dollarVolume:      { label: 'Dollar Volume', unit: '$', desc: 'Last EOD session dollar volume: close × volume.' },
    avgDollarVolume20: { label: 'Avg $ Vol (20D)', unit: '$', desc: '20-session average daily dollar volume.' },
    avgDollarVolume50: { label: 'Avg $ Vol (50D)', unit: '$', desc: '50-session average daily dollar volume.' },
    avgVolume20:       { label: 'Avg Volume (20D)', unit: 'sh', desc: '20-session average daily share volume.' },
    relVolume:         { label: 'Relative Volume', unit: 'x', desc: 'Session volume divided by 20-day average volume.' },
    adrPct:            { label: 'ADR % (20D)', unit: '%', desc: '20-day Average Daily Range %: mean((high/low - 1) × 100) over 20 sessions.' },
    atrPct:            { label: 'APTR (ATR %)', unit: '%', desc: 'Average Percent True Range: 14-day Wilder ATR divided by close × 100 (Israel contraction measure; never dollar ATR).' },
    gapPct:            { label: 'Gap %', unit: '%', desc: 'Overnight opening gap %: (dayOpen / prevClose - 1) × 100.' },
    chgFromOpenPct:    { label: 'From Open %', unit: '%', desc: 'Session % change from open: (close / dayOpen - 1) × 100.' },
    distHigh52Pct:     { label: 'Dist 52w High %', unit: '%', desc: 'Distance from 52-week high: (close / high52 - 1) × 100 (0% at high, negative below).' },
    pctAboveLow52:     { label: '% Above 52w Low', unit: '%', desc: 'Percent above 52-week low: (close / low52 - 1) × 100.' },
    newHigh52:         { label: 'New 52w High (1=Yes)', unit: 'flag', desc: '1 if session high >= 52-week high, else 0.' },
    priceVsEma20Pct:   { label: 'Dist from 20E %', unit: '%', desc: 'Percent distance from 20-day EMA: (close / EMA20 - 1) × 100.' },
    priceVsSma20Pct:   { label: 'Dist from 20D %', unit: '%', desc: 'Percent distance from 20-day SMA: (close / SMA20 - 1) × 100.' },
    priceVsSma50Pct:   { label: 'Dist from 50D %', unit: '%', desc: 'Percent distance from 50-day SMA: (close / SMA50 - 1) × 100.' },
    priceVsSma200Pct:  { label: 'Dist from 200D %', unit: '%', desc: 'Percent distance from 200-day SMA: (close / SMA200 - 1) × 100.' },
    sma20:             { label: 'SMA 20', unit: '$', desc: '20-day Simple Moving Average price.' },
    sma50:             { label: 'SMA 50', unit: '$', desc: '50-day Simple Moving Average price.' },
    sma200:            { label: 'SMA 200', unit: '$', desc: '200-day Simple Moving Average price.' },
    perf5:             { label: 'Perf 1W (5D) %', unit: '%', desc: '5-trading-day return %.' },
    perf21:            { label: 'Perf 1M (21D) %', unit: '%', desc: '21-trading-day return %.' },
    perf63:            { label: 'Perf 3M (63D) %', unit: '%', desc: '63-trading-day return %.' },
    perf126:           { label: 'Perf 6M (126D) %', unit: '%', desc: '126-trading-day return %.' },
    perf252:           { label: 'Perf 1Y (252D) %', unit: '%', desc: '252-trading-day return %.' },
    rsRating:          { label: 'RS Rating (1–99)', unit: 'rank', desc: RS_FORMULA_DOC.description },
    rsPct21:           { label: 'RS 1M Percentile (0–100)', unit: 'rank', desc: 'Universe percentile rank (0–100) of 21-day performance.' },
    rsPct63:           { label: 'RS 3M Percentile (0–100)', unit: 'rank', desc: 'Universe percentile rank (0–100) of 63-day performance.' },
    rsScoreSpy21:      { label: 'RS vs SPY 21D', unit: 'rank', desc: '21-session PERCENTRANK of close/SPY ratio.' },
    rsScoreSpy63:      { label: 'RS vs SPY 63D', unit: 'rank', desc: '63-session PERCENTRANK of close/SPY ratio.' },
    rs63vsSpy:         { label: 'RS 3M vs SPY (pp)', unit: 'pp', desc: 'Stock 63-day return minus SPY 63-day return in percentage points.' },
    hve:               { label: 'HVE All-Time Vol High (1=Yes)', unit: 'flag', desc: '1 if session volume is the highest in available history (>=60 bars).' },
    hv1:               { label: 'HV1 1-Year Vol High (1=Yes)', unit: 'flag', desc: '1 if session volume is the highest of the last 252 sessions.' },
});

// field -> (feature, snapshot, universeFeats) => number|null
const FIELDS = {
    price: (f) => f.price ?? null,
    changePct: (f) => f.chg ?? null,
    marketCap: (f) => (f.mcap != null && f.mcap > 0) ? f.mcap : null,
    volume: (f) => f.vol ?? null,
    dollarVolume: (f) => (f.vol != null && f.price != null) ? f.vol * f.price : null,
    avgDollarVolume20: (f) => f.dvol20 ?? null,
    avgDollarVolume50: (f) => f.dvol50 ?? null,
    avgVolume20: (f) => f.avgV20 ?? null,
    relVolume: (f) => f.relVol ?? null,
    adrPct: (f) => f.adr20 ?? null,
    atrPct: (f) => f.atrPct ?? null,
    gapPct: (f) => f.gap ?? null,
    chgFromOpenPct: (f) => (f.dayOpen > 0 && f.price != null) ? (f.price / f.dayOpen - 1) * 100 : null,
    distHigh52Pct: (f) => (f.hi52 > 0 && f.price != null) ? (f.price / f.hi52 - 1) * 100 : null,
    pctAboveLow52: (f) => pctAbove(f.price, f.lo52),
    newHigh52: (f) => (f.hi52 > 0 && f.dayHigh != null) ? (f.dayHigh >= f.hi52 ? 1 : 0) : null,
    priceVsEma20Pct: (f) => pctAbove(f.price, f.ema20),
    priceVsSma20Pct: (f) => pctAbove(f.price, f.sma20),
    priceVsSma50Pct: (f) => pctAbove(f.price, f.sma50),
    priceVsSma200Pct: (f) => pctAbove(f.price, f.sma200),
    sma20: (f) => f.sma20 ?? null,
    sma50: (f) => f.sma50 ?? null,
    sma200: (f) => f.sma200 ?? null,
    perf5: (f) => f.perf5 ?? null,
    perf21: (f) => f.perf21 ?? null,
    perf63: (f) => f.perf63 ?? null,
    perf126: (f) => f.perf126 ?? null,
    perf252: (f) => f.perf252 ?? null,
    rsRating: (f, snap, uFeats) => getRsRating(uFeats || snap?.feats, f.s),
    rsPct21: (f, snap, uFeats) => universePct(uFeats || snap?.feats, 'perf21', f),
    rsPct63: (f, snap, uFeats) => universePct(uFeats || snap?.feats, 'perf63', f),
    rsScoreSpy21: (f) => f.rsScore21 ?? null,
    rsScoreSpy63: (f) => f.rsScore63 ?? null,
    rs63vsSpy: (f, snap) =>
        (f.perf63 != null && snap?.spyPerf63 != null) ? f.perf63 - snap.spyPerf63 : null,
    hve: (f) => (f.vol != null && f.volMaxAll != null && f.bars >= 60) ? (f.vol >= f.volMaxAll ? 1 : 0) : null,
    hv1: (f) => (f.vol != null && f.volMax252 != null) ? (f.vol >= f.volMax252 ? 1 : 0) : null,
};
export const SCAN_FIELDS = Object.keys(FIELDS);
const SORTABLE = new Set([...SCAN_FIELDS, 'symbol', 'price', 'changePct']);

const OPS = new Set(['gt', 'gte', 'lt', 'lte', 'eq', 'between']);
const ASSET_TYPES = new Set(['stocks', 'etfs', 'all']);

function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function testOp(op, fv, value, value2) {
    if (fv == null || !Number.isFinite(fv)) return false; // unknown/pending values never pass — never zero-fill
    switch (op) {
        case 'gt': return fv > value;
        case 'gte': return fv >= value;
        case 'lt': return fv < value;
        case 'lte': return fv <= value;
        case 'eq': return fv === value;
        case 'between': return fv >= Math.min(value, value2) && fv <= Math.max(value, value2);
        default: return false;
    }
}

export class ScanValidationError extends Error {
    constructor(message) { super(message); this.status = 400; }
}

function validateRule(c, label) {
    if (!c || typeof c !== 'object') throw new ScanValidationError(`${label}: bad rule`);
    if (!FIELDS[c.field]) throw new ScanValidationError(`${label}: unknown field '${c.field}'`);
    if (!OPS.has(c.op)) throw new ScanValidationError(`${label}: unknown op '${c.op}'`);
    const value = num(c.value);
    if (value == null) throw new ScanValidationError(`${label}: value must be a number`);
    let value2 = null;
    if (c.op === 'between') {
        value2 = num(c.value2);
        if (value2 == null) throw new ScanValidationError(`${label}: between needs numeric value2`);
    }
    return { field: c.field, op: c.op, value, ...(c.op === 'between' ? { value2 } : {}) };
}

// Validates a scan body; returns normalized {criteria, orGroups, assetType, sort, limit}.
export function validateScanBody(body) {
    const b = body || {};
    const rawCriteria = Array.isArray(b.criteria) ? b.criteria : [];
    const rawOrGroups = Array.isArray(b.orGroups) ? b.orGroups : [];
    const allowEmpty = Boolean(b.allowEmpty);

    if (!allowEmpty && rawCriteria.length === 0 && rawOrGroups.length === 0) {
        throw new ScanValidationError('criteria must be a non-empty array');
    }
    if (rawCriteria.length > 20) {
        throw new ScanValidationError('too many criteria (max 20)');
    }
    if (rawOrGroups.length > 8) {
        throw new ScanValidationError('too many OR groups (max 8)');
    }

    const criteria = rawCriteria.map((c, i) => validateRule(c, `criteria[${i}]`));
    const orGroups = rawOrGroups.map((g, gi) => {
        const rules = Array.isArray(g) ? g : (Array.isArray(g?.rules) ? g.rules : null);
        if (!rules || rules.length === 0) throw new ScanValidationError(`orGroups[${gi}]: must contain at least 1 rule`);
        if (rules.length > 10) throw new ScanValidationError(`orGroups[${gi}]: max 10 rules per OR group`);
        return rules.map((r, ri) => validateRule(r, `orGroups[${gi}][${ri}]`));
    });

    const assetType = b.assetType == null ? 'stocks' : String(b.assetType).toLowerCase();
    if (!ASSET_TYPES.has(assetType)) {
        throw new ScanValidationError('assetType must be stocks|etfs|all');
    }

    let sort = null;
    if (b.sort != null) {
        if (typeof b.sort !== 'object' || !SORTABLE.has(b.sort.field)) {
            throw new ScanValidationError('sort.field unknown');
        }
        const dir = (b.sort.dir || 'desc').toLowerCase();
        if (dir !== 'asc' && dir !== 'desc') throw new ScanValidationError('sort.dir must be asc|desc');
        sort = { field: b.sort.field, dir };
    }
    const limit = b.limit == null ? 200 : Math.max(1, Math.min(5000, Math.floor(Number(b.limit)) || 200));
    return { criteria, orGroups, assetType, sort, limit };
}

// Per-symbol daily stats for watchlist columns (public; from the snapshot).
export function watchlistStats(snap, symbols) {
    const out = {};
    if (!snap) return out;
    for (const sym of symbols) {
        const f = snap.feats?.[sym] || snap.etfFeats?.[sym];
        if (!f) continue;
        out[sym] = {
            price: r2(f.price), prevClose: r2(f.prevClose),
            changePct: r2(f.chg), gapPct: r2(f.gap),
            volume: f.vol ?? null, avgVolume20: f.avgV20 ?? null, relVol: r2(f.relVol), atrPct: r2(f.atrPct),
            dayOpen: r2(f.dayOpen), dayHigh: r2(f.dayHigh), dayLow: r2(f.dayLow),
            adrPct: r2(f.adr20), perf5: r2(f.perf5),
            chgFromOpenPct: (f.dayOpen > 0 && f.price != null) ? r2((f.price / f.dayOpen - 1) * 100) : null,
            marketCap: (f.mcap != null && f.mcap > 0) ? f.mcap : null,
            distHigh52Pct: r2(FIELDS.distHigh52Pct(f)), newHigh52: FIELDS.newHigh52(f) === 1,
            rsRating: getRsRating(snap.feats, sym),
            dollarVolume: (f.vol != null && f.price != null) ? Math.round(f.vol * f.price) : null,
            name: f.name || sym, asOf: snap.asOf || null,
        };
    }
    return out;
}

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r1 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));

export function selectUniverseFeats(snap, assetType = 'stocks') {
    if (!snap) return {};
    if (assetType === 'etfs') return snap.etfFeats || {};
    if (assetType === 'all') return { ...(snap.etfFeats || {}), ...(snap.feats || {}) };
    return snap.feats || {};
}

function rowOf(f, snap, uFeats, earningsDoc) {
    const rs = FIELDS.rs63vsSpy(f, snap);
    const nextEarnings = earningsDoc ? getEarningsProximity(f.s, earningsDoc) : null;
    return {
        symbol: f.s,
        name: f.name,
        etf: Boolean(f.etf),
        sector: f.sector || null,
        industry: resolveIndustry(f.s, f.industry, f.name),
        price: r2(f.price),
        changePct: r2(f.chg),
        volume: f.vol ?? null,
        dollarVolume: (f.vol != null && f.price != null) ? Math.round(f.vol * f.price) : null,
        avgDollarVolume20: f.dvol20 != null ? Math.round(f.dvol20) : null,
        avgDollarVolume50: f.dvol50 != null ? Math.round(f.dvol50) : null,
        avgVolume20: f.avgV20 != null ? Math.round(f.avgV20) : null,
        relVolume: r2(f.relVol),
        adrPct: r2(f.adr20),
        atrPct: r2(f.atrPct),
        gapPct: r2(f.gap),
        chgFromOpenPct: (f.dayOpen > 0 && f.price != null) ? r2((f.price / f.dayOpen - 1) * 100) : null,
        distHigh52Pct: r2(FIELDS.distHigh52Pct(f)),
        pctAboveLow52: r2(FIELDS.pctAboveLow52(f)),
        newHigh52: FIELDS.newHigh52(f) === 1,
        priceVsEma20Pct: r2(FIELDS.priceVsEma20Pct(f)),
        priceVsSma20Pct: r2(FIELDS.priceVsSma20Pct(f)),
        priceVsSma50Pct: r2(FIELDS.priceVsSma50Pct(f)),
        priceVsSma200Pct: r2(FIELDS.priceVsSma200Pct(f)),
        perf5: r2(f.perf5),
        perf21: r2(f.perf21),
        perf63: r2(f.perf63),
        perf126: r2(f.perf126),
        perf252: r2(f.perf252),
        rsRating: getRsRating(uFeats, f.s),
        rs63vsSpy: r2(rs),
        marketCap: (f.mcap != null && f.mcap > 0) ? f.mcap : null,
        nextEarnings,
    };
}

function sortVal(f, snap, uFeats, field) {
    if (field === 'symbol') return f.s;
    if (field === 'changePct') return f.chg;
    const acc = FIELDS[field];
    return acc ? acc(f, snap, uFeats) : null;
}

export function evaluateScanRules(f, snap, uFeats, criteria, orGroups = []) {
    for (const c of criteria) {
        if (!testOp(c.op, FIELDS[c.field](f, snap, uFeats), c.value, c.value2)) return false;
    }
    for (const group of orGroups) {
        let anyMatch = false;
        for (const r of group) {
            if (testOp(r.op, FIELDS[r.field](f, snap, uFeats), r.value, r.value2)) {
                anyMatch = true;
                break;
            }
        }
        if (!anyMatch) return false;
    }
    return true;
}

function summarizeIndustries(matchedRows) {
    const counts = new Map();
    let classified = 0;
    for (const r of matchedRows) {
        if (r.industry) {
            classified++;
            counts.set(r.industry, (counts.get(r.industry) || 0) + 1);
        }
    }
    if (classified === 0) {
        return {
            items: [],
            classified: 0,
            pending: true,
            reason: 'Sector/industry classification is not present in the EOD snapshot (metadata provider pending).',
        };
    }
    const items = [...counts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
        .slice(0, 12);
    return { items, classified, pending: false, reason: null };
}

function countUniverseTotal(universe, assetType) {
    if (!Array.isArray(universe) || !universe.length) return null;
    if (assetType === 'all') return universe.length;
    if (assetType === 'etfs') return universe.filter((u) => u.t === 'etf').length;
    return universe.filter((u) => u.t === 'stock' || (!u.t)).length;
}

// Runs validated criteria (+ optional OR groups) over the full snapshot universe.
// Signature stays backwards compatible: runCustomScan(snap, criteria, sort, limit, opts?)
export function runCustomScan(snap, criteria, sort, limit, opts = {}) {
    const t0 = Date.now();
    if (!snap) return { error: 'snapshot not ready' };
    const assetType = ASSET_TYPES.has(opts.assetType) ? opts.assetType : 'stocks';
    const orGroups = Array.isArray(opts.orGroups) ? opts.orGroups : [];
    const earningsDoc = opts.earnings || null;
    const uFeats = selectUniverseFeats(snap, assetType);
    const keys = Object.keys(uFeats);
    const rows = [];

    for (const sym of keys) {
        const f = uFeats[sym];
        if (evaluateScanRules(f, snap, uFeats, criteria || [], orGroups)) {
            rows.push({ f, row: rowOf(f, snap, uFeats, earningsDoc) });
        }
    }
    if (sort) {
        const { field, dir } = sort;
        const m = dir === 'asc' ? 1 : -1;
        rows.sort((a, b) => {
            const va = sortVal(a.f, snap, uFeats, field);
            const vb = sortVal(b.f, snap, uFeats, field);
            if (va == null && vb == null) return 0;
            if (va == null) return 1;
            if (vb == null) return -1;
            if (typeof va === 'string') return m * (va < vb ? -1 : va > vb ? 1 : 0);
            return m * (va - vb);
        });
    } else {
        rows.sort((a, b) => (b.row.dollarVolume || 0) - (a.row.dollarVolume || 0));
    }

    const lim = limit == null ? 200 : limit;
    const allMatchedRows = rows.map((r) => r.row);
    const tickers = allMatchedRows.slice(0, lim);
    const industries = summarizeIndustries(allMatchedRows);
    const universeTotal = countUniverseTotal(opts.universe, assetType);

    return {
        tickers,
        count: rows.length,
        scannedCount: keys.length,
        universeTotal,
        assetType,
        universeId: snap.universeId || 'us-eod-legacy',
        rsVersion: RS_FORMULA_DOC.version,
        refreshStatus: snap.refreshStatus || 'full',
        partialInfo: snap.partialInfo || null,
        metadataSource: snap.metadataSource || null,
        metadataAsOf: snap.metadataAsOf || null,
        exclusionsSummary: snap.exclusionsSummary || null,
        earningsSource: earningsDoc?.source || null,
        earningsAsOf: earningsDoc?.asOf || null,
        source: 'EOD Snapshot',
        industries,
        ms: Date.now() - t0,
        asOf: snap.asOf,
    };
}

// ---------- saved custom scans (Store key 'scans:custom') ----------
const STORE_KEY = 'scans:custom';

export async function listCustomScans(store) {
    return (await store.get(STORE_KEY)) || [];
}
export async function saveCustomScan(store, { name, criteria, orGroups, assetType, sort }) {
    if (typeof name !== 'string' || !name.trim() || name.length > 80)
        throw new ScanValidationError('name must be 1..80 chars');
    const v = validateScanBody({ criteria, orGroups, assetType, sort });
    const scans = await listCustomScans(store);
    const now = Date.now();
    const scan = {
        id: crypto.randomUUID(),
        name: name.trim(),
        criteria: v.criteria,
        ...(v.orGroups.length ? { orGroups: v.orGroups } : {}),
        ...(v.assetType !== 'stocks' ? { assetType: v.assetType } : {}),
        sort: v.sort,
        createdAt: now,
        updatedAt: now,
    };
    scans.push(scan);
    await store.set(STORE_KEY, scans);
    return scan;
}
export async function updateCustomScan(store, id, patch) {
    const scans = await listCustomScans(store);
    const i = scans.findIndex((s) => s.id === id);
    if (i < 0) return null;
    const cur = scans[i];
    const next = { ...cur };
    if (patch.name !== undefined) {
        if (typeof patch.name !== 'string' || !patch.name.trim() || patch.name.length > 80)
            throw new ScanValidationError('name must be 1..80 chars');
        next.name = patch.name.trim();
    }
    if (patch.criteria !== undefined || patch.orGroups !== undefined || patch.assetType !== undefined || patch.sort !== undefined) {
        const v = validateScanBody({
            criteria: patch.criteria !== undefined ? patch.criteria : cur.criteria,
            orGroups: patch.orGroups !== undefined ? patch.orGroups : cur.orGroups,
            assetType: patch.assetType !== undefined ? patch.assetType : cur.assetType,
            sort: patch.sort !== undefined ? patch.sort : cur.sort,
        });
        next.criteria = v.criteria;
        if (v.orGroups.length) next.orGroups = v.orGroups; else delete next.orGroups;
        if (v.assetType !== 'stocks') next.assetType = v.assetType; else delete next.assetType;
        next.sort = v.sort;
    }
    next.updatedAt = Date.now();
    scans[i] = next;
    await store.set(STORE_KEY, scans);
    return next;
}
export async function deleteCustomScan(store, id) {
    const scans = await listCustomScans(store);
    const next = scans.filter((s) => s.id !== id);
    if (next.length === scans.length) return false;
    await store.set(STORE_KEY, next);
    return true;
}
export async function getCustomScan(store, id) {
    const scans = await listCustomScans(store);
    return scans.find((s) => s.id === id) || null;
}
