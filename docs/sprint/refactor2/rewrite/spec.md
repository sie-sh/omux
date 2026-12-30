---
updated: 2026-12-30
---

# Rewrite specification

## Goals

- One conceptual architecture for workspaces and sidebar presets: named collections of layouts applied to Obsidian surfaces.
- Shallow placement in `data.json`; deeper runtime state (cursor/selection/ephemeral and scroll) in a session-only leaf cache.
- One comprehensive capture and one apply function per domain. No hidden captures in managers, transactions, or appliers.
- One shared tree/reconciler/operation queue; domain adapters own surface fields, policies, and plugin interaction.
- Simple, reliable behavior: explicit errors, safe initialization/recovery, and verified persistence.
- Clean-room rewrite: old implementation files are moved to `old/` and left untouched as reference; new implementation is written fresh.
- Migration preserves the current workspace setup from existing `data.json`.

## Terminology

Use **sidebar** and **sidebar preset** everywhere in product, docs, and code (`SidebarPreset`, `SidebarController`, `SidebarRuntime`, `sidebars` persisted key; host implementation in `ObsidianHost`). “View” means an Obsidian `View` (e.g. Outline); “leaf” means a `WorkspaceLeaf`; “pane” is UI shorthand only.

## Non-goals for the first rewrite

- Do not capture/restore plugin-specific `viewState`, plugin pane metrics, or hardcoded file-bound view lists.
- Do not implement contextual/file-bound pane targeting; placement only.
- Do not support floating/popout side-panel leaves as preset surfaces initially; leave them untouched.
- Do not add incremental per-step rollback or a transaction framework.
- Do not reproduce or investigate the old sidebar bug first; the rewrite is clean-room. Re-evaluate only if the symptom recurs.

## Clean-room implementation

- Move existing implementation files into `old/` at the repo root. `old/` is reference only: not imported, built, or tested.
- Write new source files fresh in the normal source locations.
- Implement a migration function that reads existing `data.json` and preserves the current workspace setup, sidebar presets, settings, and recency in the new schema.
- Migration must be tested against the current persisted shape; no data loss for the user's existing workspace setup.

## Shared model

### Tree

```ts
type TreeNode = TreeSplitNode | TreeTabsNode | TreeLeafNode;

type TreeSplitNode = {
  type: "split";
  id?: string;
  direction: "horizontal" | "vertical";
  children: Array<TreeTabsNode | TreeSplitNode>;
  dimension?: number; // always captured/restored
};

type TreeTabsNode = {
  type: "tabs";
  id?: string;
  children: TreeLeafNode[];
  currentTab?: number;
  stacked?: boolean;
  dimension?: number; // always captured/restored
};

type TreeLeafNode = {
  type: "leaf";
  id: string;       // stable leaf identity
  viewType: string;
  viewState?: Record<string, unknown>; // workspace launch state; sidebar policy omits by default
  pinned?: boolean; // workspace placement metadata
};
```

### Collection, items, surfaces

```ts
type LayoutCollection<T> = {
  active: string;
  items: Record<string, T>;
  recent: string[]; // newest first
};

type LayoutItem = {
  surfaces: Partial<Record<SurfaceId, SurfaceLayout>>;
};

type SurfaceId = "main" | "left" | "right";

type SurfaceLayout = {
  root: TreeSplitNode;
  activeLeafId?: string;
  open?: boolean;   // sidebar only
  width?: number;   // sidebar only, optional policy
};
```

Persisted collections keep domain terms:

```ts
type WorkspacesState = {
  active: string;
  items: Record<string, WorkspaceItem>; // WorkspaceItem = { surfaces: { main: SurfaceLayout } }
  recent: string[];
};

type SidebarsState = {
  active: string;
  presets: Record<string, SidebarPreset>; // SidebarPreset = { surfaces: { left: SurfaceLayout; right: SurfaceLayout } }
  recent: string[];
  mobile?: SidebarPreset;
};
```

