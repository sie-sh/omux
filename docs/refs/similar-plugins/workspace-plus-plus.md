---
updated: 2026-12-30
---

# Workspace++ (`workspace-plus-plus`)
- Repo: https://github.com/s1m4ne/obsidian-workspace-plus (`ref/obsidian-workspace-plus/README.md:103,117`); author `s1m4ne` (`ref/obsidian-workspace-plus/manifest.json:7`); version 0.12.1 (`ref/obsidian-workspace-plus/manifest.json:4`); ref commit `c49d9c6` (`ref/obsidian-workspace-plus/.git/refs/heads/main`); downloads: unknown/not in checkout.
- Overlap verdict: high overlap with Omux on named workspace presets and sidebar restore, but Workspace++ applies whole-workspace JSON through Obsidian `changeLayout` rather than reconciling live leaves; surface is much broader (history, groups, sync, mobile, popouts).

## What it does
- Saves and switches named workspace sessions from the status bar, quick switcher, commands, hotkeys, or session manager; supports groups, per-session history, import/export/backups, frontmatter triggers, and 21 locales (`ref/obsidian-workspace-plus/README.md:9-21`).
- Stores the full Obsidian workspace layout as JSON; split/stacked/pinned tabs and sidebar panes are part of the blob; mobile keeps a separate `mobileLayout` (`ref/obsidian-workspace-plus/src/layout-utils.ts:36-57,105-108`).

## Save / restore mechanism
- Capture: desktop `captureWorkspaceLayout()` = `workspace.getLayout()` enriched with live popout Electron bounds; mobile uses plain `workspace.getLayout()` (`ref/obsidian-workspace-plus/src/main.ts:721-724`; `ref/obsidian-workspace-plus/src/platform/obsidian-internals.ts:167-216`).
- Restore: `await workspace.changeLayout(layout)` then `restorePopoutWindowBounds()` (`ref/obsidian-workspace-plus/src/main.ts:780-786`). No `setViewState`, `openLinkText`, deferred views, or plugin-side leaf reconciliation in `src`; leaf reuse/recreation is Obsidian-internal [INFERENCE].
- Whole layout is saved verbatim; no separate cursor, scroll, or pane-history state. `scroll`, `eState`, `top`, root `active`, and `currentTab` are ignored only for equality/dirty checks (`ref/obsidian-workspace-plus/src/layout-utils.ts:212-253`); scroll/cursor survival through `changeLayout` is untested here [INFERENCE].
- Only `createEmptySession` manually detaches all root leaves (`ref/obsidian-workspace-plus/src/state/session-store.ts:606-626`).

## Animation suppression
- None: no `no-transition`, WAAPI, rAF, or workspace CSS override; only plugin overlay transitions (`ref/obsidian-workspace-plus/styles.css:186,347,678`). Popout restore waits 80 ms before applying max/fullscreen (`ref/obsidian-workspace-plus/src/platform/obsidian-internals.ts:280`).

## Switch speed and async / race handling
- `performSessionSwitch`: captures current layout synchronously, sets active id, awaits `changeLayout` + popout bounds, awaits full persistence (file write, backup, rotation), then notice (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:762-815`; `ref/obsidian-workspace-plus/src/storage/persistence-service.ts:399-425`).
- Single-flight queue: a new request during a switch replaces the pending request (old resolves `false`); stale lock recovers after 5 s; startup delays switches 1.2 s, extended 400 ms per layout-change up to 5 s (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:91-95,220-279,660-696,716-755`).
- Writes serialize through a promise queue; each write merges external storage first (`ref/obsidian-workspace-plus/src/storage/persistence-service.ts:399-400,423-426`). External sync applies an incoming active layout only if the workspace still matched the saved layout and no switch is in flight (`ref/obsidian-workspace-plus/src/storage/session-sync.ts:442-461`). Status-bar updates from `active-leaf-change` are skipped during switches (`ref/obsidian-workspace-plus/src/main.ts:145-150`).

## Sidebar handling
- `restoreSidebars` defaults true (`ref/obsidian-workspace-plus/src/storage/default-data.ts:132`). `full` restores left/right/floating; `main-only` keeps live sidebars and swaps main (+ desktop floating), preserving `active` only when that leaf is in main/floating (`ref/obsidian-workspace-plus/src/layout-utils.ts:1-12,147-179`; `ref/obsidian-workspace-plus/src/state/session-switcher.ts:352-373`).
- Cross-device restores always merge main-only (phone drawers vs desktop sidebars); no separate sidebar presets or focus/collapsed tracking outside the raw layout (`ref/obsidian-workspace-plus/src/layout-utils.ts:36-109`; `ref/obsidian-workspace-plus/src/state/session-switcher.ts:368-372`).

