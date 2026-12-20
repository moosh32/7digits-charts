// breadth-engine.mjs — Pure market breadth & index health calculations.
// Framework-free (no node: or DOM imports): shared across Express, Cloudflare Worker,
// browser UI, and Node unit tests. Never fabricates missing metrics.

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const DEFAULT_BREADTH_UNIVERSE = Object.freeze({
  minPrice: 5,
  minAvgVol: 100_000,
});

// Macro & index ETF proxies present in the EOD snapshot (no fabricated futures).
export const MACRO_PROXY_DEFS = Object.freeze([
  { symbol: 'SPY', role: 'S&P 500' },
  { symbol: 'QQQ', role: 'Nasdaq 100' },
  { symbol: 'IWM', role: 'Russell 2000' },
  { symbol: 'VIXY', role: 'VIX Proxy' },
  { symbol: 'USO', role: 'Oil Proxy' },
  { symbol: 'GLD', role: 'Gold Proxy' },
  { symbol: 'IEF', role: '7-10Y Bond' },
  { symbol: 'UUP', role: 'USD Proxy' },
  { symbol: 'IBIT', role: 'BTC Proxy' },
]);

export const INDEX_SYMBOLS = Object.freeze(['SPY', 'QQQ', 'IWM']);

function calcSma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    if (!isNum(values[i])) return null;
    sum += values[i];
  }
  return sum / period;
}

function calcEma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = 0; i < period; i++) {
    if (!isNum(values[i])) return null;
    sum += values[i];
  }
  let prev = sum / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    if (!isNum(values[i])) return null;
    prev = values[i] * k + prev * (1 - k);
  }
  return prev;
}

export const DISTRIBUTION_RULE_DOC = "O'Neil rule: close <= -0.20% vs prior close AND volume strictly higher than prior session, trailing 25 trading sessions.";

// Standard distribution day check (O'Neil methodology):
// A session in the trailing `lookback` bars where close falls >= 0.2% vs prior close
// AND volume is strictly higher than the prior session's volume.
// Returns { count, window, dates } or null if insufficient bars (< lookback + 1).
export function countDistributionDays(bars, lookback = 25) {
  if (!Array.isArray(bars) || bars.length < lookback + 1) return null;
  const start = bars.length - lookback;
  let count = 0;
  const dates = [];
  for (let i = start; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    if (!cur || !prev || !isNum(cur.close) || !isNum(prev.close) || prev.close <= 0) continue;
    if (!isNum(cur.volume) || !isNum(prev.volume) || cur.volume <= 0 || prev.volume <= 0) continue;
    const chgPct = ((cur.close - prev.close) / prev.close) * 100;
    if (chgPct <= -0.2 + 1e-9 && cur.volume > prev.volume) {
      count++;
      if (isNum(cur.time)) dates.push(new Date(cur.time).toISOString().slice(0, 10));
    }
  }
  return { count, window: lookback, dates };
}

function calcAtr14(clean, period = 14) {
  if (!Array.isArray(clean) || clean.length < period + 1) return null;
  let sum = 0;
  for (let i = 1; i <= period; i++) {
    const cur = clean[i], prev = clean[i - 1];
    if (!isNum(cur.high) || !isNum(cur.low) || !isNum(prev.close)) return null;
    sum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
  }
  let atr = sum / period;
  for (let i = period + 1; i < clean.length; i++) {
    const cur = clean[i], prev = clean[i - 1];
    if (!isNum(cur.high) || !isNum(cur.low) || !isNum(prev.close)) continue;
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    atr = (atr * (period - 1) + tr) / period;
  }
  return atr;
}

const distPct = (price, ma) => (isNum(price) && isNum(ma) && ma > 0 ? +(((price - ma) / ma) * 100).toFixed(2) : null);

