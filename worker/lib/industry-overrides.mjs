// industry-overrides.mjs — Curated corrections where the Nasdaq Screener
// industry taxonomy is too broad to be useful for peer comparison.
// Example (owner-reported 2026-12-22): QNT (Quantinuum, quantum computing)
// was classified "EDP Services", so its peers were ADP/CACI/etc.
// Overrides apply at snapshot build AND at read time, so a committed
// snapshot is corrected without waiting for the next refresh.
// Keep this list small, factual, and named — never invent memberships.
export const INDUSTRY_OVERRIDES = Object.freeze({
  // Quantum computing pure-plays (Nasdaq: EDP Services / Prepackaged Software)
  QNT: 'Quantum Computing',
  IONQ: 'Quantum Computing',
  RGTI: 'Quantum Computing',
  QBTS: 'Quantum Computing',
  QUBT: 'Quantum Computing',
  ARQQ: 'Quantum Computing',
  INFQ: 'Quantum Computing',
});

export function resolveIndustry(symbol, industry) {
  const sym = String(symbol || '').trim().toUpperCase();
  return INDUSTRY_OVERRIDES[sym] || industry || null;
}

export function industryOverrideSource(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  return INDUSTRY_OVERRIDES[sym] ? 'Curated override (Nasdaq taxonomy too broad)' : null;
}
