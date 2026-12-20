// refresh-snapshot.mjs — daily universe + scan-snapshot refresh.
// Rebuilds data/scan-snapshot.json (features for the custom-scan engine) and
// server/universe.json (search universe) from the Nasdaq API via the shared
// worker-compatible engine (worker/lib/scan-engine.mjs). Web-API only — no
// npm install needed.
//
// Usage:
//   node scripts/refresh-snapshot.mjs              # full refresh, writes files
//   node scripts/refresh-snapshot.mjs --limit 5    # smoke test: builds a tiny
//                                                   # snapshot in memory, writes nothing
//
// Designed to run in GitHub Actions (see .github/workflows/refresh-snapshot.yml).
// After the workflow commits, the new snapshot ships with the next deploy
// (prepare-worker-assets.mjs copies data/scan-snapshot.json into the worker bundle).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SNAP_PATH = path.join(ROOT, 'data', 'scan-snapshot.json');
const UNI_PATH = path.join(ROOT, 'server', 'universe.json');

const args = process.argv.slice(2);
const li = args.indexOf('--limit');
const limit = li >= 0 ? Math.max(1, parseInt(args[li + 1], 10) || 5) : 0;

const { buildSnapshot, buildSnapshotFromBars, fetchUniverse } = await import('../worker/lib/scan-engine.mjs');

let prev = null;
try { prev = JSON.parse(fs.readFileSync(SNAP_PATH, 'utf8')); } catch { /* first build */ }
if (limit) prev = null; // smoke test: never merge stale feats into a partial snapshot

console.log(`refresh-snapshot: starting${limit ? ` (LIMIT ${limit}, dry run)` : ''}…`);
const t0 = Date.now();
let snap;
try {
  snap = await buildSnapshot(prev, console.log, limit ? { limit } : {});
} catch (e) {
  if (limit) throw e;
  console.log('refresh-snapshot: primary build failed (' + e.message + ') — Python/yfinance fallback');
  snap = await buildViaYfinance(prev);
}

async function buildViaYfinance(prev) {
  const { execSync } = await import('node:child_process');
  const os = await import('node:os');
  const uni = await fetchUniverse(new Set(Object.keys(prev?.feats || {})));
  const symbols = [...new Set(['SPY', ...uni.map((u) => u.s)])];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yf-'));
  fs.writeFileSync(path.join(tmp, 'symbols.json'), JSON.stringify(symbols));
  fs.writeFileSync(path.join(tmp, 'fetch.py'), `
import json, sys
import yfinance as yf
syms = json.load(open(sys.argv[1]))
out = {}
B = 200
for i in range(0, len(syms), B):
    chunk = [s.replace('.', '-') for s in syms[i:i+B]]
    try:
        d = yf.download(chunk, period='4y', interval='1d', group_by='ticker',
                        threads=True, progress=False, auto_adjust=False, actions=False, timeout=60)
    except Exception as e:
        print('batch fail', i, e, flush=True); continue
    for s in chunk:
        try:
            f = d[s].dropna(how='all') if len(chunk) > 1 else d.dropna(how='all')
            rows = []
            for ts, r in f.iterrows():
                try:
                    o,h,l,c,v = float(r['Open']),float(r['High']),float(r['Low']),float(r['Close']),float(r['Volume'] or 0)
                except Exception:
                    continue
                if c != c or o != o: continue
                rows.append([int(ts.timestamp()*1000), round(o,4), round(h,4), round(l,4), round(c,4), int(v)])
            if rows: out[s] = rows
        except Exception:
            pass
    print(f'yf {min(i+B,len(syms))}/{len(syms)} got {len(out)}', flush=True)
json.dump(out, open(sys.argv[2], 'w'))
print('yf done', len(out))
`);
  execSync('python3 -m pip install -q yfinance', { stdio: 'inherit' });
  execSync(`python3 ${path.join(tmp, 'fetch.py')} ${path.join(tmp, 'symbols.json')} ${path.join(tmp, 'bars.json')}`, { stdio: 'inherit' });
  const barsMap = JSON.parse(fs.readFileSync(path.join(tmp, 'bars.json'), 'utf8'));
  return buildSnapshotFromBars(prev, barsMap, console.log);
}
const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`refresh-snapshot: snapshot built in ${secs}s — ${Object.keys(snap.feats).length} stocks, ` +
  `${Object.keys(snap.etfFeats || {}).length} ETFs, asOf ${snap.asOf}`);

if (limit) {
  console.log('refresh-snapshot: --limit set — not writing files (smoke test OK)');
  process.exit(0);
}

fs.writeFileSync(SNAP_PATH, JSON.stringify(snap));
console.log(`refresh-snapshot: wrote ${path.relative(ROOT, SNAP_PATH)}`);

// Universe file for search (server/universe.json, {s, n, e}). Reuse the same
// screener data the snapshot build just fetched — one extra pass, no new API.
const uni = await fetchUniverse();
const uniFile = uni.map((u) => ({ s: u.s, n: u.n, e: u.e || '' }));
fs.writeFileSync(UNI_PATH, JSON.stringify(uniFile));
console.log(`refresh-snapshot: wrote ${path.relative(ROOT, UNI_PATH)} (${uniFile.length} symbols)`);
console.log('refresh-snapshot: DONE');
