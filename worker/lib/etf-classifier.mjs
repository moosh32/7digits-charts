// etf-classifier.mjs — Pure ETF classifier & underlying ticker mapper (zero Node deps).
// Designed for the full US ETF snapshot universe (~6,040 ETFs):
//   - Distinguishes genuine leveraged/inverse funds from bond maturity funds
//     ("Short-Term Bond", "Ultra Short Income", "Short Duration Muni").
//   - Extracts obvious underlying ticker for single-stock & major index/sector/commodity
//     leveraged/inverse ETFs (e.g. SNDQ -> SNDK, SQQQ -> QQQ, SOXS -> SOXX, NVDQ -> NVDA).
//   - Only returns an underlying ticker when verified present in snap.feats or snap.etfFeats
//     (never fabricates prices or fake mappings).

// Strip fixed-income maturity phrases before checking "short" / "ultra" so bond ETFs
// like "Vanguard Short-Term Bond ETF" or "Ultra Short Income ETF" are never misclassified.
const MATURITY_STRIP_RE = /\b(ultra[\s-]?short[\s-]+(term|duration|maturity|income|bond|treasury|muni|municipal|govt|government|corp|corporate|credit|floating|bill|tips)|short[\s-]+(term|duration|maturity|dated|end|bond|treasury|muni|municipal|govt|government|corp|corporate|credit|income|index|investment\s+grade|tax[\s-]?free|california|new\s+york|national|international|global|agg|aggregate|high[\s-]?yield|tips))\b/gi;

const LEV_RE = /\b(2x|3x|4x|1\.5x|1\.75x|1\.25x|2\.5x|ultrapro|ultrashort|leveraged|200%|300%|150%|125%|daily\s+bull|daily\s+bear|daily\s+target\s+[1234](?:\.\d+)?x|\bultra\b)\b/i;
const INV_RE = /\b(inverse|ultrashort|daily\s+bear|\bbear\b|-\s*[1234](?:\.\d+)?x|minus\s+[1234](?:\.\d+)?x|reverse|short\s+bias|\bshort\b)\b/i;

