# Omux

Tmux-like Obsidian plugin for workspace switching and sidebar presets.

## Workspaces

Omux keeps workspaces as its own source of truth in plugin `data.json` and drives live main-area leaves open/close to switch instead of applying layouts through the built-in Workspaces plugin. Changes are mirrored as a copy to `.obsidian/workspaces.json`.

Commands (`omux:workspace:*`):
- `Open Workspace…` (`Alt+Y`) — fuzzy vertical list of workspaces with their open tabs listed below each; type a new name to create one. While open: `Alt+E` toggles recent/alphabetical sorting, `Alt+Up/Down` reorders the selected workspace, `Ctrl+R` renames it, `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `Next Workspace` / `Previous Workspace` (`Alt+P` / `Alt+U`)
- `New Workspace` — immediately creates and switches to the next auto-named `workspace N` (no prompt) with all main tabs cleared and the current sidebars kept.
- `Recent Workspace` — switch to the most recently used other workspace.
- `Rename Workspace` (`Alt+Shift+N`)
- `Close Workspace` — closing the last open tab of a workspace also closes that workspace and switches to the next (including when the tab is closed just before a switch, unload, or debounced autosave).
- `Move Tab to Workspace…` — move the current main tab to another workspace; if the source workspace loses its last tab it is closed and the target workspace becomes active.
- `Commands…` (`omux:commands`) — opens the unified picker in `>` Omux actions mode.

Layouts autosave as you work, and switching workspaces preserves the current sidebar configuration, pane scroll, cursor position, and the focused tab in stacked groups. Plugin disable/enable and app restart keep workspaces intact. The status bar shows the current workspace; clicking it opens a menu anchored above it with `Open Workspace Picker…`, workspace entries, and `New Workspace`. Right-click an entry for a submenu on its left with Rename and Delete.

## Sidebar presets

Sidebar presets are stored in the plugin's `data.json` as structural trees per side (splits, tab groups, pane order, duplicates, dimensions, stacked state, and active tab), independent of workspaces. Native sidebar edits auto-save into the active preset only when its structure changes. New presets start blank. Preset switches reconcile existing sidebar leaves, tab groups, and splits in place through Obsidian's parent/leaf APIs, preserving mounted views and matching pane state by occurrence; file-bound panes (Outline, Backlinks, Properties, etc.) resync to the active note. Tabs are selected by leaf identity, the target preset's selected tab determines the active sidebar leaf without stealing main-note focus, and dimensions/stacked state are applied with verified setters. Each apply checks that the live sidebar structure matches the requested preset before reporting success; sidebar mutations are serialized, and stale layout events arriving during an apply are captured only after a successful switch. The status bar shows the active preset; clicking it opens a menu anchored above it with `Open Sidebar Picker…`, preset entries, and `New Sidebar Preset…`; right-click an entry for Rename/Delete on a submenu to its left. Active preset is re-applied on reload if the restored workspace sidebars drifted.

Commands (`omux:sidebar:*`, `omux:pane:*`):
- `Open Sidebar…` (`Alt+Ctrl+Y`) — fuzzy picker; type a new name to create and activate a new blank preset. While open: `Alt+E` toggles recent/alphabetical sorting, `Alt+Up/Down` reorders the selected preset, `Ctrl+R` renames it, `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `New Sidebar Preset…` (`omux:sidebar:new`) — prompted new sidebar preset.
- `Next Sidebar` / `Previous Sidebar` (`Alt+Ctrl+P` / `Alt+Ctrl+U`)
- `Open Pane…` (`omux:pane:open-picker`) — opens the unified picker in the nested `$` individual mode under `!` sidebar, then picks which sidebar (left/right), ordered by most recent add. `Alt+E` toggles recent/alphabetical sorting and `Alt+Up/Down` reorders panes (no rename/delete). Choosing a pane from the picker keeps keyboard focus on the active note when a note was focused; if the pane is already open it is revealed instead of duplicated, and with **Unique Sidebar Panes** enabled a pane only present in another preset switches to that preset and reveals it. A failed reveal does not mark the pane handled.

## Mobile

The plugin loads on mobile for workspace switching, but sidebar preset UI, commands, picker entries/mutations, and desktop preset capture are disabled there; the go-anywhere picker lists workspaces only and does not offer `!` sidebar or sidebar rows. Mobile keeps its own reserved primary sidebar preset (`sidebars.mobile` in plugin data), automatically applied on startup and saved from native mobile sidebar changes; desktop sidebar presets never touch it, and mobile workspace switches preserve it. Desktop and mobile both apply sidebar presets through the same leaf reconciler path. The E2E suite toggles Obsidian's own `dev:mobile` emulation to test the mobile drawer preset, native edits, re-apply on enable, workspace switching, and return to desktop.

