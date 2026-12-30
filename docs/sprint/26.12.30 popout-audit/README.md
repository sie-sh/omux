---
updated: 2026-12-30
---

# Popout window scope audit

**Status:** static audit at `main @ 4446874`; no code changes. No popout/floating-window tests exist
under `tests/`. Current user-facing scope is documented in
[Workspaces](../../product/workspaces.md#popout-windows) and
[Sidebar presets](../../product/sidebar-presets.md).

## Scope

Omux captures, switches, and restores only the main-window roots:

- workspace trees: `ws.rootSplit` / `layout.main`;
- sidebar trees: `ws.leftSplit` / `ws.rightSplit` / `layout.left` / `layout.right`.

Obsidian popout/new-window leaves and floating roots are outside this model. Omux does not
enumerate, serialize, restore, close, or reconcile them.

## What is safe

- Workspace capture/apply reads only `layout.main`/`ws.rootSplit`; popout leaves are never
  matched, detached, or rewritten (`src/host/obsidian-host.ts:359`, `:514`, `:602`).
- Workspace pane-state capture skips leaves whose root is not `ws.rootSplit`
  (`src/host/obsidian-host.ts:401`).
- Sidebar capture/apply reads only `layout.left`/`right` and reconciles only
  `ws.leftSplit`/`ws.rightSplit`; popout leaves are not included or detached
  (`src/host/obsidian-host.ts:695`, `:938`).
- Runtime bindings are rebuilt from the main/sidebar trees, so moved-out leaves do not remain
  live main/sidebar bindings.

## Exposures (not JSON-schema corruption, but state/focus risks)

1. **Empty-main auto-close can delete a workspace.** `closeEmptyWorkspaces` defaults to `true`
   (`src/settings/model.ts:16`). If all main tabs are moved into a popout and the main root
   becomes empty, workspace autosave treats the workspace as emptied and deletes it
   (`src/app/workspace-controller.ts:80-97`, `:160-176`).
2. **Popout sidebar panes are omitted from presets.** Sidebar autosave captures only
   `leftSplit`/`rightSplit` (`src/host/obsidian-host.ts:695`, `src/app/sidebar-controller.ts:248`).
   Moving a sidebar pane to a popout can remove it from the active preset on the next autosave;
   applying that preset can recreate a dock copy while the popout copy remains.
3. **Global active leaf/focus race.** `captureWorkspace` ignores a `ws.activeLeaf` outside
   `rootSplit` and falls back to the recent main leaf (`src/host/obsidian-host.ts:378`).
   Workspace apply activates the target main leaf and requires `ws.activeLeaf === activeLeaf`
   during verification (`src/host/obsidian-host.ts:688`). A popout/plugin activating another leaf
   during apply can fail and roll back the switch; focus guards only intercept sidebar roots
   (`src/host/interop.ts:40`).
4. **Native workspace mirror is reduced.** `NativeWorkspaceMirror.write` writes only
   `{ main, active? }` per workspace (`src/storage/native-workspace-mirror.ts:92`) and
   `syncNativeWorkspacePlugin` replaces the built-in Workspaces plugin map with that shape
   (`src/host/obsidian-host.ts:350`). Coexistence with Obsidian's native Workspaces plugin does
   not preserve sidebar/floating/popout fields.

## Potential hardening (not implemented)

- Detect floating/popout roots and suppress close-empty and sidebar autosave overwrites while
  popout leaves exist.
- Decide focus/verification behavior when a popout is active.
- Preserve native workspace fields not owned by Omux if the built-in Workspaces plugin is enabled.
- Add a live popout regression case once the installed Obsidian floating-root shape is confirmed.
