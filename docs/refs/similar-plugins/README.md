---
updated: 2026-12-30
---

# Comparable Obsidian plugin studies

Source-based comparison reports for workspace, sidebar-preset, and navigation plugins. These are
reference studies, not dependencies; checkouts are under ignored `ref/<plugin>/` and each report
records its inspected repo/commit, useful implementation details, and a `Testing approach`
section. For Omux's own design and current behavior, see the
[research index](../../research/README.md), [architecture](../../architecture/overview.md),
and [product docs](../../product/).

| Plugin | Report | Overlap and main takeaway |
| --- | --- | --- |
| Pane Relief | [pane-relief.md](pane-relief.md) | Not a workspace switcher; per-tab native history, focus-lock, and workspace save/load hooks |
| Sidebar Layouts | [sidebar-layouts.md](sidebar-layouts.md) | Strong sidebar-preset overlap; captures/restores pane arrangements through live leaf movement, with weaker verification/history/workspace coverage |
| Sidebar Columns | [sidebar-columns.md](sidebar-columns.md) | Experimental nested sidebar columns/rows; safety/backup patterns and structural limits |
| Workspaces Plus | [workspaces-plus.md](workspaces-plus.md) | Close workspace-picker overlap; saves full layouts and restores via `changeLayout`, not live reconciliation |
| Workspace++ | [workspace-plus-plus.md](workspace-plus-plus.md) | High workspace/sidebar-preset overlap; whole-workspace JSON through `changeLayout`, plus history/groups/sync/mobile/popouts |
| Supercharged Workspaces | [supercharged-workspaces.md](supercharged-workspaces.md) | Basic workspace save/load and organization UI; no live reconciliation or verified switching |
| Workspace Navigator | [workspace-navigator.md](workspace-navigator.md) | Direct workspace-save/load overlap; full-layout rebuild and file-explorer expansion restore |
| Context Workspaces | [context-workspaces.md](context-workspaces.md) | Thin UI/themes layer over Obsidian's built-in Workspaces plugin; low implementation overlap |
| Obsidian Tmux | [obsidian-tmux.md](obsidian-tmux.md) | In-memory tmux-style whole-layout snapshots; conceptually overlaps workspace switching but lacks persistence/verification |
| Window Spaces | [window-spaces.md](window-spaces.md) | Multi-window/popout spaces competitor; different domain from main-area workspaces and sidebar presets |

Related broader plugin surveys: [sidebar plugin targets](../../research/sidebar-plugin-targets.md)
and [sidebar plugin source study](../../research/sidebar-plugin-source-study.md).
