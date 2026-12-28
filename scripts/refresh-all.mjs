// refresh-all.mjs — Unified scheduled refresh orchestrator for 7-DIGITS Trading Platform.
// Runs in strict order with loud failure (exits non-zero; never publishes stale data as fresh):
//   1. Universe directory check (server/universe.json)
//   2. Sector metadata & Earnings Calendar (refresh-metadata-and-earnings.mjs)
//   3. Macro Economic Calendar, Market Holidays & Treasury Yield Curve (refresh-macro-and-holidays.mjs)
//   4. Full-universe 6Y EOD snapshot + SPY/QQQ/IWM index bars (refresh-full-universe-snapshot.mjs)
//   5. Daily breadth-history append (data/breadth-history.json — feeds Cumulative A/D Line)
//   6. Asset mirror & Cloudflare 25 MiB size gate (prepare-worker-assets.mjs)
// Usage:
//   node scripts/refresh-all.mjs --dry-run    (validates current data & prints plan, zero network)
//   node scripts/refresh-all.mjs              (executes full refresh pipeline)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeSnapshotBreadth } from '../worker/lib/breadth-engine.mjs';
import { buildSectorRotation, appendRotationHistoryRecord } from '../worker/lib/rotation-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DRY_RUN = process.argv.includes('--dry-run');

function runStep(label, scriptRel, args = [], { optional = false, lastGoodFiles = [] } = {}) {
  const full = path.join(ROOT, scriptRel);
  console.log(`\n==> [${label}] node ${scriptRel} ${args.join(' ')}`);
  if (DRY_RUN) {
    console.log(`    (dry-run: verified script exists = ${fs.existsSync(full)})`);
    if (!fs.existsSync(full)) throw new Error(`Missing script: ${scriptRel}`);
    return;
  }
  const res = spawnSync(process.execPath, [full, ...args], { stdio: 'inherit', cwd: ROOT });
  if (res.status !== 0) {
    // Auxiliary feeds (metadata/macro/COT) must not block the core snapshot:
    // a Nasdaq timeout on 2026-12-23 froze everything. Continue loudly on
    // last-good data; the snapshot + size-gate steps stay fatal.
    const haveLastGood = lastGoodFiles.length > 0
      && lastGoodFiles.every((f) => fs.existsSync(path.join(DATA_DIR, f)));
    if (optional && haveLastGood) {
      console.warn(`WARNING: step "${label}" failed (exit ${res.status}) — continuing on last-good ${lastGoodFiles.join(', ')} (stale, labeled by its own asOf).`);
      return;
    }
    throw new Error(`Step "${label}" failed with exit code ${res.status} — aborting loudly (last-good assets preserved).`);
  }
}

export function appendBreadthHistoryRecord(snap, existingRecords = [], exchange = 'nasdaq') {
  const b = computeSnapshotBreadth(snap);
  const d = snap?.asOf ? String(snap.asOf).slice(0, 10) : null;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { records: existingRecords, appended: false, reason: 'invalid_asOf' };
  const rec = {
    d,
    exchange,
    adv: b.advancers,
    dec: b.decliners,
    net: b.advancers - b.decliners,
  };
  const map = new Map((existingRecords || []).map((r) => [`${r.exchange}|${r.d}`, r]));
  map.set(`${exchange}|${d}`, rec);
  const records = [...map.values()].sort((a, b2) =>
    a.exchange === b2.exchange ? (a.d < b2.d ? -1 : 1) : (a.exchange < b2.exchange ? -1 : 1));
  return { records, record: rec, appended: true };
}

