// data-integrity-test.mjs — Ticket 14 canonical snapshot store, cross-view price parity,
// exclusion reconciliation, date-parity labels, accessibility & UI polish assertions.
// Usage: node scripts/data-integrity-test.mjs   (offline, zero network)
import fs from 'node:fs';
import {
  computeExclusionBreakdown,
  normalizeSnapshotMeta,
  formatExclusionSummary,
  describeDateParity,
  formatSourcePair,
  pluralize,
  toCanonicalQuote,
} from '../public/js/snapshot-store.js';
import { watchlistStats, runCustomScan } from '../worker/lib/custom-scan.mjs';
import { hHealth } from '../worker/lib/handlers.mjs';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Pure snapshot-store helpers
const b = computeExclusionBreakdown({
  A: { type: 'stock' },
  B: { assetType: 'etf' },
  C: { type: 'stock' },
  D: { type: 'warrant' },
});
ok('computeExclusionBreakdown counts stock/etf/other accurately',
  b.stock === 2 && b.etf === 1 && b.other === 1 && b.total === 4, JSON.stringify(b));

const m1 = normalizeSnapshotMeta({
  snapshot: {
    asOf: '2026-12-18T21:00:00.000Z',
    count: 5771,
    etfCount: 6040,
    universeId: 'us-full-eod-v6',
    refreshStatus: 'full',
    exclusionsTotal: 29,
    exclusionsByType: { stock: 23, etf: 6, other: 0 },
  },
});
ok('normalizeSnapshotMeta preserves exact exclusions breakdown',
  m1.sessionDate === '2026-12-18' && m1.exclusionsStock === 23 && m1.exclusionsEtf === 6 && m1.exclusionsTotal === 29);
ok('formatExclusionSummary reconciles stock + etf = total',
  formatExclusionSummary(m1) === '23 stocks + 6 ETFs excluded (29 total)', formatExclusionSummary(m1));
ok('formatExclusionSummary handles zero & single-type',
  formatExclusionSummary({ exclusionsTotal: 0 }) === '0 excluded'
  && formatExclusionSummary({ exclusionsStock: 1, exclusionsEtf: 0, exclusionsTotal: 1 }) === '1 stock excluded'
  && formatExclusionSummary({ exclusionsStock: 0, exclusionsEtf: 2, exclusionsTotal: 2 }) === '2 ETFs excluded');

ok('describeDateParity detects synced vs diverged schedules',
  describeDateParity('2026-12-18', '2026-12-18T21:00:00Z') === 'Synced 2026-12-18'
  && describeDateParity('2026-12-21', '2026-12-18T21:00:00Z') === 'Bars 2026-12-21 · Snapshot 2026-12-18'
  && describeDateParity(null, null) === null);

ok('formatSourcePair suppresses redundant Unavailable',
  formatSourcePair('Unavailable', 'Unavailable') === 'Data pending'
  && formatSourcePair('EOD Snapshot', 'Dec 18, 2026') === 'EOD Snapshot · Dec 18, 2026'
  && formatSourcePair('EOD Snapshot', 'Unavailable') === 'EOD Snapshot');

ok('pluralize formats singular and plural labels',
  pluralize(1, 'list') === '1 list' && pluralize(0, 'list') === '0 lists' && pluralize(3, 'symbol') === '3 symbols');

const derivedQ = toCanonicalQuote('test', { price: 110, prevClose: 100 }, '2026-12-18T21:00:00Z');
ok('toCanonicalQuote derives changePct and tags EOD Snapshot source',
  derivedQ.symbol === 'TEST' && derivedQ.changePct === 10 && derivedQ.source === 'EOD Snapshot' && derivedQ.delayed === true,
  JSON.stringify(derivedQ));

// 2. Live cross-view price parity against real scan-snapshot.json
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const uni = JSON.parse(fs.readFileSync(new URL('../server/universe.json', import.meta.url), 'utf8'));
const targets = ['NVDA', 'AAPL', 'MSFT'];
const wlStats = watchlistStats(snap, targets);
const scanRes = runCustomScan(snap, [], { field: 'dollarVolume', dir: 'desc' }, 5000, { assetType: 'stocks', universe: uni });

