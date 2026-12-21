// calendar-engine.mjs — Pure, framework-free helpers for Ticket 6 Calendar (Earnings + Macro + Holidays).
// Enriches Nasdaq Earnings Calendar rows with live snapshot RS Rating / sector / industry / marketCap
// and exposes deterministic filter helpers shared across backend, UI, and unit tests.

export const MCAP_BANDS = Object.freeze({
  all: { label: 'All Caps', min: 0, max: Infinity },
  mega: { label: 'Mega ($200B+)', min: 200e9, max: Infinity },
  large: { label: 'Large ($10B–$200B)', min: 10e9, max: 200e9 },
  mid: { label: 'Mid ($2B–$10B)', min: 2e9, max: 10e9 },
  small: { label: 'Small (<$2B)', min: 0, max: 2e9 },
});

export function enrichEarningsDoc(earningsDoc, snap, sectorMeta, rsMap = null) {
  if (!earningsDoc || !earningsDoc.byDate) {
    return {
      available: false,
      source: 'Nasdaq Earnings Calendar',
      asOf: null,
      byDate: {},
      bySymbol: {},
      reason: 'Earnings snapshot not generated yet. Run: node scripts/refresh-metadata-and-earnings.mjs',
    };
  }
  const feats = snap?.feats || {};
  const metaBySym = sectorMeta?.bySymbol || {};
  const byDate = {};
  for (const [dt, rows] of Object.entries(earningsDoc.byDate)) {
    byDate[dt] = (rows || []).map((ev) => {
      const f = feats[ev.symbol];
      const m = metaBySym[ev.symbol];
      const mcap = ev.marketCap || f?.mcap || m?.mcap || null;
      return {
        ...ev,
        marketCap: mcap && mcap > 0 ? mcap : null,
        sector: f?.sector || m?.sector || null,
        industry: f?.industry || m?.industry || null,
        rsRating: rsMap ? (rsMap.get(ev.symbol) ?? null) : null,
        price: f?.price != null ? +f.price.toFixed(2) : null,
        changePct: f?.chg != null ? +f.chg.toFixed(2) : null,
      };
    });
  }
  return {
    available: true,
    ...earningsDoc,
    byDate,
  };
}

export function filterEarningsEvents(events = [], opts = {}) {
  const timing = String(opts.timing || 'all').toUpperCase(); // 'ALL' | 'BMO' | 'AMC' | 'TBD'
  const wlOnly = Boolean(opts.watchlistOnly);
  const wlSet = opts.watchlistSet instanceof Set ? opts.watchlistSet : new Set(opts.watchlistSet || []);
  const rsMin = opts.rsMin != null ? Number(opts.rsMin) : null;
  const sector = opts.sector && opts.sector !== 'all' ? opts.sector : null;
  const band = MCAP_BANDS[opts.mcapBand] || MCAP_BANDS.all;

  return events.filter((ev) => {
    if (timing !== 'ALL' && String(ev.time || 'TBD').toUpperCase() !== timing) return false;
    if (wlOnly && !wlSet.has(ev.symbol)) return false;
    if (rsMin != null && Number.isFinite(rsMin) && (ev.rsRating == null || ev.rsRating < rsMin)) return false;
    if (sector && ev.sector !== sector) return false;
    if (opts.mcapBand && opts.mcapBand !== 'all') {
      const mc = ev.marketCap;
      if (mc == null || !Number.isFinite(mc) || mc < band.min || mc >= band.max) return false;
    }
    return true;
  });
}

export function filterMacroEvents(events = [], opts = {}) {
  const impact = String(opts.impact || 'all').toLowerCase(); // 'all' | 'medium' | 'high'
  const scope = String(opts.scope || 'us').toLowerCase(); // 'us' | 'major' | 'all'
  const rank = { low: 1, medium: 2, high: 3 };
  const minRank = impact === 'high' ? 3 : impact === 'medium' ? 2 : 1;

  return events.filter((ev) => {
    if ((rank[ev.impact] || 1) < minRank) return false;
    if (scope === 'us' && ev.country !== 'United States') return false;
    if (scope === 'major' && !ev.major) return false;
    return true;
  });
}

export function getUpcomingHolidays(holidaysDoc, todayIso = new Date().toISOString().slice(0, 10), limit = 10) {
  if (!holidaysDoc?.items?.length) return [];
  return holidaysDoc.items.filter((h) => h.date >= todayIso).slice(0, limit);
}
