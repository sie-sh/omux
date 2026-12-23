# Architecture overview

This document records module boundaries and design decisions that are not obvious from the code. Feature behavior is documented under `docs/product/`.

## Shared tree model

Workspaces and sidebar presets use the normalized `split` / `tabs` / `leaf` tree in `src/base/tree.ts` and `src/core/tree.ts`.

- A `leaf` carries a stable `id`, `viewType`, optional Obsidian `viewState`, and `pinned`.
- A `tabs` node carries ordered leaf children, `currentTab`, optional `stacked`, and optional flex `dimension`.
- A `split` node carries `direction`, ordered child containers, and optional flex `dimension`.

The tree is the persisted model. Obsidian's live workspace tree is an execution target, not the source of truth. Host adapters translate between the two.

Workspace leaves keep stable IDs across captures. Sidebar leaves are matched by view type and occurrence because sidebar panes are interchangeable across presets. Tree editing helpers (`src/core/workspaces.ts`, `src/core/sidebars.ts`) stay pure and synchronous.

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
  obsidian-host.ts         Obsidian private-API facade and live apply/verify implementation
  reconcile/               in-place live tree mutation
src/storage/
  data-store.ts            authoritative data.json load/save/backup
  native-workspace-mirror.ts derived Obsidian workspaces.json mirror
```

Rules:

- `DocumentStore` holds `OmuxData`. No controller, runtime, or host keeps a second mutable document.
- `OperationCoordinator` owns the single lane, deep-clones the document before each operation, verifies after apply, saves `data.json` once, and writes the native mirror post-commit.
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

- **Versioned preset schema.** `SidebarPreset` stores `left` and `right` `SurfaceLayout` values (root tree, optional `open`, optional `width`, active leaf id). Sidedock width belongs to the side; flex `dimension` belongs to tree containers.
- **Capture policy.** Capture may strip dimensions/open state according to sidebar settings; apply verification ignores missing optional fields where policy allows.
- **Occurrence bindings.** Live sidebar leaves bind to preset leaves by view type occurrence; cache entries are occurrence-keyed so multiple panes of one view type keep distinct scroll/history state.
- **Startup failure safety.** A failed startup preset apply restores the current live layout but never rewrites the saved preset with the fallback layout; the live/saved mismatch is left for a later successful selection.

## Workspace model

Workspace leaves keep stable leaf IDs and `activeLeafId`. Pane scroll/cursor/history state is cached by stable leaf ID in the runtime session cache; moving a tab carries its cache entry and close-empty policy follows `closeEmptyWorkspaces`.

Obsidian host code (`src/host/obsidian-host.ts`) remains the private-API boundary:

- `captureWorkspace` normalizes the live main tree and updates leaf-ID bindings.
- `applyWorkspace` matches bound leaves first, then reuses live leaves by view signature, reconciles the tree, restores pane state, activates the selected leaf, and verifies the result.
- Sidebar apply verifies represented leaves and prunes unrepresented live leaves; a failed view creator is skipped and reported without discarding valid panes.
- `writeNativeWorkspaceCopy` mirrors plugin-owned workspaces into `.obsidian/workspaces.json`; mirror failures are derived-output errors and do not undo `data.json`.

## Tests

Unit tests cover pure planners, migration, storage, coordinator rollback/commit semantics, queue recovery, picker logic, and sidebar controller regressions. Headless Obsidian E2E tests cover live apply/verify, dirty state, HUD/picker/settings interactions. The fault suite covers injected apply/save/backup/native-mirror failures, concurrent rename/load, cross-workspace tab moves, and prototype-key safety.

Related: [Obsidian interop](interop.md), [Reconciler](reconciler.md), [Development and testing](development.md), [Code style](code-style.md), [Obsidian API support](../research/obsidian-api-support.md).
