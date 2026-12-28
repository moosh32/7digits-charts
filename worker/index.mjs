// 7D Charts — Cloudflare Worker entry point.
// Single `fetch` handler implementing the frozen API contract
// (docs/api-contract.md). Web APIs only: no express, no node: imports.
// Static assets (frontend build + data/scan-snapshot.json + data/universe.json)
// are served from the configured `assets` directory (see wrangler.example.toml).
import { makeStore } from './lib/store.mjs';
import { requireApiAuth } from './lib/auth.mjs';
import {
    ensureSnapshot, snapshotStatus, publishSnapshot, peekSnapshot, loadSnapshot,
} from './lib/snapshot-state.mjs';
import * as H from './lib/handlers.mjs';
import * as A from './lib/alerts.mjs';
import * as P from './lib/plans.mjs';
import { getSharedTastytradeClient, TastytradeError } from './lib/tastytrade.mjs';

const json = (body, status = 200, extraHeaders = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
    });

// ---------- symbol universe (own-origin asset, memory-cached) ----------
let universeCache = null;
let universeAt = 0;
const UNIVERSE_TTL = 24 * 60 * 60 * 1000;

async function getUniverse(env, origin) {
    if (universeCache && Date.now() - universeAt < UNIVERSE_TTL) return universeCache;
    try {
        const r = await env.ASSETS.fetch(new Request(new URL('/data/universe.json', origin)));
        if (!r.ok) throw new Error(`universe asset ${r.status}`);
        const j = await r.json();
        if (!Array.isArray(j)) throw new Error('universe asset malformed');
        universeCache = j;
        universeAt = Date.now();
    } catch {
        universeCache = universeCache || [];
    }
    return universeCache;
}

const assetJsonCache = new Map();
async function getAssetJson(env, origin, relPath, fallback = null) {
    const hit = assetJsonCache.get(relPath);
    if (hit && Date.now() - hit.at < UNIVERSE_TTL) return hit.data;
    try {
        const r = await env.ASSETS.fetch(new Request(new URL(relPath, origin)));
        if (!r.ok) throw new Error(`${relPath} ${r.status}`);
        const j = await r.json();
        assetJsonCache.set(relPath, { data: j, at: Date.now() });
        return j;
    } catch {
        return hit?.data ?? fallback;
    }
}

