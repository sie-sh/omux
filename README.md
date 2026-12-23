# Omux

Tmux-like Obsidian plugin for workspace switching, sidebar presets, and fast pane navigation.

Omux keeps its own workspace and sidebar-preset state in plugin `data.json`, reconciles live Obsidian layouts in place, and keeps a copy of workspaces in `.obsidian/workspaces.json`. It is designed for quick keyboard-driven switching without leaving the current note.

## Features

- **Workspaces** — save and switch main-area layouts, including splits, tab groups, active tab, scroll/cursor position, pane history, and stacked tabs. Includes recent-workspace switching, close-on-empty, verified switches that preserve the saved target on failure, and tab moves between workspaces.
- **Sidebar presets** — save and switch left/right sidebar structures, pane order, duplicates, stacked tabs, split flex dimensions, optional side-dock width, and open/collapsed state.
- **Unified picker** — one modal for go-anywhere navigation, Omux actions, workspaces, sidebar presets, individual panes, and available sidebar panes.
- **Navigation HUD** — immediate feedback while cycling workspaces or sidebar presets.
- **Global search routing** — opens Search in the most recent preset containing a Search pane.
- **Mobile support** — workspace switching and a reserved mobile sidebar preset.
- **Settings** — close-on-empty behavior, Unique Sidebar Panes, Capture Open Sidebars, Save Sidebar Width, Navigation HUD/minimal status bar, ribbon/command actions, picker keybinds and symbols, debug logging, error-bundle export, and reset.

## Installation

1. Build the plugin:

   ```sh
   bun install
   bun run build
   ```

2. Copy `main.js`, `manifest.json`, and `styles.css` into your vault's `.obsidian/plugins/omux/` directory, or run (the script defaults to a vault path and accepts an explicit target):

   ```sh
   bun run install:vault /path/to/vault
   ```

3. Enable **Omux** in Obsidian's Community Plugins settings.

## Documentation

- Product: [Workspaces](docs/product/workspaces.md), [Sidebar presets](docs/product/sidebar-presets.md), [Picker, HUD, settings, and mobile](docs/product/interface.md)
- Architecture: [Overview](docs/architecture/overview.md), [Reconciler](docs/architecture/reconciler.md), [Obsidian interop](docs/architecture/interop.md), [Development and testing](docs/architecture/development.md), [Code style](docs/architecture/code-style.md)
- Rewrite: [Rewrite documentation](docs/sprint/refactor2/rewrite/README.md), [Specification](docs/sprint/refactor2/rewrite/spec.md), [Implementation plan](docs/sprint/refactor2/rewrite/plan.md)
- Research: [Obsidian API support](docs/research/obsidian-api-support.md), [Sidebar plugin compatibility targets](docs/research/sidebar-plugin-targets.md), [Sidebar plugin source study](docs/research/sidebar-plugin-source-study.md), [Vim Motions devops and agent tooling](docs/research/vim-motions-devops.md)

## License

0BSD
