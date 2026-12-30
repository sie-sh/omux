---
updated: 2026-12-30
---

# Context Workspaces (`context-workspaces`)

Repo: `jinmugo/obsidian-context-workspaces` (v0.1.8, author Jinmu Go, min Obsidian 1.7.2; `manifest.json:2-8`). Downloads: unknown. Ref commit: unavailable (no git access). Overlap verdict: adjacent goal (per-space layout switching), but implemented by delegating to Obsidian's built-in Workspaces plugin rather than reconciling live leaves; low implementation overlap with Omux.

## What it does

Thin UI and theme layer over Obsidian's internal `workspaces` plugin (`ref/obsidian-context-workspaces/src/utils/obsidian-utils.ts:30-34`). Provides named "spaces" with icons, auto-save vs manual snapshot mode, per-space theme/mode, React sidebar switcher, status-bar menu, and next/previous commands (`src/main.ts:88-118`, `src/types/index.ts:100-120`). Spaces map 1:1 to workspaces in `.obsidian/workspaces.json`; data lives in plugin settings (`src/utils/sync-utils.ts:11-37`).

## Save / restore mechanism

- Save calls undocumented `workspaces.instance.saveWorkspace(id)`; restore calls `instance.loadWorkspace(id)` (`src/utils/obsidian-utils.ts:45-74`). No direct use of `changeLayout`, `applyLayout`, `setViewState`, deferred views, or `openLinkText` in `src/` (grep).
- Creating a space snapshots with `app.workspace.getLayout()` (`src/utils/obsidian-utils.ts:89-105`).
- `[INFERENCE]` Restore therefore delegates leaf teardown/recreation and serialization to Obsidian's built-in workspace loader; it does not move/reuse live leaves in place.
- Scroll, cursor, pane history, and stacked-tab state are not handled in plugin code; fidelity depends entirely on Obsidian's snapshot (`src/main.ts:545-572`). Auto-save is per-space (`src/main.ts:736-779`).

## Animation suppression

None. No `no-transition` class, WAAPI override, rAF batching, or transition-disabling CSS for workspace switches (`styles.css` grep). Plugin CSS adds its own sidebar/carousel transitions and animations (`styles.css:6,406,610`). `[INFERENCE]` Native workspace-switch flicker/animation is unmasked.

## Switch speed and async / race handling

Single-flight with last-wins queue: while `switchingToSpaceId` is set, a newer request replaces `pendingSpaceRequest` and resolves the superseded promise `false` (`src/main.ts:365-414`). `loadWorkspace` is monkey-patched and calls serialized through a promise queue (`src/utils/obsidian-utils.ts:557-621`). Generation counters ignore stale delayed native callbacks (`src/main.ts:370-380`, `obsidian-utils.ts:568-606`). Auto-save debounce is 500 ms, re-validated at fire time against in-flight switches and visible workspace (`src/main.ts:736-770`). Sidebar/statusBar updates use 50 ms timeouts; startup theme uses 1000 ms (`src/main.ts:142,464,523,650,723`). `[INFERENCE]` Timeout-based sequencing is fragile under slow loads.

## Sidebar handling

No separate sidebar presets, widths, or collapse state. Left/right sidebars ride inside Obsidian's whole-workspace snapshot (`src/main.ts:428-429`). The plugin's own `ItemView` docks in the left sidebar and is optionally revealed on startup (`src/views/ContextWorkspacesView.ts:8-45`, `src/main.ts:56-65,180-209`). Sidebar React state polls plugin settings every 500 ms (`src/components/SidebarManager.tsx:258`). No dedupe beyond taking the first view leaf and `getLeftLeaf(false)` (`src/main.ts:183-197`). Only its own view's leaf height is adjusted via a CSS class (`SidebarManager.tsx:185-210`).

## Extras Omux does not have

- Per-space theme name and light/dark/system mode, temporarily applied and restored without persisting default (`src/utils/obsidian-utils.ts:420-528`, `src/main.ts:434-462`).
- Bidirectional native Workspaces sync: imports existing workspaces (`src/utils/sync-utils.ts:11-37`), wraps `saveWorkspace`/`deleteWorkspace` to track native UI changes, and auto-switches on native `loadWorkspace` (`src/utils/obsidian-utils.ts:542-713`).
- External-sync reconciliation: reloads `workspaces.json` on `onExternalSettingsChange` and avoids deleting spaces missing from the registry (`src/utils/obsidian-utils.ts:661-712`; `src/main.ts:644-682`).
- Mobile read-only guard prevents mobile tabs overwriting desktop layouts (`src/main.ts:553-556,744-748`).
- React sidebar with DnD ordering, emoji picker, search, double-click switching, status-bar menu (`src/components/SidebarManager.tsx`, `src/utils/space-utils.ts:41-55`, `src/main.ts:215-286`).

## Testing approach

