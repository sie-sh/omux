# Workspaces

Omux keeps workspaces as its own source of truth in plugin `data.json` and drives live main-area leaves open/close to switch instead of applying layouts through the built-in Workspaces plugin. Changes are mirrored as a copy to `.obsidian/workspaces.json`.

Each workspace stores its main-area tree: splits, tab groups, tab order, stacked state, active tab, active leaf, and pane view state. Split flex sizing (`dimension`) is captured and restored as part of the tree.

## Commands (`omux:space:*`, `omux:workspace`, `omux:spaces`, `omux:tabs`)

- `Open Workspace…` (`Alt+Y`) — fuzzy vertical list of workspaces with their open tabs listed below each; type a new name to create one. While open: `Alt+E` cycles tree/alphabetical/recent sorting, `Alt+Up/Down` reorders the selected workspace, `Ctrl+R` renames it, `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `Workspaces > Next Space` / `Workspaces > Previous Space` (`Alt+P` / `Alt+U`)
- `Workspaces > New Space` — immediately creates and switches to the next auto-named `workspace N` (no prompt) with all main tabs cleared and the current sidebars kept.
- `Workspaces > Recent Space` — switch to the most recently used other workspace.
- `Workspaces > Space > Rename Workspace…` (`Alt+Shift+N`)
- `Workspaces > Space > Close Workspace` — closing the last open tab of a workspace also closes that workspace and switches to the next (including when the tab is closed just before a switch, unload, or debounced autosave). Disable **Close workspace when all tabs are closed** under Settings → Behavior to keep the empty workspace instead.
- `Workspaces > Space > Swap Workspace with Next` / `Workspaces > Space > Swap Workspace with Previous` — reorder the active workspace in cycle order (disabled by default).
- `Workspaces > Move Tab to Space…` — move the current main tab to another workspace; if the source workspace loses its last tab it is closed and the target workspace becomes active.
- `Actions…` (`omux:actions`) — opens the unified picker in `>` Omux actions mode.

## Behavior

Layouts autosave as you work, and switching workspaces preserves the current sidebar configuration, pane scroll, cursor position, and the focused tab in stacked groups. Plugin disable/enable and app restart keep workspaces intact.

The status bar shows the current workspace; clicking it opens a menu anchored above it with `Open Workspace Picker…`, workspace entries, and `New Workspace`. Right-click an entry for a submenu on its left with Rename and Delete.

- Moving the last tab out of a workspace closes that workspace and activates the target workspace while **Close workspace when all tabs are closed** is enabled. Moving the current tab uses the most recent main-area leaf.
