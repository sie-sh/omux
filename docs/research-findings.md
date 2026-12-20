# Omux refactor research findings

Evidence references are to the refactored tree (current line numbers). Status says whether the finding was addressed in this pass or remains a documented limitation.

## P1 — corrected

1. **Sidebar preset switching could drift or capture stale layout.**
   - Layout-change events arriving while a sidebar apply was running were dropped; the active preset was captured on every layout event, including unchanged ones; preset equality depended on JSON key ordering; `applyCandidate` had no dirty-layout handoff after a successful apply.
   - Fixed in `src/sidebars/sidebar-manager.ts:46` (`sameTreeNode`/`samePreset` structural + dimension tolerance), `:365-389` (`onLayoutChange` dirty flag and no-op when unchanged), `:566-592` (`applyCandidate` captures dirty layout only when the apply succeeded). `select` now returns a boolean and reverts `active` on failure (`:411-426`), and `CycleQueue` stops queued steps when a run reports `false` (`src/core/cycle-queue.ts:12-68`).

2. **Closing the last tab of an active workspace only auto-closed on one debounced save path.**
   - Empty active workspaces could survive a fast workspace switch, create, move-tab, or unload before the 300 ms timer fired.
   - Fixed with `activeBecameEmpty`/`closeActiveIfEmptied` and callers (`src/workspaces/workspace-manager.ts:96-112`, `:232-244`, `:263-280`, `:282-298`, `:389-407`, `:783-884`). `moveCurrentTab` now closes an emptied source and activates the target, preserving the moved leaf id and pane state.
   - Residual: picker tab reorder across workspaces (`moveTabAcrossWorkspaces`, `:697-775`) can still leave an emptied source workspace stored with zero tabs; it was left as-is to keep reorder semantics scoped.

3. **Mobile isolation was incomplete.**
   - Desktop preset operations and picker paths were reachable on mobile and could overwrite `sidebars.mobile` or apply desktop presets to the mobile drawer.
   - Fixed with mobile guards on sidebar select/create/rename/reorder/delete/pick/focus/open-pane/add-pane and pane recency (`src/sidebars/sidebar-manager.ts:166,202,234,265,412,429,457,481,498,601`), picker mobile filtering/symbol disabling (`src/ui/unified-picker.ts:199-205,282-295,514-535,581`), and search-hook install gating (`src/main.ts:59-64`). Desktop captures never write `mobile`, and mobile captures only write `sidebars.mobile` (`sidebar-manager.ts:373-389`).

4. **Global Search routing touched the previously active preset's stored layout.**
   - The search hook called `select(target)`, which captured the old live sidebar over its stored preset.
   - Fixed with `select(target, { captureCurrent: false })` (`src/main.ts:77-89`, `src/sidebars/sidebar-manager.ts:411-426`) and an active wrapper guard on unhook (`src/host/obsidian-host.ts:608-633`). Failed switches are logged and fall back to normal search.

5. **Save failures were swallowed and several mutations did not roll back.**
   - `persistData` now propagates the rejected save while keeping the save chain alive (`src/main.ts:127-133`); `loadData` failure leaves stored data untouched (`:97-104`). Workspace load/create/rename/delete/reorder/close-tab/move-tab roll back both store and live layout on failure (`src/workspaces/workspace-manager.ts:489-531,543-562,566-694,745-771,855-880`), protected by `stateRevision` against stale autosaves (`:28,270-278`). Sidebar create/delete/add-pane roll back state and recency; apply failures restore the previous live preset (`src/sidebars/sidebar-manager.ts:566-592,428-454,513-552,600-623`).
   - Residual: sidebar `select`/`renamePreset`/`reorderPreset` do not roll back in-memory state if `persist()` itself rejects after a successful host apply; and unload saves are fire-and-forget (`src/workspaces/workspace-manager.ts:232-244`, `src/sidebars/sidebar-manager.ts:391-401`) so an immediate app quit can lose the last debounced write.

