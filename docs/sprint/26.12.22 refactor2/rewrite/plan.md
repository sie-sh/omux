---
updated: 2026-12-30
---

# Rewrite implementation plan

> **Implementation record.** Current architecture is in [Architecture overview](../../../architecture/overview.md); current commands/test layout are in [Development and testing](../../../architecture/development.md). The checklist below reflects the rewrite, with remaining future work called out explicitly.

## Completed

### Phase 0: Clean-room setup
- [x] Moved old implementation and tests into `old/`; excluded from build/test.
- [x] Kept sidebar/preset terminology and existing `omux:sidebar:*` command IDs.
- [x] First implementation capture: workspace full `viewState`; sidebar placement-only (`id`, `viewType`).
- [x] Default error-bundle transport: copy + download.

### Phase 1: Shared model and persistence
- [x] Shared tree/surface/collection/cache types.
- [x] Canonicalizer split from versioned migration.
- [x] v2 migration preserving workspace setup, sidebar presets, settings, recency.
- [x] First-install seeding from native main workspaces + live sidebar capture.
- [x] Corrupt `data.json` dated backup/regeneration; missing/corrupt native workspaces.
- [x] Session log file, internal error storage, error-bundle export.
- [x] Unit/smoke/migration tests for the above.

### Phase 2: Shared runtime
- [x] Serialized sidebar operations, pre-apply snapshot/abort, restore previous state.
- [x] Shared `LeafCache` keyed by stable leaf ID.
- [x] Shared reconciler with load/resize options, capability handling.
- [x] Native toast/error helper; missing view creator skip + toast IDs.
- [x] Unit/fault/smoke checks.

### Phase 3: Workspace
- [x] One capture and one apply path; full `viewState`/pinned/bindings/activeLeafId/cache.
- [x] Workspace manager operations, autosave, close-on-empty, tab moves, cycle.
- [x] Native `.obsidian/workspaces.json` mirror writes main/active shape.
- [x] Fast path, reuse policy (`exact`/`signature`/`viewType`), deferred loading of current tabs, lightweight pane capture, coordinator snapshot/rollback.

### Phase 4: Sidebar
- [x] One capture/apply path with left/right surfaces, stable IDs, open/width/dimensions, cache.
- [x] Registry/live-view pane discovery replacing hardcoded catalog.
- [x] Exact-ID reuse on apply; strict sidebar apply and native `workspace.json` layout save.
- [x] Removed old transaction/runner/applier duplication and occurrence cache.
- [x] Mobile reserved preset, unique panes, search routing, local graph close patch, focus guard.

### Phase 5: UI/settings/docs
- [x] Native settings definitions with Sidebar/General/Keybinds page/Advanced.
- [x] Reset plugin state with confirmation/backup.
- [x] Picker indentation, subdued hints, hover-only close, keybinds.
- [x] Rewrite docs under `docs/sprint/26.12.22 refactor2/rewrite/`; research docs under `docs/research/`.

## Remaining

### Testing/devops workstreams
- [x] Unit/build/typecheck gates and pure unit suite (`bun run verify:fast`).
- [x] E2E runners: `tests/e2e/run.mjs` (`suites/core.mjs`, `suites/startup.mjs`) and `tests/e2e/run-faults.mjs` (`suites/faults.mjs`), with failure diagnostics and timing artifacts.
- [x] Flake inventory and testing rules (`tests/flaky-inventory.md`, `docs/architecture/development.md`).
- [x] Benchmark harnesses: `tests/bench/run.mjs` and `tests/bench/workspace-switch/`.
- [ ] Real-plugin compatibility matrix: screen all identified sidebar plugins for easy open/no giant setup.
- [ ] CI gate and release/versioning automation (after suite is stable).

### Performance follow-up
- [x] Phase timing logs in sidebar/workspace debug output and benchmark harnesses.
- [x] Sidebar resize batching: per-side reconcile disables resize and the host requests it once after apply.
- [ ] Review creation/restoration parallelism beyond the current parallel `setViewState` path.

### Final verification
- [x] Current build/test configs exclude `old/` (`tsconfig*.json`; unit runner ignores `old/**`).
- [ ] Full release verification (`bun run verify:fast`, `bun run test:e2e`, `bun tests/e2e/run-faults.mjs`) and deploy after green.
