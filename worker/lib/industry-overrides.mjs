// industry-overrides.mjs — Curated corrections where the Nasdaq Screener
// industry taxonomy is too broad or plainly wrong for peer comparison.
// Owner-reported example (2026-12-22): QNT (Quantinuum, quantum computing)
// was classified "EDP Services", so its peers were ADP/CACI/etc.
// Full-universe audit 2026-12-22 (5,771 stocks checked vs Nasdaq taxonomy):
// obvious mismatches grouped below; name-pattern rule for SPACs.
// Overrides apply at snapshot build AND at read time, so a committed
// snapshot is corrected without waiting for the next refresh.
// Keep this list factual and named — never invent memberships.

const group = (industry, symbols) => Object.fromEntries(symbols.map((s) => [s, industry]));

export const INDUSTRY_OVERRIDES = Object.freeze({
  // Quantum computing pure-plays (Nasdaq: EDP Services / Prepackaged Software / none)
  ...group('Quantum Computing', ['QNT', 'IONQ', 'RGTI', 'QBTS', 'QUBT', 'ARQQ', 'INFQ', 'HQ', 'QNC', 'XNDU']),
  // Crypto exchanges, miners & bitcoin treasuries (Nasdaq: Finance: Consumer Services)
  ...group('Crypto & Bitcoin Mining', ['MSTR', 'MARA', 'RIOT', 'CLSK', 'HUT', 'CIFR', 'WULF', 'BTDR', 'CORZ', 'IREN', 'ABTC', 'BGIN', 'COIN', 'GEMI', 'BLSH', 'CRCL']),
  // Space (Nasdaq: Telecom Equipment / Military / EDP / Air Freight / ...)
  ...group('Space', ['ASTS', 'FLY', 'YSS', 'SIDU', 'NSTR', 'SPCX', 'MDA', 'FJET', 'XTIA', 'RKLB', 'LUNR', 'RDW', 'PL', 'BKSY', 'SPIR']),
  // Nuclear power & uranium (Nasdaq: Metal Fabrications / Other Metals / Precious Metals / ...)
  ...group('Nuclear & Uranium', ['SMR', 'OKLO', 'NNE', 'IMSR', 'XE', 'LEU', 'UUUU', 'EU', 'NXE', 'UEC', 'URG', 'AEC', 'ISOU', 'NUCL', 'FMST', 'CCJ', 'UROY', 'JAGU', 'BWXT']),
  // Cannabis (Nasdaq: Medicinal Chemicals / Farming / Retail)
  ...group('Cannabis', ['ACB', 'IMCC', 'TRLV', 'CGC', 'TLRY', 'SNDL', 'CRON', 'OGI', 'VFF', 'GRWG']),
  // Solar (Nasdaq: Semiconductors / Industrial Machinery / Telecom)
  ...group('Solar', ['ENPH', 'TE', 'SEDG', 'FSLR', 'RUN', 'ARRY', 'SHLS', 'CSIQ', 'SMXT']),
  // EV charging (Nasdaq: Industrial Machinery / Auto Aftermarket)
  ...group('EV Charging', ['BLNK', 'CHPT', 'EVGO']),
  // AI data-center infrastructure (Nasdaq: EDP / Prepackaged Software)
  ...group('AI Infrastructure', ['APLD', 'CRWV', 'NBIS']),
  // Plainly wrong singles
  RKDA: 'Biotechnology: Pharmaceutical Preparations', // Arcadia Biosciences (was Oil & Gas Production)
});

// Name-pattern rules: unambiguous from the legal name alone.
// "... Acquisition Corp" is a SPAC (blank check) by definition; Nasdaq left
// 85 of them unclassified and scattered 12 into operating industries.
const NAME_RULES = [
  { re: /\bAcquisition Corp/i, industry: 'Blank Checks' },
];

export function resolveIndustry(symbol, industry, name) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (INDUSTRY_OVERRIDES[sym]) return INDUSTRY_OVERRIDES[sym];
  if (name) {
    for (const rule of NAME_RULES) {
      if (rule.re.test(String(name))) return rule.industry;
    }
  }
  return industry || null;
}

export function industryOverrideSource(symbol, name) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (INDUSTRY_OVERRIDES[sym]) return 'Curated override (Nasdaq taxonomy too broad)';
  if (name && NAME_RULES.some((r) => r.re.test(String(name)))) {
    return 'Curated override (SPAC name rule)';
  }
  return null;
}
