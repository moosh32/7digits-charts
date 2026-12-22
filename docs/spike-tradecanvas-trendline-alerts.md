# Ticket 19 Spike Report — TradeCanvas Evaluation & Sloped Trendline Alert Feasibility

**Date:** 2026-12-22  
**Branch:** `feat/polish-ticket19`  
**Scope:** Evaluation & architecture spike ONLY. Zero chart-engine swap, zero new dependencies installed.

---

## 1. Executive Recommendation (One Clear Call)

**Recommendation: KEEP `@luxalgo/vela` (do NOT swap to TradeCanvas) and implement sloped trendline EOD alerts natively inside `worker/lib/alerts.mjs` + `public/js/chart.js`.**

Why:
1. **Equal drawing coverage today:** Both `@luxalgo/vela` v0.8.1 (already deployed) and `@tradecanvas/chart` v3.17.1 ship **76 built-in drawing tools** with full JSON anchor serialization (`{ id, type, anchors: [{ time, price }, ...] }`).
2. **Pine Script v5/v6 incompatibility is a dealbreaker:** 7-DIGITS relies on `@luxalgo/vela-pinets` + `pinets` for user Pine overlays, Pine-as-Scan, and manual trade-plan `hline()` right-axis labels. TradeCanvas does **not** run Pine Script (`@tradecanvas/script` is a separate TypeScript bar-by-bar DSL). Swapping engines would force rewriting Pine overlays, Plan overlays, multi-pane `Layout7D`, and drawing persistence (**~80–120 engineering hours** + high regression risk).
3. **TradeCanvas drawing alerts are client-side only:** TradeCanvas's `AlertManager.addDrawingAlert()` runs in browser memory on live ticks — it does **not** solve server-side EOD evaluation when the browser tab is closed (our Cloudflare Worker + daily snapshot architecture).
4. **Native sloped trendline alerts on Vela take ~14–18 hours** with zero new dependencies, zero Pine regressions, and full server-side persistence.

---

## 2. TradeCanvas (`bonguynvan/tradecanvas`) vs. Current Stack (`@luxalgo/vela`)

Verified directly from `github.com/bonguynvan/tradecanvas` (`v3.17.1`, pushed `2026-12-21`) and local `node_modules/@luxalgo/vela` (`v0.8.1`) + Vite build output.

| Dimension | Current: `@luxalgo/vela` v0.8.1 + `vela-pinets` + `pinets` | Candidate: `@tradecanvas/chart` v3.17.1 |
|---|---|---|
| **Drawing Tools** | **76 built-in tools** (`trendline`, `hline`, `ray`, `extendedline`, `parallelchannel`, `fibretracement`, `anchoredvwap`, `fixedrangevp`, `position`, Gann, Elliott, harmonics, annotations). Serialized via `drawings.toJSON()` / `fromJSON()`. | **76 built-in tools** (`trendLine`, `horizontalLine`, `ray`, `extendedLine`, `parallelChannel`, `fibRetracement`, `anchoredVWAP`, `volumeProfileRange`, `riskReward`, Gann, Elliott, harmonics, annotations). |
| **Sloped Trendline Alerts** | Not built-in. Currently `extractHlineAlertsFromDrawings()` in `worker/lib/alerts.mjs` supports `hline` only; trendlines are marked pending. However, Vela already exposes `anchors: [{ time, price }]` and `drawing:added`/`changed`/`removed` events. | Built-in client-side `AlertManager.addDrawingAlert(drawingId, condition, options)` backed by `DrawingManager.priceAt(id, time, viewport)` (linear & log-scale interpolation), `onBarClose`, `oncePerBar`, `DrawingAlertStash` undo sync. **Browser-only** (no server/Worker runner). |
| **Pine Script Support** | **Full Pine v5/v6** via `@luxalgo/vela-pinets` + `pinets` (used for indicators, custom Pine Editor, Pine-as-Scan, and manual Trade Plan `hline()` right-axis overlays). | **None.** Ships custom JS/TS `@tradecanvas/script` DSL. Cannot execute TradingView Pine Script v5/v6. |
| **Bundle Size (min+gzip)** | Full 7-screen app + Vela + PineTS = **566.67 kB gzip** (`2,117 kB` raw JS; Vela `dist/` is ~2.0 MB raw across chunks + PineTS). | Headless `Chart` = **176 kB gzip**; Full `ChartWidget` = **315 kB gzip**; lazy WebGL renderer = **18 kB gzip**. Zero runtime deps. Adding alongside PineTS would increase total bundle by ~180–320 kB unless Vela is fully replaced. |
| **License** | **Apache-2.0** (`@luxalgo/vela`). Permissive, commercial-safe, patent grant. | **MIT** (`@tradecanvas/chart`). Permissive, commercial-safe, zero branding requirement. |
| **Maintenance & Bus Factor** | Backed by LuxAlgo org; stable npm packages (`@luxalgo/vela`, `@luxalgo/vela-pinets`). | Very active release cadence (`v3.10.0` → `v3.17.1` in Dec 2026; 3,000+ unit tests; 173 GitHub stars), **bus factor = 1** (`bonguynvan`: 1,892 of 2,068 commits; 99% of human commits). |
| **Integration Hours** | **0h** baseline; **~14–18h** to add native sloped trendline alerts (server + UI + drag sync) on existing Vela engine. | **~80–120h** for full chart engine swap (rewrite `Layout7D` multi-pane host, Swing HUD, Plan overlays without Pine `hline`, drawing JSON migration, 5-theme sync, Pine Script replacement/re-architecture, full QA). **~25–35h** if only trying to embed TradeCanvas as a secondary chart (violates single-engine discipline & bloats bundle). |

