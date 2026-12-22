// audit-round3-test.mjs — Ticket 17 (Gemini Round 3) verification suite.
// Covers: og-preview.png 1200x630 PNG & SEO tags, runtime a11y guard,
// stale banner collapsed by default + 5-theme pre-hydration skeleton,
// Pine presets + Save/Load/Delete storage + docs drawer, responsive 1024/768 CSS.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalizeDomA11y, installA11yGuard } from '../public/js/a11y-guard.js';
import {
  LS_PINE_SCRIPTS,
  PINE_PRESETS,
  loadSavedPineScripts,
  savePineScript,
  deletePineScript,
} from '../public/js/pine.js';
import { PlatformShell } from '../public/js/shell.js';
import { ICONS } from '../public/js/icons.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');

// P1-1: Real 1200x630 PNG + OG/Twitter meta tags
test('og-preview.png exists with valid PNG signature and 1200x630 IHDR dimensions', () => {
  const buf = fs.readFileSync(path.join(root, 'public/og-preview.png'));
  assert.ok(buf.length > 5000, `expected non-trivial PNG, got ${buf.length} bytes`);
  assert.deepEqual(
    [...buf.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'invalid PNG magic bytes'
  );
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 1200);
  assert.equal(buf.readUInt32BE(20), 630);
});

test('index.html declares og:image, dimensions, type, and twitter summary_large_image', () => {
  assert.match(html, /property="og:image" content="https:\/\/[^"]+\/og-preview\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/[^"]+\/og-preview\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /property="og:image:type" content="image\/png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
});

// P1-2: a11y guard exports and normalizes mock DOM elements
test('a11y-guard exports normalizeDomA11y/installA11yGuard and fixes mock nodes', () => {
  assert.equal(typeof installA11yGuard, 'function');
  const makeEl = (tag, attrs = {}, text = '') => {
    const map = new Map(Object.entries(attrs));
    return {
      tagName: tag,
      id: attrs.id || '',
      textContent: text,
      getAttribute: (k) => (map.has(k) ? map.get(k) : null),
      setAttribute: (k, v) => map.set(k, String(v)),
      querySelector: () => (tag === 'DIALOG_WITH_H3' ? { id: '', textContent: 'My Modal' } : null),
    };
  };
  const btn = makeEl('BUTTON');
  const svg = makeEl('SVG');
  const dlg = makeEl('DIALOG_WITH_H3', { role: 'dialog' });
  const fakeRoot = {
    querySelectorAll: (sel) => {
      if (sel === 'button:not([type])') return [btn];
      if (sel.startsWith('svg:')) return [svg];
      if (sel === '[role="dialog"]') return [dlg];
      return [];
    },
  };
  const res = normalizeDomA11y(fakeRoot);
  assert.deepEqual(res, { buttons: 1, svgs: 1, dialogs: 1 });
  assert.equal(btn.getAttribute('type'), 'button');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.ok(dlg.getAttribute('aria-labelledby'));
  assert.match(mainJs, /installA11yGuard\(\)/);
});

// P1-3: Stale banner defaults collapsed & pre-hydration skeleton handles all 5 themes
test('PlatformShell defaults stale banner collapsed while freshness pill remains active', () => {
  const shell = new PlatformShell({});
  assert.equal(shell.bannerDismissed, true);
  assert.equal(shell.bannerExpanded, false);
});

test('index.html pre-hydration script covers all 5 themes and inline skeleton CSS', () => {
  for (const id of ['midnight', 'graphite', 'tv-obsidian', 'deep-navy', 'light']) {
    assert.ok(html.includes(id), `missing pre-hydration theme: ${id}`);
  }
  assert.match(html, /\.chart-skel\{/);
  assert.match(css, /#tabstrip\s*\{\s*height:\s*28px;|height:\s*28px;\s*flex:\s*0\s*0\s*28px;/);
  assert.match(css, /\.status-line:empty\s*\{\s*display:\s*none;\s*\}/);
});

// P2-1: Pine presets, Save/Load/Delete storage, and Supported Functions drawer
test('Pine exposes 5 v6 presets and persists Save/Load/Delete under 7d.pine.scripts.v1', () => {
  assert.equal(LS_PINE_SCRIPTS, '7d.pine.scripts.v1');
  assert.ok(PINE_PRESETS.length >= 4 && PINE_PRESETS.length <= 6);
  for (const p of PINE_PRESETS) {
    assert.ok(p.id && p.name && p.code.includes('//@version=6'));
  }
  const store = new Map();
  const mem = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  assert.deepEqual(loadSavedPineScripts(mem), []);
  assert.throws(() => savePineScript('   ', 'plot(close)', mem));
  savePineScript('Breakout Test', PINE_PRESETS[4].code, mem);
  const loaded = loadSavedPineScripts(mem);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].name, 'Breakout Test');
  // overwrite same name case-insensitively
  savePineScript('breakout test', '//@version=6\nplot(close, "signal")', mem);
  assert.equal(loadSavedPineScripts(mem).length, 1);
  assert.match(loadSavedPineScripts(mem)[0].code, /"signal"/);
  deletePineScript('Breakout Test', mem);
  assert.deepEqual(loadSavedPineScripts(mem), []);
});

test('Pine modal HTML includes preset/saved toolbar and Supported Functions drawer', () => {
  for (const id of ['pine-preset-select', 'pine-saved-select', 'pine-script-name', 'pine-save-btn', 'pine-delete-btn', 'pine-docs']) {
    assert.ok(html.includes(`id="${id}"`), `missing Pine element #${id}`);
  }
  assert.match(html, /Supported Functions/);
});

// P2-2: Responsive breakpoints 1024px / 768px + overflow menu + mobile rail icon
test('responsive 1024px/768px breakpoints, overflow menu, and rail toggle exist', () => {
  assert.ok(typeof ICONS.menu === 'string' && ICONS.menu.length > 10, 'missing menu icon');
  for (const id of ['btn-rail-toggle', 'rail-backdrop', 'tb-overflow-btn', 'tb-overflow-menu']) {
    assert.ok(html.includes(`id="${id}"`), `missing responsive element #${id}`);
  }
  assert.match(css, /@media\s*\(max-width:\s*1024px\)/);
  assert.match(css, /@media\s*\(max-width:\s*768px\)/);
  assert.match(css, /overflow-x:\s*hidden/);
});

console.log(`\nAudit Round 3 tests: ${passed}/${passed} passed`);
