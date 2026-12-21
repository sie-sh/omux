# Rewrite implementation plan

## Phase 0: Start clean-room rewrite

- [ ] Review `docs/rewrite/spec.md`; no further product decisions required.
- [ ] Move existing implementation files into `old/` at repo root; leave untouched and exclude from build/tests.
- [ ] Confirm sidebar terminology everywhere; keep `omux:sidebar:*` command IDs.
- [ ] Confirm first-implementation capture payload: workspace full `viewState`; sidebar placement-only (`id`, `viewType`).
- [ ] Default error-bundle transport to copy + download.

## Phase 1: Shared model and persistence

- [ ] Add shared `TreeNode`, `SurfaceLayout`, collection, and cache types.
- [ ] Add one canonicalizer and split it from versioned migration.
- [ ] Bump persisted data version and implement migration for the rewrite schema, preserving current workspace setup from existing `data.json`.
- [ ] Implement first-install seeding: native main workspaces + live sidebar capture.
- [ ] Implement corrupted-data dated backup and regeneration path.
- [ ] Implement missing/corrupt native workspaces handling.
- [ ] Implement internal session log file, error capture, and error-bundle export.
- [ ] Add tests for migration of current workspace setup, canonicalization, seeding, backup/recovery, native workspace handling, and logging.

## Phase 2: Shared runtime

- [ ] Implement shared operation coordinator (exclusive queue, applying/dirty guard, pre-apply snapshot, abort/restore).
- [ ] Implement shared `LeafCache` keyed by stable leaf ID with cursor/scroll capture/restore.
- [ ] Keep/shared `reconcileTree`; add view-creator preflight, preserve unrepresented leaves, safe empty-group handling, deferred-load waits, and verified apply hooks.
- [ ] Implement native toast helper and central error path; missing view creators skip + toast IDs.
- [ ] Add unit/fault-injection tests for queue, cache, reconcile safety, preserve-unrepresented behavior, and error reporting.

## Phase 3: Workspace rewrite

- [ ] Implement one workspace capture (placement + viewState/pinned + bindings + activeLeafId + deep cache).
- [ ] Implement one workspace apply (plan, reconcile, focus, cache restore, verify).
- [ ] Rewrite workspace manager operations, autosave, close-on-empty, tab moves, and cycle.
- [ ] Fix native `.obsidian/workspaces.json` mirror to write verified workspace-relevant changes only and not copy live sidebars/ribbon/floating.
- [ ] Update workspace tests and E2E coverage.

## Phase 4: Sidebar rewrite

- [ ] Implement one sidebar capture (left/right placement + stable IDs + bindings + active tab per tabs group/side + open/width policy + deep cache for all leaves).
- [ ] Implement one sidebar apply (placement-only leaves, preserve unrepresented leaves, open/width/dimensions, keep main focus, preserve active tab, cache restore, verify).
- [ ] Replace hardcoded pane catalog/file-bound lists with registry/live-view discovery and fallback.
- [ ] Implement stable ID bindings and exact-match reuse only (same stable ID + `viewType`).
- [ ] Remove transaction/runner/applier duplicate layering and old occurrence cache.
- [ ] Preserve mobile reserved preset, unique pane behavior, global search routing, transient-change guards.
- [ ] Update sidebar verifier and tests.

## Phase 5: UI, settings, and docs

- [ ] Update settings sections and labels to sidebar terminology; add width/open/debug/error-bundle controls.
- [ ] Move status-bar spec to `docs/product/interface.md`; update sidebar product docs and README links.
- [ ] Update existing architecture/research references to the rewrite docs.
- [ ] Keep debug toggle and keybind route behavior.

## Phase 6: Verification and cleanup

- [ ] Run unit tests, sidebar verifier, and E2E suite.
- [ ] Run compatibility checks from `docs/research/sidebar-plugin-source-study.md`; record accepted limitations.
- [ ] Verify clean-room build/test exclude `old/`; verify migration preserves current workspace setup.
- [ ] Deploy via `bun run deploy` after major milestones.
