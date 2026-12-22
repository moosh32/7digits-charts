// audit-round2-test.mjs — Ticket 16 Gemini re-audit round 2 regression checks.
// Usage: node scripts/audit-round2-test.mjs   (offline, zero network)
import fs from 'node:fs';
import { highlightPine } from '../public/js/pine.js';
import { THEME_LIST } from '../public/js/theme-store.js';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const rpJs = fs.readFileSync(new URL('../public/js/right-panel.js', import.meta.url), 'utf8');
const mainJs = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const alertsJs = fs.readFileSync(new URL('../public/js/alerts.js', import.meta.url), 'utf8');
const chartJs = fs.readFileSync(new URL('../public/js/chart.js', import.meta.url), 'utf8');
const scanJs = fs.readFileSync(new URL('../public/js/scan.js', import.meta.url), 'utf8');
const wlJs = fs.readFileSync(new URL('../public/js/watchlist.js', import.meta.url), 'utf8');
const shellJs = fs.readFileSync(new URL('../public/js/shell.js', import.meta.url), 'utf8');
const meJs = fs.readFileSync(new URL('../public/js/market-env.js', import.meta.url), 'utf8');
const mhJs = fs.readFileSync(new URL('../public/js/market-health.js', import.meta.url), 'utf8');

// P0: clean-chart #btn-wl exit + backdrop guard
ok('P0: right-panel exits clean-chart and guards #wl-backdrop strictly to visible narrow drawer',
  rpJs.includes('_exitCleanChart()')
  && rpJs.includes('backdrop.hidden = !(isNarrow && panelVisible)')
  && mainJs.includes('rightPanel?.applyState()')
  && css.includes('body.clean-chart #wl-backdrop { display: none !important; }'));

// P1: Pine editor CTA hierarchy + line numbers + zero-dep syntax highlight
const hlSample = highlightPine('// comment <x>\nplot(ta.sma(close, 20), "SMA")');
ok('P1: highlightPine escapes HTML and highlights comments/keywords/functions/strings/numbers',
  hlSample.includes('&lt;x&gt;')
  && hlSample.includes('class="pt-com"')
  && hlSample.includes('class="pt-kw">plot</span>')
  && hlSample.includes('class="pt-fn">ta</span>')
  && hlSample.includes('class="pt-str">"SMA"</span>')
  && hlSample.includes('class="pt-num">20</span>'), hlSample);

ok('P1: Pine modal has single primary CTA (Add to Chart), secondary Run as Scan, gutter & highlight layers',
  html.includes('id="pine-gutter"')
  && html.includes('id="pine-hl"')
  && html.includes('id="pine-run" class="btn-primary"')
  && html.includes('id="pine-scan-run" class="btn-ghost pine-scan-btn"'));

// P1: Alerts informative Local Mode modal
ok('P1: Alerts opens informative Local Mode modal with Configure Sync Token CTA',
  html.includes('id="al-local-state"')
  && html.includes('id="al-configure-sync"')
  && html.includes('id="al-server-body"')
  && alertsJs.includes('onOpenTokenModal')
  && !alertsJs.includes("toast('EOD alerts require server sync"));

// P1: Sync token modal
ok('P1: Token modal hides Disconnect by default, adds Show/Hide toggle, and How-to-get-a-token note',
  html.includes('id="token-toggle-vis"')
  && html.includes('id="token-clear" class="btn-ghost" hidden')
  && html.includes('How to get a token:')
  && mainJs.includes('syncClearBtn'));

// P1: Swing HUD bottom-right translucent blur scrim + --hud-scrim in all 5 themes
ok('P1: Swing HUD bottom-right has translucent blur scrim across all 5 themes',
  chartJs.includes('var(--hud-scrim')
  && chartJs.includes('backdrop-filter:blur(6px)')
  && THEME_LIST.every((t) => Boolean(t.tokens['--hud-scrim'])));

// P2: a11y, Settings typos, dead path, shortcuts, SEO, favicon, active-view h1
ok('P2: #sc-text-filter has aria-label, decorative SVGs aria-hidden, row buttons type=button',
  scanJs.includes('id="sc-text-filter"') && scanJs.includes('aria-label="Search symbol or company name"')
  && meJs.includes('preserveAspectRatio="none" aria-hidden="true"')
  && mhJs.includes('role="img" aria-label="Nasdaq cumulative A/D sparkline"')
  && wlJs.includes('<button type="button" class="note-btn"')
  && alertsJs.includes('<button type="button" class="icon-btn" data-act="toggle"'));

ok('P2: Settings removes dead docs/api-contract.md path and double-parenthesis typo',
  !shellJs.includes('docs/api-contract.md')
  && !shellJs.includes('(${escapeHtml(exclLabel)})')
  && shellJs.includes('— ${escapeHtml(exclLabel)}'));

ok('P2: Shortcuts modal documents Cmd/Ctrl+K and full Alt+1..7 mapping',
  html.includes('<kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>K</kbd>')
  && html.includes('1 Game Plan · 2 Workspace · 3 Screener · 4 Themes · 5 Calendar · 6 Market Env · 7 Settings'));

ok('P2: SEO head includes canonical, og:image, twitter tags, and real favicon.svg asset',
  html.includes('<link rel="canonical"')
  && html.includes('property="og:image"')
  && html.includes('name="twitter:card"')
  && fs.existsSync(new URL('../public/favicon.svg', import.meta.url)));

ok('P2: Active-view h1 element present and synced by shell.js',
  html.includes('id="active-view-h1"') && shellJs.includes("document.getElementById('active-view-h1')"));

console.log(`\nAudit round 2 tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