let parityOk = true;
const parityDiffs = [];
for (const sym of targets) {
  const wRow = wlStats[sym];
  const canon = toCanonicalQuote(sym, wRow, snap.asOf);
  const sRow = scanRes.tickers.find((r) => r.symbol === sym);
  if (!wRow || !canon || !sRow) {
    parityOk = false;
    parityDiffs.push(`${sym}: missing`);
    continue;
  }
  const samePrice = Math.abs(canon.price - sRow.price) < 1e-6;
  const sameChg = Math.abs(canon.changePct - sRow.changePct) < 0.011;
  const sameAsOf = String(canon.asOf || '').slice(0, 10) === String(scanRes.asOf || snap.asOf || '').slice(0, 10);
  if (!samePrice || !sameChg || !sameAsOf) {
    parityOk = false;
    parityDiffs.push(`${sym}: canon(${canon.price},${canon.changePct},${canon.asOf}) vs scan(${sRow.price},${sRow.changePct},${scanRes.asOf})`);
  }
}
ok('cross-view price parity: Topbar/Watchlist/Details === Screener for NVDA/AAPL/MSFT', parityOk, parityDiffs.join('; '));

// 3. Health endpoint exclusion reconciliation
const healthRes = hHealth({
  snapshotStatus: () => ({ asOf: snap.asOf, count: Object.keys(snap.feats).length }),
  getSnapshot: () => snap,
  universe: uni,
  sectorMeta: { source: 'test' },
  earnings: { upcoming: [] },
  authConfigured: false,
});
const hSnap = healthRes.body?.snapshot || healthRes.snapshot || healthRes;
const rawExclCount = Object.keys(snap.exclusions || {}).length;
const eb = hSnap.exclusionsByType || {};
ok('hHealth reconciles exact exclusionsTotal & exclusionsByType with snapshot',
  hSnap.exclusionsTotal === rawExclCount
  && (eb.stock + eb.etf + eb.other) === rawExclCount
  && rawExclCount > 0,
  `total=${hSnap.exclusionsTotal} raw=${rawExclCount} byType=${JSON.stringify(eb)}`);

// 4. Static HTML/CSS/JS integrity checks for Ticket 14 P0/P1/P2
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
ok('index.html has main landmark, SEO meta, theme-color, favicon, OG tags',
  html.includes('<main id="center">')
  && html.includes('name="description"')
  && html.includes('name="theme-color" content="#0B0E11"')
  && html.includes('rel="icon" type="image/svg+xml"')
  && html.includes('property="og:title"'));

const modalIds = ['search-modal', 'pine-modal', 'help-modal', 'token-modal', 'alerts-modal'];
const modalsOk = modalIds.every((id) => {
  const re = new RegExp(`id="${id}"[^>]*role="dialog"[^>]*aria-modal="true"`);
  return re.test(html);
});
ok('all 5 static modals declare role="dialog" and aria-modal="true"', modalsOk);

const badBtns = (html.match(/<button\b(?![^>]*\btype=)/g) || []);
ok('every static button declares explicit type attribute', badBtns.length === 0, `missing=${badBtns.length}`);

const scanJs = fs.readFileSync(new URL('../public/js/scan.js', import.meta.url), 'utf8');
ok('Screener header sits inside #sc-vt-viewport and uses Saved (N) label',
  scanJs.indexOf('id="sc-vt-viewport"') < scanJs.indexOf('class="sc-vt-head"')
  && scanJs.includes('Saved (${scanStore.scans.length})'));

const gpJs = fs.readFileSync(new URL('../public/js/game-plan.js', import.meta.url), 'utf8');
ok('Game Plan labels Nasdaq earnings panel explicitly as Earnings Today',
  gpJs.includes('Earnings Today') && !gpJs.includes("Unavailable</b> (${esc(snapFresh.ageText)})"));

console.log(`\nData integrity tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
