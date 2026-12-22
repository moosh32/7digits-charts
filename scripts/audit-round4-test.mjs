// audit-round4-test.mjs — Ticket 18 (Gemini Round 4) verification suite.
// Covers:
//   P1-1: Light heatmap WCAG contrast >=4.5:1 across all magnitudes + table-only controls hidden in Heatmap
//   P1-2: Watchlist universe validation rejects invalid & duplicate tickers, preserves BRK.B/BRK-B matching
//   P2-1: Watchlist docked in-flow at >=1280px (breakpoints strictly max-width: 1279px)
//   P2-2: Search returns company + sector additively in Worker/Express + 76px aligned badge width
//   P3:   Pane 1 header chip compact formatting & non-truncation at 1280px
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateWatchlistSymbol } from '../public/js/watchlist.js';
import { searchUniverse } from '../worker/lib/market.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const scanJs = fs.readFileSync(path.join(root, 'public/js/scan.js'), 'utf8');
const rpJs = fs.readFileSync(path.join(root, 'public/js/right-panel.js'), 'utf8');
const wlJs = fs.readFileSync(path.join(root, 'public/js/watchlist.js'), 'utf8');
const searchJs = fs.readFileSync(path.join(root, 'public/js/search.js'), 'utf8');
const chartJs = fs.readFileSync(path.join(root, 'public/js/chart.js'), 'utf8');
const serverJs = fs.readFileSync(path.join(root, 'server/server.mjs'), 'utf8');

