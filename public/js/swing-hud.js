// swing-hud.js — Pure Swing Overlay HUD calculations & manual plan chart overlay helpers.
// Zero DOM or Node dependencies so it runs identically in browser and unit tests.
//
// Metric definitions (standard swing-trading conventions):
// - ADR% (20d): mean((high_i / low_i - 1) * 100) over the last 20 daily bars.
// - LoD dist %: ((close - dayLow) / close) * 100 on the latest session bar.
// - ATR% (14):  (Wilder ATR(14) / close) * 100 over at least 14 daily bars.
// - % gain from MA (20E): ((close - EMA20) / EMA20) * 100.
// - ATR multiple from MA (20E): (close - EMA20) / ATR(14).
// - $ Volume (50d avg): mean(close_i * volume_i) over the last 50 daily bars.
// - Current $ Volume:   last.close * last.volume.
//
// Strict rule: if a metric cannot be computed from available bars or snapshot fields,
// return status: 'pending' with an explicit reason — never silently estimate.
import {
  ema, atr, atrPct, adrPct, lodDistPct, pctFromMa, atrMultipleFromMa,
  formatPrice, formatSignedPct, formatCompact,
} from './metrics.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// User-editable HUD settings (persisted by the host in localStorage).
export const HUD_ROW_KEYS = ['adr', 'lod', 'dvol', 'atrMult', 'pctMa', 'atrPct', 'plans', 'source'];
export const DEFAULT_HUD_SETTINGS = {
  emaPeriod: 20, atrPeriod: 14, adrPeriod: 20, volPeriod: 50,
  collapsed: false, pos: null,
  rows: Object.fromEntries(HUD_ROW_KEYS.map((k) => [k, true])),
};
const clampPeriod = (v, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(200, Math.max(2, n)) : dflt;
};
export function normalizeHudSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const rows = { ...DEFAULT_HUD_SETTINGS.rows };
  if (s.rows && typeof s.rows === 'object') {
    for (const k of HUD_ROW_KEYS) if (typeof s.rows[k] === 'boolean') rows[k] = s.rows[k];
  }
  const pos = s.pos && isNum(s.pos.x) && isNum(s.pos.y)
    ? { x: Math.max(0, s.pos.x), y: Math.max(0, s.pos.y) } : null;
  return {
    emaPeriod: clampPeriod(s.emaPeriod, 20),
    atrPeriod: clampPeriod(s.atrPeriod, 14),
    adrPeriod: clampPeriod(s.adrPeriod, 20),
    volPeriod: clampPeriod(s.volPeriod, 50),
    collapsed: s.collapsed === true,
    pos, rows,
  };
}

function metricResult(value, formatted, source, asOf, status = 'live', reason = null) {
  return { value, formatted, source, asOf: asOf || null, status, reason };
}

function pendingMetric(reason) {
  return { value: null, formatted: 'Pending', source: null, asOf: null, status: 'pending', reason };
}

