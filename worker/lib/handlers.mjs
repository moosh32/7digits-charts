// Shared route handlers — framework-free: each takes plain params/body plus a
// `deps` object and returns {status, body}. The worker router (worker/index.mjs)
// and the express adapter (server/contract-routes.mjs) both call these, so the
// API contract is implemented exactly once.
import {
    TF_MAP, TIMEFRAMES, getBars, getQuote, getNews, sanitizeSymbol, searchUniverse,
    cacheGet, cacheSet, INTRADAY_TTL, DAILY_TTL, SEARCH_TTL, QUOTE_TTL,
} from './market.mjs';
import { listScanners, runScanner } from '../../server/scans/definitions.mjs';
import { resolveIndustry } from './industry-overrides.mjs';
import {
    validateScanBody, runCustomScan, watchlistStats, ScanValidationError,
    listCustomScans, saveCustomScan, updateCustomScan, deleteCustomScan, getCustomScan,
} from './custom-scan.mjs';
import { computeSnapshotBreadth, computeBreadthHistoryMetrics, deriveMarketRegime } from './breadth-engine.mjs';
import { buildThemeSummary, buildGroupSummary, getEarningsProximity } from './themes-engine.mjs';
import { enrichEarningsDoc, getUpcomingHolidays } from './calendar-engine.mjs';
import { buildSectorRotation, queryEtfStrength } from './rotation-engine.mjs';
import {
    buildIndustryRotation, buildThemeRotation, buildHeatingUpBoard, getRotationMembers, getIndustryPeers,
} from './heating-engine.mjs';
import { buildUniverseRsMap } from './rs-rating.mjs';

const COLORS = new Set(['red', 'orange', 'yellow', 'green', 'blue']);
const CATEGORIES = new Set(['INDEX', 'LONG', 'SHORT', 'FOCUS', 'TRACKING']);
const WL_KEY = 'watchlists';
const TABS_KEY = 'tabs';
const SCANS_KEY = 'scans:custom'; // (kept in custom-scan.mjs too)
const BREATH_KEY = 'breadth';

// ---------- market data (public) ----------

export function hHealth(deps) {
    const snap = deps.snapshotStatus();
    const full = deps.getSnapshot?.();
    return {
        status: 200,
        body: {
            ok: true,
            snapshot: {
                asOf: snap.asOf,
                count: snap.count,
                etfCount: full?.etfFeats ? Object.keys(full.etfFeats).length : 0,
                universeId: full?.universeId || 'us-eod-legacy',
                refreshStatus: full?.refreshStatus || 'full',
                metadataSource: full?.metadataSource || null,
                exclusionsTotal: (() => {
                    const ex = full?.exclusions;
                    if (ex && typeof ex === 'object') return Object.keys(ex).length;
                    return full?.exclusionsSummary?.total || 0;
                })(),
                exclusionsByType: (() => {
                    const out = { stock: 0, etf: 0, other: 0 };
                    const ex = full?.exclusions;
                    if (ex && typeof ex === 'object') {
                        for (const v of Object.values(ex)) {
                            const t = String(v?.type || v?.assetType || 'stock').toLowerCase();
                            if (t === 'etf') out.etf++;
                            else if (t === 'stock') out.stock++;
                            else out.other++;
                        }
                    }
                    return out;
                })(),
            },
            universeCount: Array.isArray(deps.universe) ? deps.universe.length : 0,
            earningsCount: deps.earnings?.uniqueSymbols || 0,
            kv: !!deps.env?.SEVEND_KV,
        },
    };
}

export async function hBars(params, deps) {
    const symbol = sanitizeSymbol(params.symbol);
    if (!symbol) return { status: 400, body: { error: 'symbol required' } };
    const tfKey = TIMEFRAMES.includes(params.timeframe) ? params.timeframe : 'D';
    const ext = params.ext === '1' || params.ext === true;
    const ck = `bars:${symbol}:${tfKey}:${ext ? 'ext' : 'reg'}`;
    const hit = cacheGet(ck);
    if (hit) return { status: 200, body: hit };
    try {
        const bars = await getBars(symbol, tfKey, deps.twelvedataKey, { ext });
        const last = bars[bars.length - 1];
        const payload = {
            symbol,
            timeframe: tfKey,
            bars,
            count: bars.length,
            source: bars._source || 'Market Data',
            asOf: last && Number.isFinite(last.time) ? new Date(last.time).toISOString() : null,
            delayed: true,
            extendedHours: ext && !['D','W','M'].includes(tfKey),
        };
        cacheSet(ck, payload, ['1', '5', '15', '30', '60'].includes(tfKey) ? INTRADAY_TTL : DAILY_TTL);
        return { status: 200, body: payload };
    } catch (e) {
        return { status: 502, body: { error: 'data unavailable', detail: String(e.message || e).slice(0, 120) } };
    }
}