function relLum([r, g, b]) {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function blend(fg, bg, a) {
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}
function contrast(a, b) {
  const l1 = relLum(a), l2 = relLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// P1-1: Light heatmap WCAG contrast >= 4.5:1 for all tile text & magnitudes
test('Light heatmap tile text meets WCAG >=4.5:1 contrast across flat, small, and extreme moves', () => {
  const pageBg = [243, 245, 248]; // #F3F5F8
  const symInk = [15, 23, 42];    // #0F172A
  const subInk = [30, 41, 59];    // #1E293B
  const upInk = [20, 83, 45];     // #14532D
  const dnInk = [127, 29, 29];    // #7F1D1D
  const flatBg = [226, 232, 240]; // #E2E8F0

  assert.ok(contrast(symInk, flatBg) >= 4.5, 'flat sym contrast');
  assert.ok(contrast(subInk, flatBg) >= 4.5, 'flat sub contrast');

  for (const mag of [0.05, 0.2, 0.5, 1.0]) {
    const alpha = +(0.16 + mag * 0.34).toFixed(2);
    const upBg = blend([34, 197, 94], pageBg, alpha);
    const dnBg = blend([239, 68, 68], pageBg, alpha * 0.78);
    assert.ok(contrast(symInk, upBg) >= 4.5, `up sym contrast mag=${mag}`);
    assert.ok(contrast(upInk, upBg) >= 4.5, `up chg contrast mag=${mag}`);
    assert.ok(contrast(subInk, upBg) >= 4.5, `up sub contrast mag=${mag}`);
    assert.ok(contrast(symInk, dnBg) >= 4.5, `dn sym contrast mag=${mag}`);
    assert.ok(contrast(dnInk, dnBg) >= 4.5, `dn chg contrast mag=${mag}`);
    assert.ok(contrast(subInk, dnBg) >= 4.5, `dn sub contrast mag=${mag}`);
  }

  assert.match(css, /:root\[data-theme="light"\] \.sc-hm-tile \.hm-sym \{ color: #0F172A; \}/);
  assert.match(css, /:root\[data-theme="light"\] \.sc-hm-tile \.hm-sub \{ color: #1E293B; \}/);
  assert.match(css, /:root\[data-theme="light"\] \.sc-hm-tile \.hm-chg\.up \{ color: #14532D; \}/);
  assert.match(css, /:root\[data-theme="light"\] \.sc-hm-tile \.hm-chg\.dn \{ color: #7F1D1D; \}/);
});

test('Heatmap hides table-only colbar controls with fixed min-height (no layout jump)', () => {
  assert.match(scanJs, /sc-colbar" data-vmode="\$\{this\.viewMode\}"/);
  assert.match(scanJs, /sc-col-tabs sc-table-only/);
  assert.match(scanJs, /id="sc-col-picker"/);
  assert.match(scanJs, /id="sc-density-btn"/);
  assert.match(css, /\.sc-colbar\[data-vmode="heatmap"\] \.sc-table-only/);
  assert.match(css, /\.sc-colbar\s*\{[^}]*min-height:\s*36px/);
});

// P1-2: Watchlist universe validation
test('validateWatchlistSymbol rejects invalid, malformed, duplicate, and unknown tickers', () => {
  const existing = [{ symbol: 'NVDA', color: null }, { symbol: 'BRK-B', color: null }];
  assert.equal(validateWatchlistSymbol('', existing).reason, 'empty');
  assert.equal(validateWatchlistSymbol('BAD!!', existing).reason, 'format');
  assert.equal(validateWatchlistSymbol('nvda', existing).reason, 'duplicate');
  assert.equal(validateWatchlistSymbol('BRK.B', existing).reason, 'duplicate');
  assert.equal(
    validateWatchlistSymbol('ZZZZINVALID99', existing, [{ symbol: 'ZZZZ', name: 'Other' }]).reason,
    'format'
  );
  assert.equal(
    validateWatchlistSymbol('ZZZINVALID99', existing, [{ symbol: 'ZZZZ', name: 'Other' }]).reason,
    'not-found'
  );
  assert.deepEqual(
    validateWatchlistSymbol('msft', existing, [{ symbol: 'MSFT', name: 'Microsoft Corporation' }]),
    { ok: true, symbol: 'MSFT' }
  );
  assert.equal(
    validateWatchlistSymbol('AAPL', Array.from({ length: 500 }, (_, i) => ({ symbol: `S${i}` }))).reason,
    'limit'
  );
  assert.match(wlJs, /if \(res\?\.ok\) \{\s*inp\.value = '';/);
});

// P2-1: Watchlist docked in-flow at >=1280px (strictly max-width: 1279px for narrow overlay)
test('watchlist overlay breakpoints use max-width: 1279px so 1280px stays docked in-flow', () => {
  assert.doesNotMatch(css, /@media\s*\(max-width:\s*1280px\)/);
  assert.match(css, /@media\s*\(max-width:\s*1279px\)/);
  assert.match(rpJs, /max-width:\s*1279px/);
  assert.match(wlJs, /max-width:\s*1279px/);
});

// P2-2: Ctrl+K sector enrichment + 76px fixed badge alignment + fast hydration
test('searchUniverse returns additive sector field and search UI displays company · sector with 76px badge', () => {
  const uni = [
    { s: 'MSFT', n: 'Microsoft Corporation', e: 'NASDAQ' },
    { s: 'AAPL', n: 'Apple Inc.', e: 'NASDAQ' },
  ];
  const feats = { MSFT: { name: 'Microsoft Corporation', sector: 'Technology' } };
  const res = searchUniverse(uni, 'msft', 5, null, feats, null);
  assert.equal(res[0].symbol, 'MSFT');
  assert.equal(res[0].name, 'Microsoft Corporation');
  assert.equal(res[0].sector, 'Technology');
  assert.match(serverJs, /sector:\s*f\.sector/);
  assert.match(searchJs, /r\.sector && r\.name/);
  assert.match(searchJs, /api\.symbolInfo\(upper\)/);
  assert.match(css, /#search-results \.s\s*\{[^}]*min-width:\s*76px/);
});

// P3: Pane 1 header chip compact non-truncating formatting
test('Pane 1 header chip uses compact non-truncating format with flex-shrink:0', () => {
  assert.match(chartJs, /shortSrc = srcLabel\.replace/);
  assert.match(chartJs, /\.cell-count\s*\{[^}]*flex-shrink:0/);
  assert.match(chartJs, /@media\(max-width:1360px\)\{\.cell-session-tag\{display:none\}/);
});

console.log(`\nAudit Round 4 tests: ${passed}/${passed} passed`);
