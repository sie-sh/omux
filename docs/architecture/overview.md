# Architecture overview

This document records module boundaries and design decisions that are not obvious from the code. Feature behavior is documented under `docs/product/`.

## Shared tree model

Workspaces and sidebar presets use the normalized `split` / `tabs` / `leaf` tree in `src/base/tree.ts` and `src/core/tree.ts`.

- A `leaf` carries a stable `id`, `viewType`, optional Obsidian `viewState`, and `pinned`.
- A `tabs` node carries ordered leaf children, `currentTab`, optional `stacked`, and optional flex `dimension`.
- A `split` node carries `direction`, ordered child containers, and optional flex `dimension`.

The tree is the persisted model. Obsidian's live workspace tree is an execution target, not the source of truth. Host adapters translate between the two.

Workspace leaves keep stable IDs across captures. Sidebar leaves are matched by view type and occurrence because sidebar panes are interchangeable across presets. This difference is why the two systems have separate matching and planning code rather than one shared identity model.

## Debug logging

`src/debug.ts` is a zero-allocation-when-disabled console logger gated by the persisted `debugLogging` setting. Callers pass lazy detail thunks (`() => ({ ... })`) so debug objects are only built when enabled. The toggle is available in Settings on all platforms.

## Data migration

`src/core/migration.ts` owns the persisted `data.json` schema and migrations. `OmuxData.version` is the single data-format version; `OMUX_DATA_VERSION` and the migration table live in that module. `migrateOmuxData(raw)` validates the root object, runs versioned migrations from the stored version to the current one, and returns current-schema data. Workspace and sidebar managers consume migrated state; host-dependent seeding (native layout/live workspace fallback) stays in manager initialization.

Current v1 migration covers: settings defaults and `autoSelectSidebarWithPane` -> `uniqueSidebarPanes`; sidebar preset/tree migration; workspace tree migration and active-leaf resolution; recency array filtering. Migration writes the upgraded data back when the stored version differs.

## Sidebar core

```text
src/core/sidebars/
  schema.ts          SidebarPreset/SidebarSide schema and version
  migrate.ts         persisted preset/tree migration and canonical roots
  compare.ts         explicit ignore/optional/exact comparison policies
  capture-policy.ts  dimension/open-state stripping
  tree.ts            leaf selection, view-type collection, pane append
  plan.ts            pure occurrence matching, open actions, focus intent
  pane-catalog.ts    pane metadata and available-view discovery
  index.ts           public sidebar-core surface
```

Design decisions:

- **Versioned side schema.** `SidebarPreset` stores `left` and `right` as `{ tree, open?, width? }` instead of mixing sidedock properties into the tree. Sidedock width belongs to the side; flex `dimension` belongs to tree containers. Persisted flat presets migrate through `migrateSidebarPreset`.
- **Explicit comparison policy.** Capture, apply verification, and rollback need different semantics. `compare.ts` makes that choice at the call site (`ignore`, `optional`, `exact`) instead of relying on a global “undefined matches anything” rule.
- **Pure planning.** `planSidebarApply` computes occurrence matches, effective open state, open actions, and focus action without touching Obsidian. The host applier executes the plan and verifies the resulting live capture.
- **Open state is applied after reconciliation.** Reconciliation can collapse an empty sidedock as a side effect. Applying the target open state against the live collapsed state afterward prevents stale planned actions.
- **Migration on load and pickup.** `migrateOmuxData` migrates the entire persisted data document on load; `SidebarManager.getPreset`/`getMobilePreset` migrate stale stored presets when picked up and schedule a save. Apply and comparison code only sees the current schema.
- **Comparison policies are settings-aware.** Disabled dimensions or open state are stripped on capture and ignored during comparison. Apply verification treats missing optional fields as optional; capture comparison is exact.

## Sidebar host and manager

```text
src/host/sidebar/
  interop.ts       scoped setActiveLeaf suppression/guard, toggle hooks, resize, search hook
  capture.ts       live sidebar capture
  pane-cache.ts    occurrence-keyed pane state cache
  applier.ts       plan execution, reconciliation, focus, verification, reveal
  capabilities.ts  public/unofficial API capability probe

src/sidebars/
  contracts.ts             SidebarHost contract
  sidebar-state.ts         sidebar settings policy selection
  sidebar-transaction.ts   operation runner, snapshot/restore, persist rollback, apply recovery
  sidebar-manager.ts       orchestration of presets, selection, pane picking, cycling
```

`SidebarHost` is the boundary between the manager and Obsidian. `ObsidianHost` is a facade that delegates sidebar operations to `SidebarApplier` and exposes interop methods used by lifecycle wiring.

Transaction rules:

- All mutations run through `SidebarOperationRunner`, which serializes operations and defers layout capture while busy/applying.
- `SidebarTransaction` snapshots the store, recency, and full live preset. Apply failure restores the previous live preset; persistence failure restores both store and live state.
- `SidebarApplier` verifies the live capture against the target before reporting success. A model-only match is not accepted as success.
- Layout events that arrive during an apply are marked dirty and captured only after a successful switch.

## Workspace model and host

Workspaces keep stable leaf IDs and `activeLeafId`. Pane scroll/cursor state is cached by stable leaf ID; the cache is carried across workspace switches and updated when tabs move.

Workspace host code lives behind `ObsidianHost`:

- `captureWorkspace` normalizes the live main tree and updates leaf-ID bindings.
- `applyWorkspace` matches bound leaves first, then reuses live leaves by view signature, reconciles the tree, restores pane state, and activates the selected leaf.
- `writeNativeWorkspaceCopy` mirrors plugin-owned workspaces into `.obsidian/workspaces.json` using serialized workspace trees. The mirror is best-effort; plugin state remains authoritative.

Workspace layout includes split direction, nested splits, tab groups, `currentTab`, `stacked`, and flex `dimension`. Dimensions are core workspace layout state and are not behind the sidebar’s optional dimension setting.

## Persistence and concurrency

- `CycleQueue` serializes workspace and sidebar Next/Previous hits, stops queued steps after a failed run, and drives immediate HUD updates with failure retraction.
- Manager save chains continue after a failed save while propagating the error to the caller.
- `.obsidian/workspaces.json` is mirrored after every workspace action with the same workspace names and active workspace as Omux; when Obsidian's built-in Workspaces plugin is enabled, its in-memory workspaces/active workspace are synchronized too. Mirror write failures are logged and do not undo saved plugin state.
- Startup prefetches `loadData()` during `onload`, then migrates, syncs commands/ribbon once, and restores the main workspace and sidebars on layout-ready. Readiness is marked after the live restores; the startup commit (`WorkspaceManager.commitInitialize`) runs afterward, saves `data.json` once, and writes the native workspace mirror.
- The startup sidebar capture is placement/binding-only so it skips deep pane-state work; uncached native leaf histories are preserved during startup restore, and the deep cache is seeded on the first switch or layout autosave. The sidebar restore remains an authoritative reconcile and prunes live leaves not represented by the active preset; do not skip it when the stored preset matches.
- With debug logging enabled, startup phase timings (prepare, workspace, sidebar, ready), sidebar restore capture/bind, per-side prepare/reconcile/post, focus restore, verification, native layout save, and startup-commit duration are recorded in the session log. Timing collection itself is skipped when debug logging is off.
- `data.json` carries `version`; all persisted updates are versioned migrations in `src/core/migration.ts` and are idempotent.

Related: [Reconciler](reconciler.md), [Obsidian interop](interop.md), [Development and testing](development.md), [Obsidian API support](../research/obsidian-api-support.md).
