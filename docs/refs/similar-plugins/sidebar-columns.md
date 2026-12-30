---
updated: 2026-12-30
---

# Sidebar Columns (`sidebar-columns`)

Repo: https://github.com/an1uk/obsidian-sidebar-columns. Author: Alan. `ref/obsidian-sidebar-columns` commit `297875a`. Downloads: unknown.
Overlap verdict: narrow structural overlap with Omux's future sidebar layouts; no preset-switching overlap; useful for safety/backup patterns.

## What it does
Adds native experimental column and row arrangements to real sidebars: full-height columns, full-width bottom rows, and splitting a row right. Users then drag existing tabs into empty structures. Includes session-only column collapse, compatibility consent/version overrides, mandatory layout backups and full-workspace restore. Desktop only; baseline Obsidian 1.14.4 (`ref/obsidian-sidebar-columns/manifest.json:1-13`; `ref/obsidian-sidebar-columns/src/main.ts:8`).

## Save / restore mechanism
There is no sidebar preset model. Operations construct and mutate native `WorkspaceSplit`/`WorkspaceTabs` trees through `insertChild`/`removeChild`/`replaceChild`, `createLeafBySplit`, `setDimension` and undocumented sidebar fields (`ref/obsidian-sidebar-columns/src/adapter.ts:1-51,806-824,921-1222`).
Existing views remain loaded: existing branches move as native objects and a new empty leaf/group is moved into the new column or row; no cloning (`ref/obsidian-sidebar-columns/src/adapter.ts:972-1024`). The only restore is full-workspace backup restore through `changeLayout`, which can replace both sidebars, central tabs and pop-outs and discard transient view state (`ref/obsidian-sidebar-columns/src/main.ts:60-62,178-183`).
Scroll, cursor, history and unsaved input survive structural operations because leaves are not recreated. Nothing captures those states explicitly; full restore may lose them. Selection, pinned state, dimensions, focus and tree identity are captured for verification/rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:782-804,845-918,1100-1221`).

## Animation suppression
None. No CSS transition/animation override, WAAPI call or forced class. `nextFrame` waits one animation frame or 250 ms before validating geometry; that is a settle wait, not animation disabling (`ref/obsidian-sidebar-columns/src/adapter.ts:1224-1236`). `styles.css` contains only collapse/control styling.

## Switch speed and async / race handling
No preset switching or debounce. Actions are exclusive: a second operation is rejected rather than queued (`ref/obsidian-sidebar-columns/src/operations.ts:36,57-61`).
Flow: compatibility check, target check, consent, validate full native layout, mandatory backup, revision check, mutate, then frame-settled verification (`ref/obsidian-sidebar-columns/src/operations.ts:66-90`).
No auto-save. Workspace revision is serialized `workspace.getLayout()` before and after backup; stale targets abort (`ref/obsidian-sidebar-columns/src/main.ts:54-56`; `ref/obsidian-sidebar-columns/src/operations.ts:73-81`). Mutations verify precondition tree, owned empty leaf, resulting tree and pixel geometry. Failure rolls back only unchanged operation-owned structure/ratios/focus; concurrent changes stop rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:856-918,1021-1095,1170-1220`).
Backups are validated before write, read back and checksum-verified; baseline is protected and recent snapshots are bounded (`ref/obsidian-sidebar-columns/src/backups.ts:124-176`).

## Sidebar handling
Left/right are independent targets but have no separate presets. `setDimension` adjusts widths for new rows/columns and restores them on rollback; root size/collapse are validated and preserved during operations (`ref/obsidian-sidebar-columns/src/adapter.ts:826-879,921-1024`).
Column collapse is session-only: a 32 px style-only rail that keeps views loaded and expands before resize, drag, layout changes, workspace replacement, unload and geometry measurements (`ref/obsidian-sidebar-columns/src/adapter.ts:357-384,507-576,657-672`). Pop-out targets are rejected (`ref/obsidian-sidebar-columns/src/adapter.ts:232-251`).