// Known well-mapped leveraged/inverse symbols (takes priority when name is abbreviated).
export const KNOWN_UNDERLYINGS = Object.freeze({
  // Broad index / vol
  SQQQ: 'QQQ', TQQQ: 'QQQ', QID: 'QQQ', QLD: 'QQQ', PSQ: 'QQQ',
  SPXS: 'SPY', SPXL: 'SPY', SPXU: 'SPY', UPRO: 'SPY', SDS: 'SPY', SSO: 'SPY', SH: 'SPY',
  SDOW: 'DIA', UDOW: 'DIA', DXD: 'DIA', DDM: 'DIA', DOG: 'DIA',
  TZA: 'IWM', TNA: 'IWM', TWM: 'IWM', UWM: 'IWM', RWM: 'IWM', SRTY: 'IWM', URTY: 'IWM',
  UVXY: 'VIXY', UVIX: 'VIXY', SVXY: 'VIXY', SVIX: 'VIXY',
  // Sectors & themes
  SOXS: 'SOXX', SOXL: 'SOXX', USD: 'SOXX', SSG: 'SOXX',
  LABD: 'XBI', LABU: 'XBI',
  DRIP: 'XOP', GUSH: 'XOP',
  ERY: 'XLE', ERX: 'XLE', DUG: 'XLE', DIG: 'XLE',
  FAZ: 'XLF', FAS: 'XLF', SKF: 'XLF', UYG: 'XLF',
  DRV: 'IYR', DRN: 'IYR',
  TECS: 'XLK', TECL: 'XLK',
  WEBS: 'FDN', WEBL: 'FDN',
  KOLD: 'UNG', BOIL: 'UNG',
  SCO: 'USO', UCO: 'USO',
  DUST: 'GDX', NUGT: 'GDX', JDST: 'GDX', JNUG: 'GDX',
  ZSL: 'SLV', AGQ: 'SLV',
  GLL: 'GLD', UGL: 'GLD',
  TMV: 'TLT', TMF: 'TLT', TBT: 'TLT', UBT: 'TLT', TBF: 'TLT', TTT: 'TLT',
  YANG: 'FXI', YINN: 'FXI', FXP: 'FXI', XPP: 'FXI',
  SARK: 'ARKK', TARK: 'ARKK',
  HIBS: 'SPHB', HIBL: 'SPHB',
  DPST: 'KRE', NAIL: 'XHB', CURE: 'XLV', DFEN: 'ITA', MIDU: 'IJH', MIDZ: 'IJH',
  // Crypto
  BITI: 'IBIT', BITU: 'IBIT', BTCZ: 'IBIT', BITX: 'IBIT',
  ETHD: 'ETHA', ETHU: 'ETHA', ETHT: 'ETHA',
  // Popular single-stock
  SNDQ: 'SNDK',
  NVDQ: 'NVDA', NVDU: 'NVDA', NVDL: 'NVDA', NVDS: 'NVDA', NVDX: 'NVDA', NVD: 'NVDA',
  TSLQ: 'TSLA', TSLL: 'TSLA', TSLS: 'TSLA', TSLT: 'TSLA', TSLZ: 'TSLA', TSLR: 'TSLA', CRSH: 'TSLA',
  MSTZ: 'MSTR', MSTU: 'MSTR', MSTX: 'MSTR', SMST: 'MSTR',
  CONL: 'COIN', CONI: 'COIN',
  AAPD: 'AAPL', AAPU: 'AAPL', AAPX: 'AAPL',
  AMZD: 'AMZN', AMZU: 'AMZN', AMZZ: 'AMZN',
  MSFD: 'MSFT', MSFU: 'MSFT',
  GGLL: 'GOOGL', GGLS: 'GOOGL',
  METU: 'META', METD: 'META', FBL: 'META',
  PLTD: 'PLTR', PLTU: 'PLTR', PTIR: 'PLTR',
  AMDL: 'AMD', AMDS: 'AMD',
  NFLX: 'NFLX', NFXL: 'NFLX', NFXS: 'NFLX',
  SMCX: 'SMCI', SMCZ: 'SMCI',
  AVGU: 'AVGO', AVGG: 'AVGO',
  BABX: 'BABA',
});

// Name phrase -> underlying ETF/stock alias (used when name uses company name rather than ticker).
const NAME_ALIASES = [
  [/\bs&p[\s-]*500\b/i, 'SPY'],
  [/\bnasdaq[\s-]*100\b|\bqqq\b/i, 'QQQ'],
  [/\brussell[\s-]*2000\b/i, 'IWM'],
  [/\bdow\s+(jones|30|industrial)/i, 'DIA'],
  [/\bsemiconductor(s)?\b/i, 'SOXX'],
  [/\bbiotech(nology)?\b/i, 'XBI'],
  [/\bregional\s+bank/i, 'KRE'],
  [/\bhomebuild/i, 'XHB'],
  [/\b20[\s-]*\+?\s*(?:year|yr)[\s-]*treasur/i, 'TLT'],
  [/\b7[\s-]*-?10[\s-]*year[\s-]*treasur/i, 'IEF'],
  [/\bgold\s+miner/i, 'GDX'],
  [/\bsilver\s+miner/i, 'SIL'],
  [/\bnatural\s+gas\b/i, 'UNG'],
  [/\bcrude\s+oil\b|\bwti\b/i, 'USO'],
  [/\bsilver\b/i, 'SLV'],
  [/\bgold\b/i, 'GLD'],
  [/\bvix\b/i, 'VIXY'],
  [/\bbitcoin\b/i, 'IBIT'],
  [/\bether(eum)?\b/i, 'ETHA'],
  [/\bfinancials?\b/i, 'XLF'],
  [/\benergy\b/i, 'XLE'],
  [/\breal\s+estate\b/i, 'IYR'],
  [/\btechnolog/i, 'XLK'],
  [/\bhealth\s*care\b/i, 'XLV'],
  [/\butilit/i, 'XLU'],
  [/\bchina\b/i, 'FXI'],
  [/\bbrazil\b/i, 'EWZ'],
  [/\bjapan\b/i, 'EWJ'],
  [/\bnvidia\b/i, 'NVDA'],
  [/\btesla\b/i, 'TSLA'],
  [/\bapple\b/i, 'AAPL'],
  [/\bamazon\b/i, 'AMZN'],
  [/\bmicrosoft\b/i, 'MSFT'],
  [/\balphabet\b|\bgoogle\b/i, 'GOOGL'],
  [/\bmeta\b/i, 'META'],
  [/\bmicrostrategy\b|\bstrategy\s+inc\b/i, 'MSTR'],
  [/\bcoinbase\b/i, 'COIN'],
  [/\bpalantir\b/i, 'PLTR'],
  [/\bbroadcom\b/i, 'AVGO'],
  [/\bnetflix\b/i, 'NFLX'],
  [/\balibaba\b/i, 'BABA'],
  [/\bsuper\s*micro\b/i, 'SMCI'],
  [/\bamd\b/i, 'AMD'],
  [/\bintel\b/i, 'INTC'],
  [/\bmicron\b/i, 'MU'],
  [/\bqualcomm\b/i, 'QCOM'],
  [/\barm\s+holdings\b/i, 'ARM'],
  [/\brobinhood\b/i, 'HOOD'],
];

