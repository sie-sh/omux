---
updated: 2026-12-31
---

# Picker, HUD, settings, and mobile

## Unified picker

All pickers use one modal with a breadcrumb path above the input. Breadcrumbs always start at the root, e.g. `omux > workspace > tabs` and `omux > sidebar > presets`. Path separators (`>`) in the breadcrumb and in command group/label paths use secondary gray (`--text-muted`), not the accent. Unselectable group headings have 4px top and bottom padding. The symbols available in the current mode sit at the far right of that line, each with a one-word annotation (`actions`, `workspace`, `sidebar`; then `spaces` and `tabs` under workspace, `presets` and `panes` under sidebar). The input starts empty in the base mode; typing a symbol enters that mode (the symbol is consumed into the breadcrumb), and `Backspace` in an empty input returns to the base mode and its top-right hints. Before initialization finishes, the HUD shows `loading...` and the picker shows `Loading...` through its non-selectable empty-state area. The tab picker groups tabs under unselectable workspace headings, including while searching. Tab rows use each leaf's captured Obsidian icon (for example Bases, Canvas, or plugin views) instead of a hardcoded file icon, falling back to remembered pane visuals or `lucide-file`. When a search matches a tab or pane, that matching row is focused while its parent workspace/preset row stays visible for context. Row X buttons stay hidden until the row is hovered.

- base (`Open All…`, `omux:all`) — **go anywhere**: workspaces and their tabs, sidebar presets and their panes, all registered commands grouped as `Commands > General`, `Commands > Picker`, `Commands > Workspace`, and `Commands > Sidebar`, and the full available-pane list under unselectable section headings, in that order (`Workspaces`, `Sidebar`, the command groups, `Panes`). These headings are filters over one combined list; typing narrows across all sections and keeps matching section headings. With a non-empty query, matching workspace/tab rows use per-space headings (`Workspaces > <space>`) and sidebar rows use per-preset headings (`Sidebar > <preset>`) instead of the generic section headings. Shows the shared picker bind hints. On mobile, sidebar sections are omitted, leaving workspaces/tabs and commands. A workspace containing stacked tabs carries the `stacked` marker on its workspace row, not on individual tabs.
- `>` — **omux actions**: run any registered Omux command, including `Actions…` and `New Preset…`.
- `@` — **workspace**: workspaces and their tabs. Inside workspace mode, `#` switches to **spaces only** (top-level workspace rows, no tab rows) and `$` switches to **tabs only**.
- `!` — **sidebar**: sidebar presets and their panes. Inside sidebar mode, `#` switches to **presets only** and `$` switches to **panes only** (available sidebar panes, then sidebar choice). Pane icons come from live views, built-in fallbacks, and visuals remembered from panes you have opened.
- Base symbols are `>` actions, `@` workspace, and `!` sidebar; `#` is only offered inside `@` workspace and `$` only inside `!` sidebar.
- `Open Workspace…` starts in `@` workspace mode (workspaces and tabs); `Workspaces > Open Spaces…` starts in `#` spaces only; `Workspaces > Open Tabs…` starts in `$` tabs only; `Open Sidebar…` starts in `!` sidebar mode; `Sidebars > Open Presets…` starts in `#` presets only; `Sidebars > Open Panes…` starts in `$` panes only; `Workspaces > Space > Move Tab to Space…` starts in spaces-only move mode; `Actions…` starts in `>` actions mode.

Picker binds: by default `Alt+E` cycles tree/alphabetical/recent sorting in sortable pickers, `Alt+Up/Down` reorders the selected workspace/preset/pane and moves a selected tab before the previous or after the next tab across workspaces, `Ctrl+R` renames a workspace/preset, and `Ctrl+Backspace` (or the row X button on hover) closes a tab or deletes a workspace/preset; `Esc` cancels. Swap reordering is unavailable while a picker is sorted alphabetically. Bottom hints and keybind actions are computed from the selected row type across every picker; unsupported actions are neither shown nor executable (for example, raw pane rows do not offer rename or sort, and selected action rows offer only run/cancel). All picker keybinds are configurable under **Settings → Picker keybinds** with Default, Ctrl, or Custom (keybind picker). In the base picker's raw pane list and in the panes mode, `Ctrl+Enter` adds a new pane to the current sidebar preset regardless of Unique Sidebar Panes; new panes go into the top split. Raw pane rows support swap reordering (when not sorted alphabetically) but no rename, delete, or sort. Pane mode has no rename/delete or sort.

## Navigation HUD