- Sidebar left/right membership is the surface key. Pane splits/tabs/leaves use the same `TreeNode` model as workspaces.
- Sidebar `open` and `width` are surface metadata, not tree properties.
- Sidebar leaf payload is placement-only initially: `id`, `viewType`; no `viewState`, plugin state, or file binding.
- Workspace leaves keep `viewState` and `pinned`; workspace item has `activeLeafId` on `main`.

### Deep cache

```ts
type LeafCache = Map<string, CapturedPaneState>; // stable leaf ID -> runtime state

type CapturedPaneState = {
  ephemeral: Record<string, unknown> | null; // cursor/selection/ephemeral state, minus focus/rename
  scrolls: Array<{ key: string; index: number; top: number; left: number }>;
};
```

- Session-only, shared by both domains, keyed by stable leaf ID.
- Rekey on rename/move; never merge outgoing item state into incoming slots.
- Captures/restores cursor/selection and DOM scroll snapshots. Native per-leaf navigation history is captured from `leaf.history` (`backHistory`/`forwardHistory`) and restored with `history.deserialize()`; history is session-only in this cache, never persisted to `data.json`.
- Native File explorer panes additionally capture expanded folder paths and `.nav-files-container` scroll in the same cache; restore toggles folder items and refreshes Obsidian's virtualized tree scroll.
- Deferred-load rule: `reconcileTree` loads the current leaf of each tabs group after reconcile by default (`loadDeferred` default `true`); the focused main leaf is loaded and awaited before activation. Apply wraps mutations with `.app-container.no-transition` and keeps it for 500ms to suppress tab-row transitions. Workspace apply also uses `src/host/switch-motion.ts`: smooth main-tab scroll becomes instant, `updateSlidingTabs`/`onContainerScroll` are deferred until `finalize()` before verification, and header WAAPI animations finish immediately.

## Persistence and migration

- `OmuxData.version` is the single persisted data version; bump for the rewrite schema changes.
- `src/core/migration.ts` owns the migration table and `migrateOmuxData()`. Migration runs once on load and writes the upgraded document.
- Runtime assumes current schema; no migration/canonicalization inside apply/filter/planner.
- Canonicalization is a separate deterministic, idempotent shape conversion used on live capture and after migration. It has no version logic.
- Persisted settings include `uniqueSidebarPanes`, `saveSidebarWidth` (replaces/extends the old dimension policy; default off), `captureSidebarOpenState` (default on), navigation HUD, debug logging, and picker keybinds. Flex `dimension` is always captured/restored.

## Initialization and recovery

### First install / no data

- Seed main workspaces from existing Obsidian native workspaces (`main` area only).
- Create one initial sidebar preset from a single live capture of the current left/right sidebars.
- Do not import per-workspace sidebar sets or copy native sidebar/ribbon state into sidebar presets.

### Corrupted `data.json` on load

- Move the bad document to a dated backup (`data.json.backup-<date>`); never overwrite earlier backups; disambiguate repeated names without replacing existing files. Backup naming/format is an implementation detail.
- Regenerate from native Obsidian workspaces for main workspaces and from a live capture for the initial sidebar preset.
- Show an Obsidian native error toast.

### Native Obsidian workspaces file

- If `.obsidian/workspaces.json` is missing: do not read it; capture the current live main workspace and write normally on the next relevant workspace change.
- If it is corrupt: show a toast, start from the current live main workspace, and run a full workspace capture.
- Obsidian’s workspace files are static saved layouts; Omux provides autosave/write-on-change behavior.

## Capture

One comprehensive capture per domain returns:

```ts
WorkspaceCapture = {
  layout: WorkspaceItem;
  bindings: Map<string, WorkspaceLeaf>;
  cache: LeafCache;
  active/focus metadata; // activeLeafId per surface; focused surface if stored
};

SidebarCapture = {
  layout: SidebarPreset;
  bindings: { left: Map<string, WorkspaceLeaf>; right: Map<string, WorkspaceLeaf> };
  cache: LeafCache;
  active/focus metadata;
};
```

