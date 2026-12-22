# Picker, HUD, settings, and mobile

## Unified picker

All pickers use one modal with a breadcrumb path above the input. Breadcrumbs always start at the root, e.g. `omux > workspace > tabs` and `omux > sidebar > presets`. The symbols available in the current mode sit at the far right of that line, each with a one-word annotation (`actions`, `workspace`, `sidebar`; then `workspaces` under workspace and `individual` under sidebar). The input starts empty in the base mode; typing a symbol enters that mode (the symbol is consumed into the breadcrumb), and `Backspace` in an empty input returns to the base mode and its top-right hints. Before initialization finishes, the HUD shows `loading...` and the picker shows `Loading...` through its non-selectable empty-state area. The tab picker groups tabs under unselectable workspace headings, including while searching. When a search matches a tab or pane, that matching row is focused while its parent workspace/preset row stays visible for context. Row X buttons stay hidden until the row is hovered.

- base (`Open…`, `omux:go-anywhere:open-picker`) — **go anywhere**: workspaces, their tabs, sidebar presets and their panes; shows the shared picker bind hints. On mobile it lists workspaces and their tabs only. A workspace containing stacked tabs carries the `stacked` marker on its workspace row, not on individual tabs.
- `>` — **omux actions**: run any registered Omux command, including `Commands…` and `New Sidebar Preset…`.
- `@` — **workspace**: workspaces and their tabs. Inside workspace mode, `#` enters its child mode **workspaces only** (top-level workspace rows only, no tab rows).
- `!` — **sidebar**: sidebar presets and their panes. Inside sidebar mode, `$` enters its child mode **individual**: available sidebar panes only (sidebar panes, then sidebar choice).
- Base symbols are `>` actions, `@` workspace, and `!` sidebar; `#` is only offered inside `@` workspace and `$` only inside `!` sidebar.
- `Open Workspace…` starts in `@` workspace → `#` workspaces only; `Open Sidebar…` starts in `!` sidebar mode; `Open Pane…` starts in `!` sidebar → `$` individual; `Move Tab to Workspace…` starts in workspace → workspaces-only move mode; `Commands…` starts in `>` actions mode.

Picker binds: by default `Alt+E` cycles tree/alphabetical/recent sorting, `Alt+Up/Down` reorders the selected workspace/preset/pane and moves a selected tab before the previous or after the next tab across workspaces, `Ctrl+R` renames a workspace/preset, and `Ctrl+Backspace` (or the row X button on hover) closes a tab or deletes a workspace/preset; `Esc` cancels. All picker keybinds are configurable under **Settings → Picker keybinds** with Default, Ctrl, or Custom (keybind picker). In the individual pane picker, `Ctrl+Enter` adds a new pane to the current sidebar preset regardless of Unique Sidebar Panes. Pane mode has no rename/delete.

## Navigation HUD

Cycling workspaces or sidebar presets with the `Next`/`Previous` commands immediately shows a single reusable HUD 96px above the bottom center of the main workspace, before workspace loading finishes. Its small title reads `Open` for cycles and `Swap` for workspace/preset swaps, using `--font-ui-small` in `--text-faint`. Before initialization it shows `loading...`. The first hit nudges the track 16px in the cycle direction; repeated hits roll one full row with a 140ms ease-out transform transition, clipped by `overflow: hidden`. Swap keeps the current item fixed in the center and sends the swapped neighbor from outside the bottom (or top) across to the opposite slot behind the current row; the current row's `--background-secondary` background masks overlap. Repeat hits update the HUD in place without spawning a new element; entry is instant, it stays active for 800ms after the last hit, then fades out over 250ms. The centered target is bold, the item just exited is struck through and faint, and other/next items use normal primary text; the container uses `--background-secondary`. The outer container uses the next rounded radius step (`--radius-l`). If a switch fails, the HUD is retracted instead of showing a rejected target; the next hit shows a fresh HUD. Toggle it in Settings under **Navigation HUD** (enabled by default).

## Settings

- **General**
  - **Navigation HUD** — show the HUD when cycling workspaces or sidebar presets (default on).
- **Behavior**
  - **Close workspace when all tabs are closed** — close a workspace automatically once its last tab is closed (default on).
  - **Unique Sidebar Panes** — picks the sidebar preset with the desired pane when picked (default on).
  - **Capture Open Sidebars** — store and restore which sidebars are open or collapsed in each preset (default on).
  - **Save Sidebar Width** — capture and restore the side dock width in presets. Pane split dimensions are always captured (default off).
- **Debug Logging** — write verbose Omux lifecycle, migration, layout, workspace, sidebar, reconcile, interop, and picker events to the developer console (default off).
- **Picker keybinds** — page with Default, Ctrl, or Custom bindings for Sort, Rename, Delete, Swap Next, and Swap Previous. Custom shows a keybind picker to the left of the dropdown.

## Hotkeys

Workspace: `Alt+Y` picker, `Alt+U` previous, `Alt+P` next, `Alt+Shift+N` rename.

Sidebar presets: `Alt+Ctrl+Y` preset picker, `Alt+Ctrl+U` previous, `Alt+Ctrl+P` next.

New workspace creates the next auto-named `workspace N` immediately; use rename to name it.

## Mobile

The plugin loads on mobile for workspace switching, but sidebar preset UI, commands, picker entries/mutations, and desktop preset capture are disabled there; the go-anywhere picker lists workspaces only and does not offer `!` sidebar or sidebar rows.

Mobile keeps its own reserved primary sidebar preset (`sidebars.mobile` in plugin data), automatically applied on startup and saved from native mobile sidebar changes; desktop sidebar presets never touch it, and mobile workspace switches preserve it.

Desktop and mobile both apply sidebar presets through the same leaf reconciler path.
