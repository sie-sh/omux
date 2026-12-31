# Omux

Tmux-like Obsidian plugin for workspace switching, sidebar presets, and fast pane navigation.

Omux keeps its own workspace and sidebar-preset state in plugin `data.json`, reconciles live Obsidian layouts in place, and keeps a copy of workspaces in `.obsidian/workspaces.json`. It is designed for quick keyboard-driven switching without leaving the current note.

## Features

- **Workspaces** — save and switch main-area layouts, including splits, tab groups, active tab, scroll/cursor position, pane history, and stacked tabs. Includes recent-workspace switching, close-on-empty, verified switches that preserve the saved target on failure, and tab moves between workspaces.
- **Sidebar presets** — save and switch left/right sidebar structures, pane order, duplicates, stacked tabs, split flex dimensions, optional side-dock width, and open/collapsed state.
- **Unified picker** — one modal for go-anywhere navigation, Omux actions, workspaces, sidebar presets, individual panes, and available sidebar panes.
- **Navigation HUD** — immediate feedback while cycling workspaces or sidebar presets and jumping to a numbered space.
- **Global search routing** — opens Search in the most recent preset containing a Search pane.
- **Settings** — close-on-empty behavior, Unique Sidebar Panes, Capture Open Sidebars, Save Sidebar Width, Navigation HUD/minimal status bar, ribbon/command actions, picker keybinds and symbols, debug logging, error-bundle export, and reset.

## Installation

Install **BRAT** from Obsidian's Community Plugins, then use **Add Beta Plugin** with
`sie-sh/omux` and enable **Omux**.

## License

[0BSD](LICENSE)