export async function hNews(params, deps) {
    const symbol = sanitizeSymbol(params.symbol);
    if (!symbol) return { status: 400, body: { error: 'symbol required' } };
    const ck = `news:${symbol}`;
    const hit = cacheGet(ck);
    if (hit) return { status: 200, body: hit };
    try {
        const news = await getNews(symbol);
        const payload = { symbol, news, source: 'Yahoo Finance News' };
        cacheSet(ck, payload, 30 * 60 * 1000);
        return { status: 200, body: payload };
    } catch (e) {
        return { status: 200, body: { symbol, news: [], source: 'Yahoo Finance News', unavailable: String(e.message || e).slice(0, 80) } };
    }
}

export function hSearch(params, deps) {
    const q = String(params.q || '').slice(0, 24);
    if (q.length < 1) return { status: 200, body: [] };
    const ck = `search:${q.toLowerCase()}`;
    const hit = cacheGet(ck);
    if (hit) return { status: 200, body: hit };
    try {
        const snap = deps.getSnapshot();
        const etfSet = snap?.etfFeats ? new Set(Object.keys(snap.etfFeats)) : null;
        const out = searchUniverse(deps.universe, q, params.limit, etfSet, snap?.feats || null, deps.sectorMeta || null);
        cacheSet(ck, out, SEARCH_TTL);
        return { status: 200, body: out };
    } catch {
        return { status: 502, body: { error: 'search unavailable' } };
    }
}

export async function hQuote(params, deps) {
    const symbol = sanitizeSymbol(params.symbol);
    if (!symbol) return { status: 400, body: { error: 'symbol required' } };
    const ck = `quote:${symbol}`;
    const hit = cacheGet(ck);
    if (hit) return { status: 200, body: hit };
    try {
        const out = await getQuote(symbol);
        cacheSet(ck, out, QUOTE_TTL);
        return { status: 200, body: out };
    } catch {
        return { status: 502, body: { error: 'quote unavailable' } };
    }
}

export async function hQuotes(params, deps) {
    const symbols = String(params.symbols || '').toUpperCase().split(',')
        .map((s) => sanitizeSymbol(s))
        .filter(Boolean).slice(0, 100);
    const out = {};
    await Promise.all(symbols.map(async (symbol) => {
        try {
            const ck = `quote:${symbol}`;
            const hit = cacheGet(ck);
            if (hit) { out[symbol] = hit; return; }
            const q = await getQuote(symbol);
            cacheSet(ck, q, QUOTE_TTL);
            out[symbol] = q;
        } catch { /* skip failed symbols */ }
    }));
    return { status: 200, body: out };
}

// Daily snapshot stats for watchlist columns (relVol, ATR%, distance from 52wk high).
export function hWatchlistStats(params, deps) {
    const symbols = String(params.symbols || '').toUpperCase().split(',')
        .map((s) => sanitizeSymbol(s)).filter(Boolean).slice(0, 100);
    return { status: 200, body: watchlistStats(deps.getSnapshot(), symbols) };
}

