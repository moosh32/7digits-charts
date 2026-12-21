// cot-engine.mjs — Pure CFTC Commitments of Traders (COT) parser & positioning analytics.
// Zero Node imports (runs in both Cloudflare Worker and Node scripts/tests).
// Methodology:
//   - Financials (TFF Futures Only, gpe5-46if / FinFutWk.txt): Leveraged Funds (hedge funds/speculators)
//   - Commodities (Disaggregated Futures Only, 72hh-3qpy / Legacy deafut.txt fallback): Managed Money (CTAs/funds)
// Weekly cadence: positions typically snapshot Tuesday (occasionally Wed/Mon around holidays), released Friday.

export const COT_CADENCE_LABEL = 'Weekly CFTC report (usually Tue positions, released Fri · Not real-time)';

export const COT_INSTRUMENTS = [
  { key: 'ES',  name: 'S&P 500 E-Mini',   group: 'equity',    code: '13874A', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'SPY' },
  { key: 'NQ',  name: 'Nasdaq-100 E-Mini', group: 'equity',   code: '209742', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'QQQ' },
  { key: 'RTY', name: 'Russell 2000',     group: 'equity',    code: '239742', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'IWM' },
  { key: 'VIX', name: 'VIX Futures',      group: 'vol',       code: '1170E1', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'VIXY' },
  { key: 'GC',  name: 'Gold',             group: 'commodity', code: '088691', report: 'disagg', traderGroup: 'Managed Money',   ticker: 'GLD' },
  { key: 'SI',  name: 'Silver',           group: 'commodity', code: '084691', report: 'disagg', traderGroup: 'Managed Money',   ticker: 'SLV' },
  { key: 'CL',  name: 'Crude Oil WTI',    group: 'commodity', code: '067651', report: 'disagg', traderGroup: 'Managed Money',   ticker: 'USO' },
  { key: 'DX',  name: 'US Dollar Index',  group: 'macro',     code: '098662', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'UUP' },
  { key: 'ZN',  name: '10Y Treasury',     group: 'rates',     code: '043602', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'IEF' },
  { key: 'BTC', name: 'Bitcoin Futures',  group: 'crypto',    code: '133741', report: 'tff',    traderGroup: 'Leveraged Funds', ticker: 'IBIT' },
];