## Extras Omux does not have
- Per-version compatibility override gate for Obsidian 1.14.4 (`ref/obsidian-sidebar-columns/src/main.ts:8,130-151`).
- Consent and lifecycle invalidation before first/unsafe operation (`ref/obsidian-sidebar-columns/src/operations.ts:47-64`).
- Protected baseline plus five rotating snapshots with SHA-256 metadata and offline raw `.workspace.json` recovery (`ref/obsidian-sidebar-columns/README.md:67-95`; `ref/obsidian-sidebar-columns/src/backups.ts:124-176`).
- Native-split detection, RTL-aware insertion, gesture-time fold expansion, and geometry/theme-failure rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:292-304,362-384,1100-1130`).

## Gaps vs Omux
No sidebar presets, picker/HUD, main-workspace presets, pane-history or explicit scroll/cursor restore, move-tab command, diffing, mobile support or public API (`ref/obsidian-sidebar-columns/src/main.ts:10-105`).
Focus is preserved around operations and restored after fold expansion, but there is no general focus/history model (`ref/obsidian-sidebar-columns/src/adapter.ts:570-576,647-653`). Failure recovery beyond a single operation is manual full-workspace restore.

## Notable implementation details and weaknesses
- Captures native-tree invariants before/after and restores only values proven unchanged, avoiding clobbering concurrent edits (`ref/obsidian-sidebar-columns/src/adapter.ts:782-804,845-918`).
- Scoped inline-style restoration preserves later plugin edits to the same element (`ref/obsidian-sidebar-columns/src/adapter.ts:578-625`).
- rAF settle has a 250 ms timeout fallback for hidden/background windows (`ref/obsidian-sidebar-columns/src/adapter.ts:1224-1236`).
- Weakness: heavy dependence on undocumented constructors, prototype hooks and private fields; hence the strict version gate (`ref/obsidian-sidebar-columns/src/adapter.ts:157-230,306-360`).
- Weakness: full restore discards transient state; collapse is styling rather than native tree state; frame settle may miss slow theme animations.

## Size breakdown
[Rough; lockfiles excluded] Source ~2.0k lines, almost entirely `src/adapter.ts` (1,237). Tests ~2.3k, including `tests/adapter.test.ts` (1,445 lines) with a fake Obsidian workspace. Runtime acceptance scripts ~1.5k, docs ~0.5k, CSS ~50. `pnpm-lock.yaml` is separately 3,204 generated lines.

## Testing approach
The repository uses Node 24's built-in test runner (`node:test` with `node:assert/strict`), without Vitest/Jest. `pnpm test` runs `tests/run.mjs`, which bundles every `tests/*.test.ts` with esbuild into `.cache/tests/*.mjs`, aliases the `obsidian` module to `tests/obsidian-stub.ts`, then runs `node --test` on the six test files (`ref/obsidian-sidebar-columns/package.json:14-27`; `ref/obsidian-sidebar-columns/tests/run.mjs:1-13`; `ref/obsidian-sidebar-columns/tests/obsidian-stub.ts:1-62`). The current suite has 120 executed cases (109 `test(` declarations plus the 11-case layout rejection loop): `tests/adapter.test.ts` 61 (1,445 lines, 345 assertions), `tests/operations.test.ts` 22, `tests/backups.test.ts` 12, `tests/settings.test.ts` 9, `tests/layout.test.ts` 15 (4 explicit plus 11 parameterized), and `tests/lifecycle.test.ts` 1. `docs/LAYOUT-CONTROLS-TEST-RESULTS.md` also reports 120 automated tests for v0.1.2. CI (`.github/workflows/ci.yml`) runs metadata preflight, frozen install, `pnpm lint`, `pnpm check` (strict `tsc --noEmit`, including tests), `pnpm test`, `pnpm package`, and distribution/checksum checks; the tag release workflow repeats lint/typecheck/tests (`ref/obsidian-sidebar-columns/.github/workflows/release.yml`). ESLint ignores tests, scripts, and docs and lints only `src` (`ref/obsidian-sidebar-columns/eslint.config.mjs`).

The mocked suite is substantial and fault-oriented. `tests/adapter.test.ts` mocks the native Obsidian workspace in memory with happy-dom and a deterministic fake tree exposing native identity, reparenting, resize clamping, RTL geometry, DOM rects, and empty-group detach; its comment explicitly says the fixture models native identity and does not establish Obsidian runtime or CSS compatibility (`ref/obsidian-sidebar-columns/tests/adapter.test.ts:120-230`). Tests cover target rejection, full-height columns, bottom rows, RTL insertion order, collapse rails/header controls, identity and dimension preservation, rollback ownership under concurrent edits, wrapper cooperation, drag/click capture, and cleanup. `tests/backups.test.ts` uses a `MemoryAdapter` filesystem plus Node `webcrypto` for baseline/rotation, checksum tamper, interrupted rename, path safety, and crypto failure cases. `tests/layout.test.ts` covers clone/validate/parse preservation, native nested shapes and floating windows, 11 malformed-tree rejections, cycles, and bad JSON. `tests/operations.test.ts` drives the operation boundary with a fake port and deferred promises to assert consent/backup/mutation ordering, cancellation, exclusive locking, stale revisions, disposal, and restore confirmation. `tests/settings.test.ts` uses the Obsidian stub for searchable settings, override persistence failures/refresh, consent, and command/menu routing; `tests/lifecycle.test.ts` covers unload during deferred settings load.

On top of the mocked tests are Windows-only runtime acceptance scripts (`pnpm test:runtime`, `test:full-columns`, `test:layout-controls`, `test:recovery`, `test:workspaces`, `test:review-fix`) that launch a real Obsidian 1.14.4 desktop installation against a fresh isolated fixture profile/vault, verify isolation through native IPC, drive real pointer/keyboard/RTL interactions, take screenshots, and retain evidence under `.runtime-tests/` (`ref/obsidian-sidebar-columns/README.md:105-111`; `ref/obsidian-sidebar-columns/docs/MANUAL-TESTS.md`). Several harnesses require `--run`, an explicit `--expected-build-hash`, and `SIDEBAR_COLUMNS_SOURCE_VAULT`; documented scenario results include 21 LTR/22 RTL layout-control cases (`docs/LAYOUT-CONTROLS-TEST-RESULTS.md`), 25/26 full-column cases, 5 focused review-fix checks, 7 recovery cases, and 4 Workspaces/pop-out cases. A known 900 px narrow-window width limit deliberately exits nonzero and is recorded as an observed limitation rather than a pass. `docs/ARCHITECTURE.md` and results docs repeatedly distinguish typecheck/mocked tests from live Obsidian acceptance; macOS, Linux, other Obsidian versions, pop-out sidebar splitting, arbitrary external drops, and exhaustive themes remain explicitly unverified.

Notable for Omux testing strategy: the repo combines fast, deterministic mocked fault-injection/rollback tests with separate, heavily guarded real-app acceptance and evidence documents, and it avoids pretending mocks prove native behavior. The gaps are that CI never runs the runtime acceptance (it depends on Windows and a local Obsidian install), real-app checks are developer-driven, no browser/component test framework is used, and the mocked adapter fixture is large and tightly coupled to Obsidian's private layout structures (1,445 lines for one test file), so maintaining parity with future Obsidian internals is itself a cost.

## Omux comparison
| Area | Sidebar Columns | Omux |
| --- | --- | --- |
| Scope | Structural sidebar editing | Saved workspaces and sidebar presets |
| View reuse | Reuses leaves for edits; full restore reloads | Reuses and verifies leaves |
| Switching | No presets | Named switch with verification |
| State | Implicit reuse; lost on full restore | Explicit scroll/cursor/history handling |
| Safety | Strong backups and guarded rollback | Preserve-on-fail switch semantics |
