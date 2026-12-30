---
updated: 2026-12-30
---

# Sidebar Layouts (`sidebar-layouts`)

Repo: https://github.com/mrkhachaturov/obsidian-sidebar-layouts. Author: Ruben Khachaturov. `ref/obsidian-sidebar-layouts` commit `bd939cb`. Downloads: unknown.
Overlap verdict: strong sidebar-preset overlap with Omux; partial on live-leaf reuse; weaker on verification, history and workspace coverage.

## What it does
Saves named arrangements of the left or right sidebar: one top panel plus ordered lower panels and their relative heights. Arrangements get header/panel buttons, optional palette commands, or command shortcuts. Supports saved vs working versions, temporary full-width notes, and hiding managed panel tabs. Desktop only; minimum Obsidian 1.13.0 (`ref/obsidian-sidebar-layouts/manifest.json:1-13`).

## Save / restore mechanism
Stores only an arrangement model — top view type, optional height, and ordered lower view types/heights — not native layout JSON (`ref/obsidian-sidebar-layouts/src/model.ts:11-23`; `ref/obsidian-sidebar-layouts/src/layout/capture.ts:12-28`). Only the revealed tab in each group is captured; hidden tabs are ignored (`ref/obsidian-sidebar-layouts/src/layout/capture.ts:13-28`).
Apply reads the live dock, matches serialized leaf IDs to live leaves, then moves leaves with native `removeChild`/`insertChild`; it never detaches or recreates existing views (`ref/obsidian-sidebar-layouts/src/layout/dock.ts:29-91`; `ref/obsidian-sidebar-layouts/src/layout/host.ts:43-65`). Missing view types are created with `getLeftLeaf/getRightLeaf(false)` + `setViewState`; unused lower tabs are parked in the top group instead of closed (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:105-120,171-181`). Only plugin-created empty placeholders are detached (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:21-39`).
Live leaves preserve scroll, cursor, history, input and stacked/preview state implicitly. Saved layouts store no leaf identity or per-leaf state; duplicate view types match by traversal order and can select the wrong instance (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:40-51`). Result is validated after `revealLeaf` and height apply (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:189-201,230-241`).

## Animation suppression
None. No CSS transition/animation overrides, no-transition class, WAAPI calls or rAF batching; switching uses native tree mutation plus `revealLeaf` (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:167-201`). `styles.css` has no transition or keyframe rules.

## Switch speed and async / race handling
Operations run through a serialized promise queue (`ref/obsidian-sidebar-layouts/src/controller.ts:234-282`). Applying flushes a pending auto-record, creates missing views serially, re-validates the tree, moves leaves, reveals home and applies heights.
Auto-record debounces 700 ms after `layout-change` or `resize`; recording pauses while `busy`, and pending edits are flushed before a switch (`ref/obsidian-sidebar-layouts/src/controller.ts:37,68-69,239-241,291-330`). Manual divider drags are recorded via `resize`, since they emit no structural `layout-change` (`ref/obsidian-sidebar-layouts/src/controller.ts:115-118`).
After every awaited view creation, the dock, split instance, parent identities and untouched leaves are re-read before mutation; disagreement aborts (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:123-153`). Store writes are serialized and cancellation-aware (`ref/obsidian-sidebar-layouts/src/store.ts:200-215`).

## Sidebar handling
Separate left/right controllers, layout lists, buttons and `governing` state; applying or recording one side leaves the other untouched (`ref/obsidian-sidebar-layouts/src/main.ts:45-61`; `ref/obsidian-sidebar-layouts/src/controller.ts:147-176`).
Width and open/collapsed state are neither stored nor changed (`ref/obsidian-sidebar-layouts/src/model.ts:11-23`). Duplicate view types are representable. Unmanaged panels stay live but normally keep their tab headers (`ref/obsidian-sidebar-layouts/src/ui/managedTabs.ts:20-28`).

## Extras Omux does not have
- Saved and working arrangements with "Save changes"/"Restore saved layout" (`ref/obsidian-sidebar-layouts/src/controller.ts:334-356`).
- Per-layout palette commands named after the layout (`ref/obsidian-sidebar-layouts/src/controller.ts:568-583`).
- Command shortcuts alongside layouts; header or below-panel button rows with overflow handling (`ref/obsidian-sidebar-layouts/src/ui/buttons.ts:60-125,170-230`).
- Full-width-note mode that temporarily parks lower floors (`ref/obsidian-sidebar-layouts/src/controller.ts:537-556`).
- Hide managed panel headers, Russian i18n, and public API `{version,list,governing,apply,capture}` returning cloned layouts (`ref/obsidian-sidebar-layouts/src/main.ts:23-42`; `ref/obsidian-sidebar-layouts/src/i18n.ts:1-36`).

