// screener-model.js — Pure Screener Pro model: field metadata, quick presets,
// filter-chip formatting, column sets, summary metrics, RS heatmap bucketing,
// and CSV export with full provenance header. Framework-free & unit-testable.
import { FIELD_DEFS } from '../../worker/lib/custom-scan.mjs';
import { rsColorTier } from '../../worker/lib/rs-rating.mjs';
import { formatPrice, formatCompact } from './metrics.js';

export { FIELD_DEFS, rsColorTier };

export const OPS = [
  ['gt', '>'],
  ['gte', '>='],
  ['lt', '<'],
  ['lte', '<='],
  ['eq', '='],
  ['between', 'between'],
];

const OP_SYM = Object.fromEntries(OPS);

// Quick-add chip fields shown directly on the filter strip (like Reference Screen 3)
export const QUICK_CHIP_FIELDS = [
  { field: 'price', op: 'gt', value: 5, label: 'Price' },
  { field: 'changePct', op: 'gte', value: 4, label: 'Change %' },
  { field: 'marketCap', op: 'gt', value: 100_000_000, label: 'Market Cap' },
  { field: 'dollarVolume', op: 'gt', value: 10_000_000, label: 'Dollar Vol' },
  { field: 'relVolume', op: 'gte', value: 1.5, label: 'Rel Vol' },
  { field: 'atrPct', op: 'gte', value: 3.8, label: 'APTR (ATR%)' },
  { field: 'adrPct', op: 'gte', value: 4, label: 'ADR %' },
  { field: 'rsRating', op: 'gte', value: 80, label: 'RS Rating' },
  { field: 'distHigh52Pct', op: 'gte', value: -10, label: 'Dist 52wH %' },
  { field: 'priceVsEma20Pct', op: 'gt', value: 0, label: 'vs 20E %' },
  { field: 'priceVsSma50Pct', op: 'gt', value: 0, label: 'vs 50D %' },
  { field: 'perf21', op: 'gte', value: 15, label: 'Perf 1M %' },
  { field: 'gapPct', op: 'gte', value: 4, label: 'Gap %' },
];

// Quick Presets (default = FULL scanned universe with ZERO hidden price/liquidity/mcap filters;
// every preset that filters displays its exact conditions as visible removable chips.)
export const QUICK_PRESETS = [
  {
    id: 'full-universe',
    label: 'Full Universe',
    note: 'Default: all scanned stocks with zero hidden price, liquidity, or market-cap cuts',
    assetType: 'stocks',
    criteria: [],
    orGroups: [],
    sort: { field: 'dollarVolume', dir: 'desc' },
  },
  {
    id: 'liquid-base',
    label: 'Liquid ($10M/$5+)',
    note: 'Explicit removable chips: Dollar Vol > $10M and Price > $5',
    assetType: 'stocks',
    criteria: [
      { field: 'dollarVolume', op: 'gt', value: 10_000_000 },
      { field: 'price', op: 'gt', value: 5 },
    ],
    orGroups: [],
    sort: { field: 'dollarVolume', dir: 'desc' },
  },
  {
    id: 'leaders',
    label: 'Leaders',
    note: 'RS Rating >= 80, above 50D SMA, $10M+ 20D avg dollar vol, $5+',
    assetType: 'stocks',
    criteria: [
      { field: 'rsRating', op: 'gte', value: 80 },
      { field: 'priceVsSma50Pct', op: 'gt', value: 0 },
      { field: 'avgDollarVolume20', op: 'gte', value: 10_000_000 },
      { field: 'price', op: 'gt', value: 5 },
    ],
    orGroups: [],
    sort: { field: 'rsRating', dir: 'desc' },
  },
  {
    id: 'session-movers',
    label: 'Session Movers (EOD)',
    note: 'Pre-market feed pending — showing EOD session movers (|Chg %| >= 4%, $5+, 100K+ vol)',
    assetType: 'stocks',
    criteria: [
      { field: 'price', op: 'gte', value: 5 },
      { field: 'volume', op: 'gte', value: 100_000 },
    ],
    orGroups: [[
      { field: 'changePct', op: 'gte', value: 4 },
      { field: 'changePct', op: 'lte', value: -4 },
    ]],
    sort: { field: 'changePct', dir: 'desc' },
  },
  {
    id: 'high-relvol',
    label: 'High RelVol',
    note: 'Relative Volume >= 2.0x, $10M+ 20D avg dollar vol, $5+',
    assetType: 'stocks',
    criteria: [
      { field: 'relVolume', op: 'gte', value: 2 },
      { field: 'avgDollarVolume20', op: 'gte', value: 10_000_000 },
      { field: 'price', op: 'gt', value: 5 },
    ],
    orGroups: [],
    sort: { field: 'relVolume', dir: 'desc' },
  },
  {
    id: 'new-highs',
    label: 'New Highs',
    note: 'New 52-week High today, $10M+ 20D avg dollar vol, $5+',
    assetType: 'stocks',
    criteria: [
      { field: 'newHigh52', op: 'eq', value: 1 },
      { field: 'avgDollarVolume20', op: 'gte', value: 10_000_000 },
      { field: 'price', op: 'gt', value: 5 },
    ],
    orGroups: [],
    sort: { field: 'relVolume', dir: 'desc' },
  },
  {
    id: 'gaps',
    label: 'Gaps',
    note: 'Opening Gap >= +4% or <= -4% on RVol >= 1.5x, $5+',
    assetType: 'stocks',
    criteria: [
      { field: 'price', op: 'gt', value: 5 },
      { field: 'relVolume', op: 'gte', value: 1.5 },
    ],
    orGroups: [[
      { field: 'gapPct', op: 'gte', value: 4 },
      { field: 'gapPct', op: 'lte', value: -4 },
    ]],
    sort: { field: 'gapPct', dir: 'desc' },
  },
];

