# Testing and verification plan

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

New isolated harness under `tests/e2e/`; old suites remain reference in `old/`.

- **Fixture:** each run generates a random initial dataset (workspaces, sidebar presets, placeholder markdown notes) via `tests/support/fixtures.mjs`; tests assert against the generated fixture and report its seed.
- **Boot/state:** first install/no data, normal load, migration, restart, disable/enable, corrupt `data.json` dated backup/regeneration, missing/corrupt native workspaces.
- **Workspaces:** switch/cycle/recent, create/rename/reorder/delete, close-on-empty, tab open/close/move across workspaces, active leaf and cursor/scroll restoration, identical-layout fast path, deferred tabs remain deferred.
- **Sidebar:** select/cycle/create/rename/reorder/delete, add/pick/reveal/open pane, open/width/dimensions, active tab and main-focus preservation, preserve unmanaged leaves without autosave bloat, global search routing, local graph settings close patch, mobile reserved preset.
- **UI:** unified picker modes/symbols/indent/hints/hover-X/keybinds/create/rename/reorder/delete, HUD geometry, status-bar menus, native settings groups/subpage, reset plugin state, error-bundle export.
- **Failure paths:** missing view creator skip + toast IDs, apply failure restore, persistence failure restore/toast, no incremental rollback, missing/corrupt native workspaces.
- **Assertions:** check model plus visible DOM/active header/active leaf/focus/scroll, not only serialized layout.
- **Timing baseline:** every E2E test is wrapped in `ctx.time(name, fn)` and each action in `ctx.action`/`ctx.actionEval`; the runner prints `TIME` lines, appends per-action/per-test results to `artifacts/e2e-timings.log`, and writes full JSON to `artifacts/e2e-timings-<timestamp>.json`. There are no performance gates.

### 5. Real-plugin compatibility matrix

Separate from the core E2E suite, driven by `docs/research/sidebar-plugin-source-study.md`:
- All identified sidebar plugins are candidates, but first verify each can be opened/used without a giant onboarding/setup flow; exclude or defer setup-heavy plugins.

- install pinned versions of high-risk sidebar plugins in an isolated vault
- verify placement-only behavior, preserved unmanaged/companion leaves, no duplicate leaf churn, scroll/cursor restoration where applicable
- record accepted limitations explicitly rather than maintaining per-plugin compatibility lists

## Discipline adopted from the Vim Motions comparison

- **CI gate:** minimal workflow running build, typecheck, unit, smoke, and headless E2E; typecheck tests/config as well as `src`.
- **Test quality controls:** negative controls for important assertions (confirm the test fails when behavior is deliberately broken), vacuity checks, and no source-text/echo assertions.
- **Flake inventory:** track and quarantine flaky tests with evidence; deterministic wait helpers instead of sleeps.
- **Reproducible fixtures:** deterministic temp vault/profile and pinned plugin versions; keep artifacts on failure.
- **Observability:** every failure has an error bundle/debug log path and screenshot/artifact where relevant.
- **Keep Omux lightweight:** zero runtime dependencies, local isolated harness, no broad compatibility framework before concrete failures; adopt release/version automation only when the test suite is stable.

## Execution order

1. Unit + build (`bun run verify:fast`).
2. Smoke + old-data migration check.
3. Benchmark harness and baseline metrics.
4. Fresh E2E core flows.
5. Fault-injection and real-plugin compatibility matrix.
6. CI gate and release/versioning automation.

## Current status

- Unit, build, smoke, and old-data migration checks pass.
- Initial fresh E2E core suite is written under `tests/e2e/` with random generated fixtures, per-test/per-action timing output, JSON artifacts, and `artifacts/e2e-timings.log`.
- General benchmark harness `tests/bench/run.mjs` uses the deterministic 8-workspace/6-tab/3-preset/12-note fixture.
- Existing old suites live in `old/` as reference only.
