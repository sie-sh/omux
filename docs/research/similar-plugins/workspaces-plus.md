---
updated: 2026-12-30
---

# Workspaces Plus (`workspaces-plus`)

- Repo: jsmorabito/obsidian-workspaces-plus (`ref/obsidian-workspaces-plus/.git/config:7`).
- Author: NothingIsLost and Johnny (`ref/obsidian-workspaces-plus/manifest.json:7`); repository now under jsmorabito.
- Version: 0.13.1 (`ref/obsidian-workspaces-plus/manifest.json:4`).
- Approx downloads: ~109k ([Obsidian community listing](https://community.obsidian.md/plugins/workspaces-plus)).
- `ref/obsidian-workspaces-plus` commit: `5e16875` (`ref/obsidian-workspaces-plus/.git/refs/heads/master:1`).
- Overlap verdict: close functional overlap with Omux's workspace presets and picker, but it restores by replaying the core layout through `changeLayout`, not by reconciling live leaves.

## What it does
- Extends Obsidian's core Workspaces plugin with a fuzzy picker/modal, status-bar/ribbon/vault-switcher entries, cycling, inline rename/delete, and per-workspace `Load: <name>` commands/hotkeys (`ref/obsidian-workspaces-plus/src/main.ts:159-238,272-450,617-652,777-786`; `ref/obsidian-workspaces-plus/src/workspaceModal.ts:37-204`; `ref/obsidian-workspaces-plus/src/workspaceMenu.ts:22-57`).
- Adds optional Workspace Modes that snapshot/apply the whole app configuration and per-mode sidebar state; desktop only because it overwrites shared app settings (`ref/obsidian-workspaces-plus/src/main.ts:249-254,676-679,710-733`; `ref/obsidian-workspaces-plus/src/utils.ts:264-290`).
- Adds tracked open files, template/periodic-note file overrides, explorer fold state, and per-workspace icon/color/description (`ref/obsidian-workspaces-plus/src/main.ts:667-682`; `ref/obsidian-workspaces-plus/src/utils.ts:348-430`; `ref/obsidian-workspaces-plus/src/settingsDeclarative.ts:239-263`).
- Requires and monkey-patches the core Workspaces plugin via `around()` (`ref/obsidian-workspaces-plus/src/main.ts:807-834`).

## Save / restore mechanism
- Saved layout is the core Workspaces serialized tree (`main`, `left`, `right`, `left-ribbon`, `active`) (`ref/obsidian-workspaces-plus/src/obsidian.d.ts:152-159`), with plugin metadata stored on each workspace under `workspaces-plus:settings-v1` (`ref/obsidian-workspaces-plus/src/utils.ts:63,78-83,105-106`).
- Core `saveWorkspace`/`deleteWorkspace`/`loadWorkspace` are wrapped to emit plugin events; save-time extras are attached in `onWorkspaceSave` (`ref/obsidian-workspaces-plus/src/main.ts:656-692,807-834`).
- Load rewrites leaf `state.state.file` from tracked files and file overrides via `setChildId`, then calls `workspace.changeLayout()` and force-loads every deferred leaf with `iterateAllLeaves` + `isDeferred` + `loadIfDeferred()` (`ref/obsidian-workspaces-plus/src/utils.ts:292-301,348-425`; `ref/obsidian-workspaces-plus/src/main.ts:844-904`). No `setViewState`, `applyLayout`, or `openLinkText`; source says `changeLayout` creates the leaves/rebuilds the tree rather than reusing live leaves (`ref/obsidian-workspaces-plus/src/main.ts:884`).
- Native layout carries splits, tab groups, leaf state, and active leaf; there is no explicit scroll, cursor, undo-history, preview-tab, or stacked-tab handling, so transient editor state is not deliberately preserved across recreated leaves [INFERENCE] (`ref/obsidian-workspaces-plus/src/main.ts:882-904`).

## Animation suppression
- None for layout switching: no `no-transition` class, WAAPI, rAF, or CSS animation override; `styles.css` has no transition rules and `changeLayout` is called directly (`ref/obsidian-workspaces-plus/src/main.ts:882`).
- Only `app.disableCssTransition()` / `enableCssTransition()` around `applySettings()` for ~1s (`ref/obsidian-workspaces-plus/src/main.ts:761-776`); with modes enabled that runs on every workspace load (`ref/obsidian-workspaces-plus/src/main.ts:715-730`).

## Switch speed and async / race handling
- No queue; a `workspaceLoadGeneration` counter makes the latest switch win and discards stale restores/saves before `changeLayout`, after it, and before `saveData` (`ref/obsidian-workspaces-plus/src/main.ts:47,834,867-883,908`).
- Each load awaits file restore, `waitForLayoutReady()` (50ms polling), preserve merges, `await changeLayout()`, then `Promise.all` deferred leaf loads and `saveData()` (`ref/obsidian-workspaces-plus/src/utils.ts:441-447`; `ref/obsidian-workspaces-plus/src/main.ts:844-908`).
- Auto-save is opt-in (`saveOnChange`, default false): a 2s debounce on layout-change/resize that rechecks the active workspace and is skipped while `workspaceLoading`; ribbon drags are caught by wrapping `leftRibbon.onChange` (`ref/obsidian-workspaces-plus/src/main.ts:568-604,812,934-946`; `ref/obsidian-workspaces-plus/src/settings.ts:348`).
- Modes can trigger a 500ms debounced full app reload when `livePreview` changes; top-level apply errors leave `workspaceLoading` true and subsequent saves blocked (`ref/obsidian-workspaces-plus/src/main.ts:740-759,915-921`).

## Sidebar handling
- Left/right sidebars are part of each native workspace snapshot (`ref/obsidian-workspaces-plus/src/obsidian.d.ts:154-155`), so a normal switch restores that workspace's sidebars; loading rebuilds the whole workspace tree (`ref/obsidian-workspaces-plus/src/main.ts:882-884`).
- `preserveSidebarLayout` overlays current left/right JSON onto the target before `changeLayout`; `syncSidebarAcrossWorkspaces` copies current sidebars to all workspaces; per-mode `saveSidebar` can override the global preserve setting (`ref/obsidian-workspaces-plus/src/utils.ts:264-290,449-471,504-530`).
- No standalone named sidebar presets, duplicate/focus logic, or explicit collapsed-state handling; width/collapse ride in the native layout (blank template writes width at `ref/obsidian-workspaces-plus/src/utils.ts:171-177`).

## Extras Omux does not have
- Per-workspace `Load: <name>` commands with hotkey migration on rename and command cleanup on delete (`ref/obsidian-workspaces-plus/src/main.ts:617-652,777-786`).
- Workspace Modes: whole-`app.vault.config` snapshot/apply, theme/CSS changes, optional system dark mode, per-mode sidebar state, optional reload for livePreview changes (`ref/obsidian-workspaces-plus/src/main.ts:676-679,715-733,761-776`; `ref/obsidian-workspaces-plus/src/utils.ts:264-290`).
- File tracking and template/daily-note file overrides, explorer fold state, per-workspace icon/color/description (`ref/obsidian-workspaces-plus/src/main.ts:667-682`; `ref/obsidian-workspaces-plus/src/utils.ts:348-430`; `ref/obsidian-workspaces-plus/src/settingsDeclarative.ts:239-263`).
- Ribbon/sidebar preserve and sync, cycle command, blank-workspace template, startup layout restore, core-config backups, status-bar/ribbon/vault-switcher entries, and a native corner menu (`ref/obsidian-workspaces-plus/src/main.ts:119-130,185-238,272-450,341-362`; `ref/obsidian-workspaces-plus/src/utils.ts:143-225`; `ref/obsidian-workspaces-plus/src/workspaceMenu.ts:22-57`).
- Mobile workspace switching with a separate active-workspace setting; modes and vault-switcher icon are desktop-only (`ref/obsidian-workspaces-plus/src/main.ts:253-254,285-299,341-346`). Picker popper uses `activeDocument` for popout windows (`ref/obsidian-workspaces-plus/src/workspaceModal.ts:251-258`).
- No versions/rollback, groups, diffing, tab-per-workspace, or public API.

## Gaps vs Omux
- No live-leaf reconciliation and no final layout verification; per-leaf errors are isolated, but a failure only logs and leaves saves blocked, without rolling back the previous layout (`ref/obsidian-workspaces-plus/src/main.ts:844-855,892-921`).
- No pane history or explicit scroll/cursor restoration; no explicit preview/stacked-tab handling beyond what the native layout carries.
- No standalone sidebar presets, duplicate/focus management, or explicit collapse handling; sidebars are bundled per workspace/mode.
- No move-tab-to-workspace command; tracked files and overrides rewrite saved leaf paths, not a live tab move.
- Modes are unavailable on mobile and there is no explicit mobile layout/sidebar verification; no layout preview or HUD.

## Notable implementation details and weaknesses
- Good patterns to borrow: generation counter + 50ms layout-ready poll + forced deferred-leaf expansion with per-leaf error isolation, JSON overlay preservation for sidebars/ribbon, `around()`-safe core hooks, and hotkey migration on rename (`ref/obsidian-workspaces-plus/src/main.ts:807-904,934-946`; `ref/obsidian-workspaces-plus/src/utils.ts:441-471`).
- Depends on undocumented core Workspaces internals and requires the core plugin to be enabled; behavior is Obsidian-version-sensitive [INFERENCE] (`ref/obsidian-workspaces-plus/src/main.ts:807-834`).
- `workspace-load` is triggered before the async restore/`changeLayout` chain finishes (`ref/obsidian-workspaces-plus/src/main.ts:912` vs `ref/obsidian-workspaces-plus/src/main.ts:882-908`), so listeners react against the pre-switch layout.
- Top-level failure leaves `workspaceLoading` true with no reset (`ref/obsidian-workspaces-plus/src/main.ts:915-921`); no post-switch equality check; `saveOnSwitch` exists only as a setting/default and is never read (`ref/obsidian-workspaces-plus/src/settings.ts:316,347`).
- `applySettings()` replaces and saves `app.vault.config` wholesale and is invoked on workspace load whenever modes are enabled (`ref/obsidian-workspaces-plus/src/main.ts:715-730,761-776`); this is desktop-only as a mitigation (`ref/obsidian-workspaces-plus/src/main.ts:253-254`).

## Testing approach
- Runner: no test framework or config; `npm test` chains seven plain Node scripts with `&&` (`ref/obsidian-workspaces-plus/package.json:10`). Tests use Node's `assert`, transpile the relevant `src/*.ts` file in-memory with `typescript.transpileModule`, and execute it through a custom stubbed `require` (only the ribbon test loads the real `monkey-around`; `ref/obsidian-workspaces-plus/tests/ribbonAutoSave.test.js:17-18,39-46`). Most tests construct the class/prototype with `Object.create(...)` to skip Obsidian-dependent constructors (`ref/obsidian-workspaces-plus/tests/mobileGating.test.js:5,71`; `ref/obsidian-workspaces-plus/tests/sidebarSync.test.js:8,54`; `ref/obsidian-workspaces-plus/tests/renameWorkspace.test.js:57`).
- CI: none — `.github/` contains only `FUNDING.yml` and issue templates, no workflow files; `AGENTS.md` acknowledges there is no CI lint job (`ref/obsidian-workspaces-plus/AGENTS.md:46`). Tests are also excluded from ESLint (`ref/obsidian-workspaces-plus/eslint.config.mjs:5-15`), and `npm test` does not run `tsc`, a build, or lint.
- Layout and size: 7 files under `tests/` (~1,040 lines). Five use a small `check(label, fn)` harness with halt-on-failure: `createBlankWorkspace.test.js` (5 checks), `mobileGating.test.js` (17 incl. 2 desktop/mobile × 6 parameterized checks), `renameWorkspace.test.js` (6), `ribbonAutoSave.test.js` (12), `sidebarSync.test.js` (11), totaling 51 named checks. `workspaceCycle.test.js` is 5 sequential `assert.deepStrictEqual` cases, and `fileOverrides.test.js` is one scripted flow looping over 3 template values plus an empty-string clear (`ref/obsidian-workspaces-plus/tests/fileOverrides.test.js:64-79`).
- What is tested: pure decision/helper logic and targeted regressions, driving the plugin's own functions with fake app/workspace objects:
  - `modesEnabled` desktop/mobile gating and `loadSettings()` defaults/merging/no-mutation (`ref/obsidian-workspaces-plus/tests/mobileGating.test.js:90-161`).
  - `handleRename()` unchanged/whitespace/trimmed behavior for workspace and mode modals, regression for issue #69 (`ref/obsidian-workspaces-plus/tests/renameWorkspace.test.js:94-181`).
  - `syncSidebarAcrossWorkspaces`, `preserveSidebarInLayout`, `mergeSidebarLayout`, regression for issue #135 (`ref/obsidian-workspaces-plus/tests/sidebarSync.test.js:68-219`).
  - `installRibbonSaveHook` wrapping/restore/cooperative unwrap and `onLayoutChange` save guards (`ref/obsidian-workspaces-plus/tests/ribbonAutoSave.test.js:79-237`).
  - `Utils.createBlankWorkspace` naming/collision/icon/left-sidebar defaults (`ref/obsidian-workspaces-plus/tests/createBlankWorkspace.test.js:64-113`).
  - `getSettingDefinitions`/`getControlValue` file-override persistence and key encoding (`ref/obsidian-workspaces-plus/tests/fileOverrides.test.js:1-82`), plus `cycleWorkspace` ordering (`ref/obsidian-workspaces-plus/tests/workspaceCycle.test.js:18-31`).
- What is missing: no integration/E2E/golden tests and no Obsidian runtime or DOM — nothing exercises actual workspace save/restore, `changeLayout`, deferred-leaf loading, generation-counter race handling, `applySettings`/Workspace Modes snapshots, status-bar/picker/modal UI, or mobile device behavior. `workspaceCycle.test.js` and `fileOverrides.test.js` rely on positional assertions without per-case labels. `mobileGating.test.js` hand-copies `DEFAULT_SETTINGS` (`ref/obsidian-workspaces-plus/tests/mobileGating.test.js:20-42`), so that fixture can drift from `src/settings.ts`. `AGENTS.md` still describes `npm test` as covering "workspace-cycling logic only", which understates the 51 checks but also notes UI/modals are untested (`ref/obsidian-workspaces-plus/AGENTS.md:76-83`).
- Notable practices for comparison: tests need no browser or Obsidian install and can target private internals by stubbing `obsidian`/module imports; regression tests are tied to specific issue numbers and assert the exact prior failure mode; the ribbon test deliberately uses the real `monkey-around` to verify cooperative-unwrap semantics. The trade-off is testing isolated functions against hand-built mocks rather than the real layout-switch path, and no CI gate.

## Omux comparison
- Switching model: Workspaces Plus replays a serialized layout through `changeLayout`, rebuilding leaves; Omux reconciles live leaves in place.
- Animation: Workspaces Plus relies on Obsidian's default transitions; Omux's switch is animation-free.
- Reliability: Workspaces Plus has stale-generation guards and per-leaf error isolation but no verified switch or rollback; Omux verifies switches and preserves on failure.
- State fidelity: Workspaces Plus carries native layout state but has no pane history or explicit scroll/cursor restoration; Omux covers those.
- Sidebar/workflow: both save left/right sidebars, but Workspaces Plus bundles them per workspace/mode and adds preserve/sync; Omux exposes sidebar presets and workspace move-tab.
- Differentiators: Workspaces Plus adds modes/app-config profiles, file overrides, per-workspace commands, descriptions/icons, and mobile workspace switching.