// Ticker extraction patterns from single-stock leveraged/inverse fund names:
// e.g. "Tradr 2X Short SNDK Daily ETF", "Defiance Daily Target 2X Short BMNR ETF",
//      "Direxion Daily TSLA Bull 2X ETF", "GraniteShares 2x Long COIN Daily ETF"
// Note: keywords match case-insensitively while captured ticker must be uppercase in original string.
const TICKER_EXTRACT_RES = [
  /\b(?:[Ss]hort|[Ll]ong|[Bb]ull|[Bb]ear|[Ii]nverse|SHORT|LONG|BULL|BEAR|INVERSE)\s+([A-Z]{2,5})\s+(?:[Dd]aily|[Ee][Tt][Ff]|[Ee][Tt][Nn]|[Tt]arget|[Ss]tock|[Ss]hares|[Ss]hrs|[Ff]und|[Tt]rust|[Oo]ption|DAILY|ETF|ETN|TARGET|OPTION|\d)/,
  /\b(?:[Dd]aily|DAILY)\s+([A-Z]{2,5})\s+(?:[Bb]ull|[Bb]ear|[Ll]ong|[Ss]hort|[Ii]nverse|BULL|BEAR|LONG|SHORT|INVERSE)\b/,
  /\b[1234](?:\.\d+)?[xX]\s+(?:[Ll]ong|[Ss]hort|[Ii]nverse|[Bb]ull|[Bb]ear|LONG|SHORT|INVERSE|BULL|BEAR)\s+([A-Z]{2,5})\b/,
  /\b(?:[Ll]ong|[Ss]hort|[Ii]nverse|LONG|SHORT|INVERSE)\s+([A-Z]{2,5})$/,
];

const NON_TICKERS = new Set([
  'ETF', 'ETN', 'USD', 'USA', 'THE', 'AND', 'FOR', 'INC', 'CORP', 'LTD', 'PLC', 'ADR',
  'BULL', 'BEAR', 'LONG', 'FUND', 'TRUST', 'DAILY', 'INDEX', 'SHARE', 'SHRS', 'BOND',
  'GOLD', 'OIL', 'GAS', 'VIX', 'TECH', 'BANK', 'REAL', 'HIGH', 'LOW', 'TOP', 'BIG',
  'PRO', 'MAX', 'NEW', 'ALL', 'ANY', 'ONE', 'TWO', 'SEC', 'FED', 'GOV', 'ICE', 'NYSE',
  'S&P', 'MSCI', 'FTSE', 'CBOE', 'SOL', 'BTC', 'ETH', 'XRP', 'AI', 'US', 'UK', 'EU',
  'EM', 'DM', 'IG', 'HY', 'TIPS', 'CLO', 'MUNI', 'REIT', 'MLP', 'CASH', 'TERM', 'RATE',
  'VOL', 'MINI', 'CORE', 'PLUS', 'MEGA', 'PURE', 'TRUE', 'BASE', 'YEAR', 'DATA', 'SPAC',
  'CHINA', 'INDIA', 'JAPAN', 'SOUTH', 'NORTH', 'LATIN', 'EURO', 'ASIA', 'WORLD', 'GLOBAL',
  'TARGET', 'SHORT', 'ULTRA', 'LARGE', 'SMALL', 'MID', 'CAP', 'VALUE', 'GROWTH', 'EQUITY',
]);

