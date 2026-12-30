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
