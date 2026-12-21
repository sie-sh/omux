# Obsidian API support for Omux sidebar code

Classification follows the public `obsidian` declarations (`node_modules/obsidian/obsidian.d.ts`) and `obsidian-typings` (unofficial declarations). Runtime presence is checked by `src/host/sidebar/capabilities.ts` and asserted by `bun run test:sidebar`.

## Public API used

| API | Use |
|---|---|
| `Workspace.getLayout()` | Capture live layout trees |
| `Workspace.requestSaveLayout` | Persist native workspace layout after changes |
| `Workspace.getMostRecentLeaf()` | Main-area focus fallback and focus restoration |
| `Workspace.getLeavesOfType()` | Reveal existing sidebar panes |
| `Workspace.setActiveLeaf()` | Focus restoration and sidebar activation suppression/guard (public method, wrapped during scoped operations) |
| `Workspace.leftSplit` / `rightSplit` | Sidebar roots |
| `WorkspaceSidedock.collapsed` / `expand()` / `collapse()` | Capture and restore open sidebars |
| `WorkspaceItem.getRoot()` | Determine whether a leaf is in main/left/right |
| `WorkspaceLeaf.getViewState()` / `setViewState()` | Preserve and restore pane state |
| `WorkspaceLeaf.loadIfDeferred()` | Load restored/deferred views |
| `WorkspaceLeaf.detach()` | Close leaves removed by a preset |
| `WorkspaceLeaf.setPinned()` | Preserve pinned leaves |
| `View.getViewType()` | Identify panes during matching |
| `Workspace` events `layout-change` / `active-leaf-change` | Capture native edits |

## Unofficial/internal API used

These are present in `obsidian-typings` but not part of the public `obsidian` declaration. They are isolated in `src/host/sidebar/` and `src/host/reconcile/`, guarded by runtime checks, and covered by the capability probe.

| API | Use | Requirement |
|---|---|---|
| `Workspace.requestResize()` | Recompute layout after apply | Optional; no-op if absent |
| `WorkspaceSidedock.size` / `setSize()` | Sidebar width capture/restore | Optional; only used when dimensions are enabled |
| `WorkspaceItem.containerEl` | DOM child ordering and tab-header cleanup | Required for DOM parity |
| `WorkspaceItem.dimension` / `setDimension()` | Flex-grow dimensions | Optional; only used when dimensions are enabled |
| `WorkspaceItem.setParent()` | Keep live parent links consistent during moves | Optional fallback |
| `WorkspaceParent.children` / `insertChild()` / `removeChild()` / `recomputeChildrenDimensions()` | In-place sidebar reconciliation | Required |
| `WorkspaceParent.replaceChild()` | Declared in the adapter for future compatibility | Optional; not currently required |
| `WorkspaceSplit.setDirection()` | Root split direction normalization | Required |
| `WorkspaceTabs.currentTab` / `isStacked` / `setStacked()` | Preserve active tab and stacked mode | Required |
| `WorkspaceTabs.selectTab()` / `selectTabIndex()` | Select target leaf by identity/index | One of them required |
| `WorkspaceTabs.tabsContainerEl` | Reorder leaf content DOM | Required |
| `WorkspaceTabs.tabHeaderContainerEl` | Remove stale headers after stacked-tab updates | Optional; cleanup skipped if absent |
| `WorkspaceTabs.updateTabDisplay()` | Fallback when `recomputeChildrenDimensions()` is absent | Optional fallback |
| `WorkspaceLeaf.tabHeaderEl` | Track/repair tab header DOM order | Optional; header parity checks use it when present |
| `WorkspaceLeaf.working` | Wait for deferred/working views during restore | Optional; treated as false if absent |
| `Vault.readConfigJson()` / `writeConfigJson()` | Native `workspaces.json` mirror | Optional; mirror skipped if absent |
| `App.viewRegistry` (`viewByType`, `typeByExtension`) | Available pane discovery | Optional; fallback pane list used if absent |
| `App.internalPlugins.getEnabledPluginById()` + `openGlobalSearch()` | Route global search to a preset containing Search | Optional; search routing skipped if absent |

## Monkey-patched public methods

- `Workspace.setActiveLeaf`: scoped suppression during leaf creation and a short post-apply focus guard that cancels on user input or explicit `focus: true`.
- `WorkspaceSidedock.collapse()` / `expand()`: wrapped to notify open-state capture because Obsidian does not emit `layout-change` for these calls.
- Global search plugin `openGlobalSearch()`: wrapped to route search to a preset containing Search.

All wrappers restore the original method on cleanup/unload and check identity before restoring.
