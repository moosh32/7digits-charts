// macro-series-engine.mjs — Pure parsers & transformers for official U.S. macro series.
// Zero Node imports (safe for both Node scripts/tests and Cloudflare Worker).
// Keyless live sources:
//   - BLS Public API v1: Headline CPI, Core CPI, Nonfarm Payrolls, Unemployment Rate
//   - NY Fed Markets API: Effective Federal Funds Rate (EFFR) + FOMC target range
// Keyed optional source (ships dark when FRED_API_KEY is unset):
//   - FRED API: Core PCE (PCEPILFE) & Real GDP QoQ SAAR (A191RL1Q225SBEA)

function monthToDate(year, period) {
  const m = /^M(\d{2})$/.exec(String(period || ''));
  if (!m) return null;
  const mn = Number(m[1]);
  if (mn < 1 || mn > 12) return null;
  return `${year}-${m[1]}-01`;
}

export function formatPeriodLabel(dateStr, freq = 'monthly') {
  if (!dateStr) return '—';
  const [y, m, d] = String(dateStr).split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mn = months[Number(m) - 1] || m;
  if (freq === 'quarterly') {
    const q = Math.floor((Number(m) - 1) / 3) + 1;
    return `Q${q} ${y}`;
  }
  if (freq === 'daily') return `${mn} ${Number(d)}, ${y}`;
  return `${mn} ${y}`;
}

// Parse a BLS v1/v2 series array into chronological [{ date, value }].
export function parseBlsSeries(blsSeriesObj) {
  const rows = blsSeriesObj?.data || [];
  const out = [];
  for (const r of rows) {
    const date = monthToDate(r.year, r.period);
    const val = Number(r.value);
    if (!date || !Number.isFinite(val)) continue;
    out.push({ date, value: val });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Compute YoY % series from monthly index levels. Returns [{ date, value (YoY%), momPct }].
export function computeYoyPctSeries(monthlyLevels, maxPoints = 36) {
  const map = new Map((monthlyLevels || []).map((p) => [p.date, p.value]));
  const out = [];
  for (let i = 0; i < monthlyLevels.length; i++) {
    const cur = monthlyLevels[i];
    const [y, m] = cur.date.split('-');
    const prevYrDate = `${Number(y) - 1}-${m}-01`;
    const prevYr = map.get(prevYrDate);
    if (prevYr == null || prevYr === 0) continue;
    const prevMo = i > 0 ? monthlyLevels[i - 1].value : null;
    const yoy = +(((cur.value / prevYr) - 1) * 100).toFixed(2);
    const mom = prevMo && prevMo !== 0 ? +(((cur.value / prevMo) - 1) * 100).toFixed(2) : null;
    out.push({ date: cur.date, value: yoy, mom });
  }
  return out.slice(-maxPoints);
}

// Compute MoM delta series (used for Nonfarm Payrolls levels -> monthly jobs added in thousands).
export function computeMomDeltaSeries(monthlyLevels, maxPoints = 36) {
  const out = [];
  for (let i = 1; i < monthlyLevels.length; i++) {
    const cur = monthlyLevels[i];
    const prev = monthlyLevels[i - 1];
    out.push({ date: cur.date, value: Math.round(cur.value - prev.value) });
  }
  return out.slice(-maxPoints);
}

// Parse NY Fed EFFR JSON into weekly/end-of-month compressed sparkline + latest rate & target range.
export function parseNyFedEffr(json, maxPoints = 48) {
  const rates = (json?.refRates || [])
    .filter((r) => r && r.effectiveDate && Number.isFinite(Number(r.percentRate)))
    .map((r) => ({
      date: String(r.effectiveDate).slice(0, 10),
      value: +Number(r.percentRate).toFixed(2),
      targetFrom: Number.isFinite(Number(r.targetRateFrom)) ? +Number(r.targetRateFrom).toFixed(2) : null,
      targetTo: Number.isFinite(Number(r.targetRateTo)) ? +Number(r.targetRateTo).toFixed(2) : null,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!rates.length) return null;

  // Downsample daily -> month-end + latest point so JSON stays compact (~1 KB).
  const byMonth = new Map();
  for (const r of rates) byMonth.set(r.date.slice(0, 7), r);
  const monthly = [...byMonth.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-maxPoints);
  const latest = rates[rates.length - 1];
  const prev = monthly.length >= 2 ? monthly[monthly.length - 2] : null;
  const targetStr = (latest.targetFrom != null && latest.targetTo != null)
    ? `${latest.targetFrom.toFixed(2)}%–${latest.targetTo.toFixed(2)}%`
    : null;

  return {
    id: 'fed_funds',
    label: 'Fed Funds (EFFR)',
    unit: '%',
    freq: 'daily',
    available: true,
    source: 'NY Fed Markets API',
    sourceSeries: 'EFFR',
    latestValue: latest.value,
    prevValue: prev?.value ?? null,
    delta: prev ? +(latest.value - prev.value).toFixed(2) : null,
    deltaUnit: 'pp',
    latestDate: latest.date,
    periodLabel: formatPeriodLabel(latest.date, 'daily'),
    subLabel: targetStr ? `Target ${targetStr}` : 'Effective rate',
    history: monthly.map((p) => [p.date, p.value]),
  };
}

// Parse FRED observations JSON ({ observations: [{ date, value }] }).
export function parseFredObservations(json) {
  const obs = json?.observations || [];
  const out = [];
  for (const r of obs) {
    if (!r || !r.date || r.value === '.' || r.value === '') continue;
    const v = Number(r.value);
    if (!Number.isFinite(v)) continue;
    out.push({ date: String(r.date).slice(0, 10), value: v });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function makeSeriesCard({ id, label, unit, freq, source, sourceSeries, points, subLabel = null, deltaUnit = null }) {
  if (!points || !points.length) {
    return makePendingSeriesCard({ id, label, unit, freq, source, sourceSeries, reason: 'No observations returned.' });
  }
  const latest = points[points.length - 1];
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  const delta = prev ? +(latest.value - prev.value).toFixed(2) : null;
  return {
    id,
    label,
    unit,
    freq,
    available: true,
    source,
    sourceSeries,
    latestValue: latest.value,
    prevValue: prev?.value ?? null,
    delta,
    deltaUnit: deltaUnit || unit,
    latestDate: latest.date,
    periodLabel: formatPeriodLabel(latest.date, freq),
    subLabel: subLabel || (latest.mom != null ? `MoM ${latest.mom >= 0 ? '+' : ''}${latest.mom.toFixed(2)}%` : null),
    history: points.map((p) => [p.date, p.value]),
  };
}

export function makePendingSeriesCard({ id, label, unit, freq, source, sourceSeries, reason, status = 'pending_key' }) {
  return {
    id,
    label,
    unit,
    freq,
    available: false,
    status,
    source,
    sourceSeries,
    latestValue: null,
    prevValue: null,
    delta: null,
    latestDate: null,
    periodLabel: null,
    reason,
    history: [],
  };
}