export const COT_BY_CODE = Object.fromEntries(COT_INSTRUMENTS.map((i) => [i.code, i]));

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function normDate(v) {
  if (!v) return null;
  const s = String(v).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// RFC-4180 minimal CSV line parser supporting quoted commas.
export function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

// Parse one row from CFTC Socrata TFF Futures Only (gpe5-46if).
export function parseTffSocrataRow(row) {
  if (!row) return null;
  const date = normDate(row.report_date_as_yyyy_mm_dd);
  const code = String(row.cftc_contract_market_code || '').trim();
  const oi = num(row.open_interest_all);
  const long = num(row.lev_money_positions_long);
  const short = num(row.lev_money_positions_short);
  if (!date || !code || long == null || short == null) return null;
  const chgL = num(row.change_in_lev_money_long);
  const chgS = num(row.change_in_lev_money_short);
  const net = long - short;
  const weeklyChange = (chgL != null && chgS != null) ? (chgL - chgS) : null;
  return {
    date,
    code,
    name: String(row.market_and_exchange_names || '').trim(),
    oi,
    long,
    short,
    net,
    weeklyChange,
    netPctOi: oi && oi > 0 ? +((net / oi) * 100).toFixed(2) : null,
  };
}

// Parse one row from CFTC Socrata Disaggregated Futures Only (72hh-3qpy).
export function parseDisaggSocrataRow(row) {
  if (!row) return null;
  const date = normDate(row.report_date_as_yyyy_mm_dd);
  const code = String(row.cftc_contract_market_code || '').trim();
  const oi = num(row.open_interest_all);
  const long = num(row.m_money_positions_long_all);
  const short = num(row.m_money_positions_short_all);
  if (!date || !code || long == null || short == null) return null;
  const chgL = num(row.change_in_m_money_long_all);
  const chgS = num(row.change_in_m_money_short_all);
  const net = long - short;
  const weeklyChange = (chgL != null && chgS != null) ? (chgL - chgS) : null;
  return {
    date,
    code,
    name: String(row.market_and_exchange_names || '').trim(),
    oi,
    long,
    short,
    net,
    weeklyChange,
    netPctOi: oi && oi > 0 ? +((net / oi) * 100).toFixed(2) : null,
  };
}

// Parse one CSV line from CFTC FinFutWk.txt (TFF Futures Only weekly text file).
// Verified column indices (0-based) against live FinFutWk.txt vs Socrata gpe5-46if:
//   0 Market_and_Exchange_Names, 2 Report_Date_as_YYYY-MM-DD, 3 CFTC_Contract_Market_Code,
//   7 Open_Interest_All, 14 Lev_Money_Positions_Long_All, 15 Lev_Money_Positions_Short_All,
//   31 Change_in_Lev_Money_Long_All, 32 Change_in_Lev_Money_Short_All
export function parseTffTextLine(line) {
  const c = parseCsvLine(line);
  if (c.length < 33) return null;
  const date = normDate(c[2]);
  const code = String(c[3] || '').trim();
  const oi = num(c[7]);
  const long = num(c[14]);
  const short = num(c[15]);
  if (!date || !code || long == null || short == null) return null;
  const chgL = num(c[31]);
  const chgS = num(c[32]);
  const net = long - short;
  return {
    date,
    code,
    name: c[0],
    oi,
    long,
    short,
    net,
    weeklyChange: (chgL != null && chgS != null) ? (chgL - chgS) : null,
    netPctOi: oi && oi > 0 ? +((net / oi) * 100).toFixed(2) : null,
  };
}

// Parse one CSV line from CFTC deafut.txt (Legacy Futures Only weekly text file fallback).
// Verified column indices (0-based) against live deafut.txt vs Socrata 6dca-aqww:
//   0 Market, 2 YYYY-MM-DD, 3 Code, 7 OI, 8 NonComm_Long, 9 NonComm_Short,
//   38 Change_NonComm_Long, 39 Change_NonComm_Short
export function parseLegacyTextLine(line) {
  const c = parseCsvLine(line);
  if (c.length < 40) return null;
  const date = normDate(c[2]);
  const code = String(c[3] || '').trim();
  const oi = num(c[7]);
  const long = num(c[8]);
  const short = num(c[9]);
  if (!date || !code || long == null || short == null) return null;
  const chgL = num(c[38]);
  const chgS = num(c[39]);
  const net = long - short;
  return {
    date,
    code,
    name: c[0],
    oi,
    long,
    short,
    net,
    weeklyChange: (chgL != null && chgS != null) ? (chgL - chgS) : null,
    netPctOi: oi && oi > 0 ? +((net / oi) * 100).toFixed(2) : null,
  };
}

// Percentile rank (0-100) of `value` within `values`. Returns null if fewer than `minObs` points.
export function computePercentileRank(values, value, minObs = 10) {
  const clean = (values || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!Number.isFinite(value) || clean.length < minObs) return null;
  let lessOrEq = 0;
  for (const v of clean) if (v <= value) lessOrEq++;
  return Math.round((lessOrEq / clean.length) * 100);
}

// Plain-English interpretation distinguishing BOTH absolute net direction (long vs short)
// AND relative 3-year percentile so basis-trade hedged markets (e.g. ES net short at 99th pct)
// never mislead the reader.
export function describeCotPositioning({ net, weeklyChange, percentile3y }) {
  const isLong = net > 0;
  const isShort = net < 0;
  let crowding = 'Neutral';
  let crowdingTone = 'neutral';
  let extreme = false;

  if (percentile3y != null) {
    if (percentile3y >= 90) {
      extreme = true;
      crowding = isShort ? 'Least Short' : 'Crowded Long';
      crowdingTone = 'extreme-long';
    } else if (percentile3y >= 75) {
      crowding = isShort ? 'Light Short' : 'Heavily Long';
      crowdingTone = 'long';
    } else if (percentile3y <= 10) {
      extreme = true;
      crowding = isLong ? 'Least Long' : 'Crowded Short';
      crowdingTone = 'extreme-short';
    } else if (percentile3y <= 25) {
      crowding = isLong ? 'Light Long' : 'Heavily Short';
      crowdingTone = 'short';
    }
  } else if (isLong) {
    crowding = 'Net Long'; crowdingTone = 'long';
  } else if (isShort) {
    crowding = 'Net Short'; crowdingTone = 'short';
  }

  let flowPhrase = '';
  let flowVerb = 'flat';
  if (typeof weeklyChange === 'number' && weeklyChange !== 0) {
    if (isLong) {
      flowPhrase = weeklyChange > 0 ? 'and adding' : 'trimming';
      flowVerb = weeklyChange > 0 ? 'adding' : 'trimming';
    } else if (isShort) {
      flowPhrase = weeklyChange > 0 ? 'shorts covering' : 'pressing shorts';
      flowVerb = weeklyChange > 0 ? 'covering' : 'pressing';
    } else {
      flowPhrase = weeklyChange > 0 ? 'leaning long' : 'leaning short';
      flowVerb = weeklyChange > 0 ? 'buying' : 'selling';
    }
  }

  let summary;
  if (percentile3y != null && percentile3y >= 90) {
    if (isShort) summary = weeklyChange > 0 ? 'Least short in 3Y, still covering' : 'Least short in 3Y (net short)';
    else summary = weeklyChange < 0 ? 'Crowded long, trimming' : 'Funds heavily long (3Y extreme)';
  } else if (percentile3y != null && percentile3y <= 10) {
    if (isLong) summary = weeklyChange < 0 ? 'Lightest long in 3Y, trimming' : 'Lightest long in 3Y (net long)';
    else summary = weeklyChange > 0 ? 'Crowded short, shorts covering' : 'Funds heavily short (3Y extreme)';
  } else if (percentile3y != null && percentile3y >= 75) {
    if (isShort) summary = flowPhrase ? `Net short (lighter vs 3Y), ${flowPhrase}` : 'Net short, lighter than 3Y norm';
    else summary = flowPhrase ? `Funds heavily long, ${flowPhrase}` : 'Funds heavily long';
  } else if (percentile3y != null && percentile3y <= 25) {
    if (isLong) summary = flowPhrase ? `Net long (lighter vs 3Y), ${flowPhrase}` : 'Net long, lighter than 3Y norm';
    else summary = flowPhrase ? `Funds heavily short, ${flowPhrase}` : 'Funds heavily short';
  } else if (isLong) {
    summary = flowPhrase ? `Net long, ${flowPhrase}` : 'Moderately net long';
  } else if (isShort) {
    summary = flowPhrase ? `Net short, ${flowPhrase}` : 'Moderately net short';
  } else {
    summary = 'Balanced positioning';
  }

  return {
    bias: isLong ? 'long' : isShort ? 'short' : 'flat',
    crowding,
    crowdingTone,
    extreme,
    flowVerb,
    summary,
  };
}

// Build a compact instrument summary from sorted/unsorted history rows.
// Keeps full 3Y (~156w) for percentile/min/max math, prunes emitted history to 52w for tiny JSON.
export function buildCotInstrumentSummary(meta, rows, opts = {}) {
  const maxSparkWeeks = opts.maxSparkWeeks || 52;
  const minPctObs = opts.minPctObs || 26;
  const byDate = new Map();
  for (const r of (rows || [])) {
    if (r && r.date && Number.isFinite(r.net)) byDate.set(r.date, r);
  }
  const sorted = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!sorted.length) {
    return {
      key: meta.key,
      name: meta.name,
      group: meta.group,
      code: meta.code,
      report: meta.report,
      traderGroup: meta.traderGroup,
      ticker: meta.ticker,
      available: false,
      reason: 'No CFTC rows returned for contract code.',
    };
  }

  // Dedupe & compute weekly change fallback if Socrata omitted change columns.
  const latest = sorted[sorted.length - 1];
  const prev = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
  const weeklyChange = latest.weeklyChange != null
    ? latest.weeklyChange
    : (prev ? latest.net - prev.net : null);

  // Use trailing 3 years (156 weekly reports) for percentile + min/max bar range.
  const lookback = sorted.slice(-156);
  const nets = lookback.map((r) => r.net);
  const percentile3y = computePercentileRank(nets, latest.net, minPctObs);
  const min3y = Math.min(...nets);
  const max3y = Math.max(...nets);
  const rangeAbs = Math.max(Math.abs(min3y), Math.abs(max3y), 1);

  const label = describeCotPositioning({
    net: latest.net,
    weeklyChange,
    percentile3y,
  });

  // Compact history for inline sparkline: [date, net] pairs, last 52 weeks only.
  const spark = sorted.slice(-maxSparkWeeks).map((r) => [r.date, r.net]);

  return {
    key: meta.key,
    name: meta.name,
    group: meta.group,
    code: meta.code,
    report: meta.report,
    traderGroup: meta.traderGroup,
    ticker: meta.ticker,
    available: true,
    reportDate: latest.date,
    long: latest.long,
    short: latest.short,
    net: latest.net,
    openInterest: latest.oi,
    netPctOi: latest.netPctOi,
    weeklyChange,
    weeksInHistory: lookback.length,
    percentile3y,
    min3y,
    max3y,
    barScaleMax: rangeAbs,
    ...label,
    history: spark,
  };
}
