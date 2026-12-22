// logos.js — Company logos by ticker (FMP image CDN, keyless).
// Fallback: the existing monogram stays underneath; if the logo 404s or
// fails to load, the <img> removes itself and the monogram shows.
// No account, no API key, no tracking params.
export function logoUrl(symbol) {
  const s = String(symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-]*$/.test(s)) return null;
  return `https://images.financialmodelingprep.com/symbol/${encodeURIComponent(s)}.png`;
}

export function monogramOf(symbol) {
  return String(symbol || '?').replace(/[^A-Z0-9]/gi, '').slice(0, 2).toUpperCase() || '?';
}

// Returns HTML: monogram chip with the real logo layered on top.
export function logoChip(symbol, cls = 'sc-monogram') {
  const url = logoUrl(symbol);
  const mono = monogramOf(symbol);
  if (!url) return `<span class="${cls}" aria-hidden="true">${mono}</span>`;
  return `<span class="${cls} sym-logo" aria-hidden="true">${mono}<img src="${url}" alt="" width="20" height="20" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()"></span>`;
}