// Parse signed leverage multiple if stated explicitly (e.g. -3, -2, -1, 1.5, 2, 3).
export function parseLeverageMultiple(name, isInverse) {
  const n = String(name || '');
  const negM = /(-|minus\s+)([1234](?:\.\d+)?)\s*x\b/i.exec(n);
  if (negM) return -Number(negM[2]);
  const xM = /\b([1234](?:\.\d+)?)\s*x\b/i.exec(n);
  if (xM) {
    const mag = Number(xM[1]);
    return isInverse ? -mag : mag;
  }
  if (/\bultrapro\s+short\b/i.test(n)) return -3;
  if (/\bultrapro\b/i.test(n)) return 3;
  if (/\bultrashort\b/i.test(n)) return -2;
  if (/\bultra\b/i.test(n) && !/\bultra[\s-]?short[\s-]?(term|duration|maturity|income|bond)/i.test(n)) {
    return isInverse ? -2 : 2;
  }
  const pctM = /\b(125|150|200|300)%/i.exec(n);
  if (pctM) {
    const mag = Number(pctM[1]) / 100;
    return isInverse ? -mag : mag;
  }
  return isInverse ? -1 : null;
}

export function classifyEtfCategory(name) {
  const n = String(name || '');
  if (/\b(bond|treasur|fixed\s+income|muni|municipal|corporate|high[\s-]?yield|credit|aggregate|tips|floating\s+rate|clo\b|short[\s-]?term\s+income|ultra[\s-]?short\s+income|enhanced\s+income|short\s+duration|money\s+market|t[\s-]?bill|gilt|sovereign\s+debt|investment\s+grade)\b/i.test(n)) {
    return 'bond';
  }
  if (/\b(gold|silver|oil|crude|natural\s+gas|commodity|commodities|copper|wheat|corn|soybean|palladium|platinum|uranium|agriculture|metal(s)?\b|wti|brent|energy\s+futures|precious)\b/i.test(n)) {
    return 'commodity';
  }
  if (/\b(china|japan|india|brazil|korea|taiwan|germany|france|uk\b|united\s+kingdom|mexico|canada|australia|europe|eurozone|emerging\s+market|international|global|eafe|vietnam|indonesia|turkey|poland|italy|spain|switzerland|sweden|israel|saudi|malaysia|thailand|philippines|singapore|hong\s+kong|latin\s+america|asia\s+pacific|frontier)\b/i.test(n)) {
    return 'country';
  }
  if (/\b(semiconductor|biotech|financial|banking|bank\b|energy|health\s*care|healthcare|technolog|industrial|utilities|utility|consumer|real\s+estate|reit|materials|communication|telecom|aerospace|defense|homebuild|retail|oil\s*&\s*gas|transportation|insurance|software|sector)\b/i.test(n)) {
    return 'sector';
  }
  if (/\b(artificial\s+intelligence|\bai\b|robotics|cyber|cloud|quantum|space|blockchain|crypto|bitcoin|ether|clean\s+energy|solar|wind|ev\b|electric\s+vehicle|autonomous|fintech|genomic|cannabis|marijuana|esports|gaming|metaverse|internet|e[\s-]?commerce|nuclear|uranium|water|battery|lithium|innovation|disruptive|5g|thematic|meme)\b/i.test(n)) {
    return 'theme';
  }
  return 'equity';
}

