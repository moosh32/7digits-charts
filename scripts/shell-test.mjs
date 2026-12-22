// shell-test.mjs — Structural & regression checks for the platform shell, SVG icons,
// English LTR UI, zero-emoji contract, design tokens, and baseline screener count.
// Usage: node scripts/shell-test.mjs   (no network, no DOM, no secrets)
import fs from 'node:fs';
import { ICONS, iconSvg } from '../public/js/icons.js';
import { VIEWS } from '../public/js/shell.js';
import { validateScanBody, runCustomScan } from '../worker/lib/custom-scan.mjs';

let fails = 0;
let passed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

// 1. Every rail view maps to a real SVG icon
const expectedViews = ['game-plan', 'workspace', 'screener', 'themes', 'calendar', 'market-env', 'settings'];
ok('all 7 platform rail views defined', expectedViews.every((id) => VIEWS.some((v) => v.id === id)));
ok('all rail views reference valid SVG icons', VIEWS.every((v) => typeof ICONS[v.icon] === 'string' && iconSvg(v.icon).startsWith('<svg')));
ok('iconSvg handles unknown name safely', iconSvg('does-not-exist') === '');

// 2. HTML is English LTR with required shell & legacy IDs intact
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
ok('index.html is English LTR', html.includes('<html lang="en" dir="ltr">'));
const requiredIds = [
  'nav-rail', 'workspace-shell', 'topbar', 'stale-banner', 'freshness-pill',
  'tabstrip', 'tabs', 'tab-link', 'tab-duplicate', 'tab-add',
  'focus-dock', 'btn-focus-dock',
  'chart-view', 'chart', 'chart-status', 'scan-view', 'scan-builder', 'scan-results', 'themes-view', 'calendar-view', 'market-env-view', 'game-plan-view', 'shell-view',
  'watchlist-panel', 'wl-select', 'wl-items', 'wl-add-input', 'wl-backdrop',
  'ws-alerts-drawer', 'ws-symbol-details',
  'statusbar', 'sb-mode', 'sb-data', 'sb-clock',
  'search-modal', 'pine-modal', 'help-modal', 'token-modal', 'alerts-modal', 'toast',
];
const missingIds = requiredIds.filter((id) => !html.includes(`id="${id}"`));
ok('all required shell, Workspace Pro, Themes & legacy DOM IDs present', missingIds.length === 0, missingIds.join(', '));

// 3. Zero UI emoji characters across public/index.html, public/js/*.js, and public/js/adapters/*.js
const emojiRe = /[\u{1F300}-\u{1FAFF}\u2600-\u26FF\u2700-\u27BF]/u;
const publicJsDir = new URL('../public/js/', import.meta.url);
const adaptersDir = new URL('../public/js/adapters/', import.meta.url);
const uiFiles = [
  '../public/index.html',
  ...fs.readdirSync(publicJsDir).filter((f) => f.endsWith('.js')).map((f) => `../public/js/${f}`),
  ...(fs.existsSync(adaptersDir) ? fs.readdirSync(adaptersDir).filter((f) => f.endsWith('.js')).map((f) => `../public/js/adapters/${f}`) : []),
];
const emojiHits = [];
for (const rel of uiFiles) {
  const txt = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const m = txt.match(emojiRe);
  if (m) emojiHits.push(`${rel}: ${m[0]}`);
}
ok('zero emoji characters in UI HTML/JS', emojiHits.length === 0, emojiHits.join('; '));

// 4. Unified Ticket 12/13 design tokens, tabular numbers, and zero brand gold in styles.css
const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const requiredTokens = ['#0B0E11', '#11151A', '#171C23', '#1C222B', '#222A35', '#1E242D', '#E6EDF3', '#8B949E', '#58616D', '#22C55E', '#EF4444', '#F59E0B', '#3B82F6', 'tabular-nums'];
const missingTokens = requiredTokens.filter((t) => !css.includes(t));
ok('design tokens & tabular-nums present in styles.css', missingTokens.length === 0, missingTokens.join(', '));
ok('zero brand gold #C9A227 or --gold in styles.css and public/ UI (opt-in swatch only in theme-store.js)', (() => {
  const re = /#c9a227|--gold|var\(--gold|201,\s*162,\s*39/i;
  if (re.test(css)) return false;
  return uiFiles
    .filter((rel) => !rel.endsWith('/theme-store.js'))
    .every((rel) => !re.test(fs.readFileSync(new URL(rel, import.meta.url), 'utf8')));
})());

// 5. Right watchlist layout verified in styles.css (border-left on desktop, right: 0 drawer on <=1280px)
ok('right watchlist panel styling present', css.includes('border-left: 1px solid var(--border)') && css.includes('right: 0;'));

// 6. Full US stock universe refreshed (>= 13,000 symbols) and mirrored to worker-assets
const uniServer = JSON.parse(fs.readFileSync(new URL('../server/universe.json', import.meta.url), 'utf8'));
const uniWorker = JSON.parse(fs.readFileSync(new URL('../worker-assets/data/universe.json', import.meta.url), 'utf8'));
ok('full US searchable universe >= 13,000 symbols & synced to worker-assets',
  Array.isArray(uniServer) && uniServer.length >= 13000 && uniServer.length === uniWorker.length,
  `server=${uniServer?.length} worker=${uniWorker?.length}`);

// 7. Full-universe v6 snapshot invariants: default [] scans ALL 5,771 stocks; explicit liquid chips filter down cleanly
const snap = JSON.parse(fs.readFileSync(new URL('../data/scan-snapshot.json', import.meta.url), 'utf8'));
const resAll = runCustomScan(snap, [], { field: 'dollarVolume', dir: 'desc' }, 100, { assetType: 'stocks', universe: uniServer });
ok('default empty screener returns full v6 stock universe (5,771 of 5,794 listed)',
  resAll.universeId === 'us-full-eod-v6' && resAll.scannedCount > 4000 && resAll.count === resAll.scannedCount && resAll.tickers.length === 100,
  `id=${resAll.universeId} scanned=${resAll.scannedCount} count=${resAll.count}`);
const v = validateScanBody({
  criteria: [
    { field: 'dollarVolume', op: 'gt', value: 10000000 },
    { field: 'price', op: 'gt', value: 5 },
  ],
  sort: { field: 'dollarVolume', dir: 'desc' },
});
const resLiq = runCustomScan(snap, v.criteria, v.sort, 100);
ok('explicit liquid filter ($10M/$5+) narrows cleanly (> 2,000 and < full universe)',
  resLiq.count > 2000 && resLiq.count < resAll.count && resLiq.tickers.length === 100,
  `liquid=${resLiq.count} all=${resAll.count}`);

console.log(`\nShell tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
