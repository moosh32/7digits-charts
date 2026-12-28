// snapshot-store.js — Single canonical EOD snapshot metadata & quote store.
// Guarantees identical close/prevClose/changePct/asOf/exclusion counts across
// Topbar, Workspace Watchlist, Symbol Details, Game Plan, Screener, and Settings.
// Pure helpers exported for Node unit tests (zero DOM or network required).

export function computeExclusionBreakdown(exclusionsObj) {
  let stock = 0;
  let etf = 0;
  let other = 0;
  if (exclusionsObj && typeof exclusionsObj === 'object') {
    for (const v of Object.values(exclusionsObj)) {
      const t = String(v?.type || v?.assetType || 'stock').toLowerCase();
      if (t === 'etf') etf++;
      else if (t === 'stock') stock++;
      else other++;
    }
  }
  return { stock, etf, other, total: stock + etf + other };
}

export function normalizeSnapshotMeta(raw = {}) {
  const snap = raw.snapshot || raw;
  const stockCount = Number.isFinite(snap.count) ? snap.count : null;
  const etfCount = Number.isFinite(snap.etfCount) ? snap.etfCount : 0;
  const exclBreakdown = snap.exclusionsByType && typeof snap.exclusionsByType === 'object'
    ? {
        stock: Number(snap.exclusionsByType.stock) || 0,
        etf: Number(snap.exclusionsByType.etf) || 0,
        other: Number(snap.exclusionsByType.other) || 0,
        total: Number(snap.exclusionsTotal ?? snap.exclusionsByType.total) || 0,
      }
    : {
        stock: Number(snap.exclusionsTotal) || 0,
        etf: 0,
        other: 0,
        total: Number(snap.exclusionsTotal) || 0,
      };
  if (exclBreakdown.total === 0 && (exclBreakdown.stock + exclBreakdown.etf + exclBreakdown.other) > 0) {
    exclBreakdown.total = exclBreakdown.stock + exclBreakdown.etf + exclBreakdown.other;
  }
  const asOf = snap.asOf || null;
  const sessionDate = asOf ? String(asOf).slice(0, 10) : null;
  return {
    asOf,
    sessionDate,
    count: stockCount,
    etfCount,
    universeId: snap.universeId || 'us-eod-legacy',
    refreshStatus: snap.refreshStatus || 'full',
    metadataSource: snap.metadataSource || null,
    exclusionsTotal: exclBreakdown.total,
    exclusionsStock: exclBreakdown.stock,
    exclusionsEtf: exclBreakdown.etf,
    source: 'EOD Snapshot',
  };
}

export function formatExclusionSummary(meta) {
  if (!meta || !meta.exclusionsTotal) return '0 excluded';
  if (meta.exclusionsStock > 0 && meta.exclusionsEtf > 0) {
    return `${meta.exclusionsStock} stocks + ${meta.exclusionsEtf} ETFs excluded (${meta.exclusionsTotal} total)`;
  }
  if (meta.exclusionsStock > 0) {
    return `${meta.exclusionsStock} stock${meta.exclusionsStock === 1 ? '' : 's'} excluded`;
  }
  if (meta.exclusionsEtf > 0) {
    return `${meta.exclusionsEtf} ETF${meta.exclusionsEtf === 1 ? '' : 's'} excluded`;
  }
  return `${meta.exclusionsTotal} excluded`;
}

// Compare bar session date vs canonical EOD snapshot session date.
// Returns an explicit honest divergence label when schedules differ.
export function describeDateParity(barAsOf, snapshotAsOf) {
  const bDate = barAsOf ? String(barAsOf).slice(0, 10) : null;
  const sDate = snapshotAsOf ? String(snapshotAsOf).slice(0, 10) : null;
  if (!bDate && !sDate) return null;
  if (!sDate) return `Chart bars ${bDate}`;
  if (!bDate) return `Snapshot ${sDate}`;
  if (bDate === sDate) return `Synced ${sDate}`;
  return `Bars ${bDate} · Snapshot ${sDate}`;
}

