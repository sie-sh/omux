---
updated: 2026-12-30
---

# Obsidian sidebar plugin compatibility targets

Compatibility target list derived from plugin repositories, READMEs, and issue reports. It prioritizes integration risks; it is not a claim that every plugin has been tested with Omux.

## Tier 1 — must-test complex sidebar plugins

| Plugin / ID / links | Sidebar behavior | Why it stresses Omux |
|---|---|---|
| **Notebook Navigator** (`notebook-navigator`) · [directory](https://community.obsidian.md/plugins/notebook-navigator) · [repo](https://github.com/johansan/notebook-navigator) | Custom left Navigator and right calendar views; single/dual/stacked panes inside the view; force-reveal/focus and calendar-leaf detach. | Uses `getLeftLeaf`/`getRightLeaf`, `revealLeaf`, `setActiveLeaf`, async indexing, multiple leaves, and focus handoffs. |
| **Pane Relief** (`pane-relief`) · [directory](https://community.obsidian.md/plugins/pane-relief) · [repo](https://github.com/pjeby/pane-relief) | Per-tab history, tab/group/window movement, maximize, sliding panes, **Focus Lock**, Workspaces integration. | Focus Lock changes sidebar focus; workspace-state persistence and tab/group indexing interact with reconciliation. |
| **Hover Editor** (`obsidian-hover-editor`) · [directory](https://community.obsidian.md/plugins/obsidian-hover-editor) · [repo](https://github.com/nothingislost/obsidian-hover-editor) | Full editors in popovers, multiple popovers, focus reversion on close, minimize/pin/nav. | Uses unpublished Obsidian functionality; high focus-stealing/reversion and lifecycle risk. |
| **Excalidraw** (`obsidian-excalidraw-plugin`) · [directory](https://community.obsidian.md/plugins/obsidian-excalidraw-plugin) · [repo](https://github.com/zsviczian/obsidian-excalidraw-plugin) | Custom right-sidebar sidepanel with internal tabs/select UI, singleton state, persisted tabs, optional popout; reparents live leaves. | Uses `getRightLeaf`, `openPopoutLeaf`, `loadIfDeferred`, `removeChild`/`insertChild`/`setDimension`/`requestResize`, `detachLeavesOfType`, and `active-leaf-change`. |
| **Smart Connections** (`smart-connections`) · [directory](https://community.obsidian.md/plugins/smart-connections) · [repo](https://github.com/brianpetro/obsidian-smart-connections) | Connections/Lookup sidebar views; find/reveal existing leaves; expand collapsed ancestors. | `expand_leaf_ancestors()` calls `setCollapsed(false)`/`expand()` and focus-activates, potentially reopening sidebars during apply. |
| **Workspaces Plus** (`workspaces-plus`) · [directory](https://community.obsidian.md/plugins/workspaces-plus) · [repo](https://github.com/jsmorabito/obsidian-workspaces-plus) | Picker/hotkeys, full-layout save/load, overrides, workspace styling; auto-save on layout changes. | Bulk layout replacement and auto-save can race Omux capture/persistence. |
| **Vertical Tabs** (`vertical-tabs`) · [directory](https://community.obsidian.md/plugins/vertical-tabs) · [repo](https://github.com/oxdc/obsidian-vertical-tabs) | Custom vertical tab sidebar with groups, collapse/expand, drag/reorder, splits, zen mode, history, API/events. | Reorganizes workspace tabs/groups; stress drag/drop, group collapse, splits, and event coexistence. |
| **File Tree Alternative** (`file-tree-alternative`) · [directory](https://community.obsidian.md/plugins/file-tree-alternative) · [repo](https://github.com/ozntel/file-tree-alternative) | Custom left file tree with two internal panes, divider, folder focus, mobile auto-close. | Internal panes are inside one view; must not flatten them into workspace splits. |
| **Sidebar Layouts** (`sidebar-layouts`) · [repo](https://github.com/mrkhachaturov/obsidian-sidebar-layouts) · unlisted/pre-directory | Saved per-sidebar layouts, top/stacked panels, height shares, live-panel movement, header buttons, public API. | Direct overlap with Omux: live leaf movement, state preservation, lower-group rebuild, workspace restore. |
| **Sidebar Columns** (`sidebar-columns`) · [directory](https://community.obsidian.md/plugins/sidebar-columns) · [repo](https://github.com/an1uk/obsidian-sidebar-columns) | Experimental native sidebar columns/row splits, collapse rails, snapshot/restore, version gates. | Nonstandard nested sidebar geometry; width limits and restore interactions. |

## Tier 2 — useful coverage

| Plugin / ID | Sidebar behavior | Why useful |
|---|---|---|
| **make.md** (`make-md`) | Navigator tab, Spaces, three-panel overview, custom views, Hover-Editor-derived Flow. | Large navigation/workspace layer with async indexing and UI overlap. |
| **Sidebar Jump** (`sidebar-jump`) | Focus/open left/right sidebars, custom panes, exact cursor/selection/scroll restoration. | Direct focus/restore canary. |
| **Open Tab Settings** (`open-tab-settings`) | New-tab behavior, preview/dedup across groups/popouts, preferred group, focus. | Patches Obsidian internals; interacts with leaf creation and duplicate policy. |
| **Calendar** (`calendar`) | Right-sidebar `ItemView`, movable/pinnable, opens notes in splits, sets active leaf. | Huge installed base; old ItemView lifecycle and direct focus calls. |
| **Recent Files** (`recent-files-obsidian`) | Custom sidebar list, drag/drop, hover previews, file-open tracking. | Standard custom sidebar lifecycle at high adoption. |
| **Portals** (`portals`) | File browser with portal tabs/stacks and internal collapsible/resizable Side Portal. | Internal tabs plus nested side pane. |
| **Quiet Outline** (`obsidian-quiet-outline`) | Custom sidebar outline, remembered scroll/expansion, focus/keys, reload placement issue. | View recreation and default/restored placement. |
| **Commander** (`cmdr`) | Adds/removes/reorders commands across ribbon/title/status/headers/menus; hides ribbon/status items. | High adoption; ribbon/sidebar-toggle presentation interactions. |
| **Sidebar Fold** (`sidebar-fold`) | Hides sidebars on note open/click, hover reveal, remembers widths via internal size, Notebook Navigator support. | Width persistence and auto-collapse timing. |
| **Breadcrumbs** (`breadcrumbs`) | Registers Tree/Matrix custom views; commands activate views in sidebar. | Broad custom-view regression coverage. |

## Tier 3 — lower priority / narrower

| Plugin / ID | Sidebar behavior | Notes |
|---|---|---|
| **Quick Explorer** (`quick-explorer`) | Title/status-bar file menu, quick preview; avoids opening sidebar. | Test with Hover Editor and Pane Relief. |
| **Quick Peek Sidebar** (`quick-peek-sidebar`) | Hover-edge expand/collapse, max widths, overlay, pin. | Hover timing and width clamping. |
| **Auto Hide** (`obsidian-auto-hide`) | Click editor collapses sidebar; expands via ribbon/edge. | Auto-collapse event races. |
| **Focused Sidebar** (`focused-sidebar`) | Toggles sidebar sections to full height via `WorkspaceSidedock.children` and `dimension`; menu patch. | Repo README only; directory status unverified. |
| **Hide Sidebars on Window Resize** (`obsidian-hide-sidebars-when-narrow`) | Width-threshold collapse/reopen. | Resize-driven collapse and width persistence. |
| **Homepage** (`homepage`) | Opens note/canvas/base/workspace at startup; can replace/remove tabs. | Workspace restore/startup races. |

## Evaluated but not primary sidebar targets

Dataview, Templater, Omnisearch, Style Settings, Minimal Theme Settings, and Iconize do not directly manage sidebar panes/layout. Surfing and legacy Sliding Panes are lower priority; Sidebar Tasks/Sectioned Sidebar/Tab Groups are watchlist items.

## Contract-test implications

- Distinguish real Obsidian sidebar leaves from panes nested inside one custom view; never flatten internal panes.
- Test live-panel movement/reuse (Sidebar Layouts, Smart Connections) preserving scroll/selection/focus and avoiding duplicates.
- Test bidirectional focus (Pane Relief, Sidebar Jump, Hover Editor, Notebook Navigator).
- Treat deferred/unloaded leaves as normal (`loadIfDeferred`, async startup, plugin reload).
- Re-measure external geometry changes instead of trusting cached dimensions.
- Test workspace snapshot/restore and auto-save races (Workspaces Plus, Sidebar Layouts, Sidebar Columns, Homepage).
- Test leaf-creation monkey patches and dedup/focus behavior (Open Tab Settings, Calendar, Pane Relief).
