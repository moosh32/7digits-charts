// tastytrade-test.mjs — Unit tests for the tastytrade read-only live-data client.
// Usage: node scripts/tastytrade-test.mjs   (mocked fetch, fake clock, no network)
// All credential values below are fake test fixtures, never real secrets.
import { readFileSync } from 'node:fs';
import {
  createTastytradeClient,
  tastytradeConfigured,
  TastytradeError,
} from '../worker/lib/tastytrade.mjs';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

const ENV = {
  TASTYTRADE_CLIENT_ID: 'test-client-id',
  TASTYTRADE_CLIENT_SECRET: 'test-client-secret',
  TASTYTRADE_REFRESH_TOKEN: 'test-refresh-token',
};
const SECRET_STRINGS = [ENV.TASTYTRADE_CLIENT_SECRET, ENV.TASTYTRADE_REFRESH_TOKEN, 'test-access-token', 'test-quote-token'];
const leaks = (v) => SECRET_STRINGS.some((s) => JSON.stringify(v ?? '').includes(s));

// Mock upstream: records calls, answers token + quote-token endpoints.
function mockUpstream({ expiresIn = 900, failToken = 0, failQuote = 0, networkThrow = false } = {}) {
  const calls = [];
  let tokenSeq = 0;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (networkThrow) throw new Error(`boom ${ENV.TASTYTRADE_CLIENT_SECRET} ${ENV.TASTYTRADE_REFRESH_TOKEN}`);
    if (url.endsWith('/oauth/token')) {
      if (failToken) {
        return {
          ok: false,
          status: failToken,
          json: async () => ({ error: `bad ${ENV.TASTYTRADE_CLIENT_SECRET} ${ENV.TASTYTRADE_REFRESH_TOKEN}` }),
        };
      }
      tokenSeq++;
      const body = { access_token: tokenSeq === 1 ? 'test-access-token' : `test-access-token-${tokenSeq}`, token_type: 'Bearer' };
      if (expiresIn !== null) body.expires_in = expiresIn;
      return { ok: true, status: 200, json: async () => body };
    }
    if (url.endsWith('/api-quote-tokens')) {
      if (failQuote) return { ok: false, status: failQuote, json: async () => ({ error: 'nope test-access-token' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { token: 'test-quote-token', 'dxlink-url': 'wss://tasty-openapi-ws.dxfeed.com/realtime', level: 'api' } }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { calls, fetchImpl };
}

// ── 1. configured() ──
ok('configured with secret+refresh', tastytradeConfigured(ENV) === true);
ok('configured without client_id (optional)', tastytradeConfigured({ TASTYTRADE_CLIENT_SECRET: 'x', TASTYTRADE_REFRESH_TOKEN: 'y' }) === true);
ok('not configured without secret', tastytradeConfigured({ TASTYTRADE_REFRESH_TOKEN: 'y' }) === false);
ok('not configured without refresh token', tastytradeConfigured({ TASTYTRADE_CLIENT_SECRET: 'x' }) === false);
ok('not configured with blank values', tastytradeConfigured({ TASTYTRADE_CLIENT_SECRET: '  ', TASTYTRADE_REFRESH_TOKEN: '' }) === false);
ok('not configured with empty env', tastytradeConfigured({}) === false && tastytradeConfigured(undefined) === false);

// ── 2. Token exchange request shape + quote token parse ──
{
  let t = 1_700_000_000_000;
  const up = mockUpstream();
  const client = createTastytradeClient({ env: ENV, fetchImpl: up.fetchImpl, now: () => t });

  const q = await client.getQuoteToken();
  ok('quote token parsed', q.token === 'test-quote-token');
  ok('dxlink url parsed from dxlink-url', q.dxlinkUrl === 'wss://tasty-openapi-ws.dxfeed.com/realtime');
  ok('level parsed', q.level === 'api');
  ok('quote expiresAt = +24h', q.expiresAt === t + 24 * 60 * 60 * 1000);

  const tokenCall = up.calls.find((c) => c.url.endsWith('/oauth/token'));
  ok('token endpoint URL', tokenCall.url === 'https://api.tastyworks.com/oauth/token');
  ok('token exchange is POST', tokenCall.init.method === 'POST');
  ok('token exchange User-Agent product/version', tokenCall.init.headers['user-agent'] === '7DIGITS-Charts/1.0');
  ok('token exchange JSON content-type', tokenCall.init.headers['content-type'] === 'application/json');
  const sent = JSON.parse(tokenCall.init.body);
  ok('exchange body grant_type', sent.grant_type === 'refresh_token');
  ok('exchange body refresh_token', sent.refresh_token === ENV.TASTYTRADE_REFRESH_TOKEN);
  ok('exchange body client_secret', sent.client_secret === ENV.TASTYTRADE_CLIENT_SECRET);
  ok('exchange body client_id included when present', sent.client_id === ENV.TASTYTRADE_CLIENT_ID);

  const quoteCall = up.calls.find((c) => c.url.endsWith('/api-quote-tokens'));
  ok('quote endpoint URL', quoteCall.url === 'https://api.tastyworks.com/api-quote-tokens');
  ok('quote call Bearer access token', quoteCall.init.headers.authorization === 'Bearer test-access-token');
  ok('quote call User-Agent', quoteCall.init.headers['user-agent'] === '7DIGITS-Charts/1.0');

  // ── 3. Cache reuse ──
  const before = up.calls.length;
  await client.getAccessToken();
  await client.getQuoteToken();
  ok('access+quote caches reused (no new upstream calls)', up.calls.length === before);

  // ── 4. Status shape, no tokens ──
  const status = await client.getStatus();
  ok('status ok', status.ok === true && status.configured === true && status.scope === 'read');
  ok('status dxlinkHost', status.dxlinkHost === 'tasty-openapi-ws.dxfeed.com');
  ok('status level + checkedAt', status.level === 'api' && status.checkedAt === new Date(t).toISOString());
  ok('status carries no secret/token values', !leaks(status));

  // ── 5. Access-token expiry refresh (60s margin) ──
  t += (900 - 61) * 1000; // still inside cache window
  await client.getAccessToken();
  ok('access token reused until 60s before expiry', up.calls.filter((c) => c.url.endsWith('/oauth/token')).length === 1);
  t += 2 * 1000; // now inside the 60s margin
  const fresh = await client.getAccessToken();
  ok('access token refreshed inside margin', fresh === 'test-access-token-2'
    && up.calls.filter((c) => c.url.endsWith('/oauth/token')).length === 2);
}

// ── 6. Missing expires_in defaults to 900s ──
{
  let t = 1_700_000_000_000;
  const up = mockUpstream({ expiresIn: null });
  const client = createTastytradeClient({ env: ENV, fetchImpl: up.fetchImpl, now: () => t });
  await client.getAccessToken();
  t += 800 * 1000;
  await client.getAccessToken();
  ok('default 900s TTL: reused at +800s', up.calls.length === 1);
  t += 50 * 1000; // +850s, past 900-60 margin
  await client.getAccessToken();
  ok('default 900s TTL: refreshed at +850s', up.calls.length === 2);
}

// ── 7. client_id omitted when absent ──
{
  const up = mockUpstream();
  const env = { TASTYTRADE_CLIENT_SECRET: ENV.TASTYTRADE_CLIENT_SECRET, TASTYTRADE_REFRESH_TOKEN: ENV.TASTYTRADE_REFRESH_TOKEN };
  const client = createTastytradeClient({ env, fetchImpl: up.fetchImpl, now: () => 0 });
  await client.getAccessToken();
  const sent = JSON.parse(up.calls[0].init.body);
  ok('client_id omitted when not configured', !('client_id' in sent));
}

// ── 8. Error redaction ──
{
  const up = mockUpstream({ failToken: 400 });
  const client = createTastytradeClient({ env: ENV, fetchImpl: up.fetchImpl, now: () => 0 });
  let err = null;
  try { await client.getAccessToken(); } catch (e) { err = e; }
  ok('token failure is typed', err instanceof TastytradeError && err.code === 'token_exchange_failed' && err.status === 400);
  ok('token failure leaks no secrets/body', err && !leaks(err.message) && !leaks(err.code));

  const status = await client.getStatus();
  ok('status reports honest upstream failure', status.ok === false && status.configured === true
    && status.error === 'token_exchange_failed' && status.upstreamStatus === 400);
  ok('failure status leaks nothing', !leaks(status));
}
{
  const up = mockUpstream({ failQuote: 403 });
  const client = createTastytradeClient({ env: ENV, fetchImpl: up.fetchImpl, now: () => 0 });
  let err = null;
  try { await client.getQuoteToken(); } catch (e) { err = e; }
  ok('quote failure is typed', err instanceof TastytradeError && err.code === 'quote_token_failed' && err.status === 403);
  ok('quote failure leaks no tokens', err && !leaks(err.message));
}
{
  const up = mockUpstream({ networkThrow: true });
  const client = createTastytradeClient({ env: ENV, fetchImpl: up.fetchImpl, now: () => 0 });
  let err = null;
  try { await client.getAccessToken(); } catch (e) { err = e; }
  ok('network failure is typed', err instanceof TastytradeError && err.code === 'network_error');
  ok('network failure redacts underlying error', err && !leaks(err.message));
}

// ── 9. Unconfigured ──
{
  const up = mockUpstream();
  const client = createTastytradeClient({ env: {}, fetchImpl: up.fetchImpl, now: () => 0 });
  let err = null;
  try { await client.getQuoteToken(); } catch (e) { err = e; }
  ok('unconfigured throws not_configured', err instanceof TastytradeError && err.code === 'not_configured');
  ok('unconfigured never calls upstream', up.calls.length === 0);
  const status = await client.getStatus();
  ok('unconfigured status honest', status.configured === false && status.ok === false && status.error === 'not_configured');
}

// ── 10. Worker route wiring (source-level: auth + no-store, no token on status) ──
{
  const src = readFileSync(new URL('../worker/index.mjs', import.meta.url), 'utf8');
  ok('status route public (no need() auth, no tokens)', !/pathname === '\/api\/tastytrade\/status'[\s\S]{0,80}return need\(/.test(src));
  ok('quote-token route behind need() auth', /pathname === '\/api\/tastytrade\/quote-token'[\s\S]{0,80}return need\(/.test(src));
  ok('quote-token route sets no-store', src.includes("'cache-control': 'no-store'"));
  ok('json() supports extra headers', /const json = \(body, status = 200, extraHeaders = \{\}\)/.test(src));
}

console.log(`\ntastytrade: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
