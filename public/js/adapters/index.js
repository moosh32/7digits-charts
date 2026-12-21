// adapters/index.js — Provider-agnostic data adapter layer for 7-DIGITS.
// Adapters: Quotes, Bars, Breadth, Alerts, Calendar.
// Swapping to a paid data provider (Polygon/Databento/FMP) only replaces adapter
// implementations — UI components consume the envelope contract unchanged.
import { makeEnvelope, pendingEnvelope, errorEnvelope } from './envelope.js';
import { computeIndexBarHealth, INDEX_SYMBOLS } from '../../../worker/lib/breadth-engine.mjs';

export { makeEnvelope, pendingEnvelope, errorEnvelope };

// ── 1. Quotes Adapter ──
// Tries /api/quotes first; falls back explicitly to /api/wl-stats (EOD Snapshot)
// for any symbol not returned by live quotes — always labeling source + asOf honestly.
export class QuotesAdapter {
  constructor(api) {
    this.api = api;
  }

  async getBatch(symbols = [], { preferSnapshotFirst = false, liveTimeoutMs = 2500 } = {}) {
    const clean = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].slice(0, 100);
    if (!clean.length) {
      return makeEnvelope({ data: {}, asOf: null, source: 'No symbols requested', delayed: false, status: 'live' });
    }

    const [stats, live] = await Promise.all([
      this.api.wlStats(clean).catch(() => ({})),
      preferSnapshotFirst ? Promise.resolve({}) : this.api.quotes(clean, { timeoutMs: liveTimeoutMs }).catch(() => ({})),
    ]);

    const merged = {};
    let hasLive = false;
    let hasSnapshot = false;
    let snapshotAsOf = null;
    let liveAsOf = null;
    const liveSources = new Set();
    const nowIso = new Date().toISOString();

    for (const sym of clean) {
      const lq = live?.[sym];
      const st = stats?.[sym];
      if (st?.asOf && !snapshotAsOf) snapshotAsOf = st.asOf;

      if (lq && typeof lq.price === 'number') {
        hasLive = true;
        const lqSrc = lq.source || 'Nasdaq Daily Quote';
        const lqAsOf = lq.asOf || nowIso;
        liveSources.add(lqSrc);
        if (!liveAsOf || lqAsOf > liveAsOf) liveAsOf = lqAsOf;
        merged[sym] = {
          symbol: sym,
          name: st?.name || sym,
          price: lq.price,
          changePct: lq.changePct ?? st?.changePct ?? null,
          prevClose: st?.prevClose ?? null,
          gapPct: st?.gapPct ?? null,
          dayHigh: lq.dayHigh ?? null,
          dayLow: lq.dayLow ?? null,
          volume: lq.volume ?? st?.volume ?? null,
          relVol: st?.relVol ?? null,
          atrPct: st?.atrPct ?? null,
          distHigh52Pct: st?.distHigh52Pct ?? null,
          newHigh52: Boolean(st?.newHigh52),
          extendedHours: false,
          source: lqSrc,
          asOf: lqAsOf,
          delayed: true,
        };
      } else if (st && typeof st.price === 'number') {
        hasSnapshot = true;
        merged[sym] = {
          symbol: sym,
          name: st.name || sym,
          price: st.price,
          changePct: st.changePct ?? null,
          prevClose: st.prevClose ?? null,
          gapPct: st.gapPct ?? null,
          dayHigh: null,
          dayLow: null,
          volume: st.volume ?? null,
          relVol: st.relVol ?? null,
          atrPct: st.atrPct ?? null,
          distHigh52Pct: st.distHigh52Pct ?? null,
          newHigh52: Boolean(st.newHigh52),
          extendedHours: false,
          source: 'EOD Snapshot',
          asOf: st.asOf || null,
          delayed: true,
        };
      }
    }

    if (!Object.keys(merged).length) {
      return errorEnvelope('Quotes / EOD Snapshot', 'No quotes or snapshot stats returned.');
    }

    const liveLabel = liveSources.size === 1 ? [...liveSources][0] : 'Live EOD Quotes';
    const source = hasLive && hasSnapshot
      ? `${liveLabel} + EOD Snapshot`
      : hasLive
        ? liveLabel
        : 'EOD Snapshot';

