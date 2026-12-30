---
updated: 2026-12-30
---

# Testing and verification plan

> **Status:** this is the rewrite testing record. Current commands and test layout live in [Development and testing](../../../architecture/development.md); test layers below are target coverage, with landed coverage summarized under [Current status](#current-status). Remaining work is the real-plugin compatibility matrix and CI/release automation.

## Goals

- Verify model/DOM truth, not just `getLayout()` or internal state.
- Keep all tests isolated: temporary vault, temporary Obsidian profile/runtime, never the user's vault or running app.
- Make failures diagnosable through error bundles, debug logs, and artifacts.
- Verify performance with general metrics over time, not a comparison against the old implementation.

## Test layers

### 1. Unit tests (`tests/unit/`)

Fast pure checks, no Obsidian runtime:

- migration v1 → v2, preservation of workspace/sidebar/settings/recency data
- tree canonicalization, sidebar filtering, workspace tree operations
- workspace matching/shape helpers and reuse policies
- leaf cache, cycle queue, picker keybinds, logging/error bundle
- invariants for empty/degenerate trees, duplicate panes, missing fields

### 2. Smoke tests (`tests/smoke/`)

Isolated headless Obsidian with copied old `data.json` and `.obsidian/workspaces.json`:

- plugin loads and initializes with zero error entries
- expected workspaces, active workspace, presets, active preset
- expected main leaf count and no duplicate/transient tab creation
- migration check against the real old data shape

### 3. Performance benchmarks (`tests/bench/`)

Separate manual harness, not part of normal unit test runs:

- deterministic synthetic vault: N notes, multiple workspaces, tabs, sidebar presets
- warmup + repeated iterations; report median/p95
- measure workspace `load` and sidebar `select` latency
- phase timings: capture, match, reconcile, active leaf readiness, pane restore, scheduled persistence/mirror
- counts: reused leaves, created leaves, detached leaves, `loadIfDeferred` calls, deferred leaves still deferred, `capturePaneState` cost
- invariants: zero plugin errors, expected leaf counts, focused main leaf correct, non-focused deferred tabs remain deferred
- track metrics/regressions over time; no old-build comparison required

### 4. Fresh E2E suite (`tests/e2e/`)

Target coverage; current landed coverage is listed under [Current status](#current-status). New isolated harness under `tests/e2e/`; old suites remain reference in `old/`.

- **Fixture:** each run generates a random initial dataset (workspaces, sidebar presets, placeholder markdown notes) via `tests/support/fixtures.mjs`; tests assert against the generated fixture and report its seed.
- **Boot/state:** first install/no data, normal load, migration, restart, disable/enable, corrupt `data.json` dated backup/regeneration, missing/corrupt native workspaces.
- **Workspaces:** switch/cycle/recent, create/rename/reorder/delete, close-on-empty, tab open/close/move across workspaces, active leaf and cursor/scroll restoration, identical-layout fast path, deferred tabs remain deferred.
- **Sidebar:** select/cycle/create/rename/reorder/delete, add/pick/reveal/open pane, open/width/dimensions, active tab and main-focus preservation, strict preset apply (unrepresented leaves removed), native `workspace.json` save, global search routing, local graph settings close patch, mobile reserved preset.
- **UI:** unified picker modes/symbols/indent/hints/hover-X/keybinds/create/rename/reorder/delete, HUD geometry, status-bar menus, native settings groups/subpage, reset plugin state, error-bundle export.
- **Failure paths:** missing view creator skip + toast IDs, apply failure restore, persistence failure restore/toast, no incremental rollback, missing/corrupt native workspaces.
- **Assertions:** check model plus visible DOM/active header/active leaf/focus/scroll, not only serialized layout.
- **Timing baseline:** every E2E test is wrapped in `ctx.time(name, fn)` and each action in `ctx.action`/`ctx.actionEval`; the runner prints `TIME` lines, appends per-action/per-test results to `artifacts/e2e-timings.log`, and writes full JSON to `artifacts/e2e-timings-<timestamp>.json`. There are no performance gates.

### 5. Real-plugin compatibility matrix

Separate from the core E2E suite, driven by `docs/research/sidebar-plugin-source-study.md`:
- All identified sidebar plugins are candidates, but first verify each can be opened/used without a giant onboarding/setup flow; exclude or defer setup-heavy plugins.

- install pinned versions of high-risk sidebar plugins in an isolated vault
- verify placement-only behavior, strict preset apply, no duplicate leaf churn, scroll/cursor restoration where applicable
- record accepted limitations explicitly rather than maintaining per-plugin compatibility lists

## Discipline adopted from the Vim Motions comparison

- **CI gate:** minimal workflow running build, typecheck, unit, smoke, and headless E2E; typecheck tests/config as well as `src`.
- **Test quality controls:** negative controls for important assertions (confirm the test fails when behavior is deliberately broken), vacuity checks, and no source-text/echo assertions.
- **Flake inventory:** track and quarantine flaky tests with evidence; deterministic wait helpers instead of sleeps.
- **Reproducible fixtures:** deterministic temp vault/profile and pinned plugin versions; keep artifacts on failure.
- **Observability:** every failure has an error bundle/debug log path and screenshot/artifact where relevant.
- **Keep Omux lightweight:** zero runtime dependencies, local isolated harness, no broad compatibility framework before concrete failures; adopt release/version automation only when the test suite is stable.

## Historical workstreams and fan-out plan

The first-wave fan-out below landed as the shared suites and runners described in the current status. It is kept as the delegation record.

The lane-local suite filenames below were planned names; the landed suites are `suites/core.mjs`, `suites/startup.mjs`, and `suites/faults.mjs`.

Wave 1 (parallel, disjoint file ownership):

- **Agent A — lifecycle/faults E2E:** `tests/e2e/suites/lifecycle.mjs`, `faults.mjs`: first install, migration, restart/disable-enable, corrupt data backup/regeneration, missing/corrupt native workspaces, reset, missing view creator, apply/persist failure.
- **Agent B — workspace E2E:** `tests/e2e/suites/workspaces.mjs`: switch/cycle/recent, CRUD/reorder, close-on-empty, tab moves, focus/scroll/cursor, fast path, deferred tabs remain deferred, reuse policies.
- **Agent C — sidebar E2E:** `tests/e2e/suites/sidebars.mjs`: CRUD/select/cycle, add/pick/reveal/open pane, open/width/dimensions, active tab/main focus, strict apply/no bloat, native layout save, search route, localgraph close, mobile preset.
- **Agent D — UI E2E:** `tests/e2e/suites/ui.mjs`: picker modes/symbols/indent/hints/hover-X/keybinds/CRUD, HUD, status bar, native settings pages, reset, error bundle, early-load picker.
- **Agent E — benchmark instrumentation:** phase timings and counters in `tests/bench/` and plugin debug hooks (single owner for production instrumentation).
- **Agent F — real-plugin matrix:** separate ignored harness; all identified sidebar plugins screened for easy-open/no giant onboarding, pinned versions, placement-only behavior.
- **Agent G — quality audit:** negative-control/vacuity checks, flake inventory, deterministic wait audit; read-only findings first.

Shared contracts:
- Harness API (`ctx.time`, `ctx.action`, `ctx.actionEval`, `ctx.evalJs`, `ctx.runCommand`, `ctx.waitFor`, `ctx.fixture`, `ctx.timings`) is owned by top-level integration.
- Each suite exports `run(ctx)` and touches only its own file; top-level owns `harness.mjs`, `run.mjs`, and `package.json`.
- Fault injection starts via test-side eval/monkeypatch; production hooks only if necessary and owned by one agent.
- Each run appends timing/log artifacts; every test and action records timings; no performance gates.

Wave 2: integrate suites, run full E2E/bench, fix failures, record baseline logs.
Wave 3: CI gate, release/versioning automation, docs cleanup, final verification/deploy.

## Execution order

1. Unit + build (`bun run verify:fast`).
2. Smoke + old-data migration check.
3. Benchmark harness and baseline metrics.
4. Fresh E2E core flows.
5. Fault-injection and real-plugin compatibility matrix.
6. CI gate and release/versioning automation.

## Current status

- `bun run verify:fast` covers build, source/test/config typechecks, and the pure unit suite (migration, planners, storage, coordinator, queues, picker, diagnostics, fault regressions).
- E2E runs are split: `bun run test:e2e` builds fresh `main.js` then runs `tests/e2e/run.mjs` (`suites/core.mjs`, `suites/startup.mjs`); `tests/e2e/run-faults.mjs` builds by default and runs `suites/faults.mjs`; `bun run test:e2e:stress` runs `tests/e2e/run-stress.mjs` (`suites/stress.mjs`) against the 10-workspace complex stress fixture with sequential next/previous walks, coalesced bursts, and failure recovery. All use generated isolated fixtures.
- Timing/failure artifacts are wired: `artifacts/e2e-timings.log`, `artifacts/e2e-timings-*.json`, `artifacts/e2e-failures/`, `artifacts/fault-e2e-*.json`, and `artifacts/e2e-stress-*.json`.
- Benchmarks live in `tests/bench/run.mjs` (deterministic 8-workspace/6-tab/3-preset/12-note fixture), `tests/bench/workspace-switch/` (strategy harness with baseline, instant-stacked, CSS-transition, WAAPI, and change-layout methods; findings in `docs/research/workspace-switch-strategies.md`), and `tests/bench/sidebar-switch/` (sidebar apply strategy comparison plus high-volume and injected-failure stress; findings in `docs/research/sidebar-switch-strategies.md`).
- `old/` remains reference-only and is excluded from unit/test typecheck paths.
- Remaining/future: real-plugin compatibility matrix and CI/release automation; broader cross-platform coverage.
