---
updated: 2026-12-30
---

# Supercharged Workspaces (`supercharged-workspaces`)

- Repo: `https://github.com/kieranmansfield/supercharged-workspaces`; author: Kieran Mansfield; downloads: ~1k on current community listing (outside checkout); ref commit `f0dccfb` (manifest `0.0.20`); verdict: basic workspace save/load plus organization UI, with no live reconciliation or verified switching.

## What it does
Saves and loads named full-workspace layouts with folders, pin/star/recent smart groups, templates, status bar item, fuzzy switcher, and per-workspace commands.

## Save / restore mechanism
- Save: `this.app.workspace.getLayout()` stored directly in `WorkspaceConfig.layout` (`ref/supercharged-workspaces/src/WorkspaceManager.ts:15-23`).
- Restore: `await app.workspace.changeLayout(workspace.layout)` (`ref/supercharged-workspaces/src/WorkspaceManager.ts:97-120`). Blank workspace clones current layout and replaces `main`; templates clone current/saved layout (`ref/supercharged-workspaces/src/WorkspaceManager.ts:26-44`, `ref/supercharged-workspaces/src/WorkspaceManager.ts:74-95`).
- Full rebuild; no live-leaf reuse, no `applyLayout`, deferred views, or `openLinkText` switching. Only serialized layout state survives; no explicit scroll/cursor/history/ephemeral-state capture. `setViewState` is used only to open its own panel (`ref/supercharged-workspaces/src/main.ts:198-217`).

## Animation suppression
None. No `no-transition`, WAAPI, or rAF logic; only UI hover/background transitions (`ref/supercharged-workspaces/styles.css:68-358`).

## Switch speed and async / race handling
- Auto-save on `layout-change` is debounced 1000 ms (`ref/supercharged-workspaces/src/main.ts:68-73`).
- Switch cancels pending debounce, calls `autoSaveWorkspace()` for the outgoing workspace, then sets the active workspace ID before `changeLayout` so synchronous `layout-change` events attribute to the target (`ref/supercharged-workspaces/src/main.ts:136-150`).
- `loadWorkspace` awaits `changeLayout` then settings save (`ref/supercharged-workspaces/src/WorkspaceManager.ts:107-115`). Writes are unqueued/fire-and-forget (`ref/supercharged-workspaces/src/main.ts:103-105`; `ref/supercharged-workspaces/src/main.ts:161-168`); no loading guard.
- If `changeLayout` fails, catch shows a Notice only (`ref/supercharged-workspaces/src/WorkspaceManager.ts:107-116`), but target ID was already set and later autosave can write the prior layout under it. No verification, rollback, or preserve-on-fail.

## Sidebar handling
No separate sidebar state or sidebar presets. Sidebars are part of the full layout snapshot and rebuilt by `changeLayout`; no duplicate, focus, width, collapse, or panel-state handling. The plugin's own Workspaces view opens in the right sidebar (`ref/supercharged-workspaces/src/main.ts:198-217`).

## Extras Omux does not have
- Named folders with icons/colors/collapse and drag-drop ordering, workspace drag-drop ordering (`ref/supercharged-workspaces/src/dragDrop.ts:1-225`).
- Pin/star/recent smart groups (`ref/supercharged-workspaces/src/types.ts:24-29`; `ref/supercharged-workspaces/src/workspaceFilters.ts:17-49`).
- Templates (blank/current/workspace) and clone-layout creation (`ref/supercharged-workspaces/src/WorkspaceManager.ts:26-44`).
- Fuzzy modal with descriptions/updated dates (`ref/supercharged-workspaces/src/WorkspaceModal.ts:128-198`), status-bar workspace menu, per-workspace command toggles (`ref/supercharged-workspaces/src/types.ts:9`; `ref/supercharged-workspaces/src/main.ts:230-256`), emoji/Lucide icons, old flat-settings migration (`ref/supercharged-workspaces/src/settingsMigration.ts:1-65`).

## Gaps vs Omux
- No live pane reconciliation, no verified/atomic switch or preserve-on-fail.
- No pane history, scroll/cursor preservation, or explicit ephemeral-state capture.
- No independent sidebar presets, focus handling, width/collapse handling, or duplicated-sidebar protection.
- No tab/pane move, note-to-workspace routing, backup, API, or mobile-specific handling.

