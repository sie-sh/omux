# Sidebar presets

Sidebar presets are stored in the plugin's `data.json` as structural trees per side (splits, tab groups, pane order, duplicates, stacked state, active tab, and optionally dimensions and open-sidebar state), independent of workspaces.

Native sidebar edits auto-save into the active preset only when its structure changes; sidebar collapse/expand also auto-saves when **Capture Open Sidebars** is enabled. New presets start blank.

Preset switches reconcile existing sidebar leaves, tab groups, and splits in place through Obsidian's parent/leaf APIs, preserving mounted views and matching pane state by occurrence; file-bound panes (Outline, Backlinks, Properties, etc.) resync to the active note. Tabs are selected by leaf identity, the target preset's selected tab determines the active sidebar leaf without stealing main-note focus, and stacked state is applied with verified setters.

Sidebar widths and split dimensions are captured and restored only when **Save Sidebar Dimensions** is enabled (off by default). **Capture Open Sidebars** is on by default and stores/restores whether each sidebar is open or collapsed. Persisted presets are migrated to the current schema when loaded or picked up. Presets without captured dimensions or open state leave the current live values unchanged until captured.

Each apply checks that the live sidebar structure matches the requested preset before reporting success; sidebar mutations are serialized, and stale layout events arriving during an apply are captured only after a successful switch. The status bar shows the active preset; clicking it opens a menu anchored above it with `Open Sidebar Picker…`, preset entries, and `New Sidebar Preset…`; right-click an entry for Rename/Delete on a submenu to its left. The active preset is re-applied on reload if the restored workspace sidebars drifted.

Presets can leave the left sidebar empty and keep everything in the right sidebar.

## Commands (`omux:preset:*`, `omux:sidebar`, `omux:presets`, `omux:panes`)

- `Open Sidebar…` (`Alt+Ctrl+Y`) — fuzzy picker; type a new name to create and activate a new blank preset. While open: `Alt+E` cycles tree/alphabetical/recent sorting, `Alt+Up/Down` reorders the selected preset, `Ctrl+R` renames it, `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `Sidebars > New Preset…` (`omux:preset:new`) — prompted new sidebar preset.
- `Sidebars > Next Preset` / `Sidebars > Previous Preset` (`Alt+Ctrl+P` / `Alt+Ctrl+U`)
- `Sidebars > Preset > Rename Preset…`, `Sidebars > Preset > Close Preset`, and `Sidebars > Preset > Swap Preset with Next` / `Sidebars > Preset > Swap Preset with Previous` (swap disabled by default).
- `Sidebars > Open Panes…` (`omux:panes`) — opens the unified picker in the nested `$` individual mode under `!` sidebar, then picks which sidebar (left/right), ordered by most recent add. `Alt+E` cycles tree/alphabetical/recent sorting and `Alt+Up/Down` reorders panes (no rename/delete). Choosing a pane from the picker keeps keyboard focus on the active note when a note was focused; if the pane is already open it is revealed instead of duplicated, and with **Unique Sidebar Panes** enabled a pane only present in another preset switches to that preset and reveals it. A failed reveal does not mark the pane handled.

## Global search routing

Omux hooks Obsidian's `global-search:open` path (Ctrl+Shift+F and other Search entry points). If the active preset has a Search pane, Obsidian reveals and focuses it normally. If it does not, Omux switches to the most recent preset containing Search (that preset becomes active) and opens Search there without capturing the old live layout over the previously active preset's stored layout; if no preset contains Search, Obsidian opens it in the active preset as usual. The hook is not installed on mobile, and a failed switch is logged and falls back to the normal open path.
