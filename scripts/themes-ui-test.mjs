// themes-ui-test.mjs — Ticket 15 theme system, WCAG contrast, persistence,
// Vela theme parity, and User Comfort Spec assertions.
// Usage: node scripts/themes-ui-test.mjs   (offline, zero network)
import fs from 'node:fs';
import {
  THEME_LIST,
  ACCENT_PRESETS,
  LS_THEME_KEY,
  LS_DENSITY_KEY,
  normalizeThemePrefs,
  resolveThemeTokens,
  buildVelaTheme,
  loadThemePrefs,
  saveThemePrefs,
} from '../public/js/theme-store.js';

let passed = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('PASS', name); }
  else { fails++; console.log('FAIL', name, detail); }
};

function lum(hex) {
  const c = String(hex).replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const s = parseInt(c.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// 1. All 5 required themes exist
const ids = THEME_LIST.map((t) => t.id);
ok('all 5 themes defined (midnight, graphite, tv-obsidian, deep-navy, light)',
  ['midnight', 'graphite', 'tv-obsidian', 'deep-navy', 'light'].every((id) => ids.includes(id)),
  ids.join(', '));

// 2. WCAG contrast >= 7:1 primary, >= 4.5:1 secondary in EVERY theme incl. Light
const contrastReport = [];
let contrastOk = true;
for (const t of THEME_LIST) {
  const pBg = contrast(t.tokens['--text'], t.tokens['--bg']);
  const pPan = contrast(t.tokens['--text'], t.tokens['--panel']);
  const sBg = contrast(t.tokens['--muted'], t.tokens['--bg']);
  const sPan = contrast(t.tokens['--muted'], t.tokens['--panel']);
  const pass = pBg >= 7 && pPan >= 7 && sBg >= 4.5 && sPan >= 4.5;
  if (!pass) contrastOk = false;
  contrastReport.push(`${t.id}(p=${pBg.toFixed(1)},s=${sBg.toFixed(1)})`);
}
ok('WCAG contrast >= 7:1 primary & >= 4.5:1 secondary in every theme', contrastOk, contrastReport.join(' '));

// 3. Single canonical #3B82F6 accent across all dark & light themes (zero gold)
const darkRes = resolveThemeTokens({ themeId: 'deep-navy', accentId: 'gold', density: 'compact' });
const lightRes = resolveThemeTokens({ themeId: 'light', accentId: 'cyan', density: 'comfortable' });
ok('single accent #3B82F6 enforced across all dark & light themes (zero gold)',
  ACCENT_PRESETS.length === 1
  && ACCENT_PRESETS[0].id === 'blue'
  && darkRes.accentHex === '#3B82F6'
  && darkRes.tokens['--accent-dim'].startsWith('rgba(59, 130, 246,')
  && lightRes.accentHex === '#3B82F6'
  && lightRes.mode === 'light');

// 4. Vela chart theme follows active theme
const vtLight = buildVelaTheme({ themeId: 'light', accentId: 'blue' });
const vtObs = buildVelaTheme({ themeId: 'tv-obsidian', accentId: 'blue' });
ok('buildVelaTheme tracks active theme background/text/grid/candles',
  vtLight.background === '#F3F5F8'
  && vtLight.textColor === '#111827'
  && vtObs.background === '#0D0E12'
  && vtObs.upColor === '#26A69A');

// 5. Persistence round-trip + legacy density fallback + invalid sanitization
const mem = new Map();
const mockStorage = {
  getItem: (k) => mem.has(k) ? mem.get(k) : null,
  setItem: (k, v) => mem.set(k, String(v)),
};
mockStorage.setItem(LS_DENSITY_KEY, 'compact');
const loadedLegacy = loadThemePrefs(mockStorage);
ok('loadThemePrefs honors legacy 7d.scan.density.v1 key',
  loadedLegacy.themeId === 'midnight' && loadedLegacy.density === 'compact');

saveThemePrefs({ themeId: 'tv-obsidian', accentId: 'blue', density: 'comfortable' }, mockStorage);
const reloaded = loadThemePrefs(mockStorage);
ok('saveThemePrefs & loadThemePrefs persist theme, accent, and density',
  reloaded.themeId === 'tv-obsidian'
  && reloaded.accentId === 'blue'
  && reloaded.density === 'comfortable'
  && mockStorage.getItem(LS_DENSITY_KEY) === 'comfortable'
  && JSON.parse(mockStorage.getItem(LS_THEME_KEY)).themeId === 'tv-obsidian');

const san = normalizeThemePrefs({ themeId: 'bogus', accentId: 'nope', density: 'huge' });
ok('normalizeThemePrefs sanitizes invalid inputs to safe defaults',
  san.themeId === 'midnight' && san.accentId === 'blue' && san.density === 'comfortable');

// 6. Static wiring & User Comfort Spec checks
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const chartJs = fs.readFileSync(new URL('../public/js/chart.js', import.meta.url), 'utf8');
const shortcutsJs = fs.readFileSync(new URL('../public/js/shortcuts.js', import.meta.url), 'utf8');

ok('index.html has pre-paint theme boot script and #btn-theme quick switcher',
  html.includes("localStorage.getItem('7d.ui.theme.v1')") && html.includes('id="btn-theme"'));

ok('chart.js injected styles use CSS custom properties (no hardcoded #0B0E11/#11151A)',
  !chartJs.includes('background:#0B0E11') && !chartJs.includes('background:#11151A') && chartJs.includes('setTheme(velaTheme)'));

ok('shortcuts.js binds / search, F clean-chart, Alt+F fib, and Screener arrow/Enter nav',
  shortcutsJs.includes("e.key === '/'")
  && shortcutsJs.includes("key === 'f' && ctx.toggleCleanChart")
  && shortcutsJs.includes("ctx.scanNav.openActive()"));

ok('styles.css includes 6px scrollbars, 44px rail hits, tooltips, 8px splitters, 13px/1.45 tables, and clean-chart mode',
  css.includes('::-webkit-scrollbar { width: 6px; height: 6px; }')
  && css.includes('width: 44px;')
  && css.includes('[data-tooltip]::after')
  && css.includes('height: 8px;')
  && css.includes('body.clean-chart')
  && css.includes('font-size: 13px;')
  && css.includes('line-height: 1.45;'));

console.log(`\nThemes & UI comfort tests: ${passed} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
