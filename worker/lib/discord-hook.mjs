// discord-hook.mjs — Discord webhook delivery hook interface (DISABLED BY DEFAULT).
// Security contract:
//   - Webhook URL is read ONLY from server environment (`env.DISCORD_WEBHOOK_URL`). Never hardcoded or committed.
//   - Delivery only runs when BOTH `env.DISCORD_ALERTS_ENABLED === 'true'` AND `env.DISCORD_WEBHOOK_URL` is a valid Discord webhook URL.
//   - No test messages are sent automatically. Israel must explicitly approve and configure the secret before enabling.

const DISCORD_WEBHOOK_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

export function isDiscordEnabled(env = {}) {
  if (!env || env.DISCORD_ALERTS_ENABLED !== 'true') return false;
  const url = String(env.DISCORD_WEBHOOK_URL || '').trim();
  return DISCORD_WEBHOOK_RE.test(url);
}

export function formatDiscordAlertPayload(events = [], meta = {}) {
  const safeEvents = Array.isArray(events) ? events.slice(0, 10) : [];
  const asOf = meta.asOf ? String(meta.asOf).slice(0, 10) : 'unknown session';
  const trigger = meta.trigger || 'eod-snapshot';
  const lines = safeEvents.map((e) => {
    const px = e.actual?.price != null ? ` · Close $${e.actual.price}` : '';
    const chg = e.actual?.chg != null ? ` (${e.actual.chg >= 0 ? '+' : ''}${e.actual.chg}%)` : '';
    const note = e.note ? ` — ${e.note}` : '';
    return `• **${e.symbol}** ${e.label}${px}${chg}${note}`;
  });
  const extra = events.length > 10 ? `\n…and ${events.length - 10} more alert(s).` : '';
  return {
    username: '7-DIGITS Alerts',
    embeds: [
      {
        title: `${events.length} EOD Alert${events.length === 1 ? '' : 's'} Fired`,
        description: `${lines.join('\n')}${extra}`,
        color: 0xC9A227,
        footer: { text: `Snapshot ${asOf} · Trigger: ${trigger} · Not real-time` },
      },
    ],
  };
}

// Hook point invoked by runAlertEvaluation(). Returns structured status; never throws.
export async function dispatchDiscordAlerts(events = [], env = {}, meta = {}, fetchImpl = globalThis.fetch) {
  if (!Array.isArray(events) || !events.length) return { sent: false, reason: 'no_events' };
  if (env?.DISCORD_ALERTS_ENABLED !== 'true') return { sent: false, reason: 'disabled_by_config' };
  const url = String(env?.DISCORD_WEBHOOK_URL || '').trim();
  if (!DISCORD_WEBHOOK_RE.test(url)) return { sent: false, reason: 'invalid_or_missing_webhook_url' };
  if (typeof fetchImpl !== 'function') return { sent: false, reason: 'fetch_unavailable' };

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formatDiscordAlertPayload(events, meta)),
    });
    return res.ok
      ? { sent: true, status: res.status, count: events.length }
      : { sent: false, reason: `http_${res.status}`, status: res.status };
  } catch (e) {
    return { sent: false, reason: `network_${e?.name || 'error'}` };
  }
}