---

## 3. Sloped Trendline Alert Feasibility (Native Design on Current Architecture)

Because 7-DIGITS evaluates alerts server-side in Cloudflare Worker / Node (`worker/lib/alerts.mjs`) against the daily EOD snapshot (and can later accept intraday bars without changing the math), sloped trendline alerts are cleanly feasible without swapping chart engines.

### 3.1 Interpolation per Bar (Linear vs. Log Scale, Time-Index vs. Calendar Time)
A trendline is anchored by two points $A = (t_1, p_1)$ and $B = (t_2, p_2)$ with $t_1 \neq t_2$, plus optional extension flags (`extendLeft`, `extendRight`; rays extend right by default).

- **Critical detail — Bar-index vs. calendar timestamp:** On daily/weekly stock charts, weekends and market holidays are collapsed on the x-axis. Interpolating linearly in **calendar seconds** causes a visible drift on Mondays vs. Fridays compared to the line drawn on screen!
  - **Correct formula (trading-session / bar-index domain):** Map $t_1, t_2, t_{\text{eval}}$ onto ordered trading-bar indices $(x_1, x_2, x)$ using the symbol's bar array (or US trading-calendar business-day count excluding `data/market-holidays.json` when projecting past the last bar):
    $$u = \frac{x - x_1}{x_2 - x_1}$$
  - **Segment bounds check:** If `extendRight === false` and $u > 1$ (or `extendLeft === false` and $u < 0$), the line does **not** exist at bar $x$ → return `null` (skip silently, never misfire, matching TradeCanvas's `priceAt` behavior).
  - **Linear price scale:**
    $$L(x) = p_1 + u \cdot (p_2 - p_1)$$
  - **Logarithmic price scale** (when chart pane uses log scale, stored as `scale: 'log'` on the alert):
    $$L_{\log}(x) = \exp\!\big(\ln p_1 + u \cdot (\ln p_2 - \ln p_1)\big), \quad p_1, p_2 > 0$$
  - Guardrails: reject $x_1 = x_2$ (vertical line — not a sloped price level) and non-finite or $\le 0$ projected levels.

### 3.2 EOD vs. Intraday Evaluation Semantics
| Mode | Data Available | Crossing Condition | Honesty / Cadence Contract |
|---|---|---|---|
| **EOD Snapshot (current prod)** | Daily `prevClose`, `dayHigh`, `dayLow`, `close` (in `scan-snapshot.json`) + `asOf` session date | Compute $L(x_{\text{prev}})$ on prior session and $L(x_{\text{cur}})$ on current session: <br>• **`trend_up` (breakout above line):** `prevClose < L(prev)` AND (`dayHigh >= L(cur)` for wick-touch OR `close >= L(cur)` for confirmed close-above, configurable via `onBarClose`).<br>• **`trend_down` (breakdown below line):** `prevClose > L(prev)` AND (`dayLow <= L(cur)` OR `close <= L(cur)`). | Evaluated **once daily** after snapshot refresh; labeled explicitly `EOD daily · not real-time`. |
| **Intraday (future optional)** | Live tick / 1m–60m forming bar `(barTime, price)` | Track last signed side `side = Math.sign(price - L(barTime))` in alert state. Fire only on sign transition (`-1 → +1` for `trend_up`, `+1 → -1` for `trend_down`). If `onBarClose: true`, evaluate only when `barTime` advances to the next bar (prevents wick false positives). | Requires streaming quote feed or scheduled intraday Worker cron (explicitly out of scope for Ticket 19). |

### 3.3 Drag Behavior (Keeping Chart Drawings & Server Alerts in Sync)
When a user drags a trendline anchor or translates the entire line on the chart:
1. Vela emits `drawing:changed` (already wired at `public/js/chart.js:81`).
2. Look up linked alerts by `alert.drawingId === drawing.id`.
3. **Debounce sync (`300ms` after pointerup / `drawing:changed`)** so dragging smoothly at 60fps never spams `PUT /api/alerts/:id`.
4. Send updated `{ anchors: [p1, p2], extendRight, scale }` to `PUT /api/alerts/:id`.
5. **Re-arming rule (matches existing `worker/lib/alerts.mjs:232`):** Updating anchor geometry resets `createdAsOf = currentSnapshotAsOf`, `lastCheckedAsOf = null`, and recomputes `lastSide = Math.sign(currentPrice - L(now))` so dragging a line *across* the current candle does **not** immediately misfire on stale data — it arms cleanly for the next bar/session!
6. **Delete & Undo parity:** Deleting a drawing with linked alerts prompts or removes linked alerts (`DELETE /api/alerts/:id`); stashing removed alert payloads in memory for `Ctrl+Z` undo (same pattern as TradeCanvas's `DrawingAlertStash`) prevents accidental alert loss.

### 3.4 Preventing Double Alerts (Idempotency & Deduplication)
To guarantee **zero double alerts** across manual checks, cron retries, drags, and repeat rules:
1. **Per-session evaluation watermark (`lastCheckedAsOf`):** Already implemented in `worker/lib/alerts.mjs:139` — an alert is evaluated at most once per unique snapshot `asOf` date (`if (!force && a.lastCheckedAsOf === asOf) continue`).
2. **Per-bar fire key (`lastFiredBarKey`):** Store `lastFiredBarKey = "${symbol}:${timeframe}:${barDate}"` on the alert. Even under `repeat: 'daily'` or future intraday `oncePerBar`, an alert cannot fire twice on the same bar/session.
3. **Creation-bar guard (`createdAsOf`):** Already implemented in `worker/lib/alerts.mjs:140` (`asOf <= a.createdAsOf` skipped), preventing an alert placed on today's EOD chart from firing immediately on today's snapshot.
4. **Side-state transition requirement (`lastSide`):** Require a real crossing from one side of the sloped line to the other (`prevSide === -1 && curSide >= 0` for `trend_up`), rather than firing repeatedly every day price remains above an ascending line.
5. **One-shot auto-disarm:** Default `repeat: 'once'` transitions `status: 'active' → 'fired'` atomically before persisting to KV/store, and Discord webhook dispatch deduplicates on `event.id` (`alertId + barKey`).

---

## 4. Estimated Implementation Plan (If Approved for a Future Ticket)

| Step | Scope | Est. Effort |
|---|---|---|
| 1 | Pure trendline interpolation module (`worker/lib/trendline-math.mjs`: trading-day index mapping, linear/log interpolation, extension bounds, crossing detection + unit tests) | 4–5h |
| 2 | Extend `worker/lib/alerts.mjs` (`trend_up` / `trend_down` types, `drawingId` link, `lastSide` + `lastFiredBarKey` idempotency, `extractTrendlineAlertsFromDrawings()`) | 4–5h |
| 3 | Wire `public/js/chart.js` + `public/js/alerts.js` (context action "Add Alert on Trendline", 300ms debounced drag sync, delete/undo sync, right-panel Alerts badge) | 6–8h |
| **Total** | **Native sloped EOD trendline alerts on Vela (zero new deps)** | **14–18h** |
