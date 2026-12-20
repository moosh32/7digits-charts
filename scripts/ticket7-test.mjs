// ticket7-test.mjs — Unit tests for Ticket 7 Alerts Delivery, Discord Hook, Plan/Drawing Alert Specs,
// English alert labels, and daily breadth-history append.
// Usage: node scripts/ticket7-test.mjs   (zero network, zero real webhook calls)
import { isDiscordEnabled, formatDiscordAlertPayload, dispatchDiscordAlerts } from '../worker/lib/discord-hook.mjs';
import { ALERT_TYPES, alertLabel, extractHlineAlertsFromDrawings, planToAlertSpecs } from '../worker/lib/alerts.mjs';
import { appendBreadthHistoryRecord } from './refresh-all.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Zero Hebrew left in alerts module labels
ok('ALERT_TYPES and alertLabel are 100% English (zero Hebrew)',
  !/[\u0590-\u05FF]/.test(JSON.stringify(ALERT_TYPES))
  && !/[\u0590-\u05FF]/.test(alertLabel({ symbol: 'NVDA', type: 'price_up', value: 150 }))
  && alertLabel({ symbol: 'NVDA', type: 'price_up', value: 150 }) === 'NVDA crossed above 150');

// 2. Discord hook disabled by default & rejects invalid webhook URLs
const validHook = 'https://discord.com/api/webhooks/123456789/fake_token_never_used';
ok('Discord disabled by default when env empty', !isDiscordEnabled({}));
ok('Discord disabled when webhook present but DISCORD_ALERTS_ENABLED != true', !isDiscordEnabled({ DISCORD_WEBHOOK_URL: validHook }));
ok('Discord enabled only when flag === true AND valid webhook URL', isDiscordEnabled({ DISCORD_ALERTS_ENABLED: 'true', DISCORD_WEBHOOK_URL: validHook }));
ok('Discord rejects non-Discord URLs', !isDiscordEnabled({ DISCORD_ALERTS_ENABLED: 'true', DISCORD_WEBHOOK_URL: 'https://evil.example/hook' }));

const rDisabled = await dispatchDiscordAlerts([{ symbol: 'NVDA', label: 'NVDA crossed above 150' }], {}, {});
ok('dispatchDiscordAlerts returns disabled_by_config without calling fetch', rDisabled.sent === false && rDisabled.reason === 'disabled_by_config');

let calledUrl = null;
let calledBody = null;
const fakeFetch = async (url, opts) => { calledUrl = url; calledBody = JSON.parse(opts.body); return { ok: true, status: 204 }; };
const rSent = await dispatchDiscordAlerts(
  [{ symbol: 'NVDA', label: 'NVDA crossed above 150', actual: { price: 151.2, chg: 3.1 }, note: 'Breakout' }],
  { DISCORD_ALERTS_ENABLED: 'true', DISCORD_WEBHOOK_URL: validHook },
  { asOf: '2026-12-18T14:30:00Z', trigger: 'cron' },
  fakeFetch,
);
ok('dispatchDiscordAlerts sends properly formatted embed only when explicitly enabled',
  rSent.sent === true && calledUrl === validHook && calledBody?.embeds?.[0]?.title?.includes('1 EOD Alert'),
  JSON.stringify({ rSent, title: calledBody?.embeds?.[0]?.title }));

const payload = formatDiscordAlertPayload([{ symbol: 'AAPL', label: 'AAPL up 4%+' }], { asOf: '2026-12-18' });
ok('formatDiscordAlertPayload marks footer "Not real-time"', /Not real-time/i.test(payload.embeds[0].footer.text));

// 3. Vela horizontal-line drawing extractor ignores trendlines safely
const doc = {
  version: 1,
  drawings: [
    { id: 'd1', type: 'hline', anchors: [{ time: 1700000000000, price: 145.5 }] },
    { id: 'd2', type: 'hline', anchors: [{ time: 1700000000000, price: 132.0 }] },
    { id: 'd3', type: 'trendline', anchors: [{ time: 1, price: 100 }, { time: 2, price: 120 }] },
  ],
};
const hlines = extractHlineAlertsFromDrawings('NVDA', doc, 140);
ok('extractHlineAlertsFromDrawings extracts only hlines with correct above/below direction',
  hlines.length === 2 && hlines[0].type === 'price_up' && hlines[0].value === 145.5
  && hlines[1].type === 'price_down' && hlines[1].value === 132,
  JSON.stringify(hlines));

// 4. Plan -> Alert specs for long & short
const longSpecs = planToAlertSpecs({ symbol: 'NVDA', direction: 'long', entry: 145, stop: 136, targets: [165, 180] });
ok('planToAlertSpecs maps LONG entry=up, stop=down, targets=up',
  longSpecs.length === 4 && longSpecs[0].type === 'price_up' && longSpecs[1].type === 'price_down' && longSpecs[2].type === 'price_up');
const shortSpecs = planToAlertSpecs({ symbol: 'TSLA', direction: 'short', entry: 360, stop: 375, targets: [330] });
ok('planToAlertSpecs maps SHORT entry=down, stop=up, target=down',
  shortSpecs.length === 3 && shortSpecs[0].type === 'price_down' && shortSpecs[1].type === 'price_up' && shortSpecs[2].type === 'price_down');

// 5. Daily breadth-history append (dedup + sort)
const synthSnap = {
  asOf: '2026-12-18T14:30:00.000Z',
  feats: {
    A: { price: 10, avgV20: 200000, chg: 2 },
    B: { price: 20, avgV20: 300000, chg: -1 },
    C: { price: 30, avgV20: 500000, chg: 4 },
  },
};
const r1 = appendBreadthHistoryRecord(synthSnap, [{ d: '2026-12-17', exchange: 'nasdaq', adv: 100, dec: 80, net: 20 }], 'nasdaq');
const r2 = appendBreadthHistoryRecord(synthSnap, r1.records, 'nasdaq');
ok('appendBreadthHistoryRecord appends, sorts, and deduplicates by date',
  r1.records.length === 2 && r1.record.net === 1 && r2.records.length === 2,
  JSON.stringify({ r1: r1.record, len2: r2.records.length }));

console.log(`\nTicket 7 Delivery & Ops tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