async function readJson(request) {
    try {
        return await request.json();
    } catch {
        return { __badJson: true };
    }
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const { pathname } = url;
        const method = request.method.toUpperCase();
        const origin = url.origin;

        if (!pathname.startsWith('/api/')) {
            return json({ error: 'not found' }, 404);
        }

        // Snapshot + universe are lazy: cold start loads them, later requests
        // reuse memory (background refresh at most every 6h).
        let deps;
        try {
            await ensureSnapshot(env, origin, ctx);
            const [universe, sectorMeta, earnings, macroCalendar, holidays, treasury, indexBars, cot, macroSeries, rotationHistory] = await Promise.all([
                getUniverse(env, origin),
                getAssetJson(env, origin, '/data/sector-metadata.json', null),
                getAssetJson(env, origin, '/data/earnings.json', null),
                getAssetJson(env, origin, '/data/macro-calendar.json', null),
                getAssetJson(env, origin, '/data/market-holidays.json', null),
                getAssetJson(env, origin, '/data/treasury-yields.json', null),
                getAssetJson(env, origin, '/data/index-bars.json', null),
                getAssetJson(env, origin, '/data/cot.json', null),
                getAssetJson(env, origin, '/data/macro-series.json', null),
                getAssetJson(env, origin, '/data/rotation-history.json', null),
            ]);
            deps = {
                env,
                store: makeStore(env),
                getSnapshot: peekSnapshot,
                snapshotStatus,
                universe,
                sectorMeta,
                earnings,
                macroCalendar,
                holidays,
                treasury,
                indexBars,
                cot,
                macroSeries,
                rotationHistory,
                twelvedataKey: (env.TWELVEDATA_KEY || '').trim(),
                startRefresh: () => {
                    ctx.waitUntil((async () => {
                        const { buildSnapshot } = await import('./lib/scan-engine.mjs');
                        const snap = await buildSnapshot(peekSnapshot(), () => {});
                        await publishSnapshot(env, snap);
                    })().catch((e) => console.error('worker snapshot refresh failed:', e.message)));
                    return { accepted: true };
                },
            };
        } catch (e) {
            return json({ error: 'snapshot unavailable', detail: String(e.message || e).slice(0, 120) }, 503);
        }

        const need = (fn) => {
            const authErr = requireApiAuth(request, env);
            if (authErr) return json(authErr.body, authErr.status);
            return fn();
        };
        const qp = (k) => url.searchParams.get(k);

        try {
            // ----- market data (public) -----
            if (method === 'GET' && pathname === '/api/health') return json(...toTuple(H.hHealth(deps)));
            if (method === 'GET' && pathname === '/api/bars')
                return json(...toTuple(await H.hBars({ symbol: qp('symbol'), timeframe: qp('timeframe'), ext: qp('ext') }, deps)));
            if (method === 'GET' && pathname === '/api/news')
                return json(...toTuple(await H.hNews({ symbol: qp('symbol') }, deps)));
            if (method === 'GET' && pathname === '/api/search')
                return json(...toTuple(H.hSearch({ q: qp('q'), limit: qp('limit') }, deps)));
            if (method === 'GET' && pathname === '/api/quote')
                return json(...toTuple(await H.hQuote({ symbol: qp('symbol') }, deps)));
            if (method === 'GET' && pathname === '/api/quotes')
                return json(...toTuple(await H.hQuotes({ symbols: qp('symbols') }, deps)));

            if (method === 'GET' && pathname === '/api/wl-stats')
                return json(...toTuple(H.hWatchlistStats({ symbols: qp('symbols') }, deps)));
            if (method === 'GET' && pathname === '/api/symbol-info')
                return json(...toTuple(H.hSymbolInfo({ symbol: qp('symbol') }, deps)));
            if (method === 'GET' && pathname === '/api/symbol-peers')
                return json(...toTuple(H.hSymbolPeers({ symbol: qp('symbol'), sort: qp('sort'), limit: qp('limit') }, deps)));
            if (method === 'GET' && pathname === '/api/market-env')
                return json(...toTuple(await H.hMarketEnv(deps)));
            if (method === 'GET' && pathname === '/api/cot')
                return json(...toTuple(H.hCotGet(deps)));
            if (method === 'GET' && pathname === '/api/macro-series')
                return json(...toTuple(H.hMacroSeriesGet(deps)));
            if (method === 'GET' && pathname === '/api/themes/summary')
                return json(...toTuple(H.hThemesSummary({
                    mode: qp('mode'), horizon: qp('horizon'), rankBy: qp('rankBy'),
                    members: qp('members'), minMembers: qp('minMembers'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/rotation/sectors')
                return json(...toTuple(H.hSectorRotation({ benchmark: qp('benchmark') }, deps)));
            if (method === 'GET' && pathname === '/api/rotation/industries')
                return json(...toTuple(H.hIndustryRotation({
                    benchmark: qp('benchmark'), minMembers: qp('minMembers'), topN: qp('topN'),
                    keyMode: qp('keyMode'), quadrant: qp('quadrant'), q: qp('q'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/rotation/themes')
                return json(...toTuple(H.hThemeRotation({
                    benchmark: qp('benchmark'), quadrant: qp('quadrant'), q: qp('q'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/rotation/heating')
                return json(...toTuple(H.hHeatingUp({
                    scope: qp('scope'), minMembers: qp('minMembers'), limit: qp('limit'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/rotation/members')
                return json(...toTuple(H.hRotationMembers({
                    kind: qp('kind'), name: qp('name'), limit: qp('limit'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/etfs/strength')
                return json(...toTuple(H.hEtfStrength({
                    filter: qp('filter'), q: qp('q'), sort: qp('sort'), dir: qp('dir'),
                    group: qp('group'), minDvol: qp('minDvol'), minRs: qp('minRs'), limit: qp('limit'),
                }, deps)));
            if (method === 'GET' && pathname === '/api/earnings')
                return json(...toTuple(H.hEarningsGet(deps)));
            if (method === 'GET' && pathname === '/api/calendar/macro')
                return json(...toTuple(H.hMacroCalendarGet(deps)));
            if (method === 'GET' && pathname === '/api/calendar/holidays')
                return json(...toTuple(H.hHolidaysGet(deps)));
            if (method === 'GET' && pathname === '/api/snapshot/exclusions')
                return json(...toTuple(H.hExclusionsGet(deps)));

            // ----- scans -----
            if (method === 'POST' && pathname === '/api/scan/run') {
                const body = await readJson(request);
                if (body.__badJson) return json({ error: 'bad json' }, 400);
                return json(...toTuple(H.hCustomScanRun(body, deps)));
            }
            if (method === 'GET' && pathname === '/api/scans') return json(...toTuple(H.hScansList(deps)));

            const prebuilt = pathname.match(/^\/api\/scan\/([^/]+)$/);
            if (method === 'GET' && prebuilt)
                return json(...toTuple(H.hPrebuiltScan(decodeURIComponent(prebuilt[1]))));

            // ----- custom scans (protected) -----
            if (pathname === '/api/scans/custom' && method === 'GET')
                return need(async () => json(...toTuple(await H.hCustomList(deps))));
            if (pathname === '/api/scans/custom' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hCustomCreate(body, deps)));
                });
            const cus = pathname.match(/^\/api\/scans\/custom\/([^/]+)(\/run)?$/);
            if (cus && method === 'PUT' && !cus[2])
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hCustomUpdate(decodeURIComponent(cus[1]), body, deps)));
                });
            if (cus && method === 'DELETE' && !cus[2])
                return need(async () => json(...toTuple(await H.hCustomDelete(decodeURIComponent(cus[1]), deps))));
            if (cus && method === 'POST' && cus[2])
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hCustomRunSaved(decodeURIComponent(cus[1]), body, deps)));
                });

            // ----- watchlists v2 (protected) -----
            if (pathname === '/api/watchlists' && method === 'GET')
                return need(async () => json(...toTuple(await H.hWatchlistsGet(deps))));
            if (pathname === '/api/watchlists' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hWatchlistsCreate(body, deps)));
                });
            const wl = pathname.match(/^\/api\/watchlists\/([^/]+)$/);
            if (wl && method === 'PUT')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hWatchlistsUpdate(decodeURIComponent(wl[1]), body, deps)));
                });
            if (wl && method === 'DELETE')
                return need(async () => json(...toTuple(await H.hWatchlistsDelete(decodeURIComponent(wl[1]), deps))));

            // ----- tabs (protected) -----
            if (pathname === '/api/tabs' && method === 'GET')
                return need(async () => json(...toTuple(await H.hTabsGet(deps))));
            if (pathname === '/api/tabs' && method === 'PUT')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hTabsPut(body, deps)));
                });

            // ----- breadth -----
            if (pathname === '/api/breadth/summary' && method === 'GET')
                return json(...toTuple(await H.hBreadthSummary(deps)));
            if (pathname === '/api/breadth' && method === 'GET')
                return json(...toTuple(await H.hBreadthGet({ exchange: qp('exchange') }, deps)));
            if (pathname === '/api/breadth' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await H.hBreadthPost(body, deps)));
                });

            // ----- EOD alerts (protected) -----
            if (pathname === '/api/alerts' && method === 'GET')
                return need(async () => json(...toTuple(await A.hAlertsList(deps))));
            if (pathname === '/api/alerts' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await A.hAlertsCreate(body, deps)));
                });
            if (pathname === '/api/alerts/history' && method === 'GET')
                return need(async () => json(...toTuple(await A.hAlertsHistory(deps))));
            if (pathname === '/api/alerts/history' && method === 'DELETE')
                return need(async () => json(...toTuple(await A.hAlertsHistoryClear(deps))));
            if (pathname === '/api/alerts/evaluate' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    return json(...toTuple(await A.hAlertsEvaluate(body.__badJson ? {} : body, deps)));
                });
            const al = pathname.match(/^\/api\/alerts\/([^/]+)$/);
            if (al && method === 'PUT')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await A.hAlertsUpdate(decodeURIComponent(al[1]), body, deps)));
                });
            if (al && method === 'DELETE')
                return need(async () => json(...toTuple(await A.hAlertsDelete(decodeURIComponent(al[1]), deps))));

            // ----- Manual trade plans (protected; NO broker) -----
            if (pathname === '/api/plans' && method === 'GET')
                return need(async () => json(...toTuple(await P.hPlansGet(deps))));
            if (pathname === '/api/plans/settings' && method === 'PUT')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await P.hPlansSettingsPut(body, deps)));
                });
            if (pathname === '/api/plans' && method === 'POST')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await P.hPlansCreate(body, deps)));
                });
            const pl = pathname.match(/^\/api\/plans\/([^/]+)$/);
            if (pl && method === 'PUT')
                return need(async () => {
                    const body = await readJson(request);
                    if (body.__badJson) return json({ error: 'bad json' }, 400);
                    return json(...toTuple(await P.hPlansUpdate(decodeURIComponent(pl[1]), body, deps)));
                });
            if (pl && method === 'DELETE')
                return need(async () => json(...toTuple(await P.hPlansDelete(decodeURIComponent(pl[1]), deps))));

            // ----- snapshot refresh (protected) -----
            if (pathname === '/api/snapshot/refresh' && method === 'POST')
                return need(async () => json(...toTuple(await H.hSnapshotRefresh(deps))));

            // ----- tastytrade live data (read scope only) -----
            // Status is public and never carries tokens (configured/ok/host
            // only), so the owner can verify the connection without the
            // platform token. The quote token itself is handed only to the
            // authenticated caller, with no-store, for the DXLink socket.
            if (pathname === '/api/tastytrade/status' && method === 'GET') {
                const status = await getSharedTastytradeClient(env).getStatus();
                const code = status.ok ? 200 : (status.configured ? 502 : 503);
                return json(status, code, { 'cache-control': 'no-store' });
            }
            if (pathname === '/api/tastytrade/quote-token' && method === 'GET')
                return need(async () => {
                    try {
                        const q = await getSharedTastytradeClient(env).getQuoteToken();
                        return json({
                            token: q.token,
                            dxlinkUrl: q.dxlinkUrl,
                            level: q.level,
                            expiresAt: new Date(q.expiresAt).toISOString(),
                        }, 200, { 'cache-control': 'no-store' });
                    } catch (e) {
                        const err = e instanceof TastytradeError
                            ? e
                            : new TastytradeError('unknown_error', 'tastytrade quote-token request failed');
                        const code = err.code === 'not_configured' ? 503 : 502;
                        return json(
                            { error: err.code, upstreamStatus: err.status },
                            code,
                            { 'cache-control': 'no-store' },
                        );
                    }
                });

            return json({ error: 'not found' }, 404);
        } catch (e) {
            return json({ error: 'internal error', detail: String(e.message || e).slice(0, 120) }, 500);
        }
    },

    // Daily cron (see [triggers] in wrangler.example.toml): the refresh workflow
    // deploys a worker carrying the fresh snapshot asset; the cron then loads it
    // and evaluates every active alert. Re-runs are harmless: an alert is
    // checked at most once per snapshot asOf.
    async scheduled(event, env, ctx) {
        ctx.waitUntil((async () => {
            const origin = (env.PUBLIC_ORIGIN || 'https://sevend-charts.mooshkriss2005.workers.dev');
            await loadSnapshot(env, origin);
            const deps = { env, store: makeStore(env), getSnapshot: peekSnapshot };
            const r = await A.runAlertEvaluation(deps, { trigger: 'cron' });
            console.log('alerts cron', JSON.stringify({ status: r.status, fired: r.body.fired, checked: r.body.checked, asOf: r.body.snapshotAsOf }));
        })().catch((e) => console.error('alerts cron failed:', e.message)));
    },
};

// helper: {status, body} -> [body, status] for the json() responder
function toTuple(r) {
    return [r.body, r.status];
}