## Extras Omux does not have
- Version history: pre-overwrite snapshots, 15 recent/hour + hourly/daily/weekly compaction, max 60, 5-min timer, rollback (`ref/obsidian-workspace-plus/src/state/history-service.ts:41-44,132-237,282-315`); groups/group tabs; multi-device sync merge.
- Popout bounds/maximize/fullscreen capture+restore (`ref/obsidian-workspace-plus/src/platform/obsidian-internals.ts:167-297`); preview overlay with deferred popouts and 300 ms minimum visibility (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:391-423`; `ref/obsidian-workspace-plus/src/ui/overlays/switch-overlay.ts:313-330,403-415`).
- Dynamic per-session switch commands and numbered 1-9 commands (`ref/obsidian-workspace-plus/src/core/command-registry.ts:542-618`); frontmatter `workspace-session` auto-switch on `file-open` and save-note-name-as-session (`ref/obsidian-workspace-plus/src/core/frontmatter-linker.ts:88,159-196,232-249`); snapshot export/import and rotation backups (`ref/obsidian-workspace-plus/src/core/command-registry.ts:426-433`; `ref/obsidian-workspace-plus/src/storage/persistence-service.ts:399-425`).

## Gaps vs Omux
- No verified apply, preserve-on-fail, or rollback: active id is mutated before apply (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:777`), `applyWorkspaceLayout` returns true after the host call unless it throws (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:376-389`), and `changeWorkspaceLayout` never verifies resulting workspace state (`ref/obsidian-workspace-plus/src/main.ts:780-786`). Failure can leave the active pointer on the target with the old layout.
- No pane back/forward history, explicit scroll/cursor save, independent sidebar presets, open-file dedupe, move-tab-to-another-session, or layout preview/diff. Mobile and popout are handled.
- Plugin does not reconcile live leaves in place; for a large workspace `changeLayout` must rebuild/apply the full tree [INFERENCE].

## Notable implementation details and weaknesses
- Good: main-only merge + drawer detection avoids empty sidebars (#92/#124; `ref/obsidian-workspace-plus/src/layout-utils.ts:36-109`; `ref/obsidian-workspace-plus/src/state/session-switcher.ts:352-373`); structural diff ignores volatile/tab-focus fields to suppress dirty churn (`ref/obsidian-workspace-plus/src/layout-utils.ts:212-253`); deferred popouts avoid OS focus stealing during preview (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:391-423`); startup settle avoids startup layout thrash (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:91-95,220-279`).
- Weak: queue coalesces rapid requests and drops intermediates (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:747-753`); switch promise waits on full disk persistence (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:802-804`); scroll/tab changes never mark dirty with auto-save off (`ref/obsidian-workspace-plus/src/layout-utils.ts:212-253`, intentional per comment).
- Maintainability: heavy issue-history comments (`ref/obsidian-workspace-plus/src/layout-utils.ts:4-15`; `ref/obsidian-workspace-plus/src/state/session-switcher.ts:344-359`) and verbose host-factory wiring in `ref/obsidian-workspace-plus/src/main.ts:709-976`.

## Size breakdown (approx; ~47k lines)
- `src/` ≈25k lines / 61 TS files; `src/i18n.ts` is 7,308 lines / 625 KB for 21 locales (`ref/obsidian-workspace-plus/src/i18n.ts:46,5526,6417`; `ref/obsidian-workspace-plus/tests/lock/i18n.lock.test.ts:56-62`); non-i18n code/UI ≈17.5k lines.
- `tests/` ≈20-22k lines / 78 test files (65 KB `tests/settings-tab.test.js`, 55 KB `tests/switch-overlay-behaviour.test.ts`, 35 KB `tests/session-manager-modal.test.ts`), including ~13 wiring/production-wiring suites and `tests/lock/`.
- UI/framework ≈4-5k lines of `src`: custom modal stack (~84 KB; 52 KB `src/modals/session-manager-modal-class.ts`, 15 KB `dialog-modal.ts`) and custom overlays (~75 KB; 57 KB `src/ui/overlays/search-overlay.ts`, 18 KB `switch-overlay.ts`).
- Scripts: 16 files ≈2.3k lines of lint/coverage/delegation/readonly/duplicate-body ratchets (`ref/obsidian-workspace-plus/scripts/`; `ref/obsidian-workspace-plus/package.json:6-31`); CSS 21 KB (~600 lines); generated `package-lock.json` 226 KB (~6k lines); no vendored source or compiled `main.js` in checkout.
- Verdict: tests + i18n + UI dominate; likely bloat is the bespoke modal/overlay framework, 16 self-policing scripts, and comment-heavy narration (`ref/obsidian-workspace-plus/src/layout-utils.ts:4-15`; `ref/obsidian-workspace-plus/src/state/session-switcher.ts:344-359`); core layout/sync/popout/history complexity is justified.

## Omux comparison
| Area | Workspace++ | Omux |
|---|---|---|
| Apply model | Whole workspace JSON via `changeLayout` (`ref/obsidian-workspace-plus/src/main.ts:721-724,780-786`) | Reconciles live Obsidian leaves in place |
| Verification/failure | None; active id set pre-apply (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:777,376-389`) | Verified switch, preserve-on-fail |
| Scroll/cursor/history | No explicit preservation; filtered from diff (`ref/obsidian-workspace-plus/src/layout-utils.ts:212-253`) | Preserves pane history/scroll/cursor |
| Sidebars | One toggle: full layout or main-only merge (`ref/obsidian-workspace-plus/src/state/session-switcher.ts:352-373`) | Left/right sidebar presets |
| Scope/extras | Version history, groups, sync, mobile slots, popout bounds | tmux-like workspaces + picker/HUD |
