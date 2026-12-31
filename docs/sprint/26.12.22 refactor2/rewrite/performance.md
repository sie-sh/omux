---
updated: 2026-12-30
---

# Performance and benchmark plan

## Implemented workspace/sidebar optimizations

- **Deferred loading:** `reconcileTree` loads the current leaf of each tabs group after reconcile by default (`loadDeferred?: boolean`, default `true`); workspace and sidebar applies use the default. The focused main leaf is also loaded with `loadIfDeferred()` before activation.
- **Transition suppression:** workspace and sidebar apply wrap their DOM mutation with `.app-container.no-transition` (Obsidian’s CSS hook) and keep it for 500ms after apply, suppressing tab-row transitions during switches.
- **Workspace motion guard:** `src/host/switch-motion.ts` makes smooth main-tab scroll instant, suppresses sliding/visibility updates during reconciliation, finishes header WAAPI animations immediately, and finalizes geometry/stacked scroll once before verification; wrappers restore in `finally`.
- **Fast path:** `applyWorkspace` scans live leaves and compares canonical workspace shape. If the target tree already matches, it skips `reconcileTree` and only updates bindings/focus.
- **Reuse policy:** `applyWorkspace` accepts `reuse: "exact" | "signature" | "viewType"` (default `"viewType"`). Stable-ID matches run first, then exact `type|file` signature fallback, then same-`viewType` leaf reuse with parallel `setViewState` updates.
- **Batched side effects:** `reconcileTree` has `requestResize?: boolean` (default `true`). Workspace uses the default; sidebar passes `false` for both side reconciles and requests resize once after apply.
- **Sidebar reuse/no-op:** `ObsidianHost.bindSidebarLeavesByOccurrence` maps target IDs onto live leaves by stable ID then view-type occurrence. Unchanged side trees skip `reconcileTree`; resize/native layout saving runs only when structure, open state, or width changed. Reconcile skips tab recompute/header cleanup for unchanged tabs and calls `loadIfDeferred()` only for actually deferred leaves.
- **Lightweight pane capture:** scroll capture reads only leaf root, direct children, `.view-content` and direct children, `.cm-scroller`, and `.markdown-preview-view`; no full descendant or shadow-DOM walk. Cursor/ephemeral state comes from `getEphemeralState()`/deferred `estate`.
- **Commit path:** `OperationCoordinator` serializes operations, deep-clones the document snapshot before each operation, runs host apply/verify, saves `data.json` once, and writes the native mirror post-commit. Apply, verification, or persistence failures restore the document snapshot and live/session state and report a Notice; there is no background persistence or targeted partial rollback.

## Benchmark plan

Create a fresh isolated headless benchmark harness under `tests/bench/` (separate from E2E):

1. Seed a temp vault with the deterministic fixture in `tests/support/fixtures.mjs`: 8 workspaces, 6 tabs each, 3 sidebar presets, 12 placeholder notes.
2. Run against the current build; track general metrics over time (no old-build baseline required). Fixture defaults: `tests/bench/run.mjs`.
3. Measure with `performance.now()` inside Obsidian:
   - `workspaces.load` median/p95 (same-layout fast path and different-layout switch)
   - `sidebars.select` median/p95
   - phase timing from debug logs: capture, match, reconcile, active leaf readiness, pane restore, scheduled persist/mirror
   - counts: reused leaves, created leaves, detached leaves, `loadIfDeferred` calls, deferred leaves remaining deferred
   - `capturePaneState` cost per leaf
4. Assert invariants: no plugin error entries, expected main/sidebar leaves, non-focused deferred tabs stay deferred, active leaf focused.
5. Run each measurement multiple times after warmup; report median/p95; keep the harness deterministic and local.

## Initial baseline

`bun run bench` against the deterministic 8-workspace/6-tab/3-preset/12-note fixture recorded (at that checkpoint; timings are not gates):
- workspace switch median 27.2ms, p95 29.4ms
- sidebar select median 26.1ms, p95 28.9ms
- 0 plugin errors

Logs: `artifacts/bench.log`, per-run `artifacts/bench-<timestamp>.json`. E2E action/test timings are logged to `artifacts/e2e-timings.log`.

## Verification order

1. Unit tests and build.
2. Smoke test against copied old `data.json` + `.obsidian/workspaces.json`.
3. E2E per-test timing baseline (no performance gates; timings are recorded as evidence).
4. Benchmark harness for general performance metrics over time.
5. E2E runs for workspace/sidebar/picker/settings (`tests/e2e/run.mjs`) and fault regressions (`tests/e2e/run-faults.mjs`).
6. Real-plugin compatibility matrix from `docs/research/sidebar-plugin-source-study.md`.
