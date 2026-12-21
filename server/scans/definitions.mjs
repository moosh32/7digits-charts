// Scanner definitions: pure predicates over precomputed snapshot features.
// Criteria are preserved verbatim from the original research (2026-10-01):
//   Q = Qullamaggie (TC2000 scans, 2017 + 2026 flag video)
//   S = Stockbee / Pradeep Bonde (EP9M, 4% breakout, TraderLion)
//   R = Israel's Scanner Room definitions (exact numeric thresholds)
//   setups = 7-DIGITS setup playbook + builder ports
// Ticket 4: all group names, titles, descriptions, and detail text translated
// to institutional English; every numeric predicate & threshold is untouched.
import { getSnapshot } from './snapshot-provider.mjs';
import { getRsRating } from '../../worker/lib/rs-rating.mjs';

const M = 1_000_000;
const money = (v) => v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= M ? (v / M).toFixed(1) + 'M' : Math.round(v / 1000) + 'K';
const pct = (v) => v == null ? '—' : v.toFixed(1) + '%';
const dvol = (f) => `$${money(f.dvol20)}`;
const has = (...vs) => vs.every((v) => v != null);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const pctAbove = (price, base) => (price != null && base != null && base !== 0 ? r2((price / base - 1) * 100) : null);
const liqTag = (f) => `Liq ${f.liqFlag ? 'OK' : 'Low'}${f.splitSuspect ? ' · Split suspect' : ''}`;