## Global search

Omux hooks Obsidian's `global-search:open` path (Ctrl+Shift+F and other Search entry points). If the active preset has a Search pane, Obsidian reveals and focuses it normally. If it does not, Omux switches to the most recent preset containing Search (that preset becomes active) and opens Search there without capturing the old live layout over the previously active preset's stored layout; if no preset contains Search, Obsidian opens it in the active preset as usual. The hook is not installed on mobile, and a failed switch is logged and falls back to the normal open path.

## Unified picker

All pickers use one modal with a breadcrumb path above the input. The symbols available in the current mode sit at the far right of that line, each with a one-word annotation (`actions`, `workspace`, `sidebar`; then `workspaces` under workspace and `individual` under sidebar). The input starts empty in the base mode; typing a symbol enters that mode (the symbol is consumed into the breadcrumb), and `Backspace` in an empty input goes up one level. When a search matches a tab or pane, that matching row is focused while its parent workspace/preset row stays visible for context. Row X buttons stay hidden until the row is hovered.

- base (`Open…`, `omux:go-anywhere:open-picker`) — **go anywhere**: workspaces, their tabs, sidebar presets and their panes; shows the shared picker bind hints. On mobile it lists workspaces and their tabs only. A workspace containing stacked tabs carries the `stacked` marker on its workspace row, not on individual tabs.
- `>` — **omux actions**: run any registered Omux command, including `Commands…` and `New Sidebar Preset…`.
- `@` — **workspace**: workspaces and their tabs. Inside workspace mode, `#` enters its child mode **workspaces only** (top-level workspace rows only, no tab rows).
- `!` — **sidebar**: sidebar presets and their panes. Inside sidebar mode, `$` enters its child mode **individual**: available sidebar panes only (sidebar panes, then sidebar choice).
- Base symbols are `>` actions, `@` workspace, and `!` sidebar; `#` is only offered inside `@` workspace and `$` only inside `!` sidebar.
- `Open Workspace…` starts in `@` workspace → `#` workspaces only; `Open Sidebar…` starts in `!` sidebar mode; `Open Pane…` starts in `!` sidebar → `$` individual; `Move Tab to Workspace…` starts in workspace → workspaces-only move mode; `Commands…` starts in `>` actions mode.

Picker binds: by default `Alt+E` toggles recent/alphabetical sorting, `Alt+Up/Down` reorders the selected workspace/preset/pane and moves a selected tab before the previous or after the next tab across workspaces, `Ctrl+R` renames a workspace/preset, and `Ctrl+Backspace` (or the row X button on hover) closes a tab or deletes a workspace/preset; `Esc` cancels. All picker keybinds are configurable under **Settings → Picker keybinds** (Delete offers `Ctrl+Backspace`, `Alt+X`, `Shift+Delete`, or both). Pane mode has no rename/delete.

## Navigation HUD

Cycling workspaces or sidebar presets with the `Next`/`Previous` commands immediately shows a single reusable HUD 96px above the bottom center of the main workspace, before workspace loading finishes. Repeat hits update it in place and keep it open without spawning a new element; entry is instant, it stays active for 400ms after the last hit, then fades out over 100ms. The centered target item uses the accent color, the item just exited uses the deeper faint text color, and other/next items use normal primary text; the container uses the theme background color (`--background-primary`) with no separate row backgrounds. The outer container uses the next rounded radius step (`--radius-m`). If a switch fails, the HUD is retracted instead of showing a rejected target. Toggle it in Settings under **Navigation HUD** (enabled by default).

## Settings

- **Navigation HUD** — show the HUD when cycling workspaces or sidebar presets.
- **Unique Sidebar Panes** — "Picks the sidebar preset with the desired pane when picked."
- **Picker keybinds** — collapsible submenu to choose the picker bindings for Sort, Rename, Delete, Move Up, and Move Down. Delete defaults to `Ctrl+Backspace`; `Alt+X` is available as an override.

Presets can leave the left sidebar empty and keep everything in the right sidebar.

## Hotkeys

Workspace: `Alt+Y` picker, `Alt+U` previous, `Alt+P` next, `Alt+Shift+N` rename. Sidebar presets: `Alt+Ctrl+Y` preset picker, `Alt+Ctrl+U` previous, `Alt+Ctrl+P` next. New workspace creates the next auto-named `workspace N` immediately; use rename to name it. The test vault also binds `workspace:next-tab` to `Alt+I` and `workspace:goto-last-tab` to `Alt+O` in `.obsidian/hotkeys.json`.

