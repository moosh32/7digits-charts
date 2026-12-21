// prepare-worker-assets.mjs — Mirror all platform data assets into worker-assets/data/
// (and dist/data/ when dist/ exists), verifying Cloudflare's 25 MiB single-asset limit.
// Fails loudly (exit 1) if any required asset is missing, invalid JSON, or > 25 MiB.
// Usage: node scripts/prepare-worker-assets.mjs [--copy-dist]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DST_DIR = path.join(ROOT, 'worker-assets', 'data');
const DIST_DATA_DIR = path.join(ROOT, 'dist', 'data');
const COPY_DIST = process.argv.includes('--copy-dist');

const CF_MAX_ASSET_BYTES = 25 * 1024 * 1024; // 26,214,400 bytes (Cloudflare Workers static asset limit)
const CF_WARN_ASSET_BYTES = 22 * 1024 * 1024; // Warn early at 22 MiB

const ASSET_MAP = [
  { name: 'scan-snapshot.json', src: path.join(DATA_DIR, 'scan-snapshot.json'), required: true },
  { name: 'universe.json', src: path.join(ROOT, 'server', 'universe.json'), required: true },
  { name: 'sector-metadata.json', src: path.join(DATA_DIR, 'sector-metadata.json'), required: true },
  { name: 'earnings.json', src: path.join(DATA_DIR, 'earnings.json'), required: true },
  { name: 'macro-calendar.json', src: path.join(DATA_DIR, 'macro-calendar.json'), required: true },
  { name: 'market-holidays.json', src: path.join(DATA_DIR, 'market-holidays.json'), required: true },
  { name: 'treasury-yields.json', src: path.join(DATA_DIR, 'treasury-yields.json'), required: true },
  { name: 'index-bars.json', src: path.join(DATA_DIR, 'index-bars.json'), required: true },
  { name: 'cot.json', src: path.join(DATA_DIR, 'cot.json'), required: false },
  { name: 'macro-series.json', src: path.join(DATA_DIR, 'macro-series.json'), required: false },
  { name: 'rotation-history.json', src: path.join(DATA_DIR, 'rotation-history.json'), required: false },
  { name: 'breadth-history.json', src: path.join(DATA_DIR, 'breadth-history.json'), required: false },
];

fs.mkdirSync(DST_DIR, { recursive: true });
if (COPY_DIST) fs.mkdirSync(DIST_DATA_DIR, { recursive: true });

let failed = false;
const report = [];

for (const item of ASSET_MAP) {
  if (!fs.existsSync(item.src)) {
    if (item.required) {
      console.error(`ERROR missing required asset: ${item.name} (${item.src})`);
      failed = true;
    } else {
      console.log(`SKIP optional asset not yet present: ${item.name}`);
    }
    continue;
  }
  const raw = fs.readFileSync(item.src, 'utf8');
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) {
    console.error(`ERROR invalid JSON in ${item.name}: ${e.message}`);
    failed = true;
    continue;
  }
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (bytes === 0 || (parsed && typeof parsed === 'object' && Object.keys(parsed).length === 0)) {
    console.error(`ERROR empty JSON payload in ${item.name}`);
    failed = true;
    continue;
  }
  if (bytes > CF_MAX_ASSET_BYTES) {
    console.error(`ERROR ${item.name} exceeds Cloudflare 25 MiB limit (${(bytes / 1048576).toFixed(2)} MiB)`);
    failed = true;
    continue;
  }
  const headroomMB = ((CF_MAX_ASSET_BYTES - bytes) / 1048576).toFixed(2);
  const warn = bytes >= CF_WARN_ASSET_BYTES ? ' [WARN >22 MiB]' : '';
  const dst = path.join(DST_DIR, item.name);
  fs.writeFileSync(dst, raw);
  if (COPY_DIST) fs.writeFileSync(path.join(DIST_DATA_DIR, item.name), raw);
  report.push({ name: item.name, bytes, mib: +(bytes / 1048576).toFixed(3), headroomMiB: +headroomMB });
  console.log(`OK ${item.name.padEnd(22)} ${(bytes / 1048576).toFixed(3).padStart(6)} MiB  (headroom ${headroomMB} MiB)${warn}`);
}

if (failed) {
  console.error('prepare-worker-assets FAILED');
  process.exit(1);
}
console.log(`Prepared ${report.length} assets in worker-assets/data/${COPY_DIST ? ' and dist/data/' : ''}`);