// Unified Symbol Details (full US universe + real sector/industry + earnings proximity).
export function hSymbolInfo(params, deps) {
    const symbol = sanitizeSymbol(params.symbol);
    if (!symbol) return { status: 400, body: { error: 'symbol required' } };
    const snap = deps.getSnapshot();
    const uniItem = Array.isArray(deps.universe) ? deps.universe.find((u) => u.s === symbol) : null;
    const f = snap?.feats?.[symbol] || snap?.etfFeats?.[symbol] || null;
    const meta = deps.sectorMeta?.bySymbol?.[symbol] || null;
    const inSnapshot = !!f;
    const isEtf = Boolean(snap?.etfFeats?.[symbol] || uniItem?.t === 'etf');
    const r2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(2) : null);
    const excl = snap?.exclusions?.[symbol] || null;
    const nextEarnings = deps.earnings ? getEarningsProximity(symbol, deps.earnings) : null;

    return {
        status: 200,
        body: {
            symbol,
            name: f?.name || uniItem?.n || symbol,
            exchange: uniItem?.e || null,
            type: uniItem?.t || (isEtf ? 'etf' : 'stock'),
            inSnapshot,
            exclusionReason: excl ? excl.reason : null,
            universeId: snap?.universeId || 'us-eod-legacy',
            sector: f?.sector || meta?.sector || null,
            industry: resolveIndustry(symbol, f?.industry || meta?.industry || null, f?.name || uniItem?.n),
            country: meta?.country || null,
            ipoYear: meta?.ipoYear || null,
            metadataSource: (f?.sector || meta?.sector) ? (snap?.metadataSource || deps.sectorMeta?.source || 'Nasdaq Screener API') : null,
            metadataAsOf: (f?.sector || meta?.sector) ? (snap?.metadataAsOf || deps.sectorMeta?.asOf || null) : null,
            nextEarnings,
            price: r2(f?.price),
            prevClose: r2(f?.prevClose),
            changePct: r2(f?.chg),
            dayHigh: r2(f?.dayHigh),
            dayLow: r2(f?.dayLow),
            dayOpen: r2(f?.dayOpen),
            volume: f?.vol ?? null,
            avgVolume20: f?.avgV20 ?? null,
            dollarVolume: (f?.vol != null && f?.price != null) ? Math.round(f.vol * f.price) : null,
            avgDollarVolume20: f?.dvol20 ?? null,
            avgDollarVolume50: f?.dvol50 ?? null,
            marketCap: f?.mcap || meta?.mcap || null,
            adr20: r2(f?.adr20),
            atrPct: r2(f?.atrPct),
            ema20: r2(f?.ema20),
            ema50: r2(f?.ema50),
            sma20: r2(f?.sma20),
            sma50: r2(f?.sma50),
            sma200: r2(f?.sma200),
            hi52: r2(f?.hi52),
            lo52: r2(f?.lo52),
            distHigh52Pct: (f?.hi52 > 0 && f?.price != null) ? r2((f.price / f.hi52 - 1) * 100) : null,
            relVol: f?.relVol != null ? +f.relVol.toFixed(2) : null,
            source: inSnapshot ? 'EOD Snapshot' : (uniItem ? 'Nasdaq Trader Directory' : 'Unlisted / On-Demand'),
            asOf: inSnapshot ? (snap?.asOf || null) : null,
        },
    };
}

export function hSymbolPeers(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const sym = sanitizeSymbol(params?.symbol);
    if (!sym) return { status: 400, body: { error: 'bad symbol' } };
    const out = getIndustryPeers(snap, sym, {
        sort: params?.sort || 'rs',
        dir: params?.dir === 'asc' ? 'asc' : 'desc',
        limit: params?.limit != null ? Number(params.limit) : 120,
    });
    if (!out) return { status: 404, body: { error: 'peers unavailable' } };
    return { status: 200, body: out };
}

// ---------- Industry, Themes, Earnings & Exclusions (public, additive v1.4) ----------

export function hThemesSummary(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const mode = String(params.mode || 'themes').toLowerCase();
    const horizon = params.horizon || '1M';
    const rankBy = params.rankBy || (mode === 'themes' ? 'return' : 'rs');
    const includeMembers = params.members === '1' || params.members === 'true';
    const minMembers = params.minMembers != null ? Math.max(1, Number(params.minMembers) || 1) : undefined;
    if (mode === 'sector' || mode === 'industry') {
        return { status: 200, body: buildGroupSummary(snap, { mode, horizon, rankBy, minMembers, includeMembers }) };
    }
    return { status: 200, body: buildThemeSummary(snap, null, { horizon, rankBy }) };
}

export function hSectorRotation(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const benchmark = String(params?.benchmark || 'sector_avg').toLowerCase() === 'spy' ? 'spy' : 'sector_avg';
    return { status: 200, body: buildSectorRotation(snap, { benchmark, rotationHistory: deps.rotationHistory || null }) };
}

