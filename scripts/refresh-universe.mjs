// refresh-universe.mjs — Refreshes server/universe.json & worker-assets/data/universe.json
// from the official Nasdaq Trader symbol directories (nasdaqlisted.txt + otherlisted.txt).
// Includes ALL non-test US-listed equities & ETFs: common stocks, ETFs, low-price/low-liquidity,
// recent IPOs, preferreds, warrants, units, and rights.
// Usage: node scripts/refresh-universe.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const EXMAP = {
  N: 'NYSE',
  A: 'AMEX',
  P: 'ARCA',
  Z: 'BATS',
  V: 'IEX',
  Q: 'NASDAQ',
};

function classifySecurity(name, isEtf) {
  if (isEtf) return 'etf';
  if (/\bWarrants?\b/i.test(name)) return 'warrant';
  if (/\bUnits?\b/i.test(name)) return 'unit';
  if (/\bRights?\b/i.test(name)) return 'rights';
  if (/\b(Preferred|Depositary Shares)\b/i.test(name)) return 'preferred';
  return 'stock';
}

async function fetchDir(url, fixedEx) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  const text = await r.text();
  const lines = text.split(/\r?\n/);
  const head = lines[0].split('|').map((h) => h.trim());
  const ix = (name) => head.indexOf(name);
  const symIx = ix('ACT Symbol') >= 0 ? ix('ACT Symbol') : (ix('Symbol') >= 0 ? ix('Symbol') : 0);
  const nasdaqSymIx = ix('NASDAQ Symbol');
  const nameIx = ix('Security Name');
  const testIx = ix('Test Issue');
  const etfIx = ix('ETF');
  const exIx = ix('Exchange');

  const out = [];
  let createdAt = null;
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    if (line.startsWith('File Creation Time:')) {
      createdAt = line.replace('File Creation Time:', '').trim();
      continue;
    }
    const c = line.split('|');
    if (c.length < 4) continue;
    if ((c[testIx] || '').trim() === 'Y') continue;
    // Prefer standard ACT/NYSE dot notation where present (e.g. BRK.B), fallback to NASDAQ Symbol
    const rawSym = (c[symIx] || (nasdaqSymIx >= 0 ? c[nasdaqSymIx] : '') || '').trim().toUpperCase();
    if (!rawSym || !/^[A-Z0-9.\-$]{1,12}$/.test(rawSym)) continue;
    const sym = rawSym.replace(/\$/g, '-P'); // NYSE preferred convention e.g. BAC$L -> BAC-PL
    const rawName = (c[nameIx] || '').trim();
    const cleanName = rawName.replace(/\s*-\s*Common Stock.*$/i, '').trim() || rawName;
    const isEtf = (c[etfIx] || '').trim() === 'Y';
    const ex = fixedEx || EXMAP[(c[exIx] || '').trim()] || 'US';
    const t = classifySecurity(rawName, isEtf);
    out.push({ s: sym, n: cleanName, e: ex, t });
  }
  return { rows: out, createdAt };
}

async function main() {
  const [nasdaq, other] = await Promise.all([
    fetchDir('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', 'NASDAQ'),
    fetchDir('https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt', null),
  ]);

  const map = new Map();
  for (const row of [...nasdaq.rows, ...other.rows]) {
    if (!map.has(row.s)) map.set(row.s, row);
  }
  const merged = [...map.values()].sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : 0));

  const byType = {};
  const byEx = {};
  for (const r of merged) {
    byType[r.t] = (byType[r.t] || 0) + 1;
    byEx[r.e] = (byEx[r.e] || 0) + 1;
  }

  const dstServer = path.join(ROOT, 'server', 'universe.json');
  const dstWorker = path.join(ROOT, 'worker-assets', 'data', 'universe.json');
  const payload = JSON.stringify(merged);
  fs.writeFileSync(dstServer, payload);
  fs.mkdirSync(path.dirname(dstWorker), { recursive: true });
  fs.writeFileSync(dstWorker, payload);

  console.log('Universe refreshed from Nasdaq Trader SymDir:');
  console.log({
    total: merged.length,
    nasdaqFileTime: nasdaq.createdAt,
    otherFileTime: other.createdAt,
    byType,
    byExchange: byEx,
    bytes: payload.length,
  });
}

main().catch((e) => { console.error(e); process.exit(1); });
