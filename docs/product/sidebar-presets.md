---
updated: 2026-12-30
---

# Sidebar presets

Sidebar presets are stored in the plugin's `data.json` as structural trees per side: splits, split flex sizing (`dimension`), tab groups, pane order, duplicates, stacked state, and active tab; side-dock width and open/collapsed state are optional per policy. Tab-group sizing is never stored. Preset leaves store placement and view type, not plugin-specific view state.

Native sidebar edits auto-save into the active preset. Structure, split flex sizing, tab selection, and stacked state are always captured; side-dock width is included when **Save Sidebar Width** is enabled (default off); collapse/expand and open state are included unless **Capture Open Sidebars** is disabled (default on). New presets start blank.

Preset switches reuse matching live leaves when possible — stable IDs first, then view-type occurrence — so mounted panes survive instead of being recreated, and reconcile changed tab groups/splits in place through Obsidian's parent/leaf APIs. Scroll, cursor/selection, and leaf history are matched by stable leaf ID; that deep pane state is session-only and is not persisted in `data.json`. File-bound panes (Outline, Backlinks, Properties, etc.) resync to the active note. Tabs are selected by leaf identity, the target preset's selected tab determines the active sidebar leaf without stealing main-note focus, stacked state is applied with verified setters, tab-row CSS transitions are suppressed during the switch, and desktop sidedock open/close animations are suppressed so panes settle directly into the target arrangement (the mobile drawer keeps its native animation). A side whose live tree already matches the target skips reconciliation, resize, and native layout saving.

Split flex dimensions are captured and restored; tab-group sizing is never captured or restored. Side-dock width is captured/restored only when **Save Sidebar Width** is enabled (off by default). **Capture Open Sidebars** is on by default and stores/restores whether each sidebar is open or collapsed. Persisted presets are migrated to the current schema when loaded or picked up. Presets without captured width or open state leave the current live width/collapse values unchanged until captured.

Each apply reuses or reconciles the live sidebar, verifies represented leaves, view types, active state, and open state before reporting success, and serializes sidebar mutations. Layout events that arrive during an apply are captured only after a successful switch rather than overwriting the target preset. A pane whose view type is unavailable or fails to mount is skipped and listed in a Notice while the remaining panes apply; a structural apply or persistence failure restores the previous live sidebar and leaves the active/stored preset unchanged. The status bar shows the active preset; clicking it opens a menu anchored above it with `Open Sidebar…`, preset entries, and `New Preset…`; right-click an entry for Rename/Delete on a submenu to its left. The active preset is re-applied on reload if the restored workspace sidebars drifted.

Presets can leave the left sidebar empty and keep everything in the right sidebar.

Desktop sidebar presets cover only the main window's left/right docks (`leftSplit`/`rightSplit`).
A pane moved into an Obsidian popout window is not captured in the preset; applying that preset
may create a dock copy while the popout copy remains.

## Commands (`omux:preset:*`, `omux:sidebar`, `omux:presets`, `omux:panes`)

- `Sidebars > Open Sidebar…` (`Alt+Ctrl+Y`) — fuzzy picker; type a new name to create and activate a new blank preset. While open: `Alt+E` cycles tree/alphabetical/recent sorting, `Alt+Up/Down` reorders the selected preset, `Ctrl+R` renames it, `Ctrl+Backspace` (or the row X button on hover) deletes it. All picker keybinds are configurable in Settings.
- `Sidebars > Open Preset…` (`omux:presets`) — opens the unified picker focused on presets only (`#` mode under `!` sidebar).
- `Sidebars > New Preset…` (`omux:preset:new`) — prompted new sidebar preset.
- `Sidebars > Next Preset` / `Sidebars > Previous Preset` (`Alt+Ctrl+P` / `Alt+Ctrl+U`)
- `Sidebars > Recent Preset` (`omux:preset:recent`) — switch to the most recently used other preset.
- `Sidebars > Preset > Rename Preset…`, `Sidebars > Preset > Close Preset`, and `Sidebars > Preset > Swap Preset with Next` / `Sidebars > Preset > Swap Preset with Previous` (swap disabled by default).
- `Sidebars > Open Pane…` (`omux:panes`) — opens the unified picker in the nested `$` panes-only mode under `!` sidebar, then picks which sidebar (left/right), ordered by most recent add. `Alt+E` cycles tree/alphabetical/recent sorting and `Alt+Up/Down` reorders panes when not alphabetically sorted (no rename/delete). `Ctrl+Enter` on a raw pane row adds a new pane to the current preset regardless of Unique Sidebar Panes. Choosing a pane keeps keyboard focus on the active note when a note was focused; if the pane is already open it is revealed instead of duplicated, and with **Unique Sidebar Panes** enabled a pane only present in another preset switches to that preset and reveals it. A failed reveal does not mark the pane handled.

## Global search routing

Omux hooks Obsidian's `global-search:open` path (Ctrl+Shift+F and other Search entry points). If the active preset has a Search pane, Obsidian reveals and focuses it normally. If it does not, Omux switches to the most recent preset containing Search (that preset becomes active) and opens Search there without capturing the old live layout over the previously active preset's stored layout; if no preset contains Search, Obsidian opens it in the active preset as usual. The hook is not installed on mobile, and a failed switch is logged and falls back to the normal open path.
