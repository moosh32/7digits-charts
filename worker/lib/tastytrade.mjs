// tastytrade read-only live-data client (OAuth refresh-token grant, scope: read).
//
// Secrets come from Worker env only:
//   TASTYTRADE_CLIENT_ID      (optional, sent when present)
//   TASTYTRADE_CLIENT_SECRET  (required)
//   TASTYTRADE_REFRESH_TOKEN  (required)
// Secret/token values are never logged, never put in error messages, and
// upstream error bodies are never read or echoed (they could echo credentials).
//
// Flow (official docs, verified 2026-12-28):
//   POST https://api.tastyworks.com/oauth/token
//     JSON {grant_type:'refresh_token', refresh_token, client_secret, client_id?}
//     -> access token, 15 min
//   GET  https://api.tastyworks.com/api-quote-tokens  (Bearer access token)
//     -> {data:{token, 'dxlink-url', level}}  quote token, 24 h
// Both calls require a `User-Agent: product/version` header.

const API_BASE = 'https://api.tastyworks.com';
const USER_AGENT = '7DIGITS-Charts/1.0';
const ACCESS_TOKEN_DEFAULT_TTL_S = 900; // 15 min when expires_in is absent
const ACCESS_REFRESH_MARGIN_MS = 60_000; // refresh 60s before expiry
const QUOTE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 h
const QUOTE_REFRESH_MARGIN_MS = 5 * 60_000; // refresh 5 min before expiry

export class TastytradeError extends Error {
    constructor(code, message, status = null) {
        super(message);
        this.name = 'TastytradeError';
        this.code = code;
        this.status = status; // upstream HTTP status when relevant, else null
    }
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');

export function tastytradeConfigured(env) {
    return Boolean(clean(env?.TASTYTRADE_CLIENT_SECRET) && clean(env?.TASTYTRADE_REFRESH_TOKEN));
}

// Injectable fetch/clock so tests run fully offline with a mocked upstream.
export function createTastytradeClient({ env, fetchImpl = fetch, now = () => Date.now() } = {}) {
    let accessCache = null; // {token, expiresAt}
    let accessPending = null;
    let quoteCache = null; // {token, dxlinkUrl, level, expiresAt}
    let quotePending = null;

    const configured = () => tastytradeConfigured(env);

    function requireConfigured() {
        if (!configured()) {
            throw new TastytradeError('not_configured', 'tastytrade credentials are not configured');
        }
    }

    async function fetchJson(url, init, failCode, failMessage) {
        let res;
        try {
            res = await fetchImpl(url, init);
        } catch {
            // Never propagate the underlying error: it may embed request data.
            throw new TastytradeError('network_error', 'tastytrade request failed (network)');
        }
        if (!res || !res.ok) {
            // Do not read/echo the error body — it may contain credential echoes.
            throw new TastytradeError(failCode, failMessage, res ? res.status : null);
        }
        try {
            return await res.json();
        } catch {
            throw new TastytradeError('malformed_response', 'tastytrade returned a malformed response', res.status);
        }
    }

    async function exchangeAccessToken() {
        const body = {
            grant_type: 'refresh_token',
            refresh_token: clean(env.TASTYTRADE_REFRESH_TOKEN),
            client_secret: clean(env.TASTYTRADE_CLIENT_SECRET),
        };
        const clientId = clean(env.TASTYTRADE_CLIENT_ID);
        if (clientId) body.client_id = clientId;

        const json = await fetchJson(`${API_BASE}/oauth/token`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json',
                'user-agent': USER_AGENT,
            },
            body: JSON.stringify(body),
        }, 'token_exchange_failed', 'tastytrade token exchange failed');

        const data = json?.data && typeof json.data === 'object' ? json.data : json;
        const token = clean(data?.access_token);
        if (!token) {
            throw new TastytradeError('malformed_response', 'tastytrade token response had no access token');
        }
        const ttlS = Number(data?.expires_in);
        const ttlMs = (Number.isFinite(ttlS) && ttlS > 0 ? ttlS : ACCESS_TOKEN_DEFAULT_TTL_S) * 1000;
        accessCache = { token, expiresAt: now() + ttlMs };
        return accessCache;
    }

    async function getAccessToken() {
        requireConfigured();
        if (accessCache && now() < accessCache.expiresAt - ACCESS_REFRESH_MARGIN_MS) {
            return accessCache.token;
        }
        if (!accessPending) {
            accessPending = exchangeAccessToken().finally(() => { accessPending = null; });
        }
        const fresh = await accessPending;
        return fresh.token;
    }

    async function fetchQuoteToken() {
        const accessToken = await getAccessToken();
        const json = await fetchJson(`${API_BASE}/api-quote-tokens`, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                authorization: `Bearer ${accessToken}`,
                'user-agent': USER_AGENT,
            },
        }, 'quote_token_failed', 'tastytrade quote-token request failed');

        const data = json?.data && typeof json.data === 'object' ? json.data : json;
        const token = clean(data?.token);
        const dxlinkUrl = clean(data?.['dxlink-url'] || data?.dxlinkUrl || data?.dxlink_url);
        if (!token || !dxlinkUrl) {
            throw new TastytradeError('malformed_response', 'tastytrade quote-token response was incomplete');
        }
        quoteCache = {
            token,
            dxlinkUrl,
            level: typeof data?.level === 'string' ? data.level : null,
            expiresAt: now() + QUOTE_TOKEN_TTL_MS,
        };
        return quoteCache;
    }

    async function getQuoteToken() {
        requireConfigured();
        if (quoteCache && now() < quoteCache.expiresAt - QUOTE_REFRESH_MARGIN_MS) {
            return { ...quoteCache };
        }
        if (!quotePending) {
            quotePending = fetchQuoteToken().finally(() => { quotePending = null; });
        }
        const fresh = await quotePending;
        return { ...fresh };
    }

    // Honest status for the authenticated status route. Never includes tokens.
    async function getStatus() {
        const checkedAt = new Date(now()).toISOString();
        if (!configured()) {
            return { configured: false, ok: false, scope: 'read', checkedAt, error: 'not_configured' };
        }
        try {
            const q = await getQuoteToken();
            let dxlinkHost = null;
            try { dxlinkHost = new URL(q.dxlinkUrl).hostname; } catch { /* keep null */ }
            return {
                configured: true,
                ok: true,
                scope: 'read',
                dxlinkHost,
                level: q.level,
                checkedAt,
            };
        } catch (e) {
            const err = e instanceof TastytradeError
                ? e
                : new TastytradeError('unknown_error', 'tastytrade status check failed');
            return {
                configured: true,
                ok: false,
                scope: 'read',
                checkedAt,
                error: err.code,
                upstreamStatus: err.status,
            };
        }
    }

    return { configured, getAccessToken, getQuoteToken, getStatus };
}

// Shared per-isolate client so token caches survive across requests.
// Recreated if the configured secret values change (rotation), compared
// in memory only — values are never logged or exposed.
let shared = null;
let sharedKey = null;

export function getSharedTastytradeClient(env) {
    const key = [
        clean(env?.TASTYTRADE_CLIENT_ID),
        clean(env?.TASTYTRADE_CLIENT_SECRET),
        clean(env?.TASTYTRADE_REFRESH_TOKEN),
    ].join('\n');
    if (!shared || sharedKey !== key) {
        shared = createTastytradeClient({ env });
        sharedKey = key;
    }
    return shared;
}
