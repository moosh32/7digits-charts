# Ticket 19 QA report — finish pass (2026-12-22)

Branch: feat/polish-ticket19. No merge, no deploy.

## Fixes in this pass
1. Panel transition: animate only `flex-basis` (160ms ease-out) instead of
   `width` + `flex-basis` together, plus `contain: layout paint` on the right
   panel and side dock to isolate flex reflow. Target: wall time under the
   200ms ceiling (previously measured 244–253ms headless by Anti).
2. Screener ArrowDown/ArrowUp: when the virtual window does not scroll, only
   the `active-row` class moves (O(1)); `renderSlice()` innerHTML rebuild runs
   only when scrolling crosses the window. Target p95 <= 16ms (was 41.8ms).
3. Initial CLS: critical inline CSS now reserves app/rail/topbar/panel sizes
   before styles.css loads, and scroll containers use
   `scrollbar-gutter: stable`. Target CLS toward 0 (was 0.000552, already
   under the 0.05 spec ceiling).

## Measurements — honest status
- NOT re-measured in this pass: the local clone failed an execution-risk
  check in the agent session, so no cloned code was run, built, or tested
  locally, and no 1440px screenshots were captured here.
- CPU throttling profile: none applied (no measurement run). Gemini's
  addendum (measure under production-like throttling, report profile) still
  needs a real-browser run before merge.
- Tests/build: not run in this pass for the same reason. The polish test was
  updated for the single-property transition and two new guards
  (arrow-nav fast path, scrollbar-gutter).

## Still required before merge
- [ ] Real-browser 1440px screenshots (chart, screener, panel open/closed)
- [ ] Panel transition wall time + ArrowDown p95 measured, with CPU
      throttling profile named
- [ ] Initial CLS re-measured
- [ ] Full test suite (26 suites) + clean build proof
- [ ] Owner approval after screenshots

Preserved: full-universe screener default, every ticker clickable, clean
state default, no "Focus" in UI, no gold in UI, no new dependencies,
no chart-engine change.