- **Runner/commands:** Jest with `ts-jest` and `jsdom` (`jest.config.js:2-20`); scripts `test` (`jest`), `test:watch`, `test:coverage` (`jest --coverage`), and `test:e2e` (`node e2e/run.mjs`) (`package.json:18-21`). `tests/setup.ts` polyfills `TextEncoder`/`TextDecoder`, `matchMedia`, `activeWindow`, `activeDocument`, and `createDiv`, and silences console output. Obsidian is mocked through `moduleNameMapper` (`jest.config.js:18-20`) to `tests/mocks/obsidian.ts` (`Platform`, `Notice`, `Modal`, `Plugin`, `ItemView`, `PluginSettingTab`, `Menu`, `mockApp`).
- **Layout and scale:** 12 test files under `tests/` with ~168 `test`/`it` declarations (one `test.each` over 3 theme modes in `tests/theme-utils.test.ts:88-96`), about 2,500 lines excluding mocks/setup. Heaviest files: `tests/validation.test.ts` (34), `tests/stability.test.ts` (29), `tests/context-spaces-comprehensive.test.ts` (24), `tests/performance-monitor.test.ts` (22), `tests/switch-race.test.ts` (16), `tests/utils.test.ts` (13), and `tests/workspace-sync.test.ts` (12). `tests/simple.test.ts` is a 3-case trivial encoding sanity file.
- **What is covered:** pure helpers and validation (`space-utils`, `validation`, `memory-management`, `performance-monitor`, `status-bar-utils`, `sync-utils`, `emoji-picker`), theme application/normalization (`tests/theme-utils.test.ts`), and plugin orchestration in two behavioral suites: `tests/switch-race.test.ts` (issue #15: debounce re-validation, last-wins queued switches, serialized native loads, stale callbacks, failed-load guard) and `tests/workspace-sync.test.ts` (issues #18/#22: registry reload before save, explicit deletion handling, cross-device `data.json` merge, mobile never writing layouts). These construct `ContextWorkspacesPlugin` with a mocked `app.internalPlugins.plugins.workspaces.instance` and fake timers (`tests/switch-race.test.ts:50-98`, `tests/workspace-sync.test.ts:30-69`).
- **UI coverage:** only `SpaceEditModal` is rendered, via `react-dom/client` `createRoot` + `act` in `tests/theme-utils.test.ts:155-194` to check theme/mode dropdown persistence. No tests render `SidebarManager`, the DnD sidebar, status-bar menu, setting tab, or `ContextWorkspacesView`; their behavior is not exercised in jsdom. `[INFERENCE]` Most user-facing UI and layout-animation behavior is untested outside manual/E2E checks.
- **E2E:** `pnpm test:e2e` drives a real Obsidian instance over the Chrome DevTools Protocol (`e2e/lib/obsidian.mjs`, `e2e/lib/cdp.mjs`). Three issue scenarios (`e2e/scenarios/issue-18.mjs`, `issue-22.mjs`, `issue-23.mjs`) run 5 `ctx.check` assertions each (15 total) against a temporary vault and isolated `--user-data-dir`; runner supports `--ref <git-ref>` for regression comparison and `--keep` for inspection (`e2e/run.mjs:39-84`, `AGENTS.md:156-175`). It defaults to macOS Obsidian paths (`e2e/lib/obsidian.mjs:14-18`, overridable with `OBSIDIAN_BIN`) and is not run in CI; coverage is limited to the three reported issues and uses sleeps/polling in scenarios (e.g., `e2e/scenarios/issue-22.mjs`).
- **CI and hooks:** the only workflow is `.github/workflows/release.yaml`, which triggers on tags, installs dependencies, runs `pnpm run build` (`tsc -noEmit -skipLibCheck && esbuild`), attests artifacts, and creates a draft release; it does not run tests, lint, or E2E. Locally, `lefthook.yml` runs ESLint `--fix`, `tsc --noEmit --skipLibCheck`, and `pnpm test` on staged JS/TS files pre-commit.
- **Testing gaps relevant to Omux comparison:** no coverage thresholds (`jest.config.js:16` only sets `collectCoverageFrom`), no CI test gate, no real-Obsidian test of layout save/restore fidelity or transition/animation behavior besides the three macOS-only issue scenarios, and `tests/context-spaces-comprehensive.test.ts` duplicates helper coverage already in `tests/utils.test.ts`. The strong point is the focused mocked regression suites for race conditions and cross-device sync.

## Gaps vs Omux

- No verified switch or rollback of partial layouts; failed load only logs, restores theme, leaves `currentSpaceId` unchanged (`src/main.ts:477-485`).
- No independent left/right sidebar presets; sidebars are coupled to the whole workspace layout.
- No explicit pane history, scroll position, cursor, or stacked-tab preservation; no workspace move-tab operation.
- No offline/preset-based workspace storage beyond `.obsidian/workspaces.json`; mobile cannot save/create (`src/main.ts:553-556,744-748`).
- Depends on undocumented internal APIs, not public layout APIs (`src/types/index.ts:4-60`, `src/utils/obsidian-utils.ts:16-22`).

## Notable implementation details and weaknesses

- Wrapping internal plugin methods (`loadWorkspace`, `saveWorkspace`, `deleteWorkspace`, `onExternalSettingsChange`) is clever for coexistence and is the plugin's main value (`src/utils/obsidian-utils.ts:557-712`).
- Guards against saving one workspace's layout into another via `loadedWorkspaceId`, in-flight counters, and generation checks (`src/main.ts:381-435,736-770`).
- Weaknesses: timeout/poll-heavy sequencing, fragile private API assumptions, no layout verification, no animation suppression, and React sidebar rerenders driven by 500 ms polling (`src/components/SidebarManager.tsx:258`).

## Omux comparison

| Aspect | Context Workspaces | Omux |
|---|---|---|
| Core mechanism | Native `workspaces.json` snapshots via internal plugin (`obsidian-utils.ts:45-74`) | In-place live-leaf reconciliation with verification |
| Animation | None suppressed | Suppressed by design |
| Sidebar presets | None independent; rides native layout | Left/right presets |
| History/scroll/cursor | Not explicitly handled | Preserved |
| Extras | Theme per space, native sync, mobile read-only | Picker/HUD, verified switch, workspace move |
| Failure model | Best-effort catch, no rollback | Preserve-on-fail verified switch |