export function computeSwingHudMetrics(bars = null, snapshot = null, opts = {}) {
  const maPeriod = opts.maPeriod ?? 20;
  const atrPeriod = opts.atrPeriod ?? 14;
  const adrPeriod = opts.adrPeriod ?? 20;
  const volPeriod = opts.volPeriod ?? 50;
  const barsSource = opts.barsSource || 'Daily Bars';

  let cleanBars = Array.isArray(bars)
    ? bars.filter((b) => b && isNum(b.high) && isNum(b.low) && isNum(b.close) && b.low > 0 && b.close > 0)
    : [];
  // Live tick price: treat as the forming close of the last daily bar so
  // LoD / % from MA / ATR multiple move with the real price, never estimated.
  const livePrice = isNum(opts.livePrice) && opts.livePrice > 0 ? opts.livePrice : null;
  if (livePrice && cleanBars.length) {
    const last = cleanBars[cleanBars.length - 1];
    cleanBars = [...cleanBars.slice(0, -1), {
      ...last, close: livePrice,
      high: Math.max(last.high, livePrice), low: Math.min(last.low, livePrice),
    }];
  }
  const lastBar = cleanBars.length ? cleanBars[cleanBars.length - 1] : null;
  const barAsOf = lastBar && isNum(lastBar.time) ? new Date(lastBar.time).toISOString() : null;
  const snapAsOf = snapshot?.asOf || null;
  const snapSource = snapshot ? 'EOD Snapshot' : null;
  const closes = cleanBars.map((b) => b.close);

  // 1. ADR% (20d)
  let adrMetric;
  if (cleanBars.length >= adrPeriod) {
    const v = adrPct(cleanBars, adrPeriod);
    adrMetric = v != null
      ? metricResult(v, `${v.toFixed(2)}%`, barsSource, barAsOf, 'live')
      : pendingMetric('Invalid high/low range in bars');
  } else if (adrPeriod === 20 && isNum(snapshot?.adr20)) {
    adrMetric = metricResult(snapshot.adr20, `${snapshot.adr20.toFixed(2)}%`, snapSource, snapAsOf, 'snapshot');
  } else {
    adrMetric = pendingMetric(`Requires ${adrPeriod}+ daily bars (${cleanBars.length} available)`);
  }

  // 2. LoD distance %
  let lodMetric;
  if (lastBar) {
    const v = lodDistPct(lastBar.close, lastBar.low);
    lodMetric = v != null
      ? metricResult(v, `${v.toFixed(2)}%`, barsSource, barAsOf, 'live')
      : pendingMetric('Missing low-of-day price');
  } else if (isNum(snapshot?.price) && isNum(snapshot?.dayLow) && snapshot.price > 0) {
    const v = lodDistPct(snapshot.price, snapshot.dayLow);
    lodMetric = v != null
      ? metricResult(v, `${v.toFixed(2)}%`, snapSource, snapAsOf, 'snapshot')
      : pendingMetric('Missing low-of-day price');
  } else {
    lodMetric = pendingMetric('Requires latest session OHLC bar');
  }

  // 3. ATR% (14)
  let atrVal = null;
  let atrMetric;
  if (cleanBars.length >= atrPeriod) {
    atrVal = atr(cleanBars, atrPeriod);
    const pct = atrPct(cleanBars, atrPeriod);
    atrMetric = pct != null
      ? metricResult(pct, `${pct.toFixed(2)}%`, barsSource, barAsOf, 'live')
      : pendingMetric('Invalid bar range for ATR(14)');
  } else if (atrPeriod === 14 && isNum(snapshot?.atrPct) && isNum(snapshot?.price) && snapshot.price > 0) {
    atrVal = (snapshot.atrPct / 100) * snapshot.price;
    atrMetric = metricResult(snapshot.atrPct, `${snapshot.atrPct.toFixed(2)}%`, snapSource, snapAsOf, 'snapshot');
  } else {
    atrMetric = pendingMetric(`Requires ${atrPeriod}+ daily bars (${cleanBars.length} available)`);
  }

  // 4. EMA(20) reference, % gain from MA, and ATR multiple from MA
  let maVal = null;
  let maSource = null;
  let maAsOf = null;
  let maStatus = 'pending';
  let refPrice = null;

  if (cleanBars.length >= maPeriod) {
    maVal = ema(closes, maPeriod);
    refPrice = lastBar.close;
    maSource = barsSource;
    maAsOf = barAsOf;
    maStatus = 'live';
  } else if (maPeriod === 20 && isNum(snapshot?.ema20) && isNum(snapshot?.price) && snapshot.price > 0) {
    maVal = snapshot.ema20;
    refPrice = livePrice || snapshot.price;
    maSource = snapSource;
    maAsOf = snapAsOf;
    maStatus = 'snapshot';
  }

  let pctMaMetric;
  let atrMultMetric;
  if (isNum(maVal) && maVal > 0 && isNum(refPrice)) {
    const gainPct = pctFromMa(refPrice, maVal);
    pctMaMetric = metricResult(gainPct, formatSignedPct(gainPct), maSource, maAsOf, maStatus);
    if (isNum(atrVal) && atrVal > 0) {
      const mult = atrMultipleFromMa(refPrice, maVal, atrVal);
      atrMultMetric = metricResult(mult, `${mult >= 0 ? '+' : ''}${mult.toFixed(2)}`, maSource, maAsOf, maStatus);
    } else {
      atrMultMetric = pendingMetric(`Requires ATR(${atrPeriod}) to compute MA multiple`);
    }
  } else {
    const reason = `Requires ${maPeriod}+ daily bars for EMA(${maPeriod}) (${cleanBars.length} available)`;
    pctMaMetric = pendingMetric(reason);
    atrMultMetric = pendingMetric(reason);
  }

  // 5. $ Volume (50d avg) & current $ Volume
  let avgDvol50Metric;
  let curDvolMetric;

  if (cleanBars.length >= volPeriod) {
    let sum = 0;
    let valid = true;
    for (let i = cleanBars.length - volPeriod; i < cleanBars.length; i++) {
      const b = cleanBars[i];
      if (!isNum(b.volume) || b.volume < 0) { valid = false; break; }
      sum += b.close * b.volume;
    }
    if (valid) {
      const avg = sum / volPeriod;
      avgDvol50Metric = metricResult(avg, `$${formatCompact(avg)}`, barsSource, barAsOf, 'live');
    } else {
      avgDvol50Metric = pendingMetric('Missing volume in trailing 50 bars');
    }
  } else if (volPeriod === 50 && isNum(snapshot?.avgDollarVolume50) && snapshot.avgDollarVolume50 > 0) {
    avgDvol50Metric = metricResult(snapshot.avgDollarVolume50, `$${formatCompact(snapshot.avgDollarVolume50)}`, snapSource, snapAsOf, 'snapshot');
  } else {
    avgDvol50Metric = pendingMetric(`Requires ${volPeriod}+ daily bars (${cleanBars.length} available)`);
  }

  if (lastBar && isNum(lastBar.volume) && lastBar.volume >= 0) {
    const dv = lastBar.close * lastBar.volume;
    curDvolMetric = metricResult(dv, `$${formatCompact(dv)}`, barsSource, barAsOf, 'live');
  } else if (isNum(snapshot?.dollarVolume) && snapshot.dollarVolume >= 0) {
    curDvolMetric = metricResult(snapshot.dollarVolume, `$${formatCompact(snapshot.dollarVolume)}`, snapSource, snapAsOf, 'snapshot');
  } else if (isNum(snapshot?.price) && isNum(snapshot?.volume) && snapshot.volume >= 0) {
    const dv = snapshot.price * snapshot.volume;
    curDvolMetric = metricResult(dv, `$${formatCompact(dv)}`, snapSource, snapAsOf, 'snapshot');
  } else {
    curDvolMetric = pendingMetric('Requires latest session volume');
  }

  const primarySource = lastBar ? barsSource : (snapSource || 'Unavailable');
  const primaryAsOf = lastBar ? barAsOf : snapAsOf;

  return {
    source: primarySource,
    asOf: primaryAsOf,
    barCount: cleanBars.length,
    maLabel: `${maPeriod}E`,
    periods: { ema: maPeriod, atr: atrPeriod, adr: adrPeriod, vol: volPeriod },
    adrPct20: adrMetric,
    lodDistPct: lodMetric,
    atrPct14: atrMetric,
    atrMultipleFromMa: atrMultMetric,
    pctFromMa: pctMaMetric,
    avgDollarVolume50: avgDvol50Metric,
    currentDollarVolume: curDvolMetric,
  };
}