// Compute full index health from chronological daily OHLCV bars (10E, 21E, 50D, dist%, 21E ATR extension + 25d distribution days).
export function computeIndexBarHealth(symbol, bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const clean = bars.filter((b) => b && isNum(b.close));
  if (!clean.length) return null;
  const closes = clean.map((b) => b.close);
  const last = clean[clean.length - 1];
  const prev = clean.length >= 2 ? clean[clean.length - 2] : null;
  const price = last.close;
  const chg = prev && prev.close > 0 ? +(((price - prev.close) / prev.close) * 100).toFixed(2) : null;
  const ema10 = calcEma(closes, 10);
  const ema21 = calcEma(closes, 21);
  const sma50 = calcSma(closes, 50);
  const atr14 = calcAtr14(clean, 14);
  const dist = countDistributionDays(clean, 25);
  const asOf = isNum(last.time) ? new Date(last.time).toISOString() : null;
  const extension21Atr = (ema21 != null && atr14 != null && atr14 > 0) ? +((price - ema21) / atr14).toFixed(2) : null;

  return {
    symbol,
    price: +price.toFixed(2),
    chg,
    ema10: ema10 != null ? +ema10.toFixed(2) : null,
    ema21: ema21 != null ? +ema21.toFixed(2) : null,
    sma50: sma50 != null ? +sma50.toFixed(2) : null,
    atr14: atr14 != null ? +atr14.toFixed(2) : null,
    distFromEma10Pct: distPct(price, ema10),
    distFromEma21Pct: distPct(price, ema21),
    distFromSma50Pct: distPct(price, sma50),
    extension21Atr,
    aboveEma10: ema10 != null ? price >= ema10 : null,
    aboveEma21: ema21 != null ? price >= ema21 : null,
    aboveSma50: sma50 != null ? price >= sma50 : null,
    distributionDays25: dist ? dist.count : null,
    distributionDates: dist ? dist.dates : [],
    distributionRule: DISTRIBUTION_RULE_DOC,
    distributionReason: dist ? null : 'Insufficient bar history (need 26+ daily bars)',
    source: 'Daily Bars',
    asOf,
  };
}

function lookupFeat(snapshot, sym) {
  return snapshot?.etfFeats?.[sym] || snapshot?.feats?.[sym] || null;
}

function buildSnapshotIndexState(snapshot, sym, indexBarsDoc = null) {
  const barSeries = indexBarsDoc?.symbols?.[sym];
  if (Array.isArray(barSeries) && barSeries.length >= 26) {
    const h = computeIndexBarHealth(sym, barSeries);
    if (h) {
      return {
        ...h,
        source: indexBarsDoc?.source || 'Daily Bars',
      };
    }
  }
  const f = lookupFeat(snapshot, sym);
  if (!f || !isNum(f.price)) {
    return {
      symbol: sym,
      price: null,
      chg: null,
      ema10: null,
      ema21: null,
      sma50: null,
      atr14: null,
      distFromEma10Pct: null,
      distFromEma21Pct: null,
      distFromSma50Pct: null,
      extension21Atr: null,
      aboveEma10: null,
      aboveEma21: null,
      aboveSma50: null,
      distributionDays25: null,
      distributionDates: [],
      distributionRule: DISTRIBUTION_RULE_DOC,
      distributionReason: 'Symbol unavailable in snapshot and daily bars unavailable',
      source: 'Pending',
      asOf: snapshot?.asOf || null,
    };
  }
  const ema10 = isNum(f.ema10) ? +f.ema10.toFixed(2) : null;
  const ema21 = isNum(f.ema21) ? +f.ema21.toFixed(2) : null;
  const sma50 = isNum(f.sma50) ? +f.sma50.toFixed(2) : null;
  const atr14 = (isNum(f.atrPct) && f.price > 0) ? +((f.atrPct / 100) * f.price).toFixed(2) : null;
  return {
    symbol: sym,
    price: +f.price.toFixed(2),
    chg: isNum(f.chg) ? +f.chg.toFixed(2) : null,
    ema10,
    ema21,
    sma50,
    atr14,
    distFromEma10Pct: distPct(f.price, ema10),
    distFromEma21Pct: distPct(f.price, ema21),
    distFromSma50Pct: distPct(f.price, sma50),
    extension21Atr: (ema21 != null && atr14 != null && atr14 > 0) ? +((f.price - ema21) / atr14).toFixed(2) : null,
    aboveEma10: ema10 != null ? f.price >= ema10 : null,
    aboveEma21: ema21 != null ? f.price >= ema21 : null,
    aboveSma50: sma50 != null ? f.price >= sma50 : null,
    ema21Reason: ema21 == null ? 'EMA21 requires daily bar history (/api/bars)' : null,
    distributionDays25: null,
    distributionDates: [],
    distributionRule: DISTRIBUTION_RULE_DOC,
    distributionReason: 'Requires 25-session daily bar history (/api/bars)',
    source: 'EOD Snapshot',
    asOf: snapshot?.asOf || null,
  };
}