// All table columns with formatting and alignment
export const ALL_COLUMNS = [
  { key: 'price', label: 'Price', align: 'right', width: 76, title: FIELD_DEFS.price.desc },
  { key: 'changePct', label: 'Change %', align: 'right', width: 82, title: FIELD_DEFS.changePct.desc },
  { key: 'industry', label: 'Industry', align: 'left', width: 148, title: 'Industry classification from Nasdaq Screener API' },
  { key: 'volume', label: 'Volume', align: 'right', width: 80, title: FIELD_DEFS.volume.desc },
  { key: 'dollarVolume', label: '$ Vol', align: 'right', width: 84, title: FIELD_DEFS.dollarVolume.desc },
  { key: 'relVolume', label: 'Rel Vol', align: 'right', width: 70, title: FIELD_DEFS.relVolume.desc },
  { key: 'marketCap', label: 'Market Cap', align: 'right', width: 88, title: FIELD_DEFS.marketCap.desc },
  { key: 'rsRating', label: 'RS Rating', align: 'right', width: 74, title: FIELD_DEFS.rsRating.desc },
  { key: 'nextEarnings', label: 'Earnings', align: 'right', width: 86, title: 'Upcoming earnings report date from Nasdaq Earnings Calendar' },
  { key: 'sector', label: 'Sector', align: 'left', width: 112, title: 'Sector classification from Nasdaq Screener API' },
  { key: 'atrPct', label: 'APTR %', align: 'right', width: 72, title: FIELD_DEFS.atrPct.desc },
  { key: 'adrPct', label: 'ADR %', align: 'right', width: 70, title: FIELD_DEFS.adrPct.desc },
  { key: 'gapPct', label: 'Gap %', align: 'right', width: 72, title: FIELD_DEFS.gapPct.desc },
  { key: 'distHigh52Pct', label: '52w High', align: 'right', width: 84, title: FIELD_DEFS.distHigh52Pct.desc },
  { key: 'priceVsEma20Pct', label: 'vs 20E', align: 'right', width: 72, title: FIELD_DEFS.priceVsEma20Pct.desc },
  { key: 'priceVsSma50Pct', label: 'vs 50D', align: 'right', width: 72, title: FIELD_DEFS.priceVsSma50Pct.desc },
  { key: 'priceVsSma200Pct', label: 'vs 200D', align: 'right', width: 76, title: FIELD_DEFS.priceVsSma200Pct.desc },
  { key: 'perf5', label: '1W %', align: 'right', width: 72, title: FIELD_DEFS.perf5.desc },
  { key: 'perf21', label: '1M %', align: 'right', width: 72, title: FIELD_DEFS.perf21.desc },
  { key: 'perf63', label: '3M %', align: 'right', width: 72, title: FIELD_DEFS.perf63.desc },
  { key: 'detail', label: 'Setup Detail', align: 'left', width: 210, title: 'Prebuilt scanner match diagnostics' },
];

export const COLUMN_SETS = {
  overview: {
    label: 'Overview',
    cols: ['price', 'changePct', 'industry', 'relVolume', 'dollarVolume', 'atrPct', 'rsRating', 'nextEarnings', 'sector'],
  },
  performance: {
    label: 'Performance',
    cols: ['price', 'changePct', 'gapPct', 'perf5', 'perf21', 'perf63', 'rsRating', 'distHigh52Pct'],
  },
  technicals: {
    label: 'Technicals',
    cols: ['price', 'changePct', 'atrPct', 'adrPct', 'priceVsEma20Pct', 'priceVsSma50Pct', 'priceVsSma200Pct', 'distHigh52Pct', 'rsRating'],
  },
  liquidity: {
    label: 'Liquidity & Vol',
    cols: ['price', 'changePct', 'volume', 'dollarVolume', 'relVolume', 'marketCap', 'atrPct', 'adrPct'],
  },
  prebuilt: {
    label: 'Setup Detail',
    cols: ['price', 'changePct', 'dollarVolume', 'relVolume', 'atrPct', 'rsRating', 'detail'],
  },
};