6. **Unified picker mode, keyboard, and mobile behavior had gaps.**
   - Implemented base/`>` actions/`@` workspace/`!` sidebar/`#` workspaces-only/`$` individual modes, empty-backspace level pop, breadcrumb symbols with one-word annotations, focused matching tab/pane while keeping parent context, configurable keybinds, hover-only row X buttons, `stacked` marker only on workspace rows, and tab-id-based opening.
   - Evidence: `src/ui/unified-picker.ts:115-235` (scope keys/transitions), `:282-300` (breadcrumb symbols), `:607-704` (grouped search + create item), `:709-790` (rows/details/close buttons), `:832-945` (move/delete), `:947-1040` (choose). Pane selection preserves focus via `pickOrFocusPane` (`src/sidebars/sidebar-manager.ts:201-226`) and reveal success checks (`src/host/obsidian-host.ts:638-657`).
   - Residual: Alt+Up/Down while a search filter is active computes neighbors from filtered values (`unified-picker.ts:832-905`); actions mode accepts the sort keybind with no visible reorder effect; pane rows nested under a preset advertise reorder but are intentionally not reorder targets.

## P2 — corrected

7. **Tree normalization and moves lost data or generated unstable ids.**
   - Split nodes with direct leaf children were dropped/left unparsed; sidebar preset cleaning dropped split dimensions/stacked state and direct leaf children; `moveLeafBetweenTrees` replaced leaf ids and stripped target empty placeholders aggressively; active-leaf resolution could choose empty placeholders.
   - Fixed in `src/core/tree.ts:80-127`, `src/core/sidebars.ts:50-113`, `src/core/workspaces.ts:395-433`. `deepClone(undefined)` is now guarded (`src/utils.ts`), and id preservation/active-leaf resolution have mock coverage (`test/plugin-mock.test.mjs`).

8. **Pane-state capture was brittle.**
   - Scroll keys included dynamic classes; shadow-root scrollables were missed; inactive markdown editors were only restored in source mode.
   - Fixed in `src/host/pane-state.ts:17-38` (dynamic class filter + shadow traversal), `:41-80`, `:83-110` (restore uses same traversal), `:112-139` (inactive markdown restore no longer gated on `getMode() === "source"`). Residual: scroll restore is a single `setTimeout(0)` pass (`:100-109`), so lazily rendered content can still miss restoration; very large notes incur full-DOM scans per capture.

9. **Host adapter risk areas hardened.**
   - Native workspace mirror now clones live layout, removes stale `active` when a workspace has no active leaf, serializes writes through a chain, and logs mirror failures without undoing saved plugin state (`src/host/obsidian-host.ts:121-143`). Removed unused `getActiveMainLeaf`; `revealSidebarPane` deterministically picks the first matching leaf (`:638-657`).
   - Residual: `writeNativeWorkspaceCopy` snapshots `getLiveLayout()` at call time; a concurrent apply can race the payload, and native-write errors are intentionally best effort only. Reconciler and status-bar submenu patches still depend on Obsidian's private `WorkspaceTabs`/`WorkspaceSplit`/`Menu` internals (`src/host/obsidian-reconciler.ts`, `src/host/obsidian-menu.ts`).

10. **Navigation HUD behavior.**
    - Single reusable element, immediate `onPlanned` display, 400 ms active timer with 100 ms fade, 96 px above the workspace anchor, theme background, accent current/deeper faint exited/primary next, no row backgrounds (`src/ui/navigation-hud.ts:21-105`, `src/styles.css`, `src/main.ts:225-237`).
    - Residual: if a planned sidebar/workspace run fails, the queued HUD prediction can be ahead of the reverted active item until the next hit; window resize does not reposition an already-visible HUD.

## Verification

- `npm run verify:fast` (typecheck, production build, mock unit checks).
- `npm run test:e2e`: 47 headless Obsidian checks, including alternating and rapid sidebar Next/Previous cycling applying the right live preset, search routing without mutating the prior preset, HUD, picker modes/symbols, mobile emulation, and workspace move/close flows.