export function hIndustryRotation(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    return {
        status: 200,
        body: buildIndustryRotation(snap, {
            benchmark: params?.benchmark || 'ind_avg',
            minMembers: params?.minMembers != null ? Number(params.minMembers) : 3,
            topN: params?.topN != null ? Number(params.topN) : 0,
            keyMode: params?.keyMode === '1' || params?.keyMode === 'true' || params?.keyMode === true,
            quadrant: params?.quadrant || 'all',
            q: params?.q || '',
            rotationHistory: deps.rotationHistory || null,
        }),
    };
}

export function hThemeRotation(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    return {
        status: 200,
        body: buildThemeRotation(snap, {
            benchmark: params?.benchmark || 'theme_avg',
            quadrant: params?.quadrant || 'all',
            q: params?.q || '',
            rotationHistory: deps.rotationHistory || null,
        }),
    };
}

export function hHeatingUp(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    return {
        status: 200,
        body: buildHeatingUpBoard(snap, {
            scope: params?.scope || 'all',
            minMembers: params?.minMembers != null ? Number(params.minMembers) : 3,
            limit: params?.limit != null ? Number(params.limit) : 15,
            rotationHistory: deps.rotationHistory || null,
        }),
    };
}

export function hRotationMembers(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const kind = String(params?.kind || 'industry').toLowerCase();
    const name = String(params?.name || '').trim();
    if (!name) return { status: 400, body: { error: 'missing name' } };
    const limit = Math.max(10, Math.min(300, Number(params?.limit) || 120));
    const out = getRotationMembers(snap, kind, name, limit);
    if (!out) return { status: 404, body: { error: 'group not found' } };
    return { status: 200, body: out };
}

export function hEtfStrength(params, deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const out = queryEtfStrength(snap, {
        filter: params?.filter || 'all',
        q: params?.q || '',
        sort: params?.sort || 'rsRating',
        dir: params?.dir || null,
        group: params?.group,
        minDvol: params?.minDvol != null ? Number(params.minDvol) : 0,
        minRs: params?.minRs != null ? Number(params.minRs) : 0,
        limit: params?.limit != null ? Number(params.limit) : 400,
    });
    if (!out) return { status: 503, body: { error: 'snapshot not ready' } };
    return { status: 200, body: out };
}

export function hEarningsGet(deps) {
    const snap = deps.getSnapshot?.();
    const rsMap = snap?.feats ? buildUniverseRsMap(snap.feats) : null;
    return { status: 200, body: enrichEarningsDoc(deps.earnings, snap, deps.sectorMeta, rsMap) };
}

export function hMacroCalendarGet(deps) {
    const doc = deps.macroCalendar;
    if (!doc) {
        return {
            status: 200,
            body: {
                available: false,
                source: 'Nasdaq Economic Calendar',
                asOf: null,
                byDate: {},
                reason: 'Macro calendar snapshot not generated yet. Run: node scripts/refresh-macro-and-holidays.mjs',
            },
        };
    }
    return { status: 200, body: { available: true, ...doc } };
}

export function hHolidaysGet(deps) {
    const doc = deps.holidays;
    if (!doc) {
        return {
            status: 200,
            body: {
                available: false,
                source: 'Nasdaq Stock Market Holiday Schedule',
                asOf: null,
                items: [],
                upcoming: [],
                reason: 'Holiday schedule not generated yet. Run: node scripts/refresh-macro-and-holidays.mjs',
            },
        };
    }
    return {
        status: 200,
        body: {
            available: true,
            ...doc,
            upcoming: getUpcomingHolidays(doc),
        },
    };
}

export function hCotGet(deps) {
    const doc = deps.cot;
    if (!doc) {
        return {
            status: 200,
            body: {
                available: false,
                source: 'CFTC Commitments of Traders',
                asOf: null,
                instruments: [],
                reason: 'COT positioning snapshot not generated yet. Run: node scripts/refresh-cot-and-macro.mjs',
            },
        };
    }
    return { status: 200, body: { available: true, ...doc } };
}

export function hMacroSeriesGet(deps) {
    const doc = deps.macroSeries;
    if (!doc) {
        return {
            status: 200,
            body: {
                available: false,
                source: 'BLS Public API v1 + NY Fed Markets API',
                asOf: null,
                series: [],
                reason: 'Macro series snapshot not generated yet. Run: node scripts/refresh-cot-and-macro.mjs',
            },
        };
    }
    return { status: 200, body: { available: true, ...doc } };
}