### Main workspace capture

- Tree placement: splits, tabs, leaf order, `currentTab`, `stacked`, flex `dimension`.
- Leaf: stable `id`, `viewType`, full `viewState`, `pinned`.
- Surface: `main.activeLeafId`.
- Runtime bindings: stable leaf ID ↔ live `WorkspaceLeaf`.
- Deep cache per main leaf: cursor/selection/ephemeral state + DOM scroll snapshots + native leaf history.
- Leaf history is restored from the session cache after `setViewState`; a reused leaf with no cached target history is cleared.
- Excludes sidebars, ribbon, floating/popout roots, and plugin internal storage.

### Sidebar preset capture

- Left/right surface trees: splits, tabs, leaf order, `currentTab`, `stacked`, flex `dimension` (always).
- Leaf: stable `id`, `viewType` only (placement-level).
- Surface: active tab/leaf metadata per side; `open` when open-state capture is enabled; `width` when width capture is enabled. Sidebar capture does not take keyboard focus away from the main note.
- Runtime bindings per side: stable leaf ID ↔ live `WorkspaceLeaf`.
- Deep cache per sidebar leaf: cursor/selection/ephemeral state + DOM scroll snapshots + native leaf history for all leaves, including inactive tabs.
- Excludes plugin `viewState`/metrics, file-bound/contextual state, hardcoded pane metadata, pinned, floating/popout leaves, ribbon, plugin localStorage/IndexedDB.

Capture triggers:
- Once at operation start.
- Debounced after native user layout changes, guarded against plugin-driven transient changes and suppressed during apply.
- After apply, a lightweight verification read against the target (not another capture pipeline).

## Apply

Shared operation coordinator:

1. Queue operation exclusively; mark applying; cancel pending autosave.
2. Capture current live state once.
3. Resolve target layout/preset and policy (mask optional fields; dimensions always active).
4. Plan desired roots, leaf matches (workspace: stable ID + matching view signature first, then signature and `viewType` reuse per `reuse` policy; sidebar: stable ID bindings with target-ID remapping by view-type occurrence in `bindLiveToTarget`), create/update specs, active/focus, sidebar open actions, cache lookups, and view-creator preflight. Sidebar apply is strict: leaves not represented in the target preset are detached, not preserved.
5. Host adapter creates/updates represented leaves and calls `reconcileTree` per surface. Missing view creators are skipped and reported; apply continues with the rest.
6. Apply open/width/focus; load the current leaf of each tabs group (`loadDeferred` default true) and await the focused main leaf; restore cache scroll/ephemeral state where the view is mounted. Apply suppresses transitions via `.app-container.no-transition` for 500ms. Workspace apply additionally installs switch-motion guards and finalizes geometry/stacked scroll before verification; sidebar apply preserves main-note keyboard focus/cursor.
7. Verify live result against target/plan.
8. Persist plugin data; save the current live layout to Obsidian's `workspace.json` via the undocumented `Workspace.saveLayout()` after sidebar apply and native sidebar autosave; write the native workspaces mirror after successful verification.
9. Update bindings/active/recency and request save/resize.

### Error and rollback policy

- Every error shows an Obsidian native Notice/toast.
- Application failure: show toast, restore the pre-apply snapshot, and abort the operation.
- Persistence failure (e.g. disk full): show toast and restore the original pre-apply state.
- Missing view creator: skip the failed leaf, continue applying, and toast the failed view-type IDs. Abort/restore only when the apply cannot continue structurally.
- Active preset changes only after sidebar apply succeeds; layout autosave and unload capture are skipped while the live panels are not associated with the active preset, so a failed/partial preset load cannot overwrite the stored target preset. Partial applies keep autosave suppressed until a complete apply succeeds.
- No incremental step rollback: keep one pre-apply snapshot; abort the whole apply and restore/re-apply the previous preset/state.
- Never write an unverified layout to native `.obsidian/workspaces.json`.