    return makeEnvelope({
      data: merged,
      asOf: hasLive ? (liveAsOf || nowIso) : snapshotAsOf,
      source,
      delayed: true,
      delayMinutes: hasLive ? 15 : null,
      status: hasLive ? 'live' : 'snapshot',
    });
  }

  getExtendedHoursMovers() {
    // Current free feeds do not provide pre-market / after-hours prints.
    return pendingEnvelope(
      'Extended-hours quote feed (e.g., Polygon / Databento / TwelveData Pro)',
      'Free EOD sources do not provide pre-market or after-hours prints.',
    );
  }
}

// ── 2. Bars Adapter ──
export class BarsAdapter {
  constructor(api) {
    this.api = api;
  }

  async getBars(symbol, timeframe = 'D', { timeoutMs } = {}) {
    try {
      const res = await this.api.bars(symbol, timeframe, timeoutMs ? { timeoutMs } : undefined);
      const bars = Array.isArray(res?.bars) ? res.bars : [];
      if (!bars.length) {
        return errorEnvelope('Bars API (/api/bars)', `No bars returned for ${symbol} (${timeframe}).`);
      }
      const last = bars[bars.length - 1];
      const asOf = res.asOf || (typeof last?.time === 'number' ? new Date(last.time).toISOString() : null);
      return makeEnvelope({
        data: { symbol: res.symbol || symbol, timeframe: res.timeframe || timeframe, bars, count: bars.length },
        asOf,
        source: res.source || (['D', 'W', 'M'].includes(timeframe) ? 'Nasdaq / Yahoo EOD Bars' : 'Yahoo / TwelveData Intraday'),
        delayed: res.delayed ?? true,
        delayMinutes: ['D', 'W', 'M'].includes(timeframe) ? null : 15,
        status: 'live',
      });
    } catch (e) {
      return errorEnvelope('Bars API (/api/bars)', e?.message || 'Bars unavailable');
    }
  }
}

// ── 3. Breadth Adapter ──
export class BreadthAdapter {
  constructor(api, barsAdapter) {
    this.api = api;
    this.bars = barsAdapter;
  }

  async getSummary({ enrichIndexBars = true } = {}) {
    let summary;
    try {
      summary = await this.api.breadthSummary();
    } catch (e) {
      return errorEnvelope('Breadth Engine (/api/breadth/summary)', e?.message || 'Breadth summary unavailable');
    }

    // Best-effort enrichment of SPY/QQQ/IWM 21E + 25-day distribution days from live daily bars.
    // Bounded timeout guarantees upstream bar failures never stall UI or clog browser sockets.
    const enrichedIndices = { ...(summary.indices || {}) };
    let barsEnriched = false;

    if (enrichIndexBars && this.bars) {
      await Promise.all(INDEX_SYMBOLS.map(async (sym) => {
        const res = await this.bars.getBars(sym, 'D', { timeoutMs: 2500 });
        if (res.ok && res.data?.bars?.length) {
          const health = computeIndexBarHealth(sym, res.data.bars);
          if (health) {
            enrichedIndices[sym] = {
              ...(enrichedIndices[sym] || {}),
              ...health,
            };
            barsEnriched = true;
          }
        }
      }));
    }

    return makeEnvelope({
      data: { ...summary, indices: enrichedIndices },
      asOf: summary.asOf || null,
      source: barsEnriched ? 'EOD Snapshot + Daily Bars' : 'EOD Snapshot',
      delayed: true,
      delayMinutes: null,
      status: 'snapshot',
    });
  }
}

// ── 4. Alerts Adapter ──
export class AlertsAdapter {
  constructor(api) {
    this.api = api;
  }

  async getRecentFired() {
    if (!this.api.state?.serverOk) {
      return pendingEnvelope(
        'Server Sync (API Bearer Token)',
        'EOD alerts are evaluated server-side. Configure Bearer token to inspect fired alerts.',
      );
    }
    try {
      const [listRes, histRes] = await Promise.all([
        this.api.alertsList(),
        this.api.alertsHistory(),
      ]);
      const alerts = Array.isArray(listRes?.alerts) ? listRes.alerts : [];
      const events = Array.isArray(histRes?.events) ? histRes.events : [];
      const activeCount = alerts.filter((a) => a.status === 'active').length;
      const asOf = listRes?.state?.lastRunAt || listRes?.snapshotAsOf || events[0]?.firedAt || null;
      return makeEnvelope({
        data: { alerts, events, activeCount, state: listRes?.state || null },
        asOf,
        source: '7-DIGITS EOD Alerts Store',
        delayed: true,
        delayMinutes: null,
        status: 'live',
      });
    } catch (e) {
      return errorEnvelope('7-DIGITS EOD Alerts Store', e?.message || 'Failed to load alerts');
    }
  }
}