export function hExclusionsGet(deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const entries = Object.entries(snap.exclusions || {}).map(([symbol, info]) => ({ symbol, ...info }));
    return {
        status: 200,
        body: {
            universeId: snap.universeId || 'us-eod-legacy',
            refreshStatus: snap.refreshStatus || 'full',
            partialInfo: snap.partialInfo || null,
            asOf: snap.asOf,
            summary: snap.exclusionsSummary || { total: entries.length, byReason: {}, byType: {} },
            items: entries.slice(0, 500),
        },
    };
}

// ---------- prebuilt scanners (public; existing shapes) ----------

export function hScansList() {
    return { status: 200, body: listScanners() };
}

export function hPrebuiltScan(id) {
    const out = runScanner(id);
    if (!out) return { status: 404, body: { error: 'unknown scanner' } };
    if (out.error) return { status: 503, body: out };
    return { status: 200, body: out };
}

// ---------- custom scans (run public; saved scans protected) ----------

export function hCustomScanRun(body, deps) {
    try {
        const v = validateScanBody(body);
        const out = runCustomScan(deps.getSnapshot(), v.criteria, v.sort, v.limit, {
            orGroups: v.orGroups,
            assetType: v.assetType,
            universe: deps.universe,
            earnings: deps.earnings || null,
        });
        if (out.error) return { status: 503, body: out };
        return { status: 200, body: out };
    } catch (e) {
        if (e instanceof ScanValidationError) return { status: 400, body: { error: e.message } };
        return { status: 500, body: { error: 'scan failed' } };
    }
}

export async function hCustomList(deps) {
    return { status: 200, body: await listCustomScans(deps.store) };
}

export async function hCustomCreate(body, deps) {
    try {
        const scan = await saveCustomScan(deps.store, body || {});
        return { status: 200, body: scan };
    } catch (e) {
        if (e instanceof ScanValidationError) return { status: 400, body: { error: e.message } };
        return { status: 500, body: { error: 'save failed' } };
    }
}

export async function hCustomUpdate(id, body, deps) {
    try {
        const scan = await updateCustomScan(deps.store, id, body || {});
        if (!scan) return { status: 404, body: { error: 'unknown scan' } };
        return { status: 200, body: scan };
    } catch (e) {
        if (e instanceof ScanValidationError) return { status: 400, body: { error: e.message } };
        return { status: 500, body: { error: 'update failed' } };
    }
}

export async function hCustomDelete(id, deps) {
    const ok = await deleteCustomScan(deps.store, id);
    if (!ok) return { status: 404, body: { error: 'unknown scan' } };
    return { status: 200, body: { ok: true } };
}

export async function hCustomRunSaved(id, body, deps) {
    const scan = await getCustomScan(deps.store, id);
    if (!scan) return { status: 404, body: { error: 'unknown scan' } };
    const limit = body?.limit == null ? 500 : Math.max(1, Math.min(5000, Math.floor(Number(body.limit)) || 500));
    const out = runCustomScan(deps.getSnapshot(), scan.criteria, scan.sort, limit, {
        orGroups: scan.orGroups || [],
        assetType: scan.assetType || 'stocks',
        universe: deps.universe,
        earnings: deps.earnings || null,
    });
    if (out.error) return { status: 503, body: out };
    return { status: 200, body: out };
}

// ---------- watchlists v2 (protected) ----------

function defaultWatchlists() {
    return { lists: [], activeListId: null };
}
async function readWatchlists(store) {
    const d = await store.get(WL_KEY);
    if (!d || !Array.isArray(d.lists)) return defaultWatchlists();
    return { lists: d.lists, activeListId: d.activeListId ?? null };
}

function cleanWlItem(x) {
    const symbol = sanitizeSymbol(x?.symbol);
    if (!symbol) return null;
    const color = x?.color == null ? null : String(x.color).toLowerCase();
    const rawCat = x?.category == null ? null : String(x.category).trim().toUpperCase();
    const category = rawCat && CATEGORIES.has(rawCat) ? rawCat : null;
    const item = { symbol, color: color && COLORS.has(color) ? color : null, note: String(x?.note || '').trim().slice(0, 500) };
    if (category) item.category = category;
    return item;
}

export async function hWatchlistsGet(deps) {
    return { status: 200, body: await readWatchlists(deps.store) };
}