## Gaps vs Omux
No main-workspace presets, pane history, explicit scroll/cursor restore, sidebar width/collapse presets, move-tab command, mobile support, picker/HUD or visual verification. Structural validation occurs after moving; partial moves are not rolled back (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:167-201`). Strongest Omux-like behavior is keeping live leaves alive.

## Notable implementation details and weaknesses
- Leaf identity is matched through serialized IDs rather than view type/order, failing closed on unsupported trees (`ref/obsidian-sidebar-layouts/src/layout/dock.ts:29-91`).
- MutationObserver watches the active sidebar tab because Obsidian has no revealed-tab event (`ref/obsidian-sidebar-layouts/src/ui/topTabWatcher.ts:16-61`).
- Heights are percentages with normalization, host capability checks and dimension rollback (`ref/obsidian-sidebar-layouts/src/layout/host.ts:75-128`).
- Newly created views receive the active note's `{file}` state regardless of view type (`ref/obsidian-sidebar-layouts/src/layout/apply.ts:107-114`).
- Depends on undocumented leaf IDs, dock node shape and `WorkspaceSidedock` internals; failures may leave a partially rearranged sidebar.

## Testing approach
- **Runner and gates.** Vitest 5 (`vitest run`; `npm test`, `mise run test:unit`, `mise run test:coverage`) with jsdom, `tests/setup.ts`, an alias replacing `obsidian` with `tests/stubs/obsidian.ts`, Preact-compat JSX aliases and `allowOnly: false` (`ref/obsidian-sidebar-layouts/vitest.config.ts:1-57`, `package.json:13-19`). Coverage is v8 with thresholds lines 95 / statements 90 / functions 95 / branches 85 (`vitest.config.ts:43-49`). `mise run check` chains lint, typecheck, coverage, knip dead-code, stylesheet/class-name agreement (`scripts/check-styles.mjs`), manifest/release/scanner checks and the production build (`mise.toml:42-56`). CI runs `mise run check` on every PR and push to `main` (`ref/obsidian-sidebar-layouts/.github/workflows/check.yml:24-30`), with CodeQL, dependency review and Scorecard as separate workflows; releases rerun `test:release` then `check` (`ref/obsidian-sidebar-layouts/.github/workflows/release.yml:32-43`).
- **Layout and scale.** 20 test files with roughly 220 `it` cases (about 5.5k lines including helpers), mirroring source modules: `tests/controller.test.ts` (32), `tests/store.test.ts` (29), `tests/layout/apply.test.ts` (31), `tests/api.test.ts` (9), plus `model`, `i18n`, `logging`, `layout/{dock,host}` and `ui/{buttons,labels,managedTabs,modals,settings,settingsSides,manageButtons,settingsManagement}` (`tests/`). Shared fakes live in `tests/helpers/workspace.ts` (`FakeLeaf`/`FakeParent` modelling identity-preserving parent ops, recorded detach/set calls and injectable `failInsert`) and `tests/stubs/obsidian.ts` (Obsidian DOM/`Setting` shims).
- **What is tested.** Unit coverage of pure model/store parsing and serialized layout primitives; controller ordering, failure/reset boundaries, user actions and independent left/right controllers (`tests/controller.test.ts:148,251,356,562`); an integration suite composing `Controller`, `Store`, persistence and the fake live workspace with only DOM modules mocked (`tests/integration/layoutWorkflow.test.ts:1-65`, 5 cases); Preact DOM rendering/interaction tests for buttons, modals and settings (`tests/ui/manageButtons.test.tsx`, `tests/ui/settings*.test.ts`); and property-based parser tests using `fast-check` over valid settings with one field damaged, explicitly noting random generators rarely reached useful branches (`tests/store.properties.test.ts:14-45`). Script contracts are exercised in temp dirs (`tests/scripts/maintenance.test.ts`). Refusal paths are simulated (e.g. `FakeParent.failInsert`) rather than mocked away.
- **What is missing or lightweight.** No real Obsidian runtime, Electron, browser E2E or screenshot tests: host tree, dock internals, events and layout-change/resize timing are all simulated. The README states automated tests cannot establish how panels land on screen or whether events fire in a real vault, and CONTRIBUTING requires manual verification in Obsidian with a screenshot for UI changes (`README.md:199-200`, `CONTRIBUTING.md:39-42`). No drag/resize gesture end-to-end tests, no performance/latency benchmarks, and no visual regression coverage; the stylesheet gate checks class-name agreement only (`scripts/check-styles.mjs`). Tests are strong on model/controller/refusal logic and UI component DOM contracts, not on real-app fidelity.

## Size breakdown
[Rough; lockfiles excluded] Source ~4.2k lines, dominated by `controller.ts` (~610), layout primitives (~490) and UI modules. Tests ~4.6k across 23 files (`tests/controller.test.ts` 789 lines; `tests/ui/buttons.test.ts` >405). Docs/config/scripts ~0.9k, `styles.css` 249 lines. `package-lock.json` is separately 9,998 generated lines.

## Omux comparison
| Area | Sidebar Layouts | Omux |
| --- | --- | --- |
| Scope | Sidebar presets only | Workspaces, sidebars, picker/HUD |
| Live views | Reuses leaves | Reuses and verifies leaves |
| Failure handling | Post-check, no partial rollback | Verified switch / preserve on fail |
| Saved state | Arrangement metadata only | Scroll/cursor/history metadata |
| Extensibility | Public API + per-layout commands | Existing public surface [INFERENCE] |
