---
updated: 2026-12-31
---

# Architecture overview

This document records module boundaries and design decisions that are not obvious from the code. Feature behavior is documented under `docs/product/`.

## Shared tree model

Workspaces and sidebar presets use the normalized `split` / `tabs` / `leaf` tree in `src/base/tree.ts` and `src/core/tree.ts`.

- A `leaf` carries a stable `id`, `viewType`, optional Obsidian `viewState`, and `pinned`.
- A `tabs` node carries ordered leaf children, `currentTab`, and optional `stacked`.
- A `split` node carries `direction`, ordered child containers, and optional flex `dimension`.

The tree is the persisted model. Obsidian's live workspace tree is an execution target, not the source of truth. Host adapters translate between the two.

### Sizing and dimensions

Obsidian exposes `dimension` as a flex-grow weight on any `WorkspaceItem`, and serializes it on splits, tab groups, and popout children. Omux stores only the subset that is durable layout state:

| Surface | Storage | Owner / behavior |
| --- | --- | --- |
| Split proportions | `split.dimension` in tree | Captured on save; applied with `setDimension()` during reconcile. Omitted dimensions preserve live sizing; legacy/moved leaves are cleared with `setDimension(null)`. |
| Tab-group `dimension` | Never stored | Dropped during load/compact/serialize even if present in old `data.json`. Tab headers and panes derive width from the live container, not workspace layout. |
| Tab header width | Runtime only | Owned by Obsidian's `updateTabDisplay()` (inline `flex`/`width` plus 200 ms WAAPI add/remove animations). Omux must not write these styles or intercept the animation callbacks. |
| Stacked tab geometry | Runtime only | Owned by Obsidian's `updateSlidingTabs()`, computed from current container width and header widths. Omux may defer it during a switch and replay it at finalize, but never persists it. |
| Sidebar dock width | Optional (`surface.width`) | Policy-gated by **Save Sidebar Width**; applied with sidedock `setSize()`, not as a tree `dimension`. |

The distinction matters because tab `dimension` values captured from live nodes are incidental flex weights, not stable user layout; persisting or applying them competes with Obsidian's own tab sizing and can freeze tab headers at stale widths. Split dimensions, by contrast, are the user's pane proportions and are the only tree `dimension` Omux manages.

Workspace leaves keep stable IDs and full `viewState` across captures. Sidebar preset leaves keep stable IDs and `viewType` only (placement, not plugin view state). When a target preset uses a different leaf ID for a pane, sidebar apply binds target IDs onto live leaves by stable ID first, then view-type occurrence; the host then matches bound leaves by stable ID. Session pane state is cached by stable leaf ID, including for sidebar panes. Tree editing helpers (`src/core/workspaces.ts`, `src/core/sidebars.ts`) stay pure and synchronous.

## Operation ownership

```text
src/app/
  document-store.ts        single owner of OmuxData in memory
  operation-coordinator.ts one lane, document snapshot/rollback, single save, mirror commit, error report
  workspace-controller.ts  public workspace command API and lifecycle orchestration
  sidebar-controller.ts    public sidebar command API and lifecycle orchestration
src/domain/
  workspace.ts             pure document/live-plan transforms for workspace commands and startup
  sidebar.ts               pure document/live-plan transforms for sidebar commands and startup
src/runtime/
  workspace-runtime.ts     live bindings, pane cache, capture/apply/restore, layout flags/timers, host calls
  sidebar-runtime.ts       live bindings, pane cache, capture/apply/restore, applying flag/timer, host calls
src/host/
  obsidian-host.ts         Obsidian private-API facade and live capture/apply/verify implementation
  interop.ts               scoped focus/search/sidebar hooks and resize requests
  switch-motion.ts         scoped main-workspace switch motion guards
  transitions.ts           scoped .app-container.no-transition and sidedock WAAPI toggle guard
  pane-state.ts            session pane capture/restore (ephemeral, scroll, history, explorer)
  reconcile/               in-place live tree mutation
src/storage/
  data-store.ts            authoritative data.json load/save/backup
  native-workspace-mirror.ts derived Obsidian workspaces.json mirror
```

Rules:

- `DocumentStore` holds `OmuxData`. No controller, runtime, or host keeps a second mutable document.
- `OperationCoordinator` owns the single lane, deep-clones the document before each operation, runs apply plus an optional verify callback from the operation, saves `data.json` once, and writes the native mirror post-commit. Domain apply paths verify the live host result before returning.
- On apply/verify/save failure the coordinator restores the document and calls the controller's live/session restore callback. Live rollback is best effort through the host; document rollback is exact.
- `data.json` is authoritative. A native mirror failure is reported but does not roll back committed plugin state.
- Pure planners take the current document (and captured plain live data), do not import Obsidian or timer/async APIs, and return the next document plus a live target/reveal descriptor. The controller passes the next document to the store and asks the runtime to execute the live plan.
- Runtimes own bindings, pane cache, busy/applying flags, layout/save timers, and all `ObsidianHost` calls. Controllers do not import or call `ObsidianHost` directly.
- Controllers resolve UI intent, capture session snapshots, run the coordinator operation, apply/restore through the runtime, and report notices/status after commit.
- `CycleQueue` coalesces Next/Previous hits and recovers from callback exceptions; it does not own document state.
- Startup and reset use the same domain planners for seeding/selection. Startup awaits `WorkspaceController.commitInitialize()` before marking ready.
- Layout-change events feed one autosave operation through the coordinator; they never call persistence directly.

## Debug logging