// Compute market breadth summary from the committed / server EOD snapshot.
export function computeSnapshotBreadth(snapshot, opts = {}) {
  const minPrice = opts.minPrice ?? DEFAULT_BREADTH_UNIVERSE.minPrice;
  const minAvgVol = opts.minAvgVol ?? DEFAULT_BREADTH_UNIVERSE.minAvgVol;
  const feats = snapshot?.feats || {};
  const entries = Object.values(feats);
  const asOf = snapshot?.asOf || null;

  let eligibleCount = 0;
  let up4 = 0;
  let down4 = 0;
  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;
  let aboveEma10 = 0, withEma10 = 0;
  let aboveEma20 = 0, withEma20 = 0;
  let aboveEma21 = 0, withEma21 = 0;
  let above20 = 0, with20 = 0;
  let above50 = 0, with50 = 0;
  let above200 = 0, with200 = 0;
  let newHigh52 = 0;
  let newLow52 = 0;

  for (const f of entries) {
    if (!f || !isNum(f.price) || f.price < minPrice) continue;
    const avgVol = isNum(f.avgV20) ? f.avgV20 : (isNum(f.avgVolume20) ? f.avgVolume20 : f.vol);
    if (!isNum(avgVol) || avgVol < minAvgVol) continue;
    eligibleCount++;

    const chg = isNum(f.chg) ? f.chg : f.changePct;
    if (isNum(chg)) {
      if (chg > 0) advancers++;
      else if (chg < 0) decliners++;
      else unchanged++;

      if (chg >= 4) up4++;
      else if (chg <= -4) down4++;
    }

    if (isNum(f.ema10) && f.ema10 > 0) { withEma10++; if (f.price > f.ema10) aboveEma10++; }
    if (isNum(f.ema20) && f.ema20 > 0) { withEma20++; if (f.price > f.ema20) aboveEma20++; }
    if (isNum(f.ema21) && f.ema21 > 0) { withEma21++; if (f.price > f.ema21) aboveEma21++; }
    if (isNum(f.sma20) && f.sma20 > 0) { with20++; if (f.price > f.sma20) above20++; }
    if (isNum(f.sma50) && f.sma50 > 0) { with50++; if (f.price > f.sma50) above50++; }
    if (isNum(f.sma200) && f.sma200 > 0) { with200++; if (f.price > f.sma200) above200++; }

    const hi = isNum(f.dayHigh) ? f.dayHigh : f.price;
    const lo = isNum(f.dayLow) ? f.dayLow : f.price;
    if (isNum(f.hi52) && f.hi52 > 0 && isNum(hi) && hi >= f.hi52) newHigh52++;
    if (isNum(f.lo52) && f.lo52 > 0 && isNum(lo) && lo <= f.lo52) newLow52++;
  }

  const indices = {};
  for (const sym of INDEX_SYMBOLS) {
    indices[sym] = buildSnapshotIndexState(snapshot, sym, opts.indexBars || null);
  }

  const macroProxies = MACRO_PROXY_DEFS.map(({ symbol, role }) => {
    const f = lookupFeat(snapshot, symbol);
    if (!f || !isNum(f.price)) {
      return {
        symbol, role, name: null, price: null, chg: null,
        source: 'Pending', asOf, delayed: true, available: false,
      };
    }
    return {
      symbol,
      role,
      name: f.name || symbol,
      price: +f.price.toFixed(2),
      chg: isNum(f.chg) ? +f.chg.toFixed(2) : null,
      prevClose: isNum(f.prevClose) ? +f.prevClose.toFixed(2) : null,
      volume: isNum(f.vol) ? f.vol : null,
      source: 'EOD Snapshot',
      asOf,
      delayed: true,
      available: true,
    };
  });

  const roundPct = (n, d) => (d > 0 ? +((n / d) * 100).toFixed(1) : null);

  return {
    asOf,
    source: 'EOD Snapshot',
    delayed: true,
    universe: {
      minPrice,
      minAvgVol,
      eligibleCount,
      totalStocks: entries.length,
      label: `${eligibleCount.toLocaleString('en-US')} stocks at $${minPrice}+ trading ${Math.round(minAvgVol / 1000)}K+ shares/day`,
    },
    up4,
    down4,
    upDown4Ratio: down4 > 0 ? +(up4 / down4).toFixed(2) : null,
    advancers,
    decliners,
    unchanged,
    advDecRatio: decliners > 0 ? +(advancers / decliners).toFixed(2) : null,
    aboveEma10: { count: aboveEma10, total: withEma10, pct: roundPct(aboveEma10, withEma10) },
    aboveEma20: { count: aboveEma20, total: withEma20, pct: roundPct(aboveEma20, withEma20) },
    aboveEma21: { count: aboveEma21, total: withEma21, pct: roundPct(aboveEma21, withEma21) },
    aboveSma20: { count: above20, total: with20, pct: roundPct(above20, with20) },
    aboveSma50: { count: above50, total: with50, pct: roundPct(above50, with50) },
    aboveSma200: { count: above200, total: with200, pct: roundPct(above200, with200) },
    newHigh52,
    newLow52,
    netNewHighs: newHigh52 - newLow52,
    indices,
    macroProxies,
  };
}