## Notable implementation details and weaknesses
- Context-menu "Save workspace" overwrites the selected workspace with the current live layout (`ref/supercharged-workspaces/src/contextMenus.ts:34-45`).
- `commandEnabled` toggles cannot unregister existing commands; source says plugin reload is required (`ref/supercharged-workspaces/src/main.ts:230-255`).
- `updateStatusBar` fires `void saveSettings()` while `loadWorkspace` also awaits `saveSettings`; overlapping writes are possible (`ref/supercharged-workspaces/src/main.ts:103-105`; `ref/supercharged-workspaces/src/main.ts:149-150`).
- Useful trick: blank/template creation clones the current layout; switch flushes the outgoing debounced autosave and sets active ID before `changeLayout`.

## Size breakdown
- ~2.9k TS source lines, 0.25k tests, 0.45k CSS, 3.9k `pnpm-lock.yaml` (about 46% of the repo), 0.47k docs, ~0.4k config = ~8.4k tracked text lines. No generated bundle, vendored code, or i18n/locales.
- Source is mostly UI/management: `WorkspaceModal.ts` 453, `WorkspacesView.ts` 359, `contextMenus.ts` 357, `SettingsTab.ts` 331, `commands.ts` 304, `dragDrop.ts` 225 (~2.0k of 2.9k); switch core is `WorkspaceManager.ts` 161 plus `main.ts` 258.
- Bloat: duplicated modal/field builders plus folder/pin/star/template CRUD surfaces; lockfile dominates line count. Necessary complexity: folder/order management and command integration.

## Testing approach
- Runner: Vitest `^5.0.1` with a single script `"test": "vitest run"` (`ref/supercharged-workspaces/package.json:9,36`). No `vitest.config.*`, setup file, or environment override: tests run in Vitest's default Node environment with no Obsidian or DOM mocks.
- CI does not run tests. `.github/workflows/attest.yml` installs with `pnpm`, runs `pnpm run build` (`tsc -noEmit -skipLibCheck` over `**/*.ts` plus esbuild production bundle; `ref/supercharged-workspaces/package.json:8`), then attests `main.js`, `manifest.json`, `styles.css`. `.github/workflows/release.yml` runs the same build on version tags. Because `tsconfig.json` includes `**/*.ts`, tests are typechecked in CI, but only `pnpm test` executes them locally. `AGENTS.md` testing guidance is manual in-vault installation only and does not mention Vitest.
- Layout: three colocated test files next to the code under test, 248 lines total — `src/ordering.test.ts` (54 lines), `src/settingsMigration.test.ts` (95), `src/workspaceFilters.test.ts` (99) — about 27 `it` cases total (`10` ordering, `6` settings migration, `11` filter/sort/group). No integration, E2E, golden, snapshot, or coverage configuration.
- What is tested: only extracted pure modules — `applyOrder`/`reorder` (`src/ordering.ts`), `migrateSettings` including pre-0.0.9 flat and pre-0.0.15 key migration (`src/settingsMigration.ts`), and `filterBySmartGroup`/`sortWorkspacesByPriority`/`groupWorkspacesByFolder` (`src/workspaceFilters.ts`). Tests assert plain data transformations with hand-built fixtures and a `makeWorkspace` helper; subjects were extracted specifically to be testable (commits `46e4981`, `e8a7e46`, `604e0ca`, `0a12da6` in `git log -- src/*.test.ts`).
- Untested: the core save/load/switch path in `src/WorkspaceManager.ts` and `src/main.ts` (layout capture, `changeLayout` failure handling, debounce/autosave race, active-ID ordering), plus `dragDrop.ts`, `commands.ts`, `contextMenus.ts`, `SettingsTab.ts`, `WorkspaceModal.ts`, `WorkspacesView.ts`, `FolderManager.ts`, and settings persistence (`saveData`/`loadData`). There are no tests around `changeLayout` errors, overlapping `saveSettings` writes, or `commandEnabled` command registration.
- `.fallowrc.json` configures fallow static analysis (unused exports/dependencies, class-member suppressions for `display`/fuzzy modal methods), but no script or workflow invokes it.
- Relevance for Omux: the project verifies pure logic and migration paths cheaply but leaves every behavior Omux considers risky — layout application, switch verification, error/race handling, sidebar/UI interaction — completely uncovered, and its CI validates build/typecheck only.

## Omux comparison
- Omux reconciles live leaves; this plugin calls `changeLayout` and rebuilds the full layout.
- Omux verifies switches and preserves on failure; this plugin only reports `changeLayout` errors and leaves the target active.
- This plugin adds folder/pin/star/template/command organization features; Omux has richer switching, pane-state, sidebar, and verification behavior.
- This plugin has no sidebar presets, pane history, scroll/cursor capture, or tab/pane move.