`src/logging.ts` is a zero-allocation-when-disabled logger gated by the persisted `debugLogging` setting. Callers pass lazy detail thunks (`() => ({ ... })`) so debug objects are only built when enabled. The toggle is available in Settings on all platforms. Errors are recorded in the session error log even when debug logging is off and can be exported through the error bundle.

## Data migration

`src/core/migration.ts` owns the persisted `data.json` schema and migrations. `OmuxData.version` is the single data-format version; `OMUX_DATA_VERSION` and the migration table live in that module. `migrateOmuxData(raw)` validates the root object, runs versioned migrations from the stored version to the current one, and returns current-schema data.

Current migration covers: settings defaults and `autoSelectSidebarWithPane` -> `uniqueSidebarPanes`; sidebar preset/tree migration; workspace tree migration and active-leaf resolution; recency array filtering. Corrupt data is backed up before regeneration; a failed backup aborts overwrite.

## Sidebar model

- **Versioned preset schema.** `SidebarPreset` stores `left` and `right` `SurfaceLayout` values (root tree, optional `open`, optional `width`, active leaf id). Sidedock width belongs to the side; flex `dimension` belongs to split containers, not tab groups.
- **Capture policy.** Capture may strip width/open state according to sidebar settings; apply verification ignores missing optional fields where policy allows.
- **Stable leaf identity.** Preset leaves persist stable IDs and view type only (no plugin `viewState`). `ObsidianHost.bindSidebarLeavesByOccurrence` maps target IDs onto live leaves by stable ID first, then view-type occurrence; host apply matches bound leaves by stable ID. The mobile drawer keeps the existing binding path.
- **Session pane cache.** `LeafCache` is keyed by stable leaf ID and lives only in `SidebarRuntime`; it stores ephemeral/cursor state, DOM scroll snapshots, native leaf history, and file-explorer expansion/scroll. It is restored onto matched or moved pane leaves without entering `data.json`.
- **Host apply.** `applySidebarPreset` compares each canonical side tree against its matched live leaves. Unchanged sides skip `reconcileTree`; changed sides reconcile in place (including the mobile drawer), skip and report a view type whose creator fails while retrying the rest of the tree, restore focus/cache/history, and verify represented leaves, no extras, and open state before returning. Resize requests and native layout saves run only when structure, open state, or width changed.
- **Startup failure safety.** A failed startup preset apply restores the current live layout but never rewrites the saved preset with the fallback layout; the live/saved mismatch is left for a later successful selection.

## Workspace model

Workspace leaves keep stable leaf IDs and `activeLeafId`. Pane scroll/cursor/history state is cached by stable leaf ID in the runtime session cache; moving a tab carries its cache entry and close-empty policy follows `closeEmptyWorkspaces`.

Obsidian host code (`src/host/obsidian-host.ts`) remains the private-API boundary:

- `captureWorkspace` normalizes the live main tree and updates leaf-ID bindings.
- `applyWorkspace` matches bound leaves by ID and view signature first, then by signature or `viewType` reuse, reconciles the tree in place, restores pane cache/scroll/history, activates the selected leaf, and verifies the live result. Identical layouts skip reconciliation; reconciliation loads the current tab of each tabs group, then the target active leaf is awaited ready; non-current tabs remain deferred.
- Sidebar apply verifies represented leaves and prunes unrepresented live leaves; a failed view creator is skipped and reported without discarding valid panes.
- `writeNativeWorkspaceCopy` mirrors plugin-owned workspaces into `.obsidian/workspaces.json`; mirror failures are derived-output errors and do not undo `data.json`.

### Workspace switch motion guard

`src/host/switch-motion.ts` scopes motion suppression to one workspace apply on Obsidian's main root; it restores all wrappers in `finally`:

- Tab-container `scrollTo`/`scrollIntoView` smooth calls become `auto`.
- `WorkspaceTabs.updateSlidingTabs` and `onContainerScroll` are suppressed during reconciliation; `finalize()` runs geometry refresh and stacked-tab scroll once before verification.
- Header `Element.animate` calls are finished immediately to suppress tab-header churn.
- `src/host/transitions.ts` adds `.app-container.no-transition` for the apply window and removes it 500 ms after the last release. `withInstantSidedockAnimation` also temporarily makes one desktop sidedock's `containerEl.animate` return `null` during `expand()`/`collapse()`, forcing Obsidian's synchronous final-style/resize fallback, then restores the property in `finally`.

Sidebar apply uses `beginNoTransitions()` plus the desktop sidedock animation guard; workspace reconcile owns motion and geometry finalization. The mobile drawer keeps its existing open/close path.

## Tests

Unit tests cover pure planners, migration, storage/backup/mirror failure classes, coordinator rollback/commit semantics, queue recovery, actions and dynamic command names, picker/settings, workspace-controller tab moves, HUD options, diagnostics, transitions, and sidebar controller regressions. Headless Obsidian E2E (`tests/e2e/run.mjs`, 9 core scenarios + startup recovery) uses the shared live oracle for model/DOM/focus/persistence consistency; `run-faults.mjs` covers live apply/mount failures, focus guard, concurrent rename/load, and reset. `verify:fast` builds, typechecks source/tests/build config, and runs 71 unit tests; `test:e2e` runs the 15 blocking live tests.

Related: [Obsidian interop](interop.md), [Reconciler](reconciler.md), [Development and testing](development.md), [Testing guide](testing.md), [Code style](code-style.md), [Research index](../research/README.md), [Obsidian API support](../research/obsidian-api-support.md).
