# Omux

Tmux-like Obsidian plugin for workspace switching, sidebar presets, and fast pane navigation.

Omux keeps its own workspace and sidebar-preset state in plugin `data.json`, reconciles live Obsidian layouts in place, and keeps a copy of workspaces in `.obsidian/workspaces.json`. It is designed for quick keyboard-driven switching without leaving the current note.

## Features

- **Workspaces** — save and switch main-area layouts, including splits, tab groups, active tab, scroll/cursor position, and stacked tabs. Includes recent-workspace switching, close-on-empty, and tab moves between workspaces.
- **Sidebar presets** — save and switch left/right sidebar structures, pane order, duplicates, stacked tabs, dimensions, and open/collapsed state.
- **Unified picker** — one modal for go-anywhere navigation, Omux actions, workspaces, sidebar presets, individual panes, and available sidebar panes.
- **Navigation HUD** — immediate feedback while cycling workspaces or sidebar presets.
- **Global search routing** — opens Search in the most recent preset containing a Search pane.
- **Mobile support** — workspace switching and a reserved mobile sidebar preset.
- **Settings** — Navigation HUD, Unique Sidebar Panes, Save Sidebar Dimensions, Capture Open Sidebars, and configurable picker keybinds.

## Installation

1. Build the plugin:

   ```sh
   bun install
   bun run build
   ```

2. Copy `main.js`, `manifest.json`, and `styles.css` into your vault's `.obsidian/plugins/omux/` directory, or run:

   ```sh
   bun run install:vault /path/to/vault
   ```

3. Enable **Omux** in Obsidian's Community Plugins settings.

## Documentation

- Product: [Workspaces](docs/product/workspaces.md), [Sidebar presets](docs/product/sidebar-presets.md), [Picker, HUD, settings, and mobile](docs/product/interface.md)
- Architecture: [Overview](docs/architecture/overview.md), [Reconciler](docs/architecture/reconciler.md), [Obsidian interop](docs/architecture/interop.md), [Development and testing](docs/architecture/development.md)
- Rewrite: [Rewrite documentation](docs/rewrite/README.md), [Specification](docs/rewrite/spec.md), [Implementation plan](docs/rewrite/plan.md)
- Research: [Obsidian API support](docs/research/obsidian-api-support.md), [Sidebar plugin compatibility targets](docs/research/sidebar-plugin-targets.md), [Sidebar plugin source study](docs/research/sidebar-plugin-source-study.md), [Vim Motions devops and agent tooling](docs/research/vim-motions-devops.md)

## License

0BSD
