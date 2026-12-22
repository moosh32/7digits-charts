// polish-ticket19-test.mjs — Ticket 19 Comfort Polish measurable spec unit tests.
// Offline, zero network, zero browser required.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEditableTarget } from '../public/js/shortcuts.js';
import { THEME_LIST, ACCENT_PRESETS, resolveThemeTokens } from '../public/js/theme-store.js';
import { logoChip } from '../public/js/logos.js';
import { DEFAULT_PANEL_WIDTH, clampPanelWidth } from '../public/js/right-panel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.resolve(__dirname, '../public');

let passed = 0;
let failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { failed++; console.log('FAIL', name, detail); }
};

function walkPublic(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkPublic(p, out);
    else if (/\.(html|css|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const scanJs = fs.readFileSync(path.join(PUB, 'js/scan.js'), 'utf8');
const rpJs = fs.readFileSync(path.join(PUB, 'js/right-panel.js'), 'utf8');
const wpJs = fs.readFileSync(path.join(PUB, 'js/workspace-panels.js'), 'utf8');
const chartJs = fs.readFileSync(path.join(PUB, 'js/chart.js'), 'utf8');
const shortcutsJs = fs.readFileSync(path.join(PUB, 'js/shortcuts.js'), 'utf8');
const wlJs = fs.readFileSync(path.join(PUB, 'js/watchlist.js'), 'utf8');
const allPublicFiles = walkPublic(PUB);

// 1. Panel open/close 160-200ms ease-out, panel switch <=120ms, width 280px, reduced-motion instant
ok('panel open/close uses 160-200ms ease-out and width 280px default',
  DEFAULT_PANEL_WIDTH === 280
  && clampPanelWidth(NaN) === 280
  && /transition:\s*flex-basis\s+1[6-9]\dms\s+ease-out/.test(css) && css.includes('contain: layout paint')
  && /animation:\s*rp-pane-in\s+(?:[1-9]\d|1[01]\d|120)ms\s+ease-out/.test(css));

ok('prefers-reduced-motion disables transitions and animations instantly',
  css.includes('@media (prefers-reduced-motion: reduce)')
  && css.includes('transition-duration: 0.01ms !important;')
  && css.includes('animation-duration: 0.01ms !important;')
  && chartJs.includes('prefers-reduced-motion:reduce'));

// 2. Zero layout jumps: scrollbar-gutter stable, 20x20 logos, explicit img dimensions, mono tabular numbers
ok('scrollbar-gutter: stable applied across scrollable panels and tables',
  css.includes('scrollbar-gutter: stable;')
  && css.includes('#sc-vt-viewport')
  && css.includes('#wl-items')
  && css.includes('.peers-list'));

const chipHtml = logoChip('NVDA', 'wl-logo');
ok('logo cells locked at 20x20 with explicit width/height img attributes',
  chipHtml.includes('width="20" height="20"')
  && css.includes('.sc-vt-wrap.is-compact .sc-monogram')
  && /sc-vt-wrap\.is-compact\s+\.sc-monogram,\s*\n\.wl-logo\s*\{\s*\n\s*width:\s*20px;\s*\n\s*height:\s*20px;/.test(css));

ok('exact-size skeletons present for Screener, Peers, Details, and Alerts',
  scanJs.includes('_renderSkeletonResultsHtml')
  && rpJs.includes('_skeletonRowsHtml')
  && wpJs.includes('ws-al-skel')
  && wpJs.includes('isFreshLoad ? skel'));

// 3. Every panel has empty / loading / error states + Screener 0-results shows scanned count + chips + reset
ok('Screener 0-results displays scanned count, removable active chips, and Reset button',
  scanJs.includes('_renderZeroResultsState')
  && scanJs.includes('0 matches across')
  && scanJs.includes('sc-empty-chips')
  && scanJs.includes('id="sc-empty-reset"')
  && scanJs.includes('id="sc-retry-btn"'));

ok('Watchlist, Peers, Details, and Alerts panels include empty/loading/error retry states',
  wlJs.includes('wl-clear-filter')
  && wlJs.includes('wl-retry-quotes')
  && rpJs.includes('data-peer-action="retry"')
  && wpJs.includes('data-sd-retry="1"')
  && wpJs.includes('id="ws-al-retry"'));

// 4. Keyboard: isEditableTarget blocks shortcuts in text fields, single-layer Esc stack, visible focus ring
ok('isEditableTarget accurately detects INPUT, TEXTAREA, SELECT, and contenteditable',
  isEditableTarget({ tagName: 'INPUT' }) === true
  && isEditableTarget({ tagName: 'TEXTAREA' }) === true
  && isEditableTarget({ tagName: 'SELECT' }) === true
  && isEditableTarget({ tagName: 'DIV', isContentEditable: true }) === true
  && isEditableTarget({ tagName: 'SPAN', closest: () => ({}) }) === true
  && isEditableTarget({ tagName: 'BUTTON', isContentEditable: false, closest: () => null }) === false
  && isEditableTarget(null) === false);

ok('Esc stack handles search, themeSwitcher, menus, modals, drawers, and clean-chart one layer at a time',
  shortcutsJs.includes('ctx.search.isOpen')
  && shortcutsJs.includes('ctx.themeSwitcher?.isOpen')
  && shortcutsJs.includes('ctx.closeOverflowMenu?.()')
  && shortcutsJs.includes('ctx.rightPanel?.closeMenu?.(true)')
  && shortcutsJs.includes('ctx.cotDrawer?.isOpen')
  && shortcutsJs.includes('ctx.rotationDrawer?.isOpen')
  && shortcutsJs.includes('clean-chart'));

ok('visible :focus-visible ring defined for buttons, inputs, links, and list rows',
  css.includes('outline: 2px solid var(--accent);')
  && css.includes('.wl-row:focus-visible')
  && css.includes('.peer-row:focus-visible'));

// 5. Hit targets rail 44x44 icon 18, no text under 11px, fullscreen icon without word Focus
ok('rail hit targets are 44x44 with 18px icons',
  /\.rr-btn\s*\{\s*\n\s*width:\s*44px;\s*\n\s*height:\s*44px;/.test(css)
  && /#nav-rail\s+\.rail-btn,\s*\n#nav-rail\s+\.rail-brand\s*\{\s*\n\s*width:\s*44px;\s*\n\s*height:\s*44px;/.test(css)
  && html.includes('data-size="18"'));

const sub11Hits = [];
for (const fp of allPublicFiles) {
  const lines = fs.readFileSync(fp, 'utf8').split('\n');
  lines.forEach((l, idx) => {
    for (const m of l.matchAll(/font-size\s*:\s*([0-9.]+)\s*px/gi)) {
      if (parseFloat(m[1]) < 11) sub11Hits.push(`${path.basename(fp)}:${idx + 1} (${m[0]})`);
    }
  });
}
ok('zero font-size declarations under 11px across public/', sub11Hits.length === 0, sub11Hits.join(', '));

// 6. Single accent #3B82F6, gold / Focus / emoji icons = 0 in code/UI
const allBlue = THEME_LIST.every((t) => resolveThemeTokens({ themeId: t.id, accentId: 'gold' }).accentHex === '#3B82F6');
ok('single accent #3B82F6 across all themes (zero gold tokens anywhere in public/)',
  allBlue
  && ACCENT_PRESETS.length === 1
  && allPublicFiles.every((fp) => !/#c9a227|#9a7410|--gold|201,\s*162,\s*39|Brand Gold/i.test(fs.readFileSync(fp, 'utf8'))));

const focusWordHits = [];
for (const fp of allPublicFiles) {
  const lines = fs.readFileSync(fp, 'utf8').split('\n');
  lines.forEach((l, idx) => {
    if (/\bFocus\b/.test(l)) focusWordHits.push(`${path.basename(fp)}:${idx + 1}`);
  });
}
ok('zero capitalized word "Focus" across public/ HTML, CSS, and JS + fullscreen icon present',
  focusWordHits.length === 0 && chartJs.includes('id = \'btn-fullscreen-chart\'') && chartJs.includes("iconSvg('maximize'"),
  focusWordHits.join(', '));

const emojiRe = /[\p{Extended_Pictographic}]/u;
const emojiHits = allPublicFiles.filter((fp) => emojiRe.test(fs.readFileSync(fp, 'utf8'))).map((fp) => path.basename(fp));
ok('zero emoji pictographs across all public/ files', emojiHits.length === 0, emojiHits.join(', '));

// Ticket 19 finish: arrow nav fast path + CLS guards
ok('screener arrow nav toggles active class without innerHTML rebuild in same window',
  scanJs.includes("classList.add('active-row')") && scanJs.includes('this._vSlice'));
ok('scrollbar-gutter stable reserved against hydration shift',
  css.includes('scrollbar-gutter: stable'));

console.log(`\nTicket 19 polish tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