// Compute cumulative A/D series and 5D / 10D advance-decline ratios from /api/breadth history.
export function computeBreadthHistoryMetrics(records) {
  if (!Array.isArray(records) || !records.length) {
    return { count: 0, ratio5d: null, ratio10d: null, cumulativeLine: [], latestDate: null };
  }
  const sorted = [...records]
    .filter((r) => r && typeof r.d === 'string' && isNum(r.adv) && isNum(r.dec))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));

  if (!sorted.length) {
    return { count: 0, ratio5d: null, ratio10d: null, cumulativeLine: [], latestDate: null };
  }

  let cum = 0;
  const cumulativeLine = sorted.map((r) => {
    const net = isNum(r.net) ? r.net : r.adv - r.dec;
    cum += net;
    return { d: r.d, net, cum };
  });

  const windowRatio = (n) => {
    if (sorted.length < n) return null;
    let advSum = 0, decSum = 0;
    for (let i = sorted.length - n; i < sorted.length; i++) {
      advSum += sorted[i].adv;
      decSum += sorted[i].dec;
    }
    return decSum > 0 ? +(advSum / decSum).toFixed(2) : null;
  };

  return {
    count: sorted.length,
    ratio5d: windowRatio(5),
    ratio10d: windowRatio(10),
    cumulativeLine: cumulativeLine.slice(-30),
    latestDate: sorted[sorted.length - 1].d,
  };
}