### Workspace native mirror

- Keep writing `.obsidian/workspaces.json` whenever internal workspace data changes in a way relevant to workspaces.
- Write only after apply is verified.
- Use Obsidian’s serialized workspace shape for the native mirror; internal `data.json` shape is ours.
- Do not copy current live sidebars/ribbon/floating into every workspace.
- Native mirror write failure is reported; plugin data remains authoritative.

## Domain policies

### Workspace

- `main` surface only; stable IDs, `viewState`, `pinned`, `activeLeafId`.
- Match by stable ID/bindings and view signature; `applyWorkspace` supports `reuse: "exact" | "signature" | "viewType"` (default `"viewType"`); apply viewState for created/updated leaves.
- Capture/restore focused main leaf (`activeLeafId`) and cursor/scroll for all main leaves.
- Preserve close-on-empty, tab moves, recent, cycle, status bar, workspace picker.

### Sidebar

- `left`/`right` surfaces; placement-only leaf payload (`id`, `viewType`); stable IDs/bindings per side.
- Flex `dimension` always captured/restored; sidebar width optional; open state optional.
- No hardcoded pane catalog/file-bound types; discover available views from `viewRegistry`/live view metadata, with fallback only if registry is missing.
- No plugin `viewState`/ephemeral mutation except deep-cache cursor/scroll restoration.
- Strict apply: detach live leaves not represented in the target preset; only change leaves represented in the target preset.
- Preserve active tab per tabs group/side and cursor/scroll for all leaves; keep keyboard focus/cursor in the main note or current location.
- Preserve mobile reserved preset, unique pane behavior, global search routing, focus guard, transient-change suppression.
- Sidebar apply suppresses CSS transitions; workspace apply adds switch-motion guards finalized before verification.

## Logging and diagnostics

- Logging writes one session file per plugin activation, not `data.json`.
- Debug logging on: verbose lifecycle/capture/apply/reconcile/interop/picker events are stored (and may mirror to console).
- Debug logging off: verbose events suppressed, but errors and error context are always stored in the session file.
- Settings exposes an action to export/copy the current session error bundle (recent logs, error records, plugin/environment metadata) for users to send; default transport is copy + download.
- Session file location/retention is an implementation detail; keep it simple and local.

## UI, settings, docs

- Settings sections: Sidebar, General, Keybinds, Advanced.
- Labels/commands/settings use sidebar terminology; preserve existing `omux:sidebar:*` command IDs to avoid breaking user hotkeys.
- Keep keybind route with back navigation; debug toggle and error-bundle action in settings.
- Move status-bar behavior spec to `docs/product/interface.md`; keep `docs/product/sidebar-presets.md` terminology.
- Update README and architecture/research links to this rewrite spec folder.

## Verification

- Unit: canonicalizer, migration preserving the current workspace setup, collection helpers, sidebar discovery, leaf cache, planner, operation queue, logging/error store.
- Workspace: capture/apply/active leaf/viewState/bindings, cursor/scroll cache, close-on-empty, tab moves, native mirror isolation, autosave.
- Sidebar: left/right placement, stable IDs, open/width policies, dimensions, cursor/scroll cache, focus guard, mobile, search routing.
- Failure injection: missing view creator (skip + toast IDs + continue), apply/verification error, persistence failure, corrupted data/backup regeneration, missing/corrupt native workspaces, transient plugin layout changes; assert toasts, internal logs, and rollback.
- Main-focus preservation across sidebar switches and native `workspace.json` layout save.
- E2E: existing product flows updated for sidebar terminology/settings route.
- Real-plugin matrix: use `docs/research/sidebar-plugin-source-study.md` scenarios to verify placement-only behavior and record accepted limitations.
