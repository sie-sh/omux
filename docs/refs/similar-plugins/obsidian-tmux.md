---
updated: 2026-12-30
---

# Obsidian Tmux (`obsidian-tmux`)

- Repo: Feel-ix-343/obsidian-tmux (`ref/obsidian-tmux/.git/config:7`).
- Author: Feel-ix-343 (repository owner); manifest author is placeholder `Obsidian` (`ref/obsidian-tmux/manifest.json:7`).
- Version: 1.0.0 (`ref/obsidian-tmux/manifest.json:4`); desktop only (`ref/obsidian-tmux/manifest.json:9`).
- Approx downloads: not known.
- `ref/obsidian-tmux` commit: `110056b` (`ref/obsidian-tmux/.git/refs/heads/master:1`).
- Overlap verdict: tmux-style in-memory session switcher that snapshots whole layouts; overlaps Omux's workspace switching concept but lacks persistence, live reconciliation, verification, and state fidelity.

## What it does
- Maintains named sessions in an in-memory `Map`, shown as clickable status-bar chips with active highlight and right-click kill (`ref/obsidian-tmux/src/SessionManager.ts:7,34-38`; `ref/obsidian-tmux/src/main.ts:72-110`).
- Commands for create blank, rename, next/previous, kill active, set default session, and open current file in a new session with fixed hotkeys (`ref/obsidian-tmux/src/main.ts:18-70`).
- A default workspace template can be snapshotted; new default sessions auto-rename to the first opened file (`ref/obsidian-tmux/src/SessionManager.ts:42-45`; `ref/obsidian-tmux/src/Session.ts:44-68`).
- README describes it as a WIP workspace tracker, not a workspace templater (`ref/obsidian-tmux/README.md:5-9`).

## Save / restore mechanism
- No persistence: sessions live only in memory; there is a `TODO: Restore saved sessions` and no `saveData`/`loadData` (`ref/obsidian-tmux/src/SessionManager.ts:7,34-40`).
- On switch, `WorkingSessionState.cleanUp` snapshots `workspace.getLayout()` and the active `MarkdownView` cursor line/ch; `DefaultSessionState` uses a shared default layout or detaches all markdown/canvas leaves (`ref/obsidian-tmux/src/Session.ts:33-39,98-108,128-129,144-152`; `ref/obsidian-tmux/src/SessionManager.ts:42-55`).
- Restore calls `workspace.changeLayout(layout)`; Working state registers a `file-open` listener that runs `editor.setCursor(line,ch)` and `scrollIntoView` (`ref/obsidian-tmux/src/Session.ts:110-136`). No `setViewState`, `applyLayout`, `openLinkText`, or deferred-leaf handling; `changeLayout` replaces leaves rather than reusing live ones [INFERENCE].
- Only the active `MarkdownView` cursor is captured, at cleanup, and restored on the first `file-open`; no scroll offset, multi-cursor, non-Markdown, per-leaf cursor, undo history, or explicit preview/stacked-tab logic; splits/tabs ride in the native layout (`ref/obsidian-tmux/src/Session.ts:98-125`).
- `moveCurrentNoteToNewWorkspace` detaches `getLeaf(false)` and opens the active file in `getMostRecentLeaf()?.openFile()` (`ref/obsidian-tmux/src/SessionManager.ts:160-185`).

## Animation suppression
- None. No `no-transition` class, WAAPI/rAF, CSS animation, or transition suppression; `changeLayout` is called directly (`ref/obsidian-tmux/src/Session.ts:35,133`), and `styles.css` only styles the status-bar strip and rename input.

## Switch speed and async / race handling
- `changeSession` awaits old `cleanUp`, updates active session, then awaits new `loadSession`; no switch queue (`ref/obsidian-tmux/src/SessionManager.ts:69-82`).
- `nextSession`/`previousSession` call `changeSession` without awaiting; `killSession` can start switch/create unawaited; auto-name `initializeName` runs fire-and-forget after load (`ref/obsidian-tmux/src/SessionManager.ts:47-65,116-151`).
- No debounce, mutex, generation token, `layoutReady` wait, auto-save, or error handling; rapid actions can overlap cleanup/`changeLayout`, and edits are only captured at cleanup.

## Sidebar handling
- None dedicated. `getLayout()`/`changeLayout()` snapshot and restore the whole native app layout, implicitly including left/right sidebars [INFERENCE; tmux never references sidebars] (`ref/obsidian-tmux/src/Session.ts:35,129,133`).
- No preserve/sync, duplicate/focus, collapse, width, or standalone sidebar-preset logic; filling a blank default session detaches only markdown/canvas leaves (`ref/obsidian-tmux/src/Session.ts:37-38`).

