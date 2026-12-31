---
updated: 2026-12-31
---

# Planned work

Proposed features and side tasks that have been discussed but not started. Unlike dated sprint records, entries here stay open until work begins; when one is picked up, create a dated `docs/sprint/yy.mm.dd topic/` record for the implementation plan.

## Feature candidates

Source reports for comparable plugins live under [`docs/research/similar-plugins/`](../../research/similar-plugins/README.md).

### Version history and rollback

Keep compressed layout snapshots for spaces with retention caps and a rollback action, so a bad auto-save, capture, or sync overwrite can be recovered without leaving Omux.

- Source study: [workspace-plus-plus.md](../../research/similar-plugins/workspace-plus-plus.md)
- Open: snapshot cadence, retention policy, and whether history is shared or per-device.

### Saved vs working sidebar layout

Let a named sidebar preset have a saved layout and an editable working layout, with promote/reset actions so users can experiment without mutating the preset.

- Source study: [sidebar-layouts.md](../../research/similar-plugins/sidebar-layouts.md)
- Start with sidebar presets; decide later whether spaces need the same split.

### Pre-set geometry and stacked state before insertion

Set sizes and stacked/container state before inserting leaves so layout switches do less post-insert work, complementing the existing transition suppression.

- Source study: [window-spaces.md](../../research/similar-plugins/window-spaces.md)
- Measure against the existing visual-churn benchmark before adding a dedicated path.

### Serialized-ID leaf matching and top-tab watcher

Upgrade layout reconciliation from view-type/signature matching to serialized-ID matching where supported, and add a top-tab watcher to keep state synchronized.

- Source study: [sidebar-layouts.md](../../research/similar-plugins/sidebar-layouts.md)
- Must preserve fail-closed verification and rollback behavior.

### Planned scratch workspaces

Per-device active workspace state and a per-device scratch workspace behind an off-default setting. Full design: [scratch-workspaces/README.md](scratch-workspaces/README.md).

## Tooling and verification

### GitHub Actions E2E workflow

Run typecheck/unit tests and the isolated Obsidian E2E suite on GitHub Actions. The repository is public, so standard GitHub-hosted runner compute is free; plan for downloading the official Obsidian release matching `minAppVersion` (1.16.x) and caching the package.

- Research: prior agent report (local session); no `.github/` workflow exists yet.
- Open: pin Obsidian version and verify its Linux/Windows installer/CLI shape before committing the workflow.

### PATH-first, Windows-aware E2E harness

Resolve the Obsidian CLI/app from `PATH` with explicit environment overrides instead of locating `/opt/Obsidian`/`app.asar` paths, so CI and Windows can run the harness without host-specific probing.

- Verify official CLI command names and whether the CLI can launch/attach without a separately launched desktop app.

### Automated artifact freshness check

Fail or warn before push when committed `main.js`/`styles.css` differ from a fresh build, enforcing the documented BRAT artifact rule. Decision deferred; not implemented.