export async function hWatchlistsCreate(body, deps) {
    const name = String(body?.name || '').trim();
    if (!name || name.length > 60) return { status: 400, body: { error: 'name must be 1..60 chars' } };
    const doc = await readWatchlists(deps.store);
    const list = { id: crypto.randomUUID(), name, items: [] };
    doc.lists.push(list);
    if (!doc.activeListId) doc.activeListId = list.id;
    await deps.store.set(WL_KEY, doc);
    return { status: 200, body: list };
}

export async function hWatchlistsUpdate(id, body, deps) {
    const doc = await readWatchlists(deps.store);
    const list = doc.lists.find((l) => l.id === id);
    if (!list) return { status: 404, body: { error: 'unknown list' } };
    if (body?.name !== undefined) {
        const name = String(body.name).trim();
        if (!name || name.length > 60) return { status: 400, body: { error: 'name must be 1..60 chars' } };
        list.name = name;
    }
    if (body?.items !== undefined) {
        if (!Array.isArray(body.items) || body.items.length > 500)
            return { status: 400, body: { error: 'items must be an array (max 500)' } };
        list.items = body.items.map(cleanWlItem).filter(Boolean);
    }
    await deps.store.set(WL_KEY, doc);
    return { status: 200, body: list };
}

export async function hWatchlistsDelete(id, deps) {
    const doc = await readWatchlists(deps.store);
    const next = doc.lists.filter((l) => l.id !== id);
    if (next.length === doc.lists.length) return { status: 404, body: { error: 'unknown list' } };
    doc.lists = next;
    if (doc.activeListId === id) doc.activeListId = next.length ? next[0].id : null;
    await deps.store.set(WL_KEY, doc);
    return { status: 200, body: { ok: true } };
}

// ---------- tabs (protected) ----------

function defaultTabs() {
    return { tabs: [], activeId: null };
}

export async function hTabsGet(deps) {
    const d = await deps.store.get(TABS_KEY);
    if (!d || !Array.isArray(d.tabs)) return { status: 200, body: defaultTabs() };
    return { status: 200, body: { tabs: d.tabs, activeId: d.activeId ?? null } };
}

export async function hTabsPut(body, deps) {
    const tabsIn = body?.tabs;
    if (!Array.isArray(tabsIn) || tabsIn.length > 30)
        return { status: 400, body: { error: 'tabs must be an array (max 30)' } };
    const tabs = [];
    for (const t of tabsIn) {
        const symbol = sanitizeSymbol(t?.symbol);
        const name = String(t?.name || '').slice(0, 60);
        if (!symbol) return { status: 400, body: { error: 'each tab needs a symbol' } };
        tabs.push({ id: t?.id ? String(t.id).slice(0, 64) : crypto.randomUUID(), name, symbol });
    }
    let activeId = body?.activeId ?? null;
    if (activeId != null) {
        activeId = String(activeId);
        if (!tabs.some((t) => t.id === activeId))
            return { status: 400, body: { error: 'activeId must match a tab' } };
    }
    const doc = { tabs, activeId };
    await deps.store.set(TABS_KEY, doc);
    return { status: 200, body: doc };
}

// ---------- breadth (GET public; POST protected; existing shapes) ----------

export async function hBreadthGet(params, deps) {
    const ex = params.exchange === 'nyse' ? 'nyse' : 'nasdaq';
    const d = await deps.store.get(BREATH_KEY);
    const records = Array.isArray(d?.records) ? d.records.filter((r) => r.exchange === ex) : [];
    return { status: 200, body: { exchange: ex, records } };
}

