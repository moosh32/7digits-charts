// metrics.js — Pure, deterministic financial calculations & data freshness assessment.
// Zero DOM or Node dependencies so it runs identically in browser ES modules and Node tests.

const MS_HOUR = 3600 * 1000;
const MS_DAY = 24 * MS_HOUR;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ── Moving averages ──

export function sma(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0 || values.length < period) {
    return null;
  }
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) return null;
    sum += v;
  }
  return sum / period;
}

export function ema(values, period) {
  if (!Array.isArray(values) || !Number.isInteger(period) || period <= 0 || values.length < period) {
    return null;
  }
  let sum = 0;
  for (let i = 0; i < period; i++) {
    if (!isNum(values[i])) return null;
    sum += values[i];
  }
  let prev = sum / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) return null;
    prev = v * k + prev * (1 - k);
  }
  return prev;
}

// ── Volatility & swing range metrics ──

export function trueRange(bar, prevClose = null) {
  if (!bar || !isNum(bar.high) || !isNum(bar.low)) return null;
  const hl = bar.high - bar.low;
  if (!isNum(prevClose)) return hl;
  return Math.max(hl, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
}

export function atr(bars, period = 14) {
  if (!Array.isArray(bars) || !Number.isInteger(period) || period <= 0 || bars.length < period) {
    return null;
  }
  const trs = [];
  for (let i = 0; i < bars.length; i++) {
    const prevClose = i > 0 ? bars[i - 1]?.close : null;
    const tr = trueRange(bars[i], prevClose);
    if (!isNum(tr)) return null;
    trs.push(tr);
  }
  // Seed with simple average of first `period` TRs, then Wilder smooth.
  let val = 0;
  for (let i = 0; i < period; i++) val += trs[i];
  val /= period;
  for (let i = period; i < trs.length; i++) {
    val = (val * (period - 1) + trs[i]) / period;
  }
  return val;
}

export function atrPct(bars, period = 14) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const a = atr(bars, period);
  const close = bars[bars.length - 1]?.close;
  if (!isNum(a) || !isNum(close) || close <= 0) return null;
  return (a / close) * 100;
}

// Average Daily Range % over last `period` bars: mean((high / low - 1) * 100).
export function adrPct(bars, period = 20) {
  if (!Array.isArray(bars) || !Number.isInteger(period) || period <= 0 || bars.length < period) {
    return null;
  }
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const b = bars[i];
    if (!b || !isNum(b.high) || !isNum(b.low) || b.low <= 0 || b.high < b.low) return null;
    sum += (b.high / b.low - 1) * 100;
  }
  return sum / period;
}

export function lodDistPct(price, dayLow) {
  if (!isNum(price) || !isNum(dayLow) || price <= 0) return null;
  return ((price - dayLow) / price) * 100;
}

export function lodDistAtr(price, dayLow, atrVal) {
  if (!isNum(price) || !isNum(dayLow) || !isNum(atrVal) || atrVal <= 0) return null;
  return (price - dayLow) / atrVal;
}

// Live day change % from a DXLink Trade tick: `change` is price minus prev
// close, so prevClose = price - change. Null on any non-finite/zero base.
export function liveChangePct(price, change) {
  if (!isNum(price) || !isNum(change) || price <= 0) return null;
  const prevClose = price - change;
  if (!Number.isFinite(prevClose) || prevClose <= 0) return null;
  const pct = (change / prevClose) * 100;
  return Number.isFinite(pct) ? pct : null;
}

export function pctFromMa(price, maValue) {
  if (!isNum(price) || !isNum(maValue) || maValue <= 0) return null;
  return ((price - maValue) / maValue) * 100;
}

export function atrMultipleFromMa(price, maValue, atrVal) {
  if (!isNum(price) || !isNum(maValue) || !isNum(atrVal) || atrVal <= 0) return null;
  return (price - maValue) / atrVal;
}

export function distFromHighPct(price, highValue) {
  if (!isNum(price) || !isNum(highValue) || highValue <= 0) return null;
  return ((price - highValue) / highValue) * 100;
}

// ── Risk / position sizing math (no broker connection) ──

export function stopDistancePct(entry, stop) {
  if (!isNum(entry) || !isNum(stop) || entry <= 0) return null;
  return ((entry - stop) / entry) * 100;
}

export function rMultiple(price, entry, stop) {
  if (!isNum(price) || !isNum(entry) || !isNum(stop)) return null;
  const risk = entry - stop;
  if (risk === 0) return null;
  return (price - entry) / risk;
}

// ── Volume & relative strength ──

export function dollarVolume(price, volume) {
  if (!isNum(price) || !isNum(volume) || price < 0 || volume < 0) return null;
  return price * volume;
}