## Extras Omux does not have
- Status-bar session strip with active highlight, click-to-switch, and right-click kill (`ref/obsidian-tmux/src/main.ts:72-110`).
- Default-workspace template snapshot and auto-rename to first opened file (`ref/obsidian-tmux/src/SessionManager.ts:42-45`; `ref/obsidian-tmux/src/Session.ts:44-68`).
- Partial cursor restore (line/ch plus `scrollIntoView`) and current-file-to-new-session workflow (`ref/obsidian-tmux/src/Session.ts:110-125`; `ref/obsidian-tmux/src/SessionManager.ts:160-185`).
- No versions/rollback, groups, theming, per-session commands, popout handling, diffing, or public API.

## Gaps vs Omux
- No persistence or auto-save: sessions disappear on reload/unload (`ref/obsidian-tmux/src/SessionManager.ts:39`).
- No verified switch, preserve-on-fail, rollback, error handling, or `layoutReady` wait; `changeLayout` result is not validated.
- No pane history; cursor restore is partial (active MarkdownView line/ch at cleanup/first file-open), with no scroll offset or multi-pane state; no explicit preview/stacked-tab handling.
- No sidebar presets; workspace move is only current file -> new session, not arbitrary tab move; no mobile or popout handling (`ref/obsidian-tmux/manifest.json:9` marks it desktop-only).

## Notable implementation details and weaknesses
- Useful ideas: compact status-bar session strip with context-menu kill, default-layout template, auto-name from first file, and cursor restore tied to `file-open` (`ref/obsidian-tmux/src/main.ts:72-110`; `ref/obsidian-tmux/src/Session.ts:44-68,110-125`).
- State is volatile and saved only when leaving a session; there is no periodic/layout-change snapshot and no persistence layer (`ref/obsidian-tmux/src/SessionManager.ts:39,47-73`).
- `initializeName` file-open listeners are not removed when a session becomes inactive; cleanup only flips `activeSession`, while the callback self-removes only when active (`ref/obsidian-tmux/src/Session.ts:44-73`).
- `loadCursorPosition` remains registered if no MarkdownView opens (except when cleanup removes it) (`ref/obsidian-tmux/src/Session.ts:110-125,146`); `onunload` only contains a TODO to remove listeners (`ref/obsidian-tmux/src/main.ts:121-122`); empty rename is accepted (`ref/obsidian-tmux/src/ChangeNameModal.ts:15-36`).
- Cursor fields are assigned only during cleanup (`ref/obsidian-tmux/src/Session.ts:95-96,98-108`), so a load-before-cleanup would pass undefined [INFERENCE]; the `file-open` listener is registered after `await changeLayout`, so an immediate file-open can be missed [INFERENCE] (`ref/obsidian-tmux/src/Session.ts:132-136`).

## Testing approach
- No automated tests: the repository has no test files, test directories, or test config (`find` over `ref/obsidian-tmux` excluding `.git`/`node_modules` found no `*test*`, `*spec*`, `jest`, `vitest`, `playwright`, `cypress`, or `.github/` paths); `package.json:5-9` defines only `dev`, `build`, and `version` scripts, with no `test` script and no test runner or assertion dependency in `devDependencies` (`ref/obsidian-tmux/package.json:14-23`).
- No CI workflow: there is no `.github/` directory in the checkout (only `.editorconfig`, `.eslintignore`, `.eslintrc`, `.npmrc`, `esbuild.config.mjs`, `manifest.json`, `package.json`, `package-lock.json`, `tsconfig.json`, `version-bump.mjs`, `versions.json`, docs/styles/source files).
- Only static verification: `npm run build` runs `tsc -noEmit -skipLibCheck` then `node esbuild.config.mjs production` (`ref/obsidian-tmux/package.json:7`), so type-checking occurs as part of production bundling; `.eslintrc` exists (`ref/obsidian-tmux/.eslintrc`) but no lint script is defined in `package.json`.
- Approximate test counts: 0 test files, 0 test cases. No unit, integration, E2E, golden, snapshot, or fixture-based tests exist; README has no testing instructions (`ref/obsidian-tmux/README.md:1-9`).
- Notable gap for Omux comparison: all session switching, layout snapshot/restore, cursor restoration, and status-bar behavior are unverified by automated tests; the repo is a WIP (`ref/obsidian-tmux/README.md:9`) and relies entirely on manual in-Obsidian use.

## Omux comparison
- Switching model: Obsidian Tmux replays a full layout with `changeLayout`; Omux reconciles live leaves in place.
- Animation: no suppression in Obsidian Tmux; Omux's switch is animation-free.
- Verification/failure: no wait, validation, or rollback in Obsidian Tmux; Omux verifies switches and preserves on failure.
- State: Obsidian Tmux saves only active MarkdownView line/ch at cleanup; Omux covers scroll/cursor and pane history.
- Sidebars/workflow: Obsidian Tmux only implicitly snapshots sidebars and only moves current file to a new session; Omux has sidebar presets and workspace move-tab.
- Persistence/platform: Obsidian Tmux sessions are volatile and desktop-only; Omux persists presets and handles mobile.
