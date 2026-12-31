---
updated: 2026-12-30
---

# Workspaces

Omux keeps workspaces as its own source of truth in plugin `data.json` and drives live main-area leaves open/close to switch instead of applying layouts through the built-in Workspaces plugin. Changes are mirrored as a best-effort compatibility copy to `.obsidian/workspaces.json` (and to the built-in Workspaces plugin when enabled); plugin data remains authoritative, and mirror failures are reported without rolling back a successful workspace switch.

Each workspace stores its main-area tree: splits, split flex sizing (`dimension`), tab groups, tab order, stacked state, active tab, active leaf, and pane view state. Tab-group sizing is never stored; switching workspaces leaves live tab sizing untouched.

## Commands (`omux:space:*`, `omux:workspace`, `omux:spaces`, `omux:tabs`)

- `Workspaces > Open Workspace…` (`Alt+Y`) — fuzzy vertical list of workspaces with their open tabs listed below each; type a new name to create one. While open: `Alt+E` cycles tree/alphabetical/recent sorting, `Alt+Up/Down` reorders the selected workspace (or moves a selected tab before/after another tab across workspaces), `Ctrl+R` renames it, and `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `Workspaces > Open Space…` / `Workspaces > Open Tab…` — focused picker modes listing spaces only or tabs only.
- `Workspaces > Next Space` / `Workspaces > Previous Space` (`Alt+P` / `Alt+U`)
- `Workspaces > New Space` — immediately creates and switches to the next auto-named `workspace N` (no prompt) with all main tabs cleared and the current sidebars kept.
- `Workspaces > Recent Space` — switch to the most recently used other workspace.
- `Workspaces > Space > Rename Space…` (`Alt+Shift+N`)
- `Workspaces > Space > Close Space` — close the active workspace and activate the next one. Closing the last open tab of a workspace also closes that workspace and switches to the next (including when the tab is closed just before a switch, unload, or debounced autosave); closing the only remaining workspace replaces it with a fresh `default` workspace. Disable **Close workspace when all tabs are closed** under Settings → Behavior to keep the empty workspace instead.
- `Workspaces > Space > Swap Space with Next` / `Workspaces > Space > Swap Space with Previous` — reorder the active space in cycle order (disabled by default).
- `Workspaces > Tab > Move Tab to Space…` — move the current main tab to another workspace; if the source workspace loses its last tab it is closed and the target workspace becomes active.
- `Actions…` (`omux:actions`) — opens the unified picker in `>` Omux actions mode.

## Behavior

Layouts autosave as you work, and switching workspaces preserves the current sidebar configuration, pane scroll, cursor position, pane navigation history, and the focused tab in stacked groups. Scroll, cursor/selection, and native leaf history are session-only pane state; they survive workspace switches and tab moves while Obsidian stays open, but are not written to `data.json` and do not survive an app restart (saved view state and layout do).

A workspace switch is applied to the live main-area leaves and verified before its captured result is saved back to the workspace. If a required view cannot be opened or the live layout does not match the requested workspace, the switch fails, the previous live workspace is restored, the saved target remains unchanged, the HUD retracts, and an error Notice is shown. Successful switches reuse matching live leaves where safe and save the verified live layout; stale/empty layouts are never written over a target workspace. During the switch, tab-row CSS transitions and main-tab smooth scrolling/sliding updates are suppressed so the live layout snaps to the target, then geometry is finalized once before verification.

The status bar shows the current workspace; clicking it opens a menu anchored above it with `Open Workspace…`, workspace entries, and `New Space`. Right-click an entry for a submenu on its left with Rename and Delete.

- Moving the last tab out of a workspace closes that workspace and activates the target workspace while **Close workspace when all tabs are closed** is enabled, whether using the move-tab command or a picker cross-workspace tab reorder. Moving the current tab uses the most recent main-area leaf.

## Popout windows

Workspaces cover only the main window's main-area tree (`rootSplit`). Obsidian popout/new-window
leaves are not captured, restored, or closed; a tab moved into a popout leaves the saved main
workspace. With **Close workspace when all tabs are closed** enabled, moving every main tab into a
popout can cause the active workspace to close. Switching workspaces activates the target main
leaf. See the [popout scope audit](<../sprint/26.12.30 popout-audit/README.md>) for the known
exposure points.