export async function hBreadthPost(body, deps) {
    const recs = (body && body.records) || [];
    if (!Array.isArray(recs) || recs.length > 2000)
        return { status: 400, body: { error: 'bad records' } };
    const clean = [];
    for (const r of recs) {
        if (!r || typeof r.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.d)) continue;
        if (r.exchange !== 'nasdaq' && r.exchange !== 'nyse') continue;
        const adv = Number(r.adv), dec = Number(r.dec);
        if (!Number.isFinite(adv) || !Number.isFinite(dec)) continue;
        const net = Number.isFinite(Number(r.net)) ? Number(r.net) : adv - dec;
        clean.push({ d: r.d, exchange: r.exchange, adv, dec, net });
    }
    if (!clean.length) return { status: 400, body: { error: 'no valid records' } };
    const d = await deps.store.get(BREATH_KEY);
    const prev = Array.isArray(d?.records) ? d.records : [];
    const map = new Map(prev.map((r) => [`${r.exchange}|${r.d}`, r]));
    for (const r of clean) map.set(`${r.exchange}|${r.d}`, r);
    const records = [...map.values()].sort((a, b) =>
        a.exchange === b.exchange ? (a.d < b.d ? -1 : 1) : (a.exchange < b.exchange ? -1 : 1));
    try {
        await deps.store.set(BREATH_KEY, { records });
    } catch {
        return { status: 500, body: { error: 'write failed' } };
    }
    return { status: 200, body: { ok: true, upserted: clean.length, total: records.length } };
}

// Additive breadth summary computed from the EOD snapshot + optional index daily bars + breadth history store.
export async function hBreadthSummary(deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const summary = computeSnapshotBreadth(snap, { indexBars: deps.indexBars || null });
    let history = { nasdaq: computeBreadthHistoryMetrics([]), nyse: computeBreadthHistoryMetrics([]) };
    try {
        const d = await deps.store.get(BREATH_KEY);
        const recs = Array.isArray(d?.records) ? d.records : [];
        history = {
            nasdaq: computeBreadthHistoryMetrics(recs.filter((r) => r.exchange === 'nasdaq')),
            nyse: computeBreadthHistoryMetrics(recs.filter((r) => r.exchange === 'nyse')),
        };
    } catch { /* no history store available */ }
    return { status: 200, body: { ...summary, history } };
}

// Cohesive Market Environment endpoint (Ticket 6, Reference Screen 2, additive v1.5).
export async function hMarketEnv(deps) {
    const snap = deps.getSnapshot();
    if (!snap) return { status: 503, body: { error: 'snapshot not ready' } };
    const breadth = computeSnapshotBreadth(snap, { indexBars: deps.indexBars || null });
    let history = { nasdaq: computeBreadthHistoryMetrics([]), nyse: computeBreadthHistoryMetrics([]) };
    try {
        const d = await deps.store.get(BREATH_KEY);
        const recs = Array.isArray(d?.records) ? d.records : [];
        history = {
            nasdaq: computeBreadthHistoryMetrics(recs.filter((r) => r.exchange === 'nasdaq')),
            nyse: computeBreadthHistoryMetrics(recs.filter((r) => r.exchange === 'nyse')),
        };
    } catch { /* no history store available */ }

    const sectors = buildGroupSummary(snap, { mode: 'sector', horizon: '1M', rankBy: 'rs', includeMembers: false });
    const treasury = deps.treasury || null;
    const regime = deriveMarketRegime(breadth, treasury);

    return {
        status: 200,
        body: {
            asOf: snap.asOf,
            universeId: snap.universeId || 'us-full-eod-v6',
            refreshStatus: snap.refreshStatus || 'full',
            source: deps.indexBars?.source ? `EOD Snapshot + ${deps.indexBars.source}` : 'EOD Snapshot',
            breadth: { ...breadth, history },
            regime,
            sectors,
            treasury,
            cot: deps.cot || null,
            macroSeries: deps.macroSeries || null,
            indexBarsSource: deps.indexBars?.source || null,
            indexBarsAsOf: deps.indexBars?.asOf || null,
            historyStatus: history.nasdaq.count >= 2
                ? { available: true, count: history.nasdaq.count, source: '/api/breadth' }
                : { available: false, count: history.nasdaq.count, reason: 'Cumulative A/D line requires >= 2 historical daily records posted to /api/breadth.' },
        },
    };
}

// ---------- snapshot refresh (protected) ----------
// deps.startRefresh(): worker → kicks off a background rebuild, returns {accepted:true};
// express → runs the real rebuild synchronously, returns {asOf,count}.
export async function hSnapshotRefresh(deps) {
    try {
        const r = await deps.startRefresh();
        if (r && r.accepted) return { status: 202, body: { ok: true, started: true } };
        return { status: 200, body: { ok: true, ...(r || {}) } };
    } catch (e) {
        return { status: 500, body: { error: 'refresh failed', detail: String(e.message || e).slice(0, 120) } };
    }
}

export { SCANS_KEY };