export function relativeVolume(volume, avgVolume) {
  if (!isNum(volume) || !isNum(avgVolume) || avgVolume <= 0 || volume < 0) return null;
  return volume / avgVolume;
}

export function relativeStrengthDiff(symbolPerfPct, benchmarkPerfPct) {
  if (!isNum(symbolPerfPct) || !isNum(benchmarkPerfPct)) return null;
  const denom = 1 + benchmarkPerfPct / 100;
  if (denom <= 0) return null;
  return ((1 + symbolPerfPct / 100) / denom - 1) * 100;
}

export function rsPercentileRank(value, universeValues) {
  if (!isNum(value) || !Array.isArray(universeValues)) return null;
  const clean = universeValues.filter(isNum);
  if (!clean.length) return null;
  let below = 0;
  let equal = 0;
  for (const v of clean) {
    if (v < value) below++;
    else if (v === value) equal++;
  }
  const pct = ((below + 0.5 * equal) / clean.length) * 100;
  return Math.max(1, Math.min(99, Math.round(pct)));
}

// ── Market breadth summary (used by Game Plan & Themes strips) ──

export function breadthSummary(rows, opts = {}) {
  const minPrice = opts.minPrice ?? 5;
  const minVolume = opts.minVolume ?? 100000;
  if (!Array.isArray(rows)) return null;

  let universeCount = 0;
  let up4Count = 0;
  let down4Count = 0;
  let above20 = 0, with20 = 0;
  let above50 = 0, with50 = 0;
  let above200 = 0, with200 = 0;
  let newHigh52Count = 0;
  let newLow52Count = 0;

  for (const r of rows) {
    if (!r || !isNum(r.price) || r.price < minPrice) continue;
    const vol = isNum(r.avgVolume20) ? r.avgVolume20 : r.volume;
    if (isNum(vol) && vol < minVolume) continue;
    universeCount++;

    const chg = isNum(r.changePct) ? r.changePct : r.chg;
    if (isNum(chg)) {
      if (chg >= 4) up4Count++;
      else if (chg <= -4) down4Count++;
    }
    if (isNum(r.sma20) && r.sma20 > 0) { with20++; if (r.price > r.sma20) above20++; }
    if (isNum(r.sma50) && r.sma50 > 0) { with50++; if (r.price > r.sma50) above50++; }
    if (isNum(r.sma200) && r.sma200 > 0) { with200++; if (r.price > r.sma200) above200++; }
    if (r.newHigh52) newHigh52Count++;
    if (r.newLow52) newLow52Count++;
  }

  return {
    universeCount,
    up4Count,
    down4Count,
    upDownRatio: down4Count > 0 ? up4Count / down4Count : null,
    pctAboveSma20: with20 > 0 ? (above20 / with20) * 100 : null,
    pctAboveSma50: with50 > 0 ? (above50 / with50) * 100 : null,
    pctAboveSma200: with200 > 0 ? (above200 / with200) * 100 : null,
    newHigh52Count,
    newLow52Count,
    netNewHighs: newHigh52Count - newLow52Count,
  };
}

// ── Data freshness assessment (never show stale data as fresh) ──

function countWeekdaysBetweenUtc(startDate, endDate) {
  // Count UTC weekdays strictly after startDate's calendar date up to and including endDate's calendar date.
  const s = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate());
  const e = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate());
  if (e <= s) return 0;
  let count = 0;
  for (let t = s + MS_DAY; t <= e; t += MS_DAY) {
    const day = new Date(t).getUTCDay();
    if (day >= 1 && day <= 5) count++;
  }
  return count;
}