// Each scanner: id, name (English), groups, desc (English criteria), approx,
// run(f) -> { pass, detail, sort }
const SCANNERS = [
    // ---------------- QULLAMAGGIE ----------------
    {
        id: 'q-watchlist', name: 'Watchlist APTR / $Vol', groups: ['qullamaggie'], src: 'all',
        desc: 'APTR (14-day ATR as % of price) >= 3.8% and prior-session dollar volume >= $100M. Calibrated against the 2026-10-02 reference list.',
        run(f) {
            if (!has(f.atrPct, f.vol, f.price)) return null;
            const vd = f.vol * f.price;
            return {
                pass: f.atrPct >= 3.8 && vd >= 100 * M,
                detail: `APTR ${pct(f.atrPct)} · $${money(vd)}`,
                sort: vd,
            };
        },
    },
    {
        id: 'q-adr', name: 'ADR Flag Universe', groups: ['qullamaggie'],
        desc: '20-day average dollar volume >= $15M and monthly volatility >= 5%. Core high-beta flag universe.',
        run(f) {
            if (!has(f.mvol)) return null;
            return {
                pass: f.dvol20 >= 15 * M && f.mvol >= 5,
                detail: `${dvol(f)} · Monthly vol ${pct(f.mvol)}`,
                sort: f.dvol20,
            };
        },
    },
    {
        id: 'q-trend', name: 'Trend Intensity', groups: ['qullamaggie'],
        desc: 'EMA7 >= 5% above EMA60 (classic Qullamaggie: 8% above EMA65). Strongest sustained momentum leaders.',
        run(f) {
            if (!has(f.ema7, f.ema60)) return null;
            const ti = (f.ema7 / f.ema60 - 1) * 100;
            return { pass: ti >= 5, detail: `EMA7 +${ti.toFixed(1)}% vs EMA60`, sort: ti };
        },
    },
    {
        id: 'q-g1', name: '1M Gainers (+25%)', groups: ['qullamaggie'],
        desc: '1-month (21D) performance >= +25% with 20D average dollar volume >= $15M.',
        run(f) {
            if (!has(f.perf21)) return null;
            return { pass: f.perf21 >= 25 && f.dvol20 >= 15 * M, detail: `1M ${pct(f.perf21)} · ${dvol(f)}`, sort: f.perf21 };
        },
    },
    {
        id: 'q-g3', name: '3M Gainers (+25%)', groups: ['qullamaggie'],
        desc: '3-month (63D) performance >= +25% with 20D average dollar volume >= $15M.',
        run(f) {
            if (!has(f.perf63)) return null;
            return { pass: f.perf63 >= 25 && f.dvol20 >= 15 * M, detail: `3M ${pct(f.perf63)} · ${dvol(f)}`, sort: f.perf63 };
        },
    },
    {
        id: 'q-g6', name: '6M Gainers (+25%)', groups: ['qullamaggie'],
        desc: '6-month (126D) performance >= +25% with 20D average dollar volume >= $15M.',
        run(f) {
            if (!has(f.perf126)) return null;
            return { pass: f.perf126 >= 25 && f.dvol20 >= 15 * M, detail: `6M ${pct(f.perf126)} · ${dvol(f)}`, sort: f.perf126 };
        },
    },
    {
        id: 'q-g12', name: '1Y Gainers (+50%)', groups: ['qullamaggie'],
        desc: 'Biggest 12-month (252D) winners: performance >= +50%.',
        run(f) {
            if (!has(f.perf252)) return null;
            return { pass: f.perf252 >= 50, detail: `1Y ${pct(f.perf252)}`, sort: f.perf252 };
        },
    },
    {
        id: 'q-breakout', name: 'Breakout Today', groups: ['qullamaggie'],
        desc: 'Daily gain >= 4%, monthly volatility >= 5%, 6M performance >= +25%, 20D average dollar volume >= $15M.',
        run(f) {
            if (!has(f.mvol, f.perf126)) return null;
            return {
                pass: f.chg >= 4 && f.mvol >= 5 && f.perf126 >= 25 && f.dvol20 >= 15 * M,
                detail: `1D ${pct(f.chg)} · 6M ${pct(f.perf126)} · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.relVol,
            };
        },
    },
    // ---------------- STOCKBEE ----------------
    {
        id: 'sb-ep9m', name: 'EP 9 Million', groups: ['stokbee'],
        desc: 'Stockbee institutional footprint EP scan: session share volume >= 8.9M and price >= $3.',
        run(f) {
            return { pass: f.vol >= 8_900_000 && f.price >= 3, detail: `Vol ${(f.vol / M).toFixed(1)}M sh · $${f.price.toFixed(2)}`, sort: f.vol };
        },
    },
    {
        id: 'sb-4pct', name: '4% Breakout (Long)', groups: ['stokbee'],
        desc: 'Daily change > +4%, session volume > prior-day volume, volume > 100K shares.',
        run(f) {
            if (!has(f.avgV20)) return null;
            return {
                pass: f.chg > 4 && f.vol > f.volPrev && f.vol > 100_000,
                detail: `1D ${pct(f.chg)} · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.relVol,
            };
        },
    },
    {
        id: 'sb-4pct-bear', name: '4% Breakdown (Short)', groups: ['stokbee'],
        desc: 'Short-side 4% scan: daily change < -4%, session volume > prior-day volume, volume > 100K shares.',
        run(f) {
            if (!has(f.avgV20)) return null;
            return {
                pass: f.chg < -4 && f.vol > f.volPrev && f.vol > 100_000,
                detail: `1D ${pct(f.chg)} · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.chg,
            };
        },
    },
    {
        id: 'sb-momburst', name: 'Momentum Burst', groups: ['stokbee'],
        desc: 'First leg >= +15% in 5 sessions, tight consolidation, closing near 5-day high (3–5 day swing hold).',
        approx: 'Tight candle structure is visual; approximated via 10D range <= 18% and close >= 95% of 5D high.',
        run(f) {
            if (!has(f.perf5, f.hi5)) return null;
            return {
                pass: f.perf5 >= 15 && f.range10 <= 18 && f.price >= f.hi5 * 0.95,
                detail: `5D ${pct(f.perf5)} · 10D range ${pct(f.range10)}`,
                sort: f.perf5,
            };
        },
    },
    {
        id: 'sb-anticipation', name: 'Anticipation', groups: ['stokbee'],
        desc: 'Prior 3M advance >= +15% followed by 1–3 week tight consolidation with volume dry-up (<= 60% of 60D avg).',
        approx: 'Consolidation window approximated via 10D range <= 10% and 15D avg vol <= 60% of 60D avg vol.',
        run(f) {
            if (!has(f.perf63, f.avgV15, f.avgV60)) return null;
            return {
                pass: f.perf63 >= 15 && f.range10 <= 10 && f.avgV15 <= 0.6 * f.avgV60,
                detail: `3M ${pct(f.perf63)} · 10D range ${pct(f.range10)} · Vol ${Math.round(f.avgV15 / f.avgV60 * 100)}% of 60D`,
                sort: f.perf63,
            };
        },
    },
    // ---------------- SETUPS ----------------
    {
        id: 'ep', name: 'EP — Episodic Pivot', groups: ['setups', 'qullamaggie'],
        desc: 'Opening gap >= +10%, relative volume >= 2x, price > $10, 20D average volume > 500K.',
        run(f) {
            if (!has(f.avgV20)) return null;
            return {
                pass: f.gap >= 10 && f.relVol >= 2 && f.price > 10 && f.avgV20 > 500_000,
                detail: `Gap ${pct(f.gap)} · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.relVol,
            };
        },
    },
    {
        id: 'parabolic-long', name: 'Parabolic Long', groups: ['setups'],
        desc: 'Parabolic expansion: 1M gain >= +40% on institutional dollar volume >= $10M.',
        approx: 'Quantitative mirror of Parabolic Short (#29) expansion criteria.',
        run(f) {
            if (!has(f.perf21)) return null;
            return {
                pass: f.perf21 >= 40 && f.dvol20 >= 10 * M,
                detail: `1M ${pct(f.perf21)} · ${dvol(f)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'parabolic-short', name: 'Parabolic Short (#29)', groups: ['setups'],
        desc: 'Price extended >= +50% above SMA20 (Scanner Room #29 climax reversal candidates).',
        run(f) {
            if (!has(f.sma20)) return null;
            const ext = (f.price / f.sma20 - 1) * 100;
            return {
                pass: ext >= 50,
                detail: `+${ext.toFixed(0)}% vs SMA20 · Up streak: ${f.upDays}d`,
                sort: ext,
            };
        },
    },
    {
        id: 'undercut-rally', name: 'Undercut & Rally', groups: ['setups'],
        desc: 'Undercut below prior 20-day low followed by reclaim above that level (bear-trap reversal).',
        approx: 'Daily proxy: 5D low breaks below prior 20D low (ex-last 5D) and closes back above it.',
        run(f) {
            if (!has(f.loPrev, f.lo5)) return null;
            return {
                pass: f.lo5 < f.loPrev && f.price > f.loPrev,
                detail: `Reclaimed $${f.loPrev.toFixed(2)} low`,
                sort: (f.price / f.loPrev - 1) * 100,
            };
        },
    },
    {
        id: 'ipo-base', name: 'IPO Base', groups: ['setups'],
        desc: 'Recent listing (<= 500 trading bars), within 15% of all-time high, 20D avg dollar volume >= $5M.',
        approx: 'IPO age proxied by available daily bar count; exact base structure requires chart inspection.',
        run(f) {
            return {
                pass: f.bars <= 500 && f.price >= f.hiAll * 0.85 && f.dvol20 >= 5 * M,
                detail: `${Math.round((1 - f.price / f.hiAll) * 100)}% off ATH · ${dvol(f)}`,
                sort: f.price / f.hiAll,
            };
        },
    },
    {
        id: 'flat-base', name: 'Flat Base', groups: ['setups'],
        desc: '6M gain >= +25%, tight 30D range <= 15%, higher lows (10D low > prior low), close within 5% of 30D high.',
        approx: 'Quantitative proxy for flat base with rising lows; verify exact base structure on chart.',
        run(f) {
            if (!has(f.perf126, f.lo10, f.loPrev, f.hi30)) return null;
            return {
                pass: f.perf126 >= 25 && f.range30 <= 15 && f.lo10 > f.loPrev && f.price >= f.hi30 * 0.95,
                detail: `6M ${pct(f.perf126)} · 30D range ${pct(f.range30)}`,
                sort: f.perf126,
            };
        },
    },
    {
        id: 'pullback', name: 'Pullback to MA', groups: ['setups'],
        desc: 'Prior strength (3M >= +30%), within 15% of 60D high, tested EMA20 or SMA50 within 3% and held.',
        approx: 'Daily proxy for moving-average pullback; confirm exact entry pivot on chart.',
        run(f) {
            if (!has(f.perf63, f.ema20, f.sma50, f.hi60, f.lo5)) return null;
            const ma = Math.min(f.ema20, f.sma50);
            const touched = Math.abs(f.lo5 - f.ema20) / f.ema20 <= 0.03 || Math.abs(f.lo5 - f.sma50) / f.sma50 <= 0.03;
            return {
                pass: f.perf63 >= 30 && f.price >= f.hi60 * 0.85 && touched && f.price >= ma * 0.98,
                detail: `3M ${pct(f.perf63)} · Tested EMA20/SMA50 & held`,
                sort: f.perf63,
            };
        },
    },
    {
        id: 'hvc', name: 'HVC — High Volume Close', groups: ['setups'],
        desc: 'Green session closing in top 15% of daily range on relative volume >= 1.5x.',
        approx: 'Quantitative proxy for aggressive institutional accumulation into the close.',
        run(f) {
            if (!has(f.dayHigh, f.dayLow, f.relVol)) return null;
            const rng = f.dayHigh - f.dayLow;
            const pos = rng > 0 ? (f.price - f.dayLow) / rng : 0;
            return {
                pass: pos >= 0.85 && f.relVol >= 1.5 && f.chg > 0,
                detail: `Closed top ${Math.round(pos * 100)}% of range · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.relVol,
            };
        },
    },
    {
        id: 'low-cheat', name: 'Low Cheat', groups: ['setups'],
        desc: 'Tightening in lower 40% of 90-day range, 10D range <= 8%, volume drying up (15D <= 85% of 40D avg).',
        approx: 'Quantitative proxy for lower-base tightening pivot.',
        run(f) {
            if (!has(f.hi90, f.lo90, f.avgV15, f.avgV40)) return null;
            const rng = f.hi90 - f.lo90;
            const pos = rng > 0 ? (f.price - f.lo90) / rng : 1;
            return {
                pass: pos <= 0.4 && f.range10 <= 8 && f.avgV15 <= 0.85 * f.avgV40,
                detail: `Lower ${Math.round(pos * 100)}% of 90D range · 10D range ${pct(f.range10)}`,
                sort: -f.range10,
            };
        },
    },
    {
        id: 'htf', name: 'HTF — High Tight Flag', groups: ['setups'],
        desc: '3M surge >= +50% followed by tight flag (10D range <= 10%) holding within 10% of 60D high.',
        approx: 'Daily quantitative proxy; verify clean flagpole and flag on chart.',
        run(f) {
            if (!has(f.perf63, f.hi60)) return null;
            return {
                pass: f.perf63 >= 50 && f.range10 <= 10 && f.price >= f.hi60 * 0.9,
                detail: `3M ${pct(f.perf63)} · 10D range ${pct(f.range10)}`,
                sort: f.perf63,
            };
        },
    },
    {
        id: 'htp', name: 'HTP — High Tight Play', groups: ['setups'],
        desc: '1M run between +25% and +60%, tightening near highs (10D range <= 12%, within 8% of 30D high).',
        approx: 'Quantitative proxy for High Tight Play setup.',
        run(f) {
            if (!has(f.perf21, f.hi30)) return null;
            return {
                pass: f.perf21 >= 25 && f.perf21 <= 60 && f.range10 <= 12 && f.price >= f.hi30 * 0.92,
                detail: `1M ${pct(f.perf21)} · 10D range ${pct(f.range10)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'vcp', name: 'VCP — Volatility Contraction', groups: ['setups'],
        desc: '10D range < 70% of 30D range, drying volume (15D <= 80% of 40D avg), within 10% of 60D high.',
        approx: 'Quantitative range and volume contraction proxy.',
        run(f) {
            if (!has(f.hi60, f.avgV15, f.avgV40)) return null;
            return {
                pass: f.range10 < 0.7 * f.range30 && f.range30 > 0 && f.avgV15 <= 0.8 * f.avgV40 && f.price >= f.hi60 * 0.9,
                detail: `10D ${pct(f.range10)} vs 30D ${pct(f.range30)} · Dry vol`,
                sort: -(f.range10 / f.range30),
            };
        },
    },
    {
        id: 'upthrust-short', name: 'Upthrust (Short)', groups: ['setups'],
        desc: 'Intraday poke at/above 20D high with weak close in lower 40% of range on RVol >= 1.3x.',
        approx: 'Daily upthrust rejection proxy; verify breakdown structure on chart.',
        run(f) {
            if (!has(f.dayHigh, f.dayLow, f.hi20)) return null;
            const rng = f.dayHigh - f.dayLow;
            const pos = rng > 0 ? (f.price - f.dayLow) / rng : 1;
            return {
                pass: f.dayHigh >= f.hi20 * 0.999 && pos <= 0.4 && f.relVol >= 1.3,
                detail: `Rejected 20D high · RVol ${f.relVol.toFixed(1)}x`,
                sort: f.relVol,
            };
        },
    },
    {
        id: 'dtss', name: 'DTSS — Liquid Short Universe', groups: ['setups'],
        desc: 'Monthly volatility >= 4% and 20D average dollar volume >= $50M. Liquid short-side candidate pool.',
        run(f) {
            if (!has(f.mvol)) return null;
            return {
                pass: f.mvol >= 4 && f.dvol20 >= 50 * M,
                detail: `${dvol(f)} · Monthly vol ${pct(f.mvol)}`,
                sort: f.mvol,
            };
        },
    },
    {
        id: 'morning-washout', name: 'Morning Washout Reclaim', groups: ['setups'],
        desc: 'Intraday drop >= 2% with low below prior close, testing between SMA50 (-2%) and EMA20 (+0.5%), closing above bar midpoint.',
        approx: 'Daily bar proxy for opening shakeout and reclaim.',
        run(f) {
            if (!has(f.dayHigh, f.dayLow, f.ema20, f.sma50, f.prevClose)) return null;
            const drop = (f.dayHigh - f.dayLow) / f.dayLow;
            const mid = (f.dayHigh + f.dayLow) / 2;
            return {
                pass: drop >= 0.02 && f.dayLow < f.prevClose && f.dayLow >= f.sma50 * 0.98
                    && f.dayLow <= f.ema20 * 1.005 && f.price > mid,
                detail: `Washout ${(drop * 100).toFixed(1)}% · Reclaimed midpoint`,
                sort: drop,
            };
        },
    },
    // ---------------- SCANNER ROOM ----------------
    {
        id: 'sae', name: 'SAE — Primary Swing Scan (#1)', groups: ['room'],
        desc: '20D avg dollar volume >= $20M, 3M performance >= +30%, APTR (ATR%) >= 4%.',
        run(f) {
            if (!has(f.perf63, f.atrPct)) return null;
            return {
                pass: f.dvol20 >= 20 * M && f.perf63 >= 30 && f.atrPct >= 4,
                detail: `${dvol(f)} · 3M ${pct(f.perf63)} · APTR ${pct(f.atrPct)}`,
                sort: f.perf63,
            };
        },
    },
    {
        id: 'daily-breakout', name: 'Daily Breakout (#2)', groups: ['room'],
        desc: '20D avg dollar volume >= $50M, 1M performance >= +30%, APTR (ATR%) >= 4%.',
        run(f) {
            if (!has(f.perf21, f.atrPct)) return null;
            return {
                pass: f.dvol20 >= 50 * M && f.perf21 >= 30 && f.atrPct >= 4,
                detail: `${dvol(f)} · 1M ${pct(f.perf21)} · APTR ${pct(f.atrPct)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'emagic', name: '30EMAgic (#3)', groups: ['room'],
        desc: 'APTR (ATR%) >= 7%, 20D avg dollar volume >= $5M, 1M performance >= +30%.',
        run(f) {
            if (!has(f.perf21, f.atrPct)) return null;
            return {
                pass: f.atrPct >= 7 && f.dvol20 >= 5 * M && f.perf21 >= 30,
                detail: `APTR ${pct(f.atrPct)} · 1M ${pct(f.perf21)} · ${dvol(f)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'louie', name: 'Louie Small-Cap Leaders (#4)', groups: ['room'],
        desc: 'Monthly vol >= 5.9%, 20D avg dollar vol >= $85K, 6M gain >= +100%, market cap < $2B.',
        approx: 'Float < 100M unavailable in snapshot; proxied by market cap < $2B.',
        run(f) {
            if (!has(f.mvol, f.perf126)) return null;
            return {
                pass: f.mvol >= 5.9 && f.dvol20 >= 85_000 && f.perf126 >= 100 && f.mcap > 0 && f.mcap < 2e9,
                detail: `6M ${pct(f.perf126)} · Vol ${pct(f.mvol)} · MCap $${money(f.mcap)}`,
                sort: f.perf126,
            };
        },
    },
    {
        id: 'lead5y', name: '5Y Super-Leaders (#13)', groups: ['room'],
        desc: '5-year (1260D) return >= +1000%.',
        run(f) {
            if (!has(f.perf1260)) return null;
            return { pass: f.perf1260 >= 1000, detail: `5Y ${pct(f.perf1260)}`, sort: f.perf1260 };
        },
    },
    {
        id: 'lead1y', name: '1Y Super-Leaders (#14)', groups: ['room'],
        desc: '1-year (252D) return >= +300%.',
        run(f) {
            if (!has(f.perf252)) return null;
            return { pass: f.perf252 >= 300, detail: `1Y ${pct(f.perf252)}`, sort: f.perf252 };
        },
    },
    {
        id: 'lead3m', name: '3M Super-Leaders (#15)', groups: ['room'],
        desc: '3-month (63D) return >= +100%.',
        run(f) {
            if (!has(f.perf63)) return null;
            return { pass: f.perf63 >= 100, detail: `3M ${pct(f.perf63)}`, sort: f.perf63 };
        },
    },
    {
        id: 'sae-finviz', name: 'SAE Finviz Leaders (#16)', groups: ['room'],
        desc: 'Price > $40, 20D avg vol > 500K, within 5% of 52w high, positive 1M & 3M, above SMA20/SMA50, SMA50 > SMA200.',
        run(f) {
            if (!has(f.avgV20, f.perf21, f.perf63, f.sma20, f.sma50, f.sma200, f.hi52)) return null;
            const near52 = f.price >= f.hi52 * 0.95;
            return {
                pass: f.price > 40 && f.avgV20 > 500_000 && near52 && f.perf21 > 0 && f.perf63 > 0
                    && f.price > f.sma20 && f.price > f.sma50 && f.sma50 > f.sma200,
                detail: `${Math.round((1 - f.price / f.hi52) * 100)}% off 52w high`,
                sort: 1 - f.price / f.hi52,
            };
        },
    },
    {
        id: 'trend-template', name: 'Stage 2 Trend Template (#20)', groups: ['room'],
        desc: 'Within 25% of 52-week high, price above SMA20 & SMA50, and SMA50 above SMA200.',
        run(f) {
            if (!has(f.sma20, f.sma50, f.sma200, f.hi52)) return null;
            return {
                pass: f.price >= f.hi52 * 0.75 && f.price > f.sma20 && f.price > f.sma50 && f.sma50 > f.sma200,
                detail: `${Math.round((1 - f.price / f.hi52) * 100)}% off 52wH · Stacked MAs`,
                sort: -(1 - f.price / f.hi52),
            };
        },
    },
    {
        id: 'hot-week', name: 'Strongest 1W (+20%) (#21)', groups: ['room'],
        desc: '1W (5D) return >= +20%, 20D avg vol >= 300K, session vol >= 100K, weekly volatility >= 4%.',
        run(f) {
            if (!has(f.perf5, f.wvol, f.avgV20)) return null;
            return {
                pass: f.perf5 >= 20 && f.avgV20 >= 300_000 && f.vol >= 100_000 && f.wvol >= 4,
                detail: `1W ${pct(f.perf5)} · Wk vol ${pct(f.wvol)}`,
                sort: f.perf5,
            };
        },
    },
    {
        id: 'hot-month30', name: 'Strongest 1M (+30%) (#22)', groups: ['room'],
        desc: '1M (21D) return >= +30%, 20D avg vol >= 300K, session vol >= 100K, monthly volatility >= 5%.',
        run(f) {
            if (!has(f.perf21, f.mvol, f.avgV20)) return null;
            return {
                pass: f.perf21 >= 30 && f.avgV20 >= 300_000 && f.vol >= 100_000 && f.mvol >= 5,
                detail: `1M ${pct(f.perf21)} · Mo vol ${pct(f.mvol)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'hot-month50', name: 'Strongest 1M (+50%) (#23)', groups: ['room'],
        desc: '1M (21D) return >= +50%, 20D avg vol >= 300K, session vol >= 100K, monthly volatility >= 5%.',
        run(f) {
            if (!has(f.perf21, f.mvol, f.avgV20)) return null;
            return {
                pass: f.perf21 >= 50 && f.avgV20 >= 300_000 && f.vol >= 100_000 && f.mvol >= 5,
                detail: `1M ${pct(f.perf21)} · Mo vol ${pct(f.mvol)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'hot-3m50', name: 'Strongest 3M (+50%) (#24)', groups: ['room'],
        desc: '3M (63D) return >= +50%, 20D avg vol >= 300K, session vol >= 100K, monthly volatility >= 5%.',
        run(f) {
            if (!has(f.perf63, f.mvol, f.avgV20)) return null;
            return {
                pass: f.perf63 >= 50 && f.avgV20 >= 300_000 && f.vol >= 100_000 && f.mvol >= 5,
                detail: `3M ${pct(f.perf63)} · Mo vol ${pct(f.mvol)}`,
                sort: f.perf63,
            };
        },
    },
    {
        id: 'hot-6m100', name: 'Strongest 6M (+100%) (#25)', groups: ['room'],
        desc: '6M (126D) return >= +100%, 20D avg vol >= 300K, session vol >= 100K, monthly volatility >= 5%.',
        run(f) {
            if (!has(f.perf126, f.mvol, f.avgV20)) return null;
            return {
                pass: f.perf126 >= 100 && f.avgV20 >= 300_000 && f.vol >= 100_000 && f.mvol >= 5,
                detail: `6M ${pct(f.perf126)} · Mo vol ${pct(f.mvol)}`,
                sort: f.perf126,
            };
        },
    },
    {
        id: 'hottest', name: 'Hottest Stocks (#27)', groups: ['room'],
        desc: '1M gain >= +30%, market cap < $2B, within 10% of 20D high, weekly volatility >= 3%.',
        approx: 'Float < 10M unavailable in snapshot; proxied by market cap < $2B.',
        run(f) {
            if (!has(f.perf21, f.wvol, f.hi20)) return null;
            return {
                pass: f.perf21 >= 30 && f.mcap > 0 && f.mcap < 2e9 && f.price >= f.hi20 * 0.9 && f.wvol >= 3,
                detail: `1M ${pct(f.perf21)} · MCap $${money(f.mcap)}`,
                sort: f.perf21,
            };
        },
    },
    {
        id: 'rebound-ma', name: 'MA Rebound Recovery (#28)', groups: ['room'],
        desc: 'Above SMA50, below SMA200, and 30–50% off 52-week high (early stage turnaround recoveries).',
        approx: 'Reconstructed from Scanner Room #28 theme; exact original room bounds were undocumented.',
        run(f) {
            if (!has(f.sma50, f.sma200, f.hi52)) return null;
            const below = 1 - f.price / f.hi52;
            return {
                pass: f.price > f.sma50 && f.price < f.sma200 && below >= 0.3 && below <= 0.5,
                detail: `${Math.round(below * 100)}% off 52wH · Above SMA50`,
                sort: -below,
            };
        },
    },
    {
        id: 'ema5-proximity', name: 'EMA5 Tight Proximity (#30)', groups: ['room'],
        desc: 'Within 5% of EMA5 with 20D average dollar volume >= $5M (runs over full stock universe).',
        approx: 'Evaluated across the full stock universe rather than a weekly watchlist subset.',
        run(f) {
            if (!has(f.ema5)) return null;
            const dist = Math.abs(f.price / f.ema5 - 1) * 100;
            return {
                pass: dist <= 5 && f.dvol20 >= 5 * M,
                detail: `${dist.toFixed(1)}% from EMA5 · ${dvol(f)}`,
                sort: -dist,
            };
        },
    },
    {
        id: 'mean-reversion', name: 'Mean Reversion (#31)', groups: ['room'],
        desc: 'Sharp selloff: 1W <= -12%, below SMA20, 20D avg dollar volume >= $10M (snapback candidates).',
        approx: 'Quantitative proxy for oversold liquid bounce candidates.',
        run(f) {
            if (!has(f.perf5, f.sma20)) return null;
            return {
                pass: f.perf5 <= -12 && f.price < f.sma20 && f.dvol20 >= 10 * M,
                detail: `1W ${pct(f.perf5)} · Below SMA20`,
                sort: f.perf5,
            };
        },
    },
    {
        id: 'etf-liquid', name: 'Liquid ETFs (#32)', groups: ['room'], src: 'etf',
        desc: 'ETFs with 20D average volume >= 1M shares and weekly volatility >= 3%.',
        run(f) {
            if (!has(f.wvol, f.avgV20)) return null;
            return {
                pass: f.etf && f.avgV20 >= 1_000_000 && f.wvol >= 3,
                detail: `Avg Vol ${(f.avgV20 / M).toFixed(1)}M · Wk vol ${pct(f.wvol)}`,
                sort: f.avgV20,
            };
        },
    },
    // ---------------- PORTED BUILDER SCANS (part 1+2) ----------------
    // Liquidity (close>=10, 20d avg(close*vol)>=5M) is a FLAG, never a pre-filter.
    // Split suspects: one-day close jump >40%.
    {
        id: 'rs-new-high', name: 'RS New 52w High vs SPY', groups: ['builder'],
        desc: 'Date-aligned RS (close/SPY over 252 shared sessions) at 252D high while price sits 0.1%–10% below 252D closing high; above SMA50 & SMA200.',
        run(f) {
            if (!has(f.rsShared, f.rsNewHigh252, f.rsGap, f.sma50, f.sma200)) return null;
            if (f.rsShared < 252 || !f.rsNewHigh252) return null;
            if (!(f.rsGap >= 0.1 && f.rsGap <= 10)) return null;
            if (!(f.price > f.sma50 && f.price > f.sma200)) return null;
            return {
                pass: true,
                detail: `RS 252D high · ${f.rsGap.toFixed(1)}% off high · ${liqTag(f)}`,
                sort: -f.rsGap,
            };
        },
    },
    {
        id: 'dbl-inside-bar', name: 'Double Inside Bar', groups: ['builder'],
        desc: 'Two consecutive inside bars: high(t)<=high(t-1), low(t)>=low(t-1) and high(t-1)<=high(t-2), low(t-1)>=low(t-2). Sorted by dollar volume.',
        run(f) {
            if (!has(f.dayHigh, f.dayLow, f.hi1, f.lo1, f.hi2, f.lo2, f.dvol20)) return null;
            const in1 = f.dayHigh <= f.hi1 && f.dayLow >= f.lo1;
            const in2 = f.hi1 <= f.hi2 && f.lo1 >= f.lo2;
            if (!(in1 && in2)) return null;
            const strict = f.dayHigh < f.hi1 && f.dayLow > f.lo1 && f.hi1 < f.hi2 && f.lo1 > f.lo2;
            return {
                pass: true,
                detail: `${strict ? 'Strict' : 'Equal'} · ${liqTag(f)}`,
                sort: f.dvol20,
            };
        },
    },
    {
        id: 'hvy', name: 'HV1 (HVY) — 1Y Highest Volume', groups: ['qullamaggie', 'builder'],
        desc: 'Session volume >= highest single-day volume of the past 252 trading days.',
        run(f) {
            if (!has(f.vol, f.volMax252)) return null;
            if (!(f.vol >= f.volMax252)) return null;
            return {
                pass: true,
                detail: `Vol ${(f.vol / M).toFixed(1)}M · ${liqTag(f)}`,
                sort: f.vol,
            };
        },
    },
    {
        id: 'hve', name: 'HVE — Highest Volume Ever', groups: ['qullamaggie', 'builder'],
        desc: 'Session volume >= highest volume in entire available history (excluding IPO first bar; minimum 60 sessions).',
        run(f) {
            if (!has(f.vol, f.volMaxAll, f.bars)) return null;
            if (f.bars < 60) return null;
            if (!(f.vol >= f.volMaxAll)) return null;
            return {
                pass: true,
                detail: `Vol ${(f.vol / M).toFixed(1)}M ATH · ${liqTag(f)}`,
                sort: f.vol,
            };
        },
    },
    {
        id: 'flag-40', name: 'Flag 40%+', groups: ['builder'],
        desc: 'Tight flag (k=5..15d) after >=40% pole, depth <=25%, contracting range, close above rising EMA10 & EMA20, within flag bounds.',
        run(f) {
            if (!has(f.flag40, f.ema10, f.ema10Lag3, f.ema20, f.ema20Lag3)) return null;
            const g = f.flag40;
            if (!(f.price > f.ema10 && f.price > f.ema20)) return null;
            if (!(f.ema10 > f.ema10Lag3 && f.ema20 > f.ema20Lag3)) return null;
            if (!(g.cl <= f.price && f.price <= g.ch * 1.03)) return null;
            return {
                pass: true,
                detail: `Flag ${g.k}d · Pole +${g.run.toFixed(0)}% · Depth ${g.depth.toFixed(1)}%${g.volDryUp ? ' · Dry vol' : ''} · ${liqTag(f)}`,
                sort: g.run,
            };
        },
    },
    {
        id: 'flag-htf', name: 'HTF Flag 90%+', groups: ['builder'],
        desc: 'High Tight Flag variant of Flag 40%+: minimum +90% pole over 40-day pole window with identical trend & depth rules.',
        run(f) {
            if (!has(f.flagHtf, f.ema10, f.ema10Lag3, f.ema20, f.ema20Lag3)) return null;
            const g = f.flagHtf;
            if (!(f.price > f.ema10 && f.price > f.ema20)) return null;
            if (!(f.ema10 > f.ema10Lag3 && f.ema20 > f.ema20Lag3)) return null;
            if (!(g.cl <= f.price && f.price <= g.ch * 1.03)) return null;
            return {
                pass: true,
                detail: `Flag ${g.k}d · Pole +${g.run.toFixed(0)}% · Depth ${g.depth.toFixed(1)}%${g.volDryUp ? ' · Dry vol' : ''} · ${liqTag(f)}`,
                sort: g.run,
            };
        },
    },
    {
        id: 'htf-djylab', name: 'HTF DJYLAB', groups: ['builder'],
        desc: 'Unbroken peak 10–25d back, 3–40d pole >= +100% on 1.3x+ volume, flag depth <= 25%, flag vol <= 0.75x pole vol, close near peak.',
        run(f) {
            if (!has(f.djy)) return null;
            const g = f.djy;
            return {
                pass: true,
                detail: `Pole +${g.gain.toFixed(0)}% · Depth ${g.depth.toFixed(1)}% · ${g.poleLen}d${g.nearTop ? ' · Near peak' : ` · ${g.belowPeak.toFixed(1)}% off peak`} · ${liqTag(f)}`,
                sort: g.gain,
            };
        },
    },
    {
        id: 'vcp-port', name: 'VCP (Builder Port)', groups: ['builder'],
        desc: 'Rising EMA8 > EMA21 > EMA50 (120+ bars), 60-bar pivot, base >= 10d, depth < 25%, close >= 0.88×pivot, contracting thirds d1>d2>d3, dry 10D vol. Graded BREAKING / PRIMED / FORMING.',
        run(f) {
            if (!has(f.vcp)) return null;
            const g = f.vcp;
            return {
                pass: true,
                detail: `${g.grade} · Base ${g.baseLen}d · Depth ${g.depth.toFixed(1)}% · ${liqTag(f)}`,
                sort: g.grade === 'BREAKING' ? 3 : g.grade === 'PRIMED' ? 2 : 1,
            };
        },
    },
    {
        id: 'rvol-30', name: 'RVOL 30%+ (50D)', groups: ['sun'],
        desc: 'Session volume >= 1.3x 50-day average volume (Jeff Sun daily adaptation of opening-120m RVOL > 30%).',
        run(f) {
            if (!has(f.rvol50)) return null;
            if (!(f.rvol50 >= 1.3)) return null;
            return {
                pass: true,
                detail: `RVOL ${f.rvol50.toFixed(2)}x (50D) · Chg ${f.chg >= 0 ? '+' : ''}${f.chg.toFixed(1)}% · ${liqTag(f)}`,
                sort: f.rvol50,
            };
        },
    },
];

export const GROUPS = [
    { id: 'qullamaggie', name: 'Qullamaggie' },
    { id: 'stokbee', name: 'Stockbee' },
    { id: 'setups', name: 'Setups' },
    { id: 'room', name: 'Scanner Room' },
    { id: 'builder', name: 'Builder' },
    { id: 'sun', name: 'Jeff Sun' },
];

// exported for testing
export { SCANNERS };

const resultsCache = new Map(); // id -> { exp, out }
const RESULTS_TTL = 30 * 60 * 1000;

export function listScanners() {
    return {
        groups: GROUPS,
        scanners: SCANNERS.map((s) => ({
            id: s.id, name: s.name, groups: s.groups, desc: s.desc,
            approx: s.approx || null,
            src: s.src || 'stocks',
        })),
    };
}

export function runScanner(id, opts = {}) {
    const def = SCANNERS.find((s) => s.id === id);
    if (!def) return null;
    const snap = getSnapshot();
    if (!snap) return { error: 'snapshot not ready' };
    const limit = opts.limit == null ? 500 : Math.max(1, Math.min(5000, Math.floor(Number(opts.limit)) || 500));
    const cacheKey = `${id}@${snap.asOf}@${snap.builtAt || ''}@${limit}`;
    const hit = resultsCache.get(cacheKey);
    if (hit && Date.now() < hit.exp) return hit.out;
    const rows = [];
    const source = def.src === 'etf' ? (snap.etfFeats || {})
        : def.src === 'all' ? { ...snap.feats, ...(snap.etfFeats || {}) }
        : snap.feats;
    const scannedCount = Object.keys(source).length;
    for (const sym of Object.keys(source)) {
        const f = source[sym];
        if (!f || f.price == null) continue;
        let r;
        try { r = def.run(f); } catch { continue; }
        if (r && r.pass) {
            rows.push({
                // Legacy prebuilt row fields preserved verbatim
                s: f.s,
                name: f.name,
                price: +f.price.toFixed(2),
                chg: f.chg != null ? +f.chg.toFixed(2) : null,
                dvolM: f.dvol20 != null ? +(f.dvol20 / M).toFixed(1) : null,
                relVol: f.relVol != null ? +f.relVol.toFixed(1) : null,
                detail: r.detail,
                sort: r.sort,
                // Additive Screener Pro fields (shared table, RS badge, heatmap, CSV)
                symbol: f.s,
                changePct: r2(f.chg),
                volume: f.vol ?? null,
                dollarVolume: (f.vol != null && f.price != null) ? Math.round(f.vol * f.price) : null,
                avgDollarVolume20: f.dvol20 != null ? Math.round(f.dvol20) : null,
                avgDollarVolume50: f.dvol50 != null ? Math.round(f.dvol50) : null,
                relVolume: r2(f.relVol),
                adrPct: r2(f.adr20),
                atrPct: r2(f.atrPct),
                gapPct: r2(f.gap),
                distHigh52Pct: (f.hi52 > 0 && f.price != null) ? r2((f.price / f.hi52 - 1) * 100) : null,
                newHigh52: (f.hi52 > 0 && f.dayHigh != null) ? f.dayHigh >= f.hi52 : false,
                priceVsEma20Pct: pctAbove(f.price, f.ema20),
                priceVsSma50Pct: pctAbove(f.price, f.sma50),
                priceVsSma200Pct: pctAbove(f.price, f.sma200),
                perf5: r2(f.perf5),
                perf21: r2(f.perf21),
                perf63: r2(f.perf63),
                rsRating: getRsRating(source, f.s),
                marketCap: (f.mcap != null && f.mcap > 0) ? f.mcap : null,
                sector: f.sector || null,
                industry: f.industry || null,
                etf: Boolean(f.etf),
            });
        }
    }
    rows.sort((a, b) => b.sort - a.sort);
    const out = {
        id: def.id,
        name: def.name,
        desc: def.desc,
        approx: def.approx || null,
        asOf: snap.asOf,
        source: 'EOD Snapshot',
        assetType: def.src === 'etf' ? 'etfs' : def.src === 'all' ? 'all' : 'stocks',
        scannedCount,
        count: rows.length,
        rows: rows.slice(0, limit),
    };
    resultsCache.set(cacheKey, { exp: Date.now() + RESULTS_TTL, out });
    return out;
}
