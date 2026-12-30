---
updated: 2026-12-30
---

# Pane Relief (`pane-relief`)

- Repo: https://github.com/pjeby/pane-relief (author PJ Eby / `pjeby`); approx 167k downloads (community stats, Dec 2026).
- Ref: `ref/pane-relief` @ `646034a` (`master`), manifest v0.5.9, desktop-only, min Obsidian 1.5.8.
- Omux overlap: not a workspace switcher; relevant for per-tab history persistence, native-history integration, and focus-lock techniques.
## What it does
- Adds persistent per-tab browser-style history, history counts/menus, tab/window navigation and placement commands, tab maximize, per-window sliding panes, and focus lock (`ref/pane-relief/README.md:3-18`; `ref/pane-relief/src/pane-relief.ts:98-180`).
- Hooks directly into Obsidian's native leaf history and workspace save/load rather than defining its own workspace model (`ref/pane-relief/src/History.ts:267-279`).
## Save / restore mechanism
- Hooks `LayoutStorage.onSaveItem`/`onLoadItem`: serializes each `WorkspaceLeaf`'s `History` under `pane-relief:history-v1`, then rehydrates via `new History(...).saveToNative()` (`ref/pane-relief/src/History.ts:7-8`, `267-279`).
- Uses Obsidian's native `leaf.history` as the runtime store: `loadFromNative()` reads native back/forward arrays, `saveToNative()` writes them back with `history.deserialize()` (`ref/pane-relief/src/History.ts:172-194`).
- Live leaves are reused; history is attached to the leaf and navigation calls native `leaf.history.go()` or `leaf.setViewState()` (`ref/pane-relief/src/History.ts:100-110`, `140-166`, `228-236`).
- State: per-tab stack with current position, `ViewState` plus `eState`, titles/icons, rename updates, media-view identity checks, capped at 20 entries (`ref/pane-relief/src/History.ts:43-135`, `200-205`, `253-260`). It does not explicitly capture scroll/cursor beyond whatever Obsidian `ViewState`/`eState` carries [INFERENCE].
- Workspace-scoped settings: focus lock uses `LayoutSetting(...).of(app.workspace)`; sliding panes uses per-root/window `LayoutSetting` (`ref/pane-relief/src/focus-lock.ts:9`, `ref/pane-relief/src/sliding.ts:69`, `99-103`).
## Animation suppression
- None; only `requestAnimationFrame` deferral for history UI/tab numbering (`ref/pane-relief/src/Navigator.ts:94`, `212`, `236`) and removal of smooth-scroll `behavior` in its stacked-tab scroll workaround (`ref/pane-relief/src/maximizing.ts:127-139`).
## Switch speed and async / race handling
- No workspace switching queue. `goto()` calls `setViewState` without awaiting; `go()` advances custom `pos` then calls native `history.go()` without awaiting (`ref/pane-relief/src/History.ts:219-236`).
- Rapid navigation can race: `go()` bypasses the pinned/working guards used by `goto()` and does not reconcile if the native call fails [INFERENCE] (`ref/pane-relief/src/History.ts:219-236`).
- Only debounce is a 10 ms Linux mouse-history debounce with a 50 ms recent-button guard; tab placement mutates `parentSplit.children` synchronously and calls `onLayoutChange()` (`ref/pane-relief/src/History.ts:283-299`, `ref/pane-relief/src/pane-relief.ts:184-237`).
## Sidebar handling
- Focus lock is saved per workspace and blocks sidebar activation/focus by wrapping `setActiveLeaf`, `revealLeaf`, `canNavigate`, and file-explorer reveal/focus while allowing main leaves (`ref/pane-relief/src/focus-lock.ts:9`, `30-91`, `121-125`).
- It does not save sidebar structure, widths, or collapsed state; those remain native Obsidian workspace state. Sliding panes are per window/root, not a sidebar preset (`ref/pane-relief/src/sliding.ts:69`, `99-103`).
## Extras Omux does not have
- History menus with hover previews, draggable entries, context menus, and Ctrl/Cmd-click `duplicateLeaf` then jump to that history entry; `cloneTo()` clones a history stack to another leaf (`ref/pane-relief/src/Navigator.ts:334-383`, `354-365`; `ref/pane-relief/src/History.ts:196-198`).
- Mouse back/forward targets the hovered leaf; history counts/labels are shown in tab headers (`ref/pane-relief/src/Navigator.ts:128-153`, `173-206`).
- Tab/window jump, swap, place, ordered-close, maximize, focus lock, and hover-editor/multi-window awareness (`ref/pane-relief/src/pane-relief.ts:98-180`, `ref/pane-relief/src/maximizing.ts:35-75`, `ref/pane-relief/src/Navigator.ts:102-114`).
## Gaps vs Omux
- No saved workspace snapshots/switching, no sidebar presets, no verified restore/rollback, no auto-save, no workspace move-tab, no mobile support (`ref/pane-relief/manifest.json:9`).
- No explicit cursor/editor-scroll capture; persistence is per-leaf history and native workspace state only.
## Notable implementation details and weaknesses
- Strong: native-history protocol reuse, bidirectional `history-change` sync, rename propagation, migration from older state, and layered focus-lock interception (`ref/pane-relief/src/History.ts:146-156`, `200-205`, `304-318`; `ref/pane-relief/src/focus-lock.ts:33-91`).
- Weak: `go()` skips pinned/working checks and updates state before un-awaited native navigation; no serialization for rapid navigation (`ref/pane-relief/src/History.ts:219-236`). Focus-lock wrappers are installed lazily on first lock enable, guarded by `isLocked` (`ref/pane-relief/src/focus-lock.ts:97-100`).
## Size breakdown
- Approx 1.5k TypeScript lines across 8 files: `Navigator.ts` 438, `History.ts` 325, `pane-relief.ts` 246, `maximizing.ts` 200, `focus-lock.ts` 130, `sliding.ts` 117, `commands.ts` 48.
- `styles.scss` 354 lines, README 123 lines, no tests, no vendored/generated source; complexity is concentrated in `Navigator.ts` and `History.ts`.
## Testing approach
- **Finding: no tests exist.** The repository has no test files, no test config, no test script, and no test dependencies; only build and type-checking config are present.
- **Scripts and tooling:** `package.json` defines only `dev` and `build`, both running `node ophidian.config.mjs dev|production` (`ref/pane-relief/package.json:4-7`). devDependencies are build-only: `@ophidian/build`, `@ophidian/core`, `monkey-around`, `obsidian` — no runner or assertion library (`ref/pane-relief/package.json:10-15`). `ophidian.config.mjs` wires `src/pane-relief.ts` through `Builder(...).withSass().withInstall().build()` with no test step (`ref/pane-relief/ophidian.config.mjs:1-6`). `tsconfig.json` has `noEmit: true`, `noImplicitAny: true`, and includes only `src/*.ts`/`src/*.tsx`; no `tsc`/lint script is exposed (`ref/pane-relief/tsconfig.json:1-27`).
- **CI:** the sole workflow, `.github/workflows/publish.yml`, triggers only on tag pushes and runs `ophidian-lib/build@v1` to build and publish a release; there is no test, lint, or typecheck job (`ref/pane-relief/.github/workflows/publish.yml:1-16`).
- **Layout / counts:** `git ls-files` lists 19 files, none matching test/spec configs or test names. `src/` contains 8 implementation files (7 TypeScript modules plus `styles.scss`) and 0 test cases. No vitest/jest/mocha/playwright config or test dependencies exist. History search shows no test files were ever committed (the only `*spec*` match was a vendored `.yarn` cache zip).
- **What is tested:** nothing automated. Correctness relies on manual Obsidian desktop checks, which is significant because the riskiest logic — per-tab history save/restore, native `history-change` sync, focus-lock monkey-patching, and async navigation (`History.ts`, `focus-lock.ts`, `Navigator.ts`) — is pure state reconciliation that would benefit from unit tests [INFERENCE]. `README.md` has no development or testing section, only user feature/styling docs.
- **Comparison note for Omux:** Pane Relief demonstrates that an Obsidian plugin can ship with zero tests and no CI gate, so its reliability practices (e.g. history migration, defensive native interop) are worth borrowing, but there is no test suite to reuse as a model.

## Omux comparison
- Scope: Pane Relief augments native tabs/windows; Omux saves/switches workspace and sidebar presets.
- Persistence: Pane Relief piggybacks native workspace serialization per leaf; Omux owns workspace/preset data and explicit switch lifecycle.
- History: Pane Relief adds browser-style per-tab history menus and duplication; Omux captures pane history as part of workspaces.
- Sidebar: Pane Relief offers focus lock, not sidebar layouts; Omux manages sidebar structure, width, duplicates, and collapsed state.
- Safety/extras: Pane Relief has no verified switch/rollback or mobile support; Omux adds those plus picker/HUD and move-tab-between-workspaces.
- Useful ideas: native-history compatibility layer and multi-layer focus lock.