export function formatAge(ageMs) {
  if (!isNum(ageMs) || ageMs < 0) return 'Unavailable';
  const totalMins = Math.floor(ageMs / 60000);
  if (totalMins < 1) return '< 1m ago';
  if (totalMins < 60) return `${totalMins}m ago`;
  const totalHours = Math.floor(totalMins / 60);
  if (totalHours < 24) {
    const remMins = totalMins % 60;
    return remMins > 0 ? `${totalHours}h ${remMins}m ago` : `${totalHours}h ago`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h ago` : `${days}d ago`;
}

export function formatSnapshotDate(asOf) {
  if (!asOf) return 'Unknown';
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return String(asOf).slice(0, 10);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function assessDataFreshness(asOf, now = new Date(), opts = {}) {
  const maxFreshHours = opts.maxFreshHours ?? 24;
  const maxWeekendFreshHours = opts.maxWeekendFreshHours ?? 72;
  const staleSessionsThreshold = opts.staleSessionsThreshold ?? 2;

  if (!asOf) {
    return {
      status: 'missing',
      stale: true,
      asOfIso: null,
      asOfDate: null,
      asOfLabel: 'No snapshot',
      ageMs: null,
      ageHours: null,
      ageText: 'Unavailable',
      missedSessions: null,
      label: 'No Data',
      reason: 'Snapshot timestamp unavailable.',
    };
  }

  const parsedAsOf = new Date(asOf);
  const parsedNow = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(parsedAsOf.getTime()) || Number.isNaN(parsedNow.getTime())) {
    return {
      status: 'missing',
      stale: true,
      asOfIso: null,
      asOfDate: null,
      asOfLabel: 'Invalid date',
      ageMs: null,
      ageHours: null,
      ageText: 'Unavailable',
      missedSessions: null,
      label: 'Invalid',
      reason: 'Snapshot timestamp could not be parsed.',
    };
  }

  const rawAgeMs = parsedNow.getTime() - parsedAsOf.getTime();
  const ageMs = Math.max(0, rawAgeMs);
  const ageHours = ageMs / MS_HOUR;
  const missedSessions = countWeekdaysBetweenUtc(parsedAsOf, parsedNow);
  const asOfIso = parsedAsOf.toISOString();
  const asOfDate = asOfIso.slice(0, 10);
  const asOfLabel = formatSnapshotDate(parsedAsOf);
  const ageText = formatAge(ageMs);

  let status = 'fresh';
  let label = 'Current EOD';
  let reason = `Snapshot from ${asOfLabel} (${ageText}).`;

  if (missedSessions >= staleSessionsThreshold || ageHours > maxWeekendFreshHours) {
    status = 'stale';
    label = 'Stale';
    const sessNote = missedSessions > 0
      ? `${missedSessions} trading session${missedSessions === 1 ? '' : 's'} behind`
      : `${Math.floor(ageHours)}h old`;
    reason = `EOD snapshot from ${asOfLabel} is ${sessNote} (${ageText}).`;
  } else if (missedSessions === 1 || ageHours > maxFreshHours) {
    // Friday EOD viewed over the weekend has missedSessions === 0 and ageHours <= 72 -> stays fresh.
    if (missedSessions === 0 && ageHours <= maxWeekendFreshHours) {
      status = 'fresh';
      label = 'Current EOD';
      reason = `Latest market session (${asOfLabel}, ${ageText}).`;
    } else {
      status = 'aging';
      label = 'Delayed';
      reason = `EOD snapshot from ${asOfLabel} is 1 session behind (${ageText}).`;
    }
  }

  return {
    status,
    stale: status === 'stale' || status === 'missing',
    asOfIso,
    asOfDate,
    asOfLabel,
    ageMs,
    ageHours,
    ageText,
    missedSessions,
    label,
    reason,
  };
}

// ── Tabular institutional formatters ──

export function formatPrice(n, digits = 2) {
  if (!isNum(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatSignedPct(n, digits = 2) {
  if (!isNum(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

export function formatCompact(n) {
  if (!isNum(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

export function formatMultiple(n, digits = 2) {
  if (!isNum(n)) return '—';
  return `${n.toFixed(digits)}x`;
}

// ── Manual Trade Plan sizing & risk math (Israel's doctrine: risk % is primary) ──
// Position size is strictly derived: shares = floor((accountEquity * riskPct / 100) / stopDistance).
// Handles both long and short directions and rejects invalid stops or zero distances.
export function evaluateTradePlan(plan, currentPrice = null, accountEquity = null) {
  if (!plan || typeof plan !== 'object') {
    return { valid: false, error: 'Missing plan' };
  }
  const direction = String(plan.direction || 'long').toLowerCase();
  if (direction !== 'long' && direction !== 'short') {
    return { valid: false, error: 'Direction must be long or short' };
  }
  const entry = Number(plan.entry);
  const stop = Number(plan.stop);
  const riskPct = Number(plan.riskPct);
  const equity = Number(accountEquity);

  if (!isNum(entry) || entry <= 0) return { valid: false, error: 'Entry trigger must be > 0' };
  if (!isNum(stop) || stop <= 0) return { valid: false, error: 'Stop price must be > 0' };
  if (!isNum(riskPct) || riskPct <= 0 || riskPct > 100) {
    return { valid: false, error: 'Risk % must be between 0 and 100' };
  }

  const stopDistance = direction === 'long' ? entry - stop : stop - entry;
  if (stopDistance <= 0) {
    return {
      valid: false,
      error: direction === 'long'
        ? 'Stop must be below entry for a long plan'
        : 'Stop must be above entry for a short plan',
    };
  }

  const stopDistancePctVal = (stopDistance / entry) * 100;
  const hasEquity = isNum(equity) && equity > 0;
  const dollarRisk = hasEquity ? equity * (riskPct / 100) : null;
  const exactShares = dollarRisk != null ? dollarRisk / stopDistance : null;
  const shares = exactShares != null ? Math.floor(exactShares) : null;
  const positionValue = shares != null ? shares * entry : null;
  const positionPct = hasEquity && positionValue != null ? (positionValue / equity) * 100 : null;
  const actualDollarRisk = shares != null ? shares * stopDistance : null;

  const hasCurrent = isNum(currentPrice) && currentPrice > 0;
  let distToTriggerPct = null;
  let distToStopFromCurrentPct = null;
  if (hasCurrent) {
    distToTriggerPct = direction === 'long'
      ? ((entry - currentPrice) / currentPrice) * 100
      : ((currentPrice - entry) / currentPrice) * 100;
    distToStopFromCurrentPct = direction === 'long'
      ? ((currentPrice - stop) / currentPrice) * 100
      : ((stop - currentPrice) / currentPrice) * 100;
  }

  const rawTargets = Array.isArray(plan.targets) ? plan.targets : [];
  const targetMetrics = rawTargets.map((t) => {
    const tv = Number(t);
    if (!isNum(tv) || tv <= 0) return { target: null, rMultiple: null, valid: false };
    const reward = direction === 'long' ? tv - entry : entry - tv;
    if (reward <= 0) return { target: tv, rMultiple: null, valid: false };
    return {
      target: tv,
      rMultiple: reward / stopDistance,
      gainPct: (reward / entry) * 100,
      valid: true,
    };
  });

  const firstValidTarget = targetMetrics.find((x) => x.valid);

  return {
    valid: true,
    error: null,
    direction,
    entry,
    stop,
    riskPct,
    stopDistance,
    stopDistancePct: stopDistancePctVal,
    dollarRisk,
    actualDollarRisk,
    exactShares,
    shares,
    positionValue,
    positionPct,
    currentPrice: hasCurrent ? currentPrice : null,
    distToTriggerPct,
    absDistToTriggerPct: distToTriggerPct != null ? Math.abs(distToTriggerPct) : null,
    distToStopFromCurrentPct,
    targets: targetMetrics,
    rToTarget: firstValidTarget ? firstValidTarget.rMultiple : null,
  };
}

// Sort plans by absolute distance to trigger (closest first); plans without a price sort last.
export function sortPlansByTriggerDistance(plans, priceLookup) {
  if (!Array.isArray(plans)) return [];
  const getPrice = typeof priceLookup === 'function'
    ? priceLookup
    : (sym) => priceLookup?.[sym] ?? null;

  return [...plans].sort((a, b) => {
    const ea = evaluateTradePlan(a, getPrice(a.symbol));
    const eb = evaluateTradePlan(b, getPrice(b.symbol));
    const da = ea.absDistToTriggerPct ?? Number.POSITIVE_INFINITY;
    const db = eb.absDistToTriggerPct ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return String(a.symbol || '').localeCompare(String(b.symbol || ''));
  });
}

// ── US equity market session state (America/New_York) ──
export function getUsMarketSession(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) {
    return { state: 'closed', label: 'Market Closed', detail: 'Invalid clock', isOpen: false };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  const wd = get('weekday');
  const h = Number(get('hour')) % 24;
  const m = Number(get('minute'));
  const mins = h * 60 + m;
  const dateLabel = `${wd}, ${get('month')} ${get('day')}`;

  if (wd === 'Sat' || wd === 'Sun') {
    return {
      state: 'closed',
      label: 'Market closed',
      detail: 'plan for Monday',
      dateLabel,
      isOpen: false,
    };
  }
  if (mins >= 9 * 60 + 30 && mins < 16 * 60) {
    return {
      state: 'open',
      label: 'Market open',
      detail: 'regular session (ET)',
      dateLabel,
      isOpen: true,
    };
  }
  if (mins >= 4 * 60 && mins < 9 * 60 + 30) {
    return {
      state: 'pre',
      label: 'Pre-market',
      detail: 'opens 09:30 ET',
      dateLabel,
      isOpen: false,
    };
  }
  if (mins >= 16 * 60 && mins < 20 * 60) {
    return {
      state: 'after',
      label: 'After-hours',
      detail: 'extended session (ET)',
      dateLabel,
      isOpen: false,
    };
  }
  return {
    state: 'closed',
    label: 'Market closed',
    detail: 'overnight',
    dateLabel,
    isOpen: false,
  };
}