export function formatSourcePair(source, asOfLabel) {
  const s = source && source !== 'Unavailable' ? String(source).trim() : '';
  const a = asOfLabel && asOfLabel !== 'Unavailable' ? String(asOfLabel).trim() : '';
  if (s && a) return `${s} · ${a}`;
  if (s) return s;
  if (a) return a;
  return 'Data pending';
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

// Normalize a single symbol row from /api/wl-stats into canonical snapshot quote shape.
export function toCanonicalQuote(symbol, statRow, fallbackAsOf = null) {
  if (!statRow || typeof statRow !== 'object') return null;
  const price = typeof statRow.price === 'number' && Number.isFinite(statRow.price) ? statRow.price : null;
  const prevClose = typeof statRow.prevClose === 'number' && Number.isFinite(statRow.prevClose) ? statRow.prevClose : null;
  const changePct = typeof statRow.changePct === 'number' && Number.isFinite(statRow.changePct)
    ? statRow.changePct
    : (price != null && prevClose != null && prevClose > 0 ? +(((price - prevClose) / prevClose) * 100).toFixed(2) : null);
  return {
    symbol: String(symbol || '').toUpperCase(),
    price,
    prevClose,
    changePct,
    gapPct: typeof statRow.gapPct === 'number' ? statRow.gapPct : null,
    volume: typeof statRow.volume === 'number' ? statRow.volume : null,
    relVol: typeof statRow.relVol === 'number' ? statRow.relVol : null,
    avgVolume20: typeof statRow.avgVolume20 === 'number' ? statRow.avgVolume20 : null,
    adrPct: typeof statRow.adrPct === 'number' ? statRow.adrPct : null,
    chgFromOpenPct: typeof statRow.chgFromOpenPct === 'number' ? statRow.chgFromOpenPct : null,
    dollarVolume: typeof statRow.dollarVolume === 'number' ? statRow.dollarVolume : null,
    marketCap: typeof statRow.marketCap === 'number' ? statRow.marketCap : null,
    perf5: typeof statRow.perf5 === 'number' ? statRow.perf5 : null,
    atrPct: typeof statRow.atrPct === 'number' ? statRow.atrPct : null,
    distHigh52Pct: typeof statRow.distHigh52Pct === 'number' ? statRow.distHigh52Pct : null,
    newHigh52: Boolean(statRow.newHigh52),
    name: statRow.name || String(symbol || '').toUpperCase(),
    asOf: statRow.asOf || fallbackAsOf || null,
    source: 'EOD Snapshot',
    delayed: true,
  };
}

class CanonicalSnapshotStore {
  constructor() {
    this.meta = null;
    this.quotes = new Map();
    this._listeners = new Set();
  }

  setMeta(rawHealthOrMeta) {
    this.meta = normalizeSnapshotMeta(rawHealthOrMeta);
    for (const fn of this._listeners) { try { fn(this.meta); } catch { /* */ } }
    return this.meta;
  }

  getMeta() {
    return this.meta;
  }

  ingestStats(statsObj = {}) {
    const asOf = this.meta?.asOf || null;
    const out = {};
    if (!statsObj || typeof statsObj !== 'object') return out;
    for (const [sym, row] of Object.entries(statsObj)) {
      const q = toCanonicalQuote(sym, row, asOf);
      if (q) {
        this.quotes.set(q.symbol, q);
        out[q.symbol] = q;
      }
    }
    return out;
  }

  getQuote(symbol) {
    const s = String(symbol || '').toUpperCase();
    return this.quotes.get(s) || null;
  }

  async fetchQuotes(api, symbols = []) {
    const clean = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].slice(0, 100);
    if (!clean.length) return {};
    const stats = await api.wlStats(clean).catch(() => ({}));
    return this.ingestStats(stats);
  }

  onMetaChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
}

export const snapshotStore = new CanonicalSnapshotStore();
