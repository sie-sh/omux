---
updated: 2026-12-30
---

# .Workspace Navigator (`workspace-navigator`)

- Repo: `https://github.com/MeatPopcicle/obsidian-workspace-navigator`; author: MeatPopcicle (git remote); downloads: unknown/not listed; ref commit `12802e6`; verdict: direct workspace-save/load overlap, but full-layout rebuild rather than live reconciliation.

## What it does
Named workspace layouts for main panes, sidebars, and file-explorer expansion, with a switcher modal, sidebar tree, groups, styles, per-workspace commands, and note/workspace routing. Standalone replacement for core Workspaces.

## Save / restore mechanism
- Save: `this.app.workspace.getLayout()` stored raw in `WorkspaceData.layout` (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1161-1173`); folder expansion separately read from `file-explorer-unfold` localStorage (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1182`).
- Restore: writes folder expansion to localStorage, `await workspace.changeLayout(layout)` (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1287-1302`), then walks internal `internalPlugins.file-explorer.tree` and calls `setCollapsed` on every folder (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1318-1345`).
- Rebuilds through `changeLayout`; source never moves/reuses live leaves and uses no `applyLayout`, deferred-view creation, or `openLinkText` for switching (`openLinkText` only opens sidebar files: `ref/obsidian-workspace-navigator/src/workspace-sidebar-view.ts:673`). [INFERENCE] Obsidian detaches/recreates leaves; only serialized layout state (structure/tabs/view state) survives, not scroll/cursor/history/ephemeral state.
- Folder-expansion/sidebar restore is controlled by `rememberNavigationLayout`; `maintainLayoutAcrossWorkspaces` skips per-workspace restore (`ref/obsidian-workspace-navigator/src/main.ts:1152-1155`).

## Animation suppression
None. No `no-transition`, WAAPI, or rAF logic; CSS transitions are only hover/color UI (`ref/obsidian-workspace-navigator/styles.css:151`; `ref/obsidian-workspace-navigator/styles.css:238`).

## Switch speed and async / race handling
- Switch path awaits nav-layout save (which awaits the `saveSettings` disk write), workspace save, `changeLayout`, and another `saveSettings` (`ref/obsidian-workspace-navigator/src/main.ts:1132-1145`; `ref/obsidian-workspace-navigator/src/main.ts:1249-1278`).
- Layout-change auto-save debounced 2000 ms; before load it sets `isLoadingWorkspace` and clears the pending timer; at fire time it rechecks the load flag, active workspace, and existence (`ref/obsidian-workspace-navigator/src/main.ts:1015-1066`). `saveSettings` is serialized on `saveQueue` (`ref/obsidian-workspace-navigator/src/main.ts:297-316`).
- `workspace-open` invokes async `afterWorkspaceLoad` through `trigger` without awaiting (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1355`; `ref/obsidian-workspace-navigator/src/main.ts:1005-1008`), so `loadWorkspace` can return before sidebar restoration/pinned views finish; bulk pinned-view sweep compensates with `setTimeout(250)` (`ref/obsidian-workspace-navigator/src/main.ts:425-430`).
- `changeLayout` errors are caught and swallowed; active workspace is still stored and `workspace-open` still fires (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1300-1355`). No verification, rollback, or preserve-on-fail.

## Sidebar handling
- Separate `navigationLayouts` map captures left/right collapsed state, active view type, and widths (`ref/obsidian-workspace-navigator/src/main.ts:1114-1127`), but restore only calls `expand()`/`collapse()` on splits (`ref/obsidian-workspace-navigator/src/main.ts:1152-1185`); saved tab and width fields are unused on restore.
- Sidebar views also ride inside the full `getLayout()` snapshot.
- Pinned views command adds configured view types as background leaves (`active:false`) via `getLeftLeaf(false)`/`getRightLeaf(false)` without focusing, skipping missing view registrations (`ref/obsidian-workspace-navigator/src/main.ts:1076-1129`); one command sweeps all workspaces (`ref/obsidian-workspace-navigator/src/main.ts:397-438`).

