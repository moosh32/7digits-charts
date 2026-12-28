// test-all.mjs — Single unified test runner for `npm test` (offline, zero network).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUITES = [
  { name: 'metrics', file: 'metrics-test.mjs' },
  { name: 'swing-hud', file: 'swing-hud-test.mjs' },
  { name: 'watchlist-cat', file: 'watchlist-cat-test.mjs' },
  { name: 'rs-rating', file: 'rs-rating-test.mjs' },
  { name: 'screener-pro', file: 'screener-pro-test.mjs' },
  { name: 'themes', file: 'themes-test.mjs' },
  { name: 'calendar', file: 'calendar-test.mjs' },
  { name: 'session-guard', file: 'session-guard-test.mjs' },
  { name: 'market-env', file: 'market-env-test.mjs' },
  { name: 'breadth', file: 'breadth-test.mjs' },
  { name: 'plans', file: 'plans-test.mjs' },
  { name: 'adapters', file: 'adapters-test.mjs' },
  { name: 'shell', file: 'shell-test.mjs' },
  { name: '52wk', file: '52wk-test.mjs' },
  { name: 'alerts', file: 'alerts-test.mjs' },
  { name: 'ticket7', file: 'ticket7-test.mjs' },
  { name: 'logos', file: 'logos-test.mjs' },
  { name: 'cot-macro', file: 'cot-macro-test.mjs' },
  { name: 'rotation-etf', file: 'rotation-etf-test.mjs' },
  { name: 'heating', file: 'heating-test.mjs' },
  { name: 'right-panel', file: 'right-panel-test.mjs' },
  { name: 'data-integrity', file: 'data-integrity-test.mjs' },
  { name: 'themes-ui', file: 'themes-ui-test.mjs' },
  { name: 'audit-round2', file: 'audit-round2-test.mjs' },
  { name: 'audit-round3', file: 'audit-round3-test.mjs' },
  { name: 'audit-round4', file: 'audit-round4-test.mjs' },
  { name: 'ticket20', file: 'ticket20-test.mjs' },
  { name: 'indicators', file: 'indicators-test.mjs' },
  { name: 'list-sort', file: 'list-sort-test.mjs' },
  { name: 'chart-settings', file: 'chart-settings-test.mjs' },
  { name: 'chart-tools', file: 'chart-tools-test.mjs' },
  { name: 'tastytrade', file: 'tastytrade-test.mjs' },
  { name: 'dxlink', file: 'dxlink-test.mjs' },
  { name: 'live-candle', file: 'live-candle-test.mjs' },
  { name: 'live-surface', file: 'live-surface-test.mjs' },
  { name: 'chart-zoom-hud', file: 'chart-zoom-hud-test.mjs' },
];

let passed = 0;
let failed = 0;

for (const suite of SUITES) {
  console.log(`\n=== Suite: ${suite.name} (${suite.file}) ===`);
  const res = spawnSync(process.execPath, [path.join(__dirname, suite.file)], {
    stdio: 'inherit',
  });
  if (res.status === 0) passed++;
  else failed++;
}

console.log(`\n========================================`);
console.log(`Test suites: ${passed}/${SUITES.length} passed${failed ? `, ${failed} failed` : ''}`);
console.log(`========================================`);
process.exit(failed ? 1 : 0);
