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
  return `<span class="${cls} sym-logo" aria-hidden="true">${mono}<img src="${url}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" referrerpolicy="no-referrer" onload="window.__logoContrast&&window.__logoContrast(this)" onerror="this.remove()"></span>`;
}

// Some FMP logos are white artwork on transparency (ARQQ, IONQ) — invisible
// on the default white chip. Sample the loaded image: mostly-light artwork
// with a transparent background gets a dark chip; everything else stays white.
export function logoNeedsDarkChip(rgba) {
  let opaque = 0, light = 0, transparent = 0;
  for (let i = 0; i < rgba.length; i += 20) { // every 5th pixel
    const a = rgba[i + 3];
    if (a < 40) { transparent++; continue; }
    if (a < 200) continue;
    opaque++;
    if ((rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3 > 205) light++;
  }
  return opaque > 0 && transparent > 0 && light / opaque > 0.8;
}

export function fixLogoContrast(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 32, 32);
    if (logoNeedsDarkChip(ctx.getImageData(0, 0, 32, 32).data)) {
      img.classList.add('logo-on-dark');
    }
  } catch { /* tainted/blocked: keep white chip */ }
}

if (typeof window !== 'undefined') window.__logoContrast = fixLogoContrast;
