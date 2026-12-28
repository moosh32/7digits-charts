// chart-view.js — Pure default visible-range math for chart panes.
// Zero DOM deps; runs in browser and unit tests. Bars: {time(ms epoch),...}.

const TF_MINUTES = { '1': 1, '2': 2, '3': 3, '5': 5, '10': 10, '15': 15, '30': 30, '60': 60, '120': 120, '240': 240 };

// Professional default framing: enough context, last candle clearly visible.
export function defaultVisibleBars(timeframe) {
  const tf = String(timeframe || 'D');
  if (tf === 'D') return 120;
  if (tf === 'W') return 104;
  if (tf === 'M') return 60;
  if (TF_MINUTES[tf]) return 80;
  return 120;
}

export function barIntervalMs(bars, timeframe) {
  const tf = String(timeframe || 'D');
  if (TF_MINUTES[tf]) return TF_MINUTES[tf] * 60_000;
  if (tf === 'W') return 7 * 86400_000;
  if (tf === 'M') return 30 * 86400_000;
  // Daily (and unknown): median gap of recent bars (weekends skew a mean).
  if (Array.isArray(bars) && bars.length >= 3) {
    const gaps = [];
    for (let i = Math.max(1, bars.length - 30); i < bars.length; i++) {
      const g = bars[i].time - bars[i - 1].time;
      if (g > 0) gaps.push(g);
    }
    if (gaps.length) {
      gaps.sort((a, b) => a - b);
      return gaps[Math.floor(gaps.length / 2)];
    }
  }
  return 86400_000;
}

// {from,to} epoch-ms range framing the last N bars with right margin so the
// forming candle is not glued to the price axis. Null when no usable bars.
export function visibleRangeForBars(bars, timeframe, { count = null, marginBars = 6 } = {}) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const clean = bars.filter((b) => b && Number.isFinite(b.time));
  if (!clean.length) return null;
  const n = Math.max(2, count ?? defaultVisibleBars(timeframe));
  const fromBar = clean[Math.max(0, clean.length - n)];
  const last = clean[clean.length - 1];
  const interval = barIntervalMs(clean, timeframe);
  const margin = Math.max(0, marginBars) * interval;
  const from = fromBar.time;
  const to = last.time + margin;
  if (!(to > from)) return null;
  return { from, to };
}

// Shift a visible range forward by one bar interval (follow-last on rollover),
// preserving the user's zoom span exactly.
export function shiftRangeByBar(range, intervalMs) {
  if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || !(intervalMs > 0)) return null;
  return { from: range.from + intervalMs, to: range.to + intervalMs };
}

// User has scrolled away from the live edge when the visible right edge ends
// before the last bar (getVisibleRange().to is data-bounded at the last bar).
export function isScrolledAway(visibleRange, lastBarTime) {
  if (!visibleRange || !Number.isFinite(visibleRange.to) || !Number.isFinite(lastBarTime)) return false;
  return visibleRange.to < lastBarTime;
}

// Does the renderer's actual visible range match the requested default?
// Vela may clamp `to` at the last bar, so compare span + left edge within
// one bar interval rather than exact equality.
export function rangeMatches(actual, wanted, intervalMs) {
  if (!actual || !wanted) return false;
  const tol = Math.max(1, intervalMs || 0);
  if (![actual.from, actual.to, wanted.from, wanted.to].every(Number.isFinite)) return false;
  const spanDiff = (actual.to - actual.from) - (wanted.to - wanted.from);
  return Math.abs(actual.from - wanted.from) <= tol && spanDiff >= -tol * 8 && spanDiff <= tol * 2;
}

// A viewport change is the USER taking over only when it is not our own
// programmatic setVisibleRange echo and it no longer matches the default
// framing. Vela emits onViewportChange synchronously inside applyViewport,
// so the caller flags that window; fitContent/reframe (200-bar default /
// keep-spacing) do not emit at all, which is why enforcement must not stop
// at the first verified match: a later fit/resize silently reframes.
export function classifyViewportChange({ programmatic = false, actual = null, wanted = null, intervalMs = 0 } = {}) {
  if (programmatic) return 'programmatic';
  if (!actual || !wanted) return 'unknown';
  return rangeMatches(actual, wanted, intervalMs) ? 'matches-default' : 'user';
}

// Enforcement continues until the framing has matched on consecutive checks
// spanning real time (loadMarket fitContent + layout resize land after the
// first match), or the user takes over, or the attempt budget runs out.
export function shouldKeepEnforcing({ attemptsLeft = 0, stableMatches = 0, userAway = false } = {}) {
  if (userAway || attemptsLeft <= 0) return false;
  return stableMatches < 4;
}