## Extras Omux does not have
- Folder-derived nested groups (numbered top folders/subfolders), manual groups, group order/collapse, workspace/group icons, colors, bold/italic (`ref/obsidian-workspace-navigator/src/found-groups.ts:1-96`; `ref/obsidian-workspace-navigator/src/workspace-manager.ts:383-432`).
- Per-workspace commands (`ref/obsidian-workspace-navigator/src/main.ts:948-966`), duplicate workspace, import from core Workspaces (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:1882`), MRU last-workspace toggle, switch-to-note by MRU (`ref/obsidian-workspace-navigator/src/main.ts:1351-1395`), send/move note to workspace (`ref/obsidian-workspace-navigator/src/main.ts:1290-1325`), cross-workspace tab indicators (`ref/obsidian-workspace-navigator/src/main.ts:1512-1555`).
- Theming hook via `body[data-workspace-name]`, Style Settings schema; JSON backup and debug logs; loopback token-auth HTTP API plus bundled MCP server (`ref/obsidian-workspace-navigator/src/http-api.ts:1-146`); desktop-only guards for backup/API (`ref/obsidian-workspace-navigator/src/main.ts:325`; `ref/obsidian-workspace-navigator/src/http-api.ts:35`).

## Gaps vs Omux
- No live pane reconciliation, no verified/atomic switch, no rollback/preserve-on-fail.
- No pane history, no explicit scroll/cursor capture.
- No independent sidebar presets; only per-workspace open/collapse (widths/tabs not restored) plus universal pinned views.
- No whole tab/pane move (only file-level note move); no explicit mobile-specific handling.

## Notable implementation details and weaknesses
- `leafFilePath` falls back to `leaf.getViewState().state.file` when a deferred background leaf has no `view.file` (`ref/obsidian-workspace-navigator/src/workspace-manager.ts:66-75`).
- Bugs: save-current command calls `saveWorkspace` after `saveNavigationLayout` but never calls `saveSettings` (`ref/obsidian-workspace-navigator/src/main.ts:485-490`); switcher Enter calls `saveWorkspace` unconditionally even when `autoSaveOnSwitch` is false (`ref/obsidian-workspace-navigator/src/workspace-modal.ts:2516-2524`).

## Size breakdown
- ~9.6k TS source lines across 13 files; 2.5k `styles.css`; 1.2k docs; 1.1k CDP/MCP scripts; 1.2k `package-lock.json`; ~0.4k README/config; ignored generated `main.js` is 8.7k. No unit-test suite or i18n/locales.
- Source is dominated by monolithic UI/features: `src/workspace-modal.ts` 2.5k, `src/workspace-manager.ts` 2.0k, `src/workspace-sidebar-view.ts` 1.6k, `src/main.ts` 1.6k. `styles.css:1-144` is a large Style Settings schema; `src/workspace-modal.ts:79-103` hardcodes a large icon palette.
- Over-engineering: in-repo HTTP/MCP/CDP tooling, vault debug logs, backup, giant style schema/modal. Necessary complexity: sidebar/folder restoration and workspace metadata. No vendored dependencies.

## Testing approach
- **No unit/integration test framework, no test files, no test script, no CI.** `package.json` scripts are only `dev`, `build`, and `version`; `build` runs `tsc -noEmit -skipLibCheck && node esbuild.config.mjs production`. There are no `*.test.*`/`*.spec.*` files, test configs, or `.github/` workflows, and no test-runner dependencies (no jest/vitest/mocha/playwright). `docs/code-review-2026-11-23.md:180` states "There are no unit tests"; a one-off stub test outside Obsidian used for the 2026-11-23 fixes (`docs/code-review-2026-11-23.md:7`) was not committed. ESLint TypeScript devDependencies exist with no config or lint script (`docs/code-review-2026-11-23.md` housekeeping).
- **The only automated verification is a manual, environment-dependent CDP suite under `scripts/`** (not referenced by package scripts or CI; needs Obsidian started with `--remote-debugging-port` and the plugin loaded):
  - `scripts/lib/cdp.mjs` attaches to Obsidian's debug port, refuses state-mutating scripts outside the dedicated `Vault-WSN-Test` vault (`requireTestVault`), checks renderer responsiveness, and serializes page calls.
  - `scripts/reload-plugin.mjs` optionally builds (`tsc` + esbuild) then disables/re-enables the plugin in place.
  - `scripts/verify-ui.mjs` (~287 lines, 21 checks including teardown): DOM/UI regression checks via `WorkspaceManager`-seeded state (`WSN-Verify` prefix) — sidebar rows/groups/one active checkmark, status-bar text agreement, switcher suggestion/header rendering, standalone empty-group card, heading click toggles without switching, Escape closes, no legacy `workspace-` classes, focus-visible selectors, status icon hidden/shown. Checks assert their subject count and verify teardown against a recorded pre-state.
  - `scripts/verify-workspace-ops.mjs` (~225 lines, 16 checks including teardown): data round-trips — move-to-group order arrays, add/remove file including legacy `state.file` leaf shape, settings tab opens, typed Delete-All confirmation gating (CTA disabled until exact `DELETE`, Cancel cancels; enabled CTA is deliberately never clicked), teardown.
  - `scripts/verify-api.mjs` (~233 lines, 18 checks including teardown): loopback HTTP API + MCP server — wrong token 401, `/status`, `/workspaces`, `/workspace-for`, `/reveal` for MRU-switch / in-current / no-workspace policies, 404s, partial path resolution, `POST /switch`, MCP stdio `initialize` / lists 5 tools / `current_workspace` / `reveal_note`, and restores API settings.
- **Reported live results are stale/conflicting.** `docs/ui-inventory.md:10,109` records a full green run on 2026-08-25/26 against the owned debug instance (Vault-WSN-Test clone, port 9224): verify-ui 21/21, verify-workspace-ops 16/16, verify-api 18/18. `scripts/README.md:5` still says the scripts were "written ahead of live use, never yet run"; later `docs/code-review-2026-11-23.md:180,235` says the CDP suites cannot run until the test vault is recloned. `docs/found-groups.md:68-72` and `docs/ui-inventory.md:9` record manual/live checks on 2026-12-03 and other dates. `docs/FEATURES.md:313-327` has an all-unchecked manual "Testing Checklist for Phase 1"; `docs/settings-page.md:34-36` notes the settings page was build/type-checked and statically audited but never seen running.
- **Coverage gaps.** Pure `WorkspaceManager` layout/group logic (save/restore surgery, debounce race handling, group ordering) has no fast deterministic unit tests despite being testable without Obsidian (`docs/code-review-2026-11-23.md:180`). Untested or only manually checked: `changeLayout` restore failures/error swallowing, `navigationLayouts` restore of saved tab/width fields, folder-expansion restore, per-workspace commands/keyboard shortcuts/drag-drop/importer/backup, and mobile (no E2E). One API check (no-workspace reveal) conditionally reports failure if no workspace-less markdown file exists (`scripts/verify-api.mjs:159-161`). For an Omux comparison, the practice worth borrowing is the live verification harness's guard/teardown discipline and explicit confidence labels; the main gap is the complete absence of unit tests, a `test` script, and CI.

## Omux comparison
- Omux reconciles live leaves and verifies switches; this plugin snapshots/rebuilds via `changeLayout`.
- Omux preserves pane/sidebar state and rollback; this plugin preserves only layout JSON and swallows `changeLayout` failures.
- This plugin has stronger organization/automation extras (folder groups, note routing, per-workspace commands, HTTP API, backup); Omux lacks those.
- This plugin lacks Omux's independent left/right sidebar presets and workspace/tab move semantics.