// Ticket 20: simple screener — filter fields grouped into clear categories
// (search + categories with counts, TradingView-pattern dialog language).
export const FIELD_CATEGORIES = [
  { id: 'price', label: 'Price', fields: ['price', 'changePct', 'chgFromOpenPct', 'gapPct', 'distHigh52Pct', 'pctAboveLow52', 'newHigh52'] },
  { id: 'volume', label: 'Volume', fields: ['volume', 'dollarVolume', 'avgDollarVolume20', 'avgDollarVolume50', 'avgVolume20', 'relVolume', 'hve', 'hv1'] },
  { id: 'volatility', label: 'Volatility', fields: ['adrPct', 'atrPct'] },
  { id: 'trend', label: 'Trend / MA', fields: ['priceVsEma20Pct', 'priceVsSma20Pct', 'priceVsSma50Pct', 'priceVsSma200Pct', 'sma20', 'sma50', 'sma200'] },
  { id: 'performance', label: 'Performance', fields: ['perf5', 'perf21', 'perf63', 'perf126', 'perf252'] },
  { id: 'strength', label: 'Relative Strength', fields: ['rsRating', 'rsPct21', 'rsPct63', 'rsScoreSpy21', 'rsScoreSpy63', 'rs63vsSpy'] },
  { id: 'fundamental', label: 'Fundamental', fields: ['marketCap'] },
];
export function fieldCategoriesWithCounts(query = '') {
  const q = String(query || '').trim().toLowerCase();
  return FIELD_CATEGORIES.map((c) => ({
    ...c,
    fields: c.fields.filter((f) => FIELD_DEFS[f] && (!q || FIELD_DEFS[f].label.toLowerCase().includes(q) || f.toLowerCase().includes(q) || c.label.toLowerCase().includes(q))),
  })).filter((c) => c.fields.length).map((c) => ({ ...c, count: c.fields.length }));
}
export function activeFilterCount(criteria = [], orGroups = []) {
  return (criteria?.length || 0) + (orGroups || []).reduce((n, g) => n + (g?.length || 0), 0);
}

export function formatChipValue(field, val) {
  if (val == null || !Number.isFinite(Number(val))) return '?';
  const n = Number(val);
  const def = FIELD_DEFS[field];
  if (!def) return String(n);
  if (def.unit === '$') {
    if (Math.abs(n) >= 1e5) return '$' + formatCompact(n);
    return '$' + formatPrice(n);
  }
  if (def.unit === 'sh') return formatCompact(n);
  if (def.unit === '%') return `${n}%`;
  if (def.unit === 'x') return `${n}x`;
  if (def.unit === 'flag') return n === 1 ? 'Yes' : 'No';
  return String(n);
}

export function formatRuleChip(rule) {
  const def = FIELD_DEFS[rule.field];
  const lbl = def?.label || rule.field;
  const opStr = OP_SYM[rule.op] || rule.op;
  if (rule.op === 'between') {
    return `${lbl} ${formatChipValue(rule.field, rule.value)}..${formatChipValue(rule.field, rule.value2)}`;
  }
  if (def?.unit === 'flag' && rule.op === 'eq') {
    return `${lbl.replace(/\s*\(1=Yes\)/i, '')}: ${Number(rule.value) === 1 ? 'Yes' : 'No'}`;
  }
  return `${lbl} ${opStr} ${formatChipValue(rule.field, rule.value)}`;
}

export function formatFilterExpression(criteria = [], orGroups = []) {
  const parts = [];
  for (const r of criteria) parts.push(formatRuleChip(r));
  for (const g of orGroups) {
    if (g.length) parts.push(`(${g.map(formatRuleChip).join(' OR ')})`);
  }
  return parts.length ? parts.join(' AND ') : 'None (full universe)';
}

// Plain-English boolean query summary (DeepSeek review point)
export function describeQueryPlainEnglish(criteria = [], orGroups = [], assetType = 'stocks') {
  const noun = assetType === 'etfs' ? 'ETFs' : assetType === 'all' ? 'symbols' : 'stocks';
  if ((!criteria || !criteria.length) && (!orGroups || !orGroups.length)) {
    return `Showing all scanned ${noun} — zero filters applied (price & liquidity are unrestricted).`;
  }
  const clauses = [];
  if (criteria?.length) {
    clauses.push(`all of [${criteria.map(formatRuleChip).join(' AND ')}]`);
  }
  for (const g of orGroups || []) {
    if (g?.length) clauses.push(`any of (${g.map(formatRuleChip).join(' OR ')})`);
  }
  return `Matching ${noun} where ${clauses.join(' AND ')}.`;
}

