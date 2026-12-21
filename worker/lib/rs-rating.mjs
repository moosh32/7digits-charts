// rs-rating.mjs — Pure Universe Percentile RS Rating (1–99).
// Framework-free: shared by Cloudflare Worker, Express server, frontend, and tests.
//
// Documented Formula (weighted multi-period performance percentile):
//   Full history (>= 252 sessions; perf21, perf63, perf126, perf252 all finite):
//     composite = 0.20 * perf21 + 0.40 * perf63 + 0.20 * perf126 + 0.20 * perf252
//   Medium IPO history (>= 126 sessions, missing perf252):
//     composite = 0.25 * perf21 + 0.50 * perf63 + 0.25 * perf126
//   Recent IPO history (>= 63 sessions, missing perf126 & perf252):
//     composite = 0.35 * perf21 + 0.65 * perf63
//   Insufficient history (< 63 sessions / perf63 missing):
//     returns null (rendered as Pending / —, never silently zero-filled).
//
// Universe Percentile Mapping (1–99, strictly monotonic, tie-preserving):
//   Across all eligible symbols in the scanned universe (N >= 2):
//     strictlyLower = count of eligible symbols with composite < symComposite
//     rsRating = 1 + Math.round((strictlyLower / (N - 1)) * 98)
//   Bounds: guaranteed integer in [1, 99]. Equal composites receive identical RS Rating.
//   If N === 1 (single eligible symbol), returns 50.

export const RS_FORMULA_DOC = Object.freeze({
  version: 'rs-v1-20-40-20-20',
  name: 'RS Rating (1–99)',
  weightsFull: { perf21: 0.20, perf63: 0.40, perf126: 0.20, perf252: 0.20 },
  weightsMid: { perf21: 0.25, perf63: 0.50, perf126: 0.25 },
  weightsShort: { perf21: 0.35, perf63: 0.65 },
  minHistorySessions: 63,
  description: 'rs-v1-20-40-20-20: Weighted multi-period performance percentile (20% 1M + 40% 3M + 20% 6M + 20% 12M) ranked 1–99 across the full scanned universe; symbols with <63 sessions are marked pending.',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function computeRsComposite(f) {
  if (!f || typeof f !== 'object') return null;
  const p21 = f.perf21;
  const p63 = f.perf63;
  const p126 = f.perf126;
  const p252 = f.perf252;

  // Require at least 3 months (63 sessions) of performance history
  if (!isNum(p63) || !isNum(p21)) return null;

  if (isNum(p126) && isNum(p252)) {
    return 0.20 * p21 + 0.40 * p63 + 0.20 * p126 + 0.20 * p252;
  }
  if (isNum(p126)) {
    return 0.25 * p21 + 0.50 * p63 + 0.25 * p126;
  }
  return 0.35 * p21 + 0.65 * p63;
}

const _rsCache = new WeakMap();

/**
 * Computes and caches a Map<symbol, number|null> of integer RS Ratings (1..99)
 * across the given universe feature map (Record<symbol, featureObj>).
 */
export function buildUniverseRsMap(feats) {
  if (!feats || typeof feats !== 'object') return new Map();
  const cached = _rsCache.get(feats);
  if (cached) return cached;

  const scores = [];
  const rawBySym = new Map();
  for (const sym of Object.keys(feats)) {
    const comp = computeRsComposite(feats[sym]);
    rawBySym.set(sym, comp);
    if (comp != null) scores.push(comp);
  }
  scores.sort((a, b) => a - b);

  const n = scores.length;
  const ratings = new Map();
  for (const [sym, comp] of rawBySym.entries()) {
    if (comp == null || n === 0) {
      ratings.set(sym, null);
      continue;
    }
    if (n === 1) {
      ratings.set(sym, 50);
      continue;
    }
    // Lower-bound binary search: count of scores strictly less than comp.
    // Ties share the exact same strictlyLower count -> identical RS Rating.
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (scores[mid] < comp) lo = mid + 1;
      else hi = mid;
    }
    const rank = 1 + Math.round((lo / (n - 1)) * 98);
    ratings.set(sym, Math.max(1, Math.min(99, rank)));
  }

  _rsCache.set(feats, ratings);
  return ratings;
}

export function getRsRating(feats, symbol) {
  if (!feats || !symbol) return null;
  const map = buildUniverseRsMap(feats);
  return map.has(symbol) ? map.get(symbol) : null;
}

export function rsColorTier(rating) {
  if (rating == null || !Number.isFinite(rating)) return 'pending';
  if (rating >= 80) return 'high';
  if (rating >= 60) return 'mid-high';
  if (rating >= 40) return 'mid';
  return 'low';
}