// Curated explicit overrides for ambiguous/flagship leveraged & inverse ETFs.
// Takes top priority in both classifyEtf() and mapEtfUnderlying().
export const CURATED_ETF_OVERRIDES = Object.freeze({
  SNDQ: { ticker: 'SNDK', leveraged: true, inverse: true, leverageMultiple: -2 },
  NVDL: { ticker: 'NVDA', leveraged: true, inverse: false, leverageMultiple: 2 },
  NVDQ: { ticker: 'NVDA', leveraged: true, inverse: true, leverageMultiple: -2 },
  SQQQ: { ticker: 'QQQ', leveraged: true, inverse: true, leverageMultiple: -3 },
  TQQQ: { ticker: 'QQQ', leveraged: true, inverse: false, leverageMultiple: 3 },
  MULL: { ticker: 'MU', leveraged: true, inverse: false, leverageMultiple: 2 },
  MUU:  { ticker: 'MU', leveraged: true, inverse: false, leverageMultiple: 2 },
  SOXS: { ticker: 'SOXX', leveraged: true, inverse: true, leverageMultiple: -3 },
  SOXL: { ticker: 'SOXX', leveraged: true, inverse: false, leverageMultiple: 3 },
  SPXS: { ticker: 'SPY', leveraged: true, inverse: true, leverageMultiple: -3 },
  SPXU: { ticker: 'SPY', leveraged: true, inverse: true, leverageMultiple: -3 },
  UPRO: { ticker: 'SPY', leveraged: true, inverse: false, leverageMultiple: 3 },
  SVXY: { ticker: 'VIXY', leveraged: false, inverse: true, leverageMultiple: -0.5 },
  UVXY: { ticker: 'VIXY', leveraged: true, inverse: false, leverageMultiple: 1.5 },
  SBIT: { ticker: 'IBIT', leveraged: true, inverse: true, leverageMultiple: -2 },
  BITI: { ticker: 'IBIT', leveraged: false, inverse: true, leverageMultiple: -1 },
  BTCZ: { ticker: 'IBIT', leveraged: true, inverse: true, leverageMultiple: -2 },
  MSTZ: { ticker: 'MSTR', leveraged: true, inverse: true, leverageMultiple: -2 },
  SMST: { ticker: 'MSTR', leveraged: true, inverse: true, leverageMultiple: -2 },
  MSTU: { ticker: 'MSTR', leveraged: true, inverse: false, leverageMultiple: 2 },
  WNTR: { ticker: 'MSTR', leveraged: false, inverse: true, leverageMultiple: -1 },
  CONI: { ticker: 'COIN', leveraged: true, inverse: true, leverageMultiple: -2 },
  FIAT: { ticker: 'COIN', leveraged: false, inverse: true, leverageMultiple: -1 },
  DIPS: { ticker: 'NVDA', leveraged: false, inverse: true, leverageMultiple: -1 },
  FNGD: { ticker: 'FNGS', leveraged: true, inverse: true, leverageMultiple: -3 },
  FNGO: { ticker: 'FNGS', leveraged: true, inverse: false, leverageMultiple: 2 },
  FNGU: { ticker: 'FNGS', leveraged: true, inverse: false, leverageMultiple: 3 },
  TSLQ: { ticker: 'TSLA', leveraged: true, inverse: true, leverageMultiple: -2 },
  TSLL: { ticker: 'TSLA', leveraged: true, inverse: false, leverageMultiple: 2 },
  AIQU: { ticker: null, leveraged: true, inverse: false, leverageMultiple: 3 },
});