// Build native Pine v6 hline() overlay script for active manual trade plans on `symbol`.
// Uses Vela's native hline primitive (verified in chunk-ATGTCWHJ.js: hline: "native")
// so Entry, Stop, and Target levels paint horizontal lines with right-axis price tags
// without polluting user drawings.
export function buildPlanOverlayPine(symbol, plans = []) {
  const sym = String(symbol || '').toUpperCase();
  const active = (plans || []).filter((p) =>
    String(p?.symbol || '').toUpperCase() === sym
    && (p.status === 'watching' || p.status === 'triggered')
    && isNum(Number(p.entry)) && isNum(Number(p.stop)),
  );
  if (!active.length) return null;

  const lines = [
    '//@version=6',
    `indicator("Plan Levels (${sym})", overlay=true)`,
  ];

  active.slice(0, 3).forEach((p, idx) => {
    const tag = active.length > 1 ? ` #${idx + 1}` : '';
    const dir = p.direction === 'short' ? 'SHORT' : 'LONG';
    const entry = Number(p.entry);
    const stop = Number(p.stop);
    lines.push(`hline(${entry}, "${dir} Trigger${tag} ${formatPrice(entry)}", color.new(#3b82f6, 0), hline.style_solid, 1)`);
    lines.push(`hline(${stop}, "Stop${tag} ${formatPrice(stop)}", color.new(#ef4444, 0), hline.style_dashed, 1)`);
    const targets = Array.isArray(p.targets) ? p.targets.slice(0, 2) : [];
    targets.forEach((t, ti) => {
      const tv = Number(t);
      if (isNum(tv) && tv > 0) {
        lines.push(`hline(${tv}, "T${ti + 1}${tag} ${formatPrice(tv)}", color.new(#22c55e, 15), hline.style_dotted, 1)`);
      }
    });
  });

  return lines.join('\n');
}