Cycling workspaces or sidebar presets with the `Next`/`Previous` commands immediately shows a single reusable HUD 96px above the bottom center of the main workspace, before workspace loading finishes. Its small title reads `Open · Space`, `Open · Preset`, `Swap · Space`, or `Swap · Preset`, using `--font-ui-small` in `--text-faint`. Before initialization it shows `loading...`; when loading ends, that HUD exits with the same 250ms fade-out transition. Every entry in the current scope is also rendered in an offscreen body-attached sizer so the HUD width stays stable and fits the longest name even when the HUD is hidden before opening; displayed names truncate after 20 characters, and each row shows its order number at the left (`1.`) with the name centered across the max-width row. The first hit nudges the track 16px in the cycle direction; repeated hits roll one full row with a 150ms ease-out transform transition clipped by the rows viewport, not the header. Swap keeps the current item fixed in the center: the swapped neighbor slides smoothly between the outer top and bottom slots, while the item filling the vacated slot enters slowly from outside the rows viewport and keeps the same dimmed color as an exited item for the HUD's lifetime. During swap, row order numbers lift into an overlay above the rows and the current row background and move as one continuous one-row tape (`1 2 3` to `2 3 4`, wrapping cyclically), independent of the independently animated labels underneath; the original row numbers are hidden for the duration. Tape numbers follow their slot: the current-slot number stays at full opacity while side-slot numbers use the dimmed `0.6` state, transitioning color and opacity over 150ms from motion start, and numbers entering from offscreen start already dimmed. The current row's `--background-secondary` background masks overlap; the rows viewport clips the motion so it cannot cover the header. Repeat hits update the HUD in place without spawning a new element; entry is instant, it stays active for 800ms after the last hit, then fades out over 250ms. The centered target is bold and bright, while both side rows (previous/next) and their numbers are dimmed at `0.6`; order numbers use `--text-faint` and the container uses `--background-secondary`. Row color, opacity, and background changes transition over 150ms at the start of the movement, matching the 150ms transform durations of nudge, ghost, entering-row, and order-tape motion; both the entering row and the moving swapped row go to the dimmed side-row state immediately (150ms) while their transforms run, and retain it through the tail. The outer container uses the next rounded radius step (`--radius-l`). If a switch fails, the HUD is retracted instead of showing a rejected target; the next hit shows a fresh HUD. Toggle it in Settings under **Navigation HUD** (enabled by default). Both status bar variants (full space/preset segments and the minimal `space · preset` item) mirror planned active targets immediately and retract to committed state on failure.

## Settings

- **Behavior**
  - **Close workspace when all tabs are closed** — close a workspace automatically once its last tab is closed (default on).
  - **Unique Sidebar Panes** — picks the sidebar preset with the desired pane when picked (default on).
  - **Capture Open Sidebars** — store and restore which sidebars are open or collapsed in each preset (default on).
  - **Save Sidebar Width** — capture and restore the side dock width in presets. Pane split dimensions are always captured (default off).
- **Appearance**
  - **Navigation HUD** — show the HUD when cycling workspaces or sidebar presets (default on).
  - **Minimal status bar** — show one compact status item with no icons displaying `space · preset`; each name is truncated after 12 characters. Clicking opens the go-anywhere picker (default off). Both full and minimal status bar layouts update optimistically to planned targets and roll back on failed switches.
- **Customization** — subpages for **Ribbon items**, **Command actions**, **Picker keybinds**, and **Picker symbols**. Ribbon item visibility updates Obsidian's ribbon hidden flag so desktop and the mobile ribbon menu match enabled Omux items. Picker keybinds use Default, Ctrl, or Custom bindings with a keybind picker beside the dropdown.
- **Advanced** — **Debug Logging**, **Error bundle**, and **Reset plugin state**.

## Recovery and reset

- On load, `data.json` is validated and migrated. Corrupt or unsupported data is copied to a dated `data.json.backup-*` file (without overwriting earlier backups) and Omux regenerates workspaces from Obsidian's native workspace data/current layout and the initial sidebar preset from the live sidebars, with an error Notice. If the backup cannot be written, the original `data.json` is left untouched and the error is shown rather than silently overwriting it.
- **Reset plugin state** backs up `data.json`, restores default settings, clears session-only pane state, rebuilds workspaces from the current live main layout (not from an old `.obsidian/workspaces.json` copy), rebuilds the sidebar preset from the live sidebars, and writes a fresh native workspace mirror.
- Failed applies, persistence, or recovery restore the previous usable state where possible and report an Obsidian Notice; a failed workspace apply never overwrites the saved target layout with an empty or partial live layout.

## Hotkeys

Workspace: `Alt+Y` picker, `Alt+U` previous, `Alt+P` next, `Alt+Shift+N` rename.

Sidebar presets: `Alt+Ctrl+Y` preset picker, `Alt+Ctrl+U` previous, `Alt+Ctrl+P` next.

New workspace creates the next auto-named `workspace N` immediately; use rename to name it.

## Mobile

The plugin loads on mobile for workspace switching, but sidebar preset UI, commands, picker entries/mutations, and desktop preset capture are disabled there; the go-anywhere picker lists workspaces/tabs and commands and does not offer `!` sidebar, sidebar sections, or sidebar rows. The mobile sidebar drawer uses its own reserved preset and the shared sidebar reconcile path.

Mobile keeps its own reserved primary sidebar preset (`sidebars.mobile` in plugin data), automatically applied on startup and saved from native mobile sidebar changes; desktop sidebar presets never touch it, and mobile workspace switches preserve it.

Desktop and mobile both apply sidebar presets through the same leaf reconciler path.