// Classify a single ETF into { leveraged, inverse, leverageMultiple, category }.
export function classifyEtf(symbol, name) {
  const sym = String(symbol || '').toUpperCase();
  const rawName = String(name || '');
  const category = classifyEtfCategory(rawName);
  const ov = CURATED_ETF_OVERRIDES[sym];
  if (ov) {
    return {
      leveraged: ov.leveraged,
      inverse: ov.inverse,
      levOrInv: ov.leveraged || ov.inverse,
      leverageMultiple: ov.leverageMultiple,
      category,
      override: true,
    };
  }

  // Preserve "Short" when it stands alone as inverse ("ProShares Short QQQ", "Tradr 2X Short SNDK")
  // while stripping bond maturity phrases ("Short-Term Bond", "Ultra Short Income").
  const cleaned = rawName.replace(MATURITY_STRIP_RE, ' ');

  const inverse = INV_RE.test(cleaned) || sym in KNOWN_UNDERLYINGS && /^(SQQQ|QID|PSQ|SPXS|SPXU|SDS|SH|SDOW|DXD|DOG|TZA|TWM|RWM|SRTY|SVXY|SVIX|SOXS|SSG|LABD|DRIP|ERY|DUG|FAZ|SKF|DRV|TECS|WEBS|KOLD|SCO|DUST|JDST|ZSL|GLL|TMV|TBT|TBF|TTT|YANG|FXP|SARK|HIBS|MIDZ|BITI|BTCZ|ETHD|SNDQ|NVDQ|NVDS|NVD|TSLQ|TSLS|TSLZ|CRSH|MSTZ|SMST|CONI|AAPD|AMZD|MSFD|GGLS|METD|PLTD|AMDS|NFXS|SMCZ)$/.test(sym);
  const hasLevWord = LEV_RE.test(cleaned) || /\b3\?\s*(long|short)\b/i.test(cleaned);
  // Treat known inverse-1x funds (SH, PSQ, DOG, RWM, BITI, SARK) as inverse-only (not leveraged).
  const isKnown1xInv = /^(PSQ|SH|DOG|RWM|TBF|BITI|SARK|NVDS|TSLS|AMDS|NFXS)$/.test(sym);
  const leveraged = (hasLevWord || (/^-\s*[234]/.test(cleaned) || /\b[234]x\b/i.test(cleaned))) && !isKnown1xInv;

  // Also flag leveraged funds from explicit symbol map (e.g. QLD, SSO, USD, UBT, NVDL)
  const known = KNOWN_UNDERLYINGS[sym];
  const levFromKnown = Boolean(known) && !inverse;
  const finalLev = leveraged || levFromKnown;
  const leverageMultiple = (finalLev || inverse) ? parseLeverageMultiple(rawName, inverse) : null;

  return {
    leveraged: finalLev,
    inverse,
    levOrInv: finalLev || inverse,
    leverageMultiple,
    category,
  };
}

// Resolve obvious underlying ticker for leveraged/inverse (or theme) ETFs.
// Only returns a ticker that exists inside `snapFeats` or `snapEtfFeats` (or null when unmapped).
export function mapEtfUnderlying(symbol, name, snap) {
  const sym = String(symbol || '').toUpperCase();
  const exists = (t) => Boolean(t && t !== sym && (snap?.feats?.[t] || snap?.etfFeats?.[t]));

  const ov = CURATED_ETF_OVERRIDES[sym];
  if (ov?.ticker && exists(ov.ticker)) {
    return { ticker: ov.ticker, method: 'curated_override' };
  }

  if (KNOWN_UNDERLYINGS[sym] && exists(KNOWN_UNDERLYINGS[sym])) {
    return { ticker: KNOWN_UNDERLYINGS[sym], method: 'curated_map' };
  }

  const rawName = String(name || '');
  for (const re of TICKER_EXTRACT_RES) {
    const m = re.exec(rawName);
    if (m && m[1]) {
      const cand = m[1].toUpperCase();
      if (!NON_TICKERS.has(cand) && exists(cand)) {
        return { ticker: cand, method: 'name_ticker' };
      }
    }
  }

  for (const [re, target] of NAME_ALIASES) {
    if (re.test(rawName) && exists(target)) {
      return { ticker: target, method: 'name_alias' };
    }
  }

  return null;
}

// Check if symbol is a stock/ETF ticker eligible for 1D/5D move lookup.
export function lookupSymbolMove(snap, ticker) {
  if (!ticker) return null;
  const f = snap?.feats?.[ticker] || snap?.etfFeats?.[ticker] || null;
  if (!f) return null;
  return {
    ticker,
    price: typeof f.price === 'number' && Number.isFinite(f.price) ? +f.price.toFixed(2) : null,
    chg: typeof f.chg === 'number' && Number.isFinite(f.chg) ? +f.chg.toFixed(2) : null,
    perf5: typeof f.perf5 === 'number' && Number.isFinite(f.perf5) ? +f.perf5.toFixed(2) : null,
    type: snap?.feats?.[ticker] ? 'stock' : 'etf',
  };
}
