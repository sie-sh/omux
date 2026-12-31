---
updated: 2026-12-30
---

# Obsidian API support for Omux host code

Classification follows the public `obsidian` declarations (`node_modules/obsidian/obsidian.d.ts`) and `obsidian-typings` (unofficial declarations). Runtime checks guard optional/private APIs at the host boundary (`src/host/obsidian-host.ts`, `src/host/interop.ts`, `src/host/reconcile/*`, `src/host/switch-motion.ts`, `src/host/pane-state.ts`, and `src/storage/native-workspace-mirror.ts` through injected IO). Structurally required methods throw a logged apply failure instead of updating only the model. There is no standalone capability-probe service; the headless E2E and fault suites exercise these paths against the installed Obsidian runtime.

## Public API used

| API | Use |
|---|---|
| `Workspace.getLayout()` | Capture live layout trees (main and sidebars) |
| `Workspace.requestSaveLayout()` | Request native layout persistence after changes |
| `Workspace.getMostRecentLeaf(root)` | Main-area focus fallback and focus restoration |
| `Workspace.getLeafById(id)` | Resolve live leaves while capturing stable bindings |
| `Workspace.iterateAllLeaves(callback)` | Scan live views for available pane labels/icons |
| `Workspace.getLeavesOfType()` | Reveal existing sidebar panes |
| `Workspace.revealLeaf(leaf)` | Reveal a tab before activating it |
| `Workspace.setActiveLeaf()` | Focus restoration and sidebar activation suppression/guard (wrapped during scoped operations) |
| `Workspace.leftSplit` / `rightSplit` / `rootSplit` | Sidebar and main roots |
| `Workspace.activeLeaf` | Focus/origin checks (checked for null) |
| `WorkspaceSidedock.collapsed` / `expand()` / `collapse()` | Capture and restore open sidebars; desktop toggle WAAPI is suppressed by a scoped `containerEl.animate` guard during apply |
| `WorkspaceItem.getRoot()` | Determine whether a leaf is in main/left/right |
| `WorkspaceLeaf.getViewState()` / `setViewState()` | Preserve and restore workspace pane state; create/update leaves |
| `WorkspaceLeaf.getEphemeralState()` / `setEphemeralState()` | Session cursor/selection/view ephemeral state |
| `WorkspaceLeaf.isDeferred` / `loadIfDeferred()` | Detect and load deferred views before activation/restore |
| `WorkspaceLeaf.setPinned()` | Preserve pinned leaves |
| `WorkspaceLeaf.detach()` | Close leaves removed by a preset |
| `View.getViewType()` | Identify panes during matching and discovery |
| `Vault.adapter.exists/read/write` | Native workspace/config fallback IO |
| `Workspace` events `layout-change` / `active-leaf-change` | Schedule autosave/capture outside apply |

## Unofficial/internal API used

These are present in `obsidian-typings` (or the live runtime prototype) but not part of the public `obsidian` declaration. They are isolated to host/storage modules and guarded where optional.

