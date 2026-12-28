// live-surface.js — derive every live-updatable metric from a DXLink tick
// merged with EOD snapshot stats. Pure math, no DOM. Nothing is invented:
// a metric is null unless its real inputs exist (tick field or snapshot base).
import { liveChangePct, relativeVolume, dollarVolume } from './metrics.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pos = (v) => (isNum(v) && v > 0 ? v : null);

// Rescale a %-of-price EOD metric (ATR%, ADR%) to the live price: the dollar
// range behind it is unchanged intraday, only the denominator moved.
export function rescalePctToLive(eodPct, eodPrice, livePrice) {
  if (!isNum(eodPct) || !pos(eodPrice) || !pos(livePrice)) return null;
  return (eodPct * eodPrice) / livePrice;
}

// Live return vs an EOD base implied by an EOD return: base = price/(1+r).
export function liveReturnPct(eodReturnPct, eodPrice, livePrice) {
  if (!isNum(eodReturnPct) || !pos(eodPrice) || !pos(livePrice)) return null;
  const base = eodPrice / (1 + eodReturnPct / 100);
  if (!pos(base)) return null;
  return (livePrice / base - 1) * 100;
}

export function spreadOf(bid, ask) {
  if (!pos(bid) || !pos(ask) || ask < bid) return null;
  return ask - bid;
}

// tick: merged live state {price, change, volume, bid, ask, dayOpen,
// dayHigh, dayLow, prevClose}. st: EOD stats row (may be null).
export function deriveLiveMetrics(tick, st = null) {
  const price = pos(tick?.price);
  const prevClose = pos(tick?.prevClose) ?? (price && isNum(tick?.change) ? pos(price - tick.change) : null);
  const chg = price
    ? (liveChangePct(price, tick.change) ?? (prevClose ? (price / prevClose - 1) * 100 : null))
    : null;
  const dayOpen = pos(tick?.dayOpen);
  const volume = isNum(tick?.volume) && tick.volume >= 0 ? tick.volume : null;
  const avgVol = pos(st?.avgVolume20);
  return {
    price,
    changePct: chg,
    prevClose,
    bid: pos(tick?.bid), ask: pos(tick?.ask),
    spread: spreadOf(tick?.bid, tick?.ask),
    dayOpen, dayHigh: pos(tick?.dayHigh), dayLow: pos(tick?.dayLow),
    fromOpen: price && dayOpen ? (price / dayOpen - 1) * 100 : null,
    gapPct: dayOpen && prevClose ? (dayOpen / prevClose - 1) * 100 : null,
    volume,
    relVol: volume != null && avgVol ? relativeVolume(volume, avgVol) : null,
    dollarVol: price && volume != null ? dollarVolume(price, volume) : null,
    atr: price ? rescalePctToLive(st?.atrPct, st?.price, price) : null,
    adr: price ? rescalePctToLive(st?.adrPct, st?.price, price) : null,
    mcap: price && pos(st?.marketCap) && pos(st?.price) ? (st.marketCap / st.price) * price : null,
    perf5: price ? liveReturnPct(st?.perf5, st?.price, price) : null,
    dist52w: price ? liveReturnPct(st?.distHigh52Pct, st?.price, price) : null,
  };
}

// Client-side price-alert crossing on live ticks (server alerts are EOD).
// Fires only on an actual cross vs the previous live price, never on the
// first tick seen (that would fire stale alerts at page load).
export function alertCrossed(alert, prevPrice, price) {
  if (!alert || alert.status !== 'active' || !pos(prevPrice) || !pos(price)) return false;
  const v = Number(alert.value);
  if (!pos(v)) return false;
  if (alert.type === 'price_up') return prevPrice < v && price >= v;
  if (alert.type === 'price_down') return prevPrice > v && price <= v;
  return false;
}