function updateBreadthHistory() {
  const snapPath = path.join(DATA_DIR, 'scan-snapshot.json');
  const histPath = path.join(DATA_DIR, 'breadth-history.json');
  if (!fs.existsSync(snapPath)) throw new Error('Missing data/scan-snapshot.json for breadth history append');
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const prev = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { records: [] };
  const next = appendBreadthHistoryRecord(snap, prev.records || [], 'nasdaq');
  if (!next.appended) throw new Error(`Breadth history append failed: ${next.reason}`);
  if (DRY_RUN) {
    console.log(`\n==> [breadth-history] dry-run would upsert: ${JSON.stringify(next.record)} (total ${next.records.length} record(s))`);
    return;
  }
  const doc = {
    source: 'EOD Snapshot Breadth Append (liquid US universe $5+, 100K+ avg vol)',
    updatedAt: new Date().toISOString(),
    records: next.records,
  };
  fs.writeFileSync(histPath, JSON.stringify(doc, null, 2));
  console.log(`\n==> [breadth-history] upserted ${next.record.d} (adv=${next.record.adv}, dec=${next.record.dec}, net=${next.record.net}; total=${next.records.length})`);
}

function updateRotationHistory() {
  const snapPath = path.join(DATA_DIR, 'scan-snapshot.json');
  const histPath = path.join(DATA_DIR, 'rotation-history.json');
  if (!fs.existsSync(snapPath)) return;
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const prev = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : null;
  const rot = buildSectorRotation(snap, { benchmark: 'sector_avg', rotationHistory: prev });
  const next = appendRotationHistoryRecord(rot, prev);
  if (!next.appended) return;
  if (DRY_RUN) {
    console.log(`\n==> [rotation-history] dry-run would upsert: ${next.entry.date} (${next.entry.sectors.length} sectors; total ${next.doc.days.length} day(s))`);
    return;
  }
  fs.writeFileSync(histPath, JSON.stringify(next.doc));
  console.log(`\n==> [rotation-history] upserted ${next.entry.date} (${next.entry.sectors.length} sectors; total=${next.doc.days.length} day(s))`);
}

// Run pipeline only when executed directly (allows unit-testing appendBreadthHistoryRecord).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(`7-DIGITS Unified Refresh Pipeline (${DRY_RUN ? 'DRY RUN' : 'LIVE'})`);
    const uniPath = path.join(ROOT, 'server', 'universe.json');
    if (!fs.existsSync(uniPath)) throw new Error('Missing server/universe.json');
    const uni = JSON.parse(fs.readFileSync(uniPath, 'utf8'));
    if (!Array.isArray(uni) || uni.length < 10000) throw new Error(`Invalid universe.json count: ${uni?.length}`);
    console.log(`OK universe.json: ${uni.length.toLocaleString('en-US')} US symbols`);

    runStep('metadata & earnings', 'scripts/refresh-metadata-and-earnings.mjs', [],
      { optional: true, lastGoodFiles: ['sector-metadata.json', 'earnings.json'] });
    runStep('macro, holidays & yields', 'scripts/refresh-macro-and-holidays.mjs', [],
      { optional: true, lastGoodFiles: ['macro-calendar.json', 'market-holidays.json', 'treasury-yields.json'] });
    runStep('CFTC COT & macro series', 'scripts/refresh-cot-and-macro.mjs', [],
      { optional: true, lastGoodFiles: ['cot.json', 'macro-series.json'] });
    runStep('full-universe 6Y snapshot & index bars', 'scripts/refresh-full-universe-snapshot.mjs');
    updateBreadthHistory();
    updateRotationHistory();
    runStep('mirror assets & 25 MiB gate', 'scripts/prepare-worker-assets.mjs');

    // Verify snapshot refreshStatus (never silently pass partial as full)
    const snap = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'scan-snapshot.json'), 'utf8'));
    console.log(`\nSUMMARY: asOf=${snap.asOf} universeId=${snap.universeId} status=${snap.refreshStatus} stocks=${Object.keys(snap.feats || {}).length} etfs=${Object.keys(snap.etfFeats || {}).length}`);
    if (snap.refreshStatus === 'partial') {
      console.warn('WARNING: snapshot refreshStatus is PARTIAL:', JSON.stringify(snap.partialInfo));
    }
    console.log(`Refresh pipeline completed (${DRY_RUN ? 'DRY RUN' : 'LIVE'}).`);
  } catch (e) {
    console.error(`\nFATAL: ${e.message}`);
    process.exit(1);
  }
}