| API | Use | Requirement |
|---|---|---|
| `Workspace.requestResize()` | Recompute layout after apply | Optional; no-op if absent |
| `Workspace.saveLayout()` | Save Obsidian's native workspace/config layout after sidebar apply | Optional; falls back to `requestSaveLayout()` |
| `Workspace.activeTabGroup` | Clear a stale active-tab-group reference before activation | Optional |
| `Workspace.rootSplit` internals (`containerEl`, child tree, constructors) | Traverse/reconcile the live tree and create empty containers | Required for structural apply |
| `WorkspaceSidedock.collapsed` / `size` / `setSize()` | Sidebar open state and width | Width is optional; only used when **Save Sidebar Width** is enabled |
| `WorkspaceItem.containerEl` | DOM child ordering, tab-header cleanup, and scoped sidedock `animate` override | Optional; DOM sync/animation suppression skipped if absent |
| `WorkspaceItem.dimension` / `setDimension()` | Flex-grow dimensions on split/tabs/container nodes | Persisted `split` dimensions are applied with `setDimension`; tab-group dimensions are never persisted or applied, and `setDimension(null)` clears a moved leaf's inherited sizing |
| `WorkspaceItem.setParent()` | Keep live parent links consistent during moves | Optional fallback |
| `WorkspaceParent.children` / `insertChild()` / `removeChild()` / `recomputeChildrenDimensions()` | In-place tree reconciliation | Required for structural apply |
| `WorkspaceParent.replaceChild()` | Reserved in the adapter type only; not currently called | Optional |
| `WorkspaceSplit.setDirection()` / `direction` | Root and nested split direction normalization | Required when direction changes |
| `WorkspaceTabs.currentTab` / `isStacked` / `setStacked()` | Preserve active tab and stacked mode | Required for tabs |
| `WorkspaceTabs.selectTab()` / `selectTabIndex()` | Select target leaf by identity/index | One of them required |
| `WorkspaceTabs.children` / `tabsContainerEl` | Reorder leaf content/model and sync DOM | Required for tabs reconciliation |
| `WorkspaceTabs.tabHeaderContainerEl` / `WorkspaceLeaf.tabHeaderEl` | Remove stale headers and verify header DOM order | Optional; cleanup/parity skipped if absent |
| `WorkspaceTabs.updateTabDisplay()` | Fallback when `recomputeChildrenDimensions()` is absent | Optional fallback |
| `WorkspaceTabs.updateSlidingTabs()` / `onContainerScroll()` / `scrollIntoView()` | Scoped switch-motion guards: defer geometry/visibility and restore/scroll once on finalization | Optional; never required for correctness of layout mutation |
| `WorkspaceLeaf.working` | Wait for working/deferred views during activation | Optional; treated as false if absent |
| `WorkspaceLeaf.history` (`backHistory`, `forwardHistory`, `deserialize()`) | Session native back/forward history persistence | Optional; history restore skipped if absent |
| `WorkspaceLeaf.view.estate` / `view.editor` | Ephemeral/editor cursor capture and inactive markdown restore | Optional |
| File Explorer view internals (`fileItems`, `navFileContainerEl`, `tree.infinityScroll`) | Session folder expansion and scroll restore | Optional; skipped when shape is absent |
| `Vault.readConfigJson()` / `writeConfigJson()` | Native `workspaces.json` mirror read/write | Optional; adapter fallback used if absent |
| `App.viewRegistry.viewByType` / `typeByExtension` | Available pane discovery and view-creator preflight | Optional; fallback pane list used if absent |
| `App.internalPlugins.getPluginById("workspaces").instance` | Keep the built-in Workspaces plugin's in-memory data in sync | Optional; skipped when plugin is disabled/absent |
| `App.internalPlugins.getEnabledPluginById("global-search").openGlobalSearch()` | Route global search to a preset containing Search | Optional; routing skipped if absent |

Workspace switch motion is scoped to the main root during one apply: smooth `scrollTo`/`scrollIntoView` calls on tab containers are converted to instant behavior, main-tab geometry updates are deferred, and header `Element.animate()` animations are finished immediately. All wrappers restore in `finally`; `finalize()` runs geometry refresh and stacked scroll once before verification. Nothing outside the main root is touched.

## Monkey-patched public methods

- `Workspace.setActiveLeaf`: scoped `suppressSidebarActivation` during leaf creation and an 800 ms post-apply focus guard that ignores passive sidebar activation, cancels on pointer/key input or explicit `focus: true`, and restores the original method.
- `WorkspaceSidedock.collapse()` / `expand()`: wrapped to notify open-state capture because Obsidian does not emit `layout-change` for these calls.
- Workspace leaf-creation methods listed in `hookSidebarOpenTracing` (`ensureSideLeaf`, `getLeftLeaf`, `getRightLeaf`, `getLeaf`, `getUnpinnedLeaf`, `createLeafInParent`, `createLeafInTabGroup`, `createLeafBySplit`, `splitActiveLeaf`, `splitLeafOrActive`, `duplicateLeaf`): wrapped for sidebar-open diagnostics only when debug logging is enabled.
- Global search plugin `openGlobalSearch()`: wrapped to route search to a preset containing Search.
- Temporary workspace-apply wrappers (`src/host/switch-motion.ts`): tab-container `scrollTo`/`scrollIntoView`, tab `updateSlidingTabs`/`onContainerScroll`/`scrollIntoView`, and header `animate`. Installed for one apply and restored in `finally`.
- Temporary desktop sidedock animation guard (`src/host/transitions.ts`): during one `WorkspaceSidedock.expand()`/`collapse()` call, that dock root's `containerEl.animate` returns `null` so Obsidian takes its immediate style/completion fallback (its native width animation is 140 ms WAAPI, unaffected by `.no-transition`); restored/deleted in `finally`. Mobile drawer toggles are unchanged.

All wrappers restore the original method on cleanup/unload and check identity before restoring.