## Project layout

Source lives under `src/` following the Obsidian sample plugin layout: `main.ts` lifecycle/wiring, `commands.ts`, `settings.ts`, `core/` (unified tree model plus pure workspace/sidebar helpers), `host/` (Obsidian host adapter, reconciler, pane state, menu workaround), thin `workspaces/` and `sidebars/` managers, `ui/` (unified picker, side picker, navigation HUD, name modal, status bar), and shared `types.ts`/`utils.ts`. Built `main.js` is generated by `esbuild.config.mjs`; `manifest.json` and `versions.json` track releases.

## Architecture

Workspaces and sidebar presets share one normalized `split`/`tabs`/`leaf` tree model in `src/core/`. Workspace leaves carry stable IDs and Obsidian view state; pane scroll/cursor caches are keyed by those IDs. The plugin store and tree operations are pure; `src/host/obsidian-host.ts` is the single Obsidian adapter for capture/apply, pane state, sidebar reveal, and native workspace mirroring.

Applying a layout is transactional: if a host apply fails, managers restore the previous live layout and in-memory store and report failure; a failed sidebar switch restores the previous preset and active name. Sidebar applies verify the resulting live tree against the preset before succeeding, and all sidebar mutations run through one serialized operation chain so overlapping status-bar, picker, search, and cycling actions cannot capture mid-apply layout. Workspace rename/delete/reorder and load/create/move-tab roll back their in-memory store when saving fails. Layout changes arriving while a manager is applying are queued and processed after the apply instead of being dropped. Workspace and sidebar Next/Previous cycling share the same `CycleQueue` primitive to serialize rapid hits, stop queued steps when a run reports failure, and report planned targets immediately; failed cycles notify the HUD to retract. Persistence errors propagate to callers while the save chain continues for later saves. `.obsidian/workspaces.json` is mirrored from a snapshot of the current full layout plus each serialized workspace tree (best effort; mirror write errors are logged and do not undo a saved plugin state); it import-migrates once when plugin data has no workspaces.

## Obsidian compatibility patches

- **Stacked-tab headers**: Obsidian's stacked-tab update moves current headers into the tab container but can leave removed leaves' old headers in `.workspace-tab-header-container-inner` when leaves are replaced and stacked mode is enabled in one batch. `src/host/obsidian-reconciler.ts` explicitly removes any header in the header strip that does not belong to a current child leaf after updating a tab group.
- Sidebar/tab tree manipulation reuses live `WorkspaceTabs`/`WorkspaceSplit` containers and calls their `insertChild`/`removeChild`/`selectTab`/`setStacked`/`setDimension`/`recomputeChildrenDimensions` methods behind runtime checks, clearing leaf dimensions before reparenting, syncing DOM child order, scrolling stacked tabs into view, and requesting a workspace resize. Missing capabilities throw a logged apply failure instead of silently updating only the model; `src/host/` centralizes these calls so major Obsidian updates can be handled in one place.
- Status bar left-anchored submenus use Obsidian's internal parent/current submenu links (`src/host/obsidian-menu.ts`) so real clicks inside a right-click submenu are not hidden before the action fires, and the hover auto-open timer does not close a right-click submenu.

## Development

```sh
npm run build        # bundle main.ts -> main.js
npm run verify:fast  # typecheck + build + mock unit test
npm run verify       # fast checks + headless real-Obsidian E2E
```

`npm run test:e2e` launches an isolated, silent headless Obsidian against a temporary vault via Obsidian CLI, covering workspace create/switch/close/autosave, unified picker modes/breadcrumbs, sidebar presets, navigation HUD, disable/enable, restart restore, and mobile emulation via `dev:mobile`. Artifacts go to `artifacts/`.

`npm run install:vault [vault]` copies the built plugin into `$VAULT/.obsidian/plugins/omux/` and enables it.

## Agent workflow

- Drive/verify Obsidian through the Obsidian CLI (`npm run test:e2e`); it is headless and isolated.
- Keep tests silent and isolated (`--ozone-platform=headless`, separate `--user-data-dir`/`HOME`/`XDG_RUNTIME_DIR`); never touch a user's running Obsidian or vault.
- The mock harness is for fast unit checks; Obsidian CLI's internal `dev:cdp` is available for test-only UI keyboard events.