// ── 5. Calendar Adapter (Earnings wired to real Nasdaq calendar; Macro stays honest pending) ──
export class CalendarAdapter {
  constructor(api = null) {
    this.api = api;
  }

  async getReportsToday(now = new Date()) {
    if (!this.api || typeof this.api.earnings !== 'function') {
      return pendingEnvelope(
        'Earnings calendar feed (planned: FMP / Polygon / Nasdaq Earnings API)',
        'No earnings calendar provider is wired in the repository yet. Once connected, reports will filter to your watchlists and RS 80+ leaders.',
      );
    }
    try {
      const doc = await this.api.earnings();
      if (!doc?.available || !doc.byDate) {
        return pendingEnvelope(
          doc?.source || 'Nasdaq Earnings Calendar',
          doc?.reason || 'Earnings snapshot not available yet.',
        );
      }
      const todayStr = now.toISOString().slice(0, 10);
      const allDates = Object.keys(doc.byDate).sort();
      const targetDate = doc.byDate[todayStr]?.length ? todayStr : allDates.find((d) => d >= todayStr) || null;
      const items = targetDate ? (doc.byDate[targetDate] || []) : [];
      return makeEnvelope({
        data: { date: targetDate, isToday: targetDate === todayStr, items, windowStart: doc.windowStart, windowEnd: doc.windowEnd, uniqueSymbols: doc.uniqueSymbols },
        asOf: doc.asOf,
        source: doc.source || 'Nasdaq Earnings Calendar',
        delayed: false,
        status: 'live',
      });
    } catch (e) {
      return pendingEnvelope(
        'Nasdaq Earnings Calendar (/api/earnings)',
        e?.message || 'Unable to reach earnings calendar endpoint.',
      );
    }
  }

  async getMacroToday(now = new Date()) {
    if (!this.api || typeof this.api.macroCalendar !== 'function') {
      return pendingEnvelope(
        'Macroeconomic calendar feed (planned: FRED / TradingEconomics / Finnhub)',
        'No macroeconomic release calendar provider is wired in the repository yet. Once connected, US high & medium impact releases will appear chronologically in ET.',
      );
    }
    try {
      const doc = await this.api.macroCalendar();
      if (!doc?.available || !doc.byDate) {
        return pendingEnvelope(
          doc?.source || 'Nasdaq Economic Calendar',
          doc?.reason || 'Macro calendar snapshot not available yet.',
        );
      }
      const todayStr = now.toISOString().slice(0, 10);
      const allDates = Object.keys(doc.byDate).sort();
      const targetDate = doc.byDate[todayStr]?.length ? todayStr : allDates.find((d) => d >= todayStr) || null;
      const raw = targetDate ? (doc.byDate[targetDate] || []) : [];
      const usItems = raw.filter((e) => e.country === 'United States' && (e.impact === 'high' || e.impact === 'medium'));
      const items = usItems.length ? usItems : raw.filter((e) => e.country === 'United States');
      return makeEnvelope({
        data: {
          kind: 'macro',
          date: targetDate,
          isToday: targetDate === todayStr,
          items,
          totalEvents: doc.totalEvents,
          highImpactCount: doc.highImpactCount,
        },
        asOf: doc.asOf,
        source: doc.source || 'Nasdaq Economic Calendar',
        delayed: false,
        status: 'live',
      });
    } catch (e) {
      return pendingEnvelope(
        'Nasdaq Economic Calendar (/api/calendar/macro)',
        e?.message || 'Unable to reach macro calendar endpoint.',
      );
    }
  }
}

export function createDataAdapters(api) {
  const quotes = new QuotesAdapter(api);
  const bars = new BarsAdapter(api);
  const breadth = new BreadthAdapter(api, bars);
  const alerts = new AlertsAdapter(api);
  const calendar = new CalendarAdapter(api);
  return { quotes, bars, breadth, alerts, calendar };
}