// Compute real data-backed summary metrics over matched rows (never invents industries)
export function summarizeResults(rows = [], industriesMeta = null) {
  let rs80 = 0, newHigh = 0, up4 = 0, down4 = 0, relVol2 = 0, aptr4 = 0;
  for (const r of rows) {
    if (r.rsRating != null && r.rsRating >= 80) rs80++;
    if (r.newHigh52) newHigh++;
    if (r.changePct != null && r.changePct >= 4) up4++;
    if (r.changePct != null && r.changePct <= -4) down4++;
    if (r.relVolume != null && r.relVolume >= 2) relVol2++;
    if (r.atrPct != null && r.atrPct >= 4) aptr4++;
  }
  const hasRealIndustries = Boolean(industriesMeta && !industriesMeta.pending && industriesMeta.items?.length);
  return {
    total: rows.length,
    rs80,
    newHigh,
    up4,
    down4,
    relVol2,
    aptr4,
    industries: hasRealIndustries ? industriesMeta.items : [],
    industriesPending: !hasRealIndustries,
    industriesReason: industriesMeta?.reason || 'Sector / industry classification source pending in current EOD snapshot.',
  };
}

// Group matched rows into honest RS Rating tiers for the Heatmap view
// (falls back to industry groups only when real industry metadata exists).
export function buildHeatmapGroups(rows = []) {
  const hasIndustries = rows.some((r) => Boolean(r.industry));
  if (hasIndustries) {
    const map = new Map();
    for (const r of rows) {
      const k = r.industry || 'Unclassified';
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return {
      mode: 'industry',
      groups: [...map.entries()]
        .map(([label, items]) => ({ id: label, label, items }))
        .sort((a, b) => b.items.length - a.items.length),
    };
  }

  const buckets = [
    { id: 'rs90', label: 'RS 90–99 · Top Leaders', tier: 'high', items: [] },
    { id: 'rs80', label: 'RS 80–89 · Leaders', tier: 'high', items: [] },
    { id: 'rs60', label: 'RS 60–79 · Above Avg', tier: 'mid-high', items: [] },
    { id: 'rs40', label: 'RS 40–59 · Neutral', tier: 'mid', items: [] },
    { id: 'rs01', label: 'RS 1–39 · Lagging', tier: 'low', items: [] },
    { id: 'rsPending', label: 'RS Pending (<63 sessions)', tier: 'pending', items: [] },
  ];
  for (const r of rows) {
    const rs = r.rsRating;
    if (rs == null) buckets[5].items.push(r);
    else if (rs >= 90) buckets[0].items.push(r);
    else if (rs >= 80) buckets[1].items.push(r);
    else if (rs >= 60) buckets[2].items.push(r);
    else if (rs >= 40) buckets[3].items.push(r);
    else buckets[4].items.push(r);
  }
  return {
    mode: 'rs-tier',
    groups: buckets.filter((b) => b.items.length > 0),
  };
}

// CSV export with explicit provenance comment header (source, asOf, scanned universe, filter definition)
export function buildProvenanceCsv(rows = [], meta = {}, columns = null) {
  const cols = columns?.length
    ? ['symbol', 'name', ...columns.filter((c) => c !== 'symbol' && c !== 'name')]
    : ['symbol', 'name', 'price', 'changePct', 'volume', 'dollarVolume', 'relVolume', 'atrPct', 'adrPct', 'rsRating', 'distHigh52Pct', 'marketCap', 'gapPct'];

  const cell = (x) => {
    if (x == null) return '""';
    const raw = typeof x === 'number' ? String(x) : String(x).replace(/^[=+@-]/, "'$&");
    return '"' + raw.replace(/"/g, '""') + '"';
  };

  const lines = [
    `# Source: ${meta.source || 'EOD Snapshot'}`,
    `# AsOf: ${meta.asOf || 'Unavailable'}`,
    `# AssetType: ${meta.assetType || 'stocks'}`,
    `# ScannedUniverse: ${meta.scannedCount ?? 'unknown'}${meta.universeTotal ? ` of ${meta.universeTotal} US listed` : ''}`,
    `# Matches: ${meta.count ?? rows.length} (exported ${rows.length})`,
    `# Screen: ${meta.name || 'Custom Screen'}`,
    `# Filters: ${meta.filterExpr || 'None'}`,
    cols.join(','),
    ...rows.map((r) => cols.map((k) => cell(r[k])).join(',')),
  ];
  return '\ufeff' + lines.join('\r\n');
}
