# Rewrite implementation plan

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
- [x] Fast path, reuse policy, deferred-load avoidance, lightweight pane capture, background persistence, targeted rollback.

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
- [x] Rewrite docs under `docs/sprint/refactor2/rewrite/`; research docs under `docs/research/`.

## Remaining

### Testing/devops workstreams
- [ ] Fresh E2E suites for lifecycle/faults, workspace, sidebar, UI/picker/settings/HUD, mobile.
- [ ] Negative-control/vacuity checks, flake inventory, deterministic waits.
- [ ] General benchmark phase instrumentation and metrics trend.
- [ ] Real-plugin compatibility matrix: screen all identified sidebar plugins for easy open/no giant setup.
- [ ] CI gate and release/versioning automation (after suite is stable).

### Performance follow-up
- [ ] Add phase timing logs/benchmark breakdown for capture, match, reconcile, active readiness, restore, persistence.
- [ ] Evaluate remaining reconcile batching opportunities after benchmark baseline.
- [ ] Review creation/restoration parallelism beyond current parallel `setViewState`.

### Final verification
- [ ] Full unit + smoke + E2E + benchmark pass.
- [ ] Verify `old/` excluded from build/tests.
- [ ] Deploy via `bun run deploy` after green suite.