// Deterministic, fully transparent market regime evaluator (zero black-box scoring).
// Every vote is returned alongside its live value and explicit threshold.
export function deriveMarketRegime(breadth, treasury = null) {
  const idx = breadth?.indices || {};
  const spy = idx.SPY || {};
  const qqq = idx.QQQ || {};
  const iwm = idx.IWM || {};
  const rules = [];

  const pushRule = (id, label, value, threshold, vote, detail) => {
    rules.push({ id, label, value, threshold, vote, detail });
  };

  // 1. SPY & QQQ vs 50D SMA (major trend)
  if (spy.aboveSma50 != null && qqq.aboveSma50 != null) {
    const vote = (spy.aboveSma50 && qqq.aboveSma50) ? 'bull' : (!spy.aboveSma50 && !qqq.aboveSma50) ? 'bear' : 'neutral';
    pushRule('trend50', 'SPY & QQQ vs 50D', `SPY ${spy.aboveSma50 ? 'above' : 'below'} · QQQ ${qqq.aboveSma50 ? 'above' : 'below'}`, 'Both >= 50D SMA', vote, 'Primary intermediate trend filter');
  } else {
    pushRule('trend50', 'SPY & QQQ vs 50D', 'Pending', 'Both >= 50D SMA', 'pending', 'Requires SPY/QQQ 50D SMA');
  }

  // 2. Short-term momentum: SPY & QQQ vs 21E EMA
  if (spy.aboveEma21 != null && qqq.aboveEma21 != null) {
    const vote = (spy.aboveEma21 && qqq.aboveEma21) ? 'bull' : (!spy.aboveEma21 && !qqq.aboveEma21) ? 'bear' : 'neutral';
    pushRule('trend21e', 'SPY & QQQ vs 21E', `SPY ${spy.aboveEma21 ? 'above' : 'below'} · QQQ ${qqq.aboveEma21 ? 'above' : 'below'}`, 'Both >= 21E EMA', vote, 'Swing trend control line');
  } else {
    pushRule('trend21e', 'SPY & QQQ vs 21E', 'Pending', 'Both >= 21E EMA', 'pending', 'Requires 21+ daily bars');
  }

  // 3. Distribution days (25-session O'Neil count on max(SPY, QQQ))
  if (isNum(spy.distributionDays25) || isNum(qqq.distributionDays25)) {
    const maxDist = Math.max(spy.distributionDays25 ?? 0, qqq.distributionDays25 ?? 0);
    const vote = maxDist <= 2 ? 'bull' : maxDist >= 5 ? 'bear' : 'neutral';
    pushRule('dist25', 'Distribution Days (25D)', `SPY ${spy.distributionDays25 ?? '—'} · QQQ ${qqq.distributionDays25 ?? '—'}`, '0–2 bull · 3–4 caution · 5+ heavy', vote, DISTRIBUTION_RULE_DOC);
  } else {
    pushRule('dist25', 'Distribution Days (25D)', 'Pending', '0–2 bull · 3–4 caution · 5+ heavy', 'pending', 'Requires 26+ daily bars');
  }

  // 4. Broad participation (% > 50D SMA)
  const p50 = breadth?.aboveSma50?.pct;
  if (isNum(p50)) {
    const vote = p50 >= 55 ? 'bull' : p50 < 40 ? 'bear' : 'neutral';
    pushRule('pct50', 'Stocks > 50D SMA', `${p50.toFixed(1)}%`, '>= 55% bull · < 40% weak', vote, breadth?.universe?.label || 'Liquid US universe');
  } else {
    pushRule('pct50', 'Stocks > 50D SMA', 'Pending', '>= 55% bull · < 40% weak', 'pending', 'Snapshot SMA50 unavailable');
  }

  // 5. Net 52-week Highs − Lows
  const netNh = breadth?.netNewHighs;
  if (isNum(netNh)) {
    const vote = netNh > 25 ? 'bull' : netNh < -25 ? 'bear' : 'neutral';
    pushRule('netNh', 'Net 52w Highs − Lows', `${netNh >= 0 ? '+' : ''}${netNh} (${breadth.newHigh52}H / ${breadth.newLow52}L)`, '> +25 bull · < -25 bear', vote, 'New leadership vs breakdown thrust');
  }

  // 6. Small-cap confirmation (IWM vs 50D)
  if (iwm.aboveSma50 != null) {
    pushRule('iwm50', 'Small-Cap Confirmation (IWM)', iwm.aboveSma50 ? 'Above 50D' : 'Below 50D', 'IWM >= 50D SMA', iwm.aboveSma50 ? 'bull' : 'bear', 'Broad risk appetite check');
  }

  // 7. Yield curve (Treasury 10Y-2Y spread, informational or confirming)
  const sp = treasury?.latest?.spread10y2y;
  if (isNum(sp)) {
    const vote = sp >= 0 ? 'bull' : 'neutral';
    pushRule('curve', 'Treasury 10Y − 2Y Curve', `${sp >= 0 ? '+' : ''}${sp.toFixed(2)}pp (10Y ${treasury.latest.y10}%)`, '>= 0.00pp normal', vote, treasury?.source || 'U.S. Treasury');
  }

  const scored = rules.filter((r) => r.vote !== 'pending');
  const bulls = scored.filter((r) => r.vote === 'bull').length;
  const bears = scored.filter((r) => r.vote === 'bear').length;
  const score = scored.length ? Math.round(((bulls + scored.filter((r) => r.vote === 'neutral').length * 0.5) / scored.length) * 100) : null;

  let status = 'Insufficient Data';
  let tone = 'warn';
  if (score != null) {
    if (bears === 0 && score >= 75) { status = 'Confirmed Uptrend'; tone = 'up'; }
    else if (score >= 55 && bears <= 2) { status = 'Uptrend Under Pressure'; tone = 'warn'; }
    else if (score >= 40) { status = 'Choppy / Transitional'; tone = 'warn'; }
    else { status = 'Correction'; tone = 'dn'; }
  }

  return {
    status,
    tone,
    score,
    bulls,
    bears,
    neutrals: scored.length - bulls - bears,
    evaluatedRules: scored.length,
    totalRules: rules.length,
    ruleVersion: 'regime-v1-transparent',
    rules,
  };
}
