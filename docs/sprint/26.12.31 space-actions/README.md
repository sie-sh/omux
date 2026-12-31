# Space actions sprint

> **Status: implemented and committed (`c85306f`; release metadata `34dfb8e`).** Adds optional "Go to Space 1–9" commands and improves Move Tab to Space so it moves the currently focused tab to a chosen space and opens/focuses it there.

## Thesis

Omux already has next/previous space cycling and a "Move Tab to Space…" command that moves the active tab via a target-space picker. Two gaps remain for tmux-style navigation: jumping straight to a numbered space, and making Move Tab to Space always move the currently focused tab, switch to the chosen space, and focus that moved tab there. Numbered jumps are nine commands behind one off-by-default toggle. The move-tab command keeps its default-on state and direct target-space picker (no tab-selection stage).

## Scope

In scope:

- Nine workspace jump commands (`Go to Space 1` … `Go to Space 9`) behind one grouped command toggle, default off.
- Move Tab to Space behavior: always target the currently focused main-area tab, pick only a target space, open the target space, and focus the moved tab there.
- Focused-tab selection and planner/controller updates so target activation/focus are guaranteed with verified apply and rollback.
- Settings/action toggle registration, picker action listing, tests, and docs.

Out of scope:

- Default hotkeys for space jumps (users bind them in Obsidian's Hotkeys UI).
- New picker keybinds or symbols for moving tabs.
- Choosing an insertion position within the target space; the moved tab appends to the target's first tab group.
- A tab-selection stage in the move picker: the command always targets the currently focused tab.
- Moving sidebar panes between presets.
- Changes to sidebar presets, scratch/device state, or workspace data schema.

## Decisions

- **Numbering order.** Space N maps to index N−1 in `workspaces.names` (the order shown in Settings/picker tree order). The active space occupies its normal slot; jumps are absolute, not relative to the active space.
- **Command toggle shape.** One grouped `ACTION_TOGGLES` entry `space:goto` with label "Go to Space 1–9", `group: "workspace"`, `defaultEnabled: false`, `actionIds` listing all nine actions. Enabling the toggle registers all nine commands; disabling unregisters them through the existing command registry refresh.
- **No picker entries.** Unlike other command toggles, space jumps are registered commands only. Add an `ActionDefinition` opt-out (`hiddenInPicker: true`) and filter it from `UnifiedPickerModal.actionItems()`; the toggle is gated by command registration, and picker Actions never lists the nine jumps.
- **Dynamic command names.** All nine commands stay registered for as long as `space:goto` is enabled, regardless of workspace count; slots with no workspace keep the generic `Go to Space N` name and no-op on invoke. Registered command IDs stay stable (`omux:space:goto-1` … `omux:space:goto-9`) so user hotkeys survive create/rename/delete/reorder/empty slots. Display names track workspace list order: occupied slot `Go to Space N - <space name>` (normal hyphen), empty slot `Go to Space N`. Refresh names whenever `workspaces.names` changes: initialize, create, rename, delete, reorder/swap (any workspace-order mutation; tab moves do not change names). Do not unregister/re-register on name changes.
- **Obsidian rename mechanics (verified from app source).** `Plugin.addCommand` stores the same command object in `app.commands.commands[id]` and returns it; `Command.name` already carries Obsidian's automatic `Omux: ` prefix. The command palette reads `app.commands.listCommands()` on open and sorts by `name`, and user/default hotkeys are keyed by command id, not name. So updating the returned object's `name` (keeping the full `Omux: ` prefix, e.g. `Omux: Workspaces > Go to Space 1 - Daily notes`) refreshes the palette on next open without touching registration or hotkey bindings; no `removeCommand`/`addCommand` in the normal path. Fallback only if a live check shows a cached name: remove and re-add with the same id (user hotkeys stay bound by id).
- **No-name-change operations.** Jumps read target names from live `workspaces.names` at invoke time; names refresh on workspace document changes only.
- **Out-of-range and active jumps.** Index beyond the current space count or pointing at the active space is a no-op (no Notice, no load, no HUD).
- **Brief HUD feedback.** A successful jump through the numbered commands shows the existing navigation HUD so the user sees where they landed: title `Open · Space`, current row with the target name and its index, neighboring rows as usual, **no row-slide/move animation** (render static current state instead of calling the movement animation), keeping the HUD's default 800 ms open time and 250 ms fade-out; honors the existing Navigation HUD setting. HUD shows when the planned switch starts and hides if it fails. Other direct loads (picker, status bar, space picker) keep their current no-HUD behavior because they originate from a picker or menu that already shows the chosen space; a numbered jump is a quick action with no other context, so the HUD supplies the missing "where am I now" feedback. This is specific to the numbered jump actions.
- **HUD plumbing.** The HUD is currently called only by `cycleWorkspace`/`cycleSidebar`; `WorkspaceController.load()` invokes `onActivePlanned` before apply and on failure. Add optional per-call planned/failed callbacks (or equivalent) to `load` for goto jumps so HUD shows at plan time and hides on failure; reuse the existing `NavigationHud` element/timers rather than adding another overlay.
- **No animation variant / reusable HUD API.** Extend the existing `NavigationHud` with a general option/API (e.g. `show(state, { animate: false })` or `showStatic(state)`) instead of building a jump-specific overlay; reuse its existing render, sizer, positioning, 800 ms timer, and 250 ms fade. Static mode skips `track` transforms/`is-animating` and row-slide timing while showing the same previous/current/next rows, order numbers, and title (`Open · Space`).
- **Jump implementation.** `gotoSpace(index)` resolves the name, then calls the existing `workspaces.load(name)` so cycle queue, operation coordinator, verification, rollback, and switch-motion guards apply unchanged.
- **Edge cases conform to existing invariants.** No move-specific exceptions: focused-tab resolution always uses the existing active-main-leaf / most-recent-main-leaf rule (sidebar focus included); close-empty always uses the existing delete-and-successor rule for both foreground and background moves; placement always appends to the target's first tabs group; source active leaf after the focused tab leaves resolves through existing `resolveActiveLeafId` (first non-empty leaf in tree order, not MRU or explicit left-neighbor). Keep the invariants global rather than adding branches per operation.
- **Move-tab default.** Existing `space:move-tab` action stays `command.defaultEnabled: true`; it stays in picker Actions (`Commands > Workspaces`) when enabled.
- **Focused-tab target.** Move Tab to Space always moves the currently focused main-area tab: use the active main-area leaf when it is the focused tab; if focus is elsewhere (for example a sidebar), fall back to the most recent main-area leaf (existing helper behavior). If there is no main tab, show the existing "No main tab to move." Notice and abort. The picker has no tab-selection step.
- **Target picker only.** `moveCurrentTabToSpace()` keeps opening the existing spaces-only move picker (`initialModes: ["workspace", "spaces"]`, `moveTab: true`): breadcrumb `omux > workspaces > spaces`, move placeholder, hint `↵ move tab`, empty state `No other spaces`. It lists every space except the source space, offers no create/new-space row, and closes on selection. Each target row matches the normal spaces picker (screenshot reference): space name on the first line with its existing tab titles listed underneath in the same indented style; an empty target shows only its name row; no active badge or row close/delete button appears in move mode (`renderContainerRow` already renders tab titles in non-`workspace` modes and drops close when `moveTab` — verify and keep).
- **Always open target and focus moved tab (Enter).** Selecting a target moves the focused tab into the target space's first tabs group (appended at the end, see below) and always makes that target space active with the moved tab as its active leaf — not only when the source space becomes empty. Update `planMoveCurrentTabWorkspace`/`moveCurrentTabOp` accordingly; apply target live with moved pane state, cache the moved leaf, and roll back the previous live space on failure.
- **Background move (Ctrl+Enter).** With a target space selected in the move picker, `Ctrl+Enter` (also Cmd+Enter via existing modifier check) moves the focused tab into that target space's first tabs group at the end **without opening the target space or focusing the moved tab**: the source workspace stays active and live, the moved tab is removed from the source live layout, moved pane state is cached for the target, and the target's saved layout updates; persist/mirror via the existing operation lane. Hint row adds `Ctrl+↵ move in background` when a move target is selected.
- **Background move + close-empty edge.** If a background move empties the source space and close-empty is enabled, treat the move as foreground: close the source and open the target, focusing the moved tab. If the source still has tabs, it stays active and the target stays unopened. If close-empty is disabled, the source remains open, empty, and active (true background). A fresh `default` workspace is unreachable here because the picker always has a valid target space to move into.
- **Append semantics.** Both foreground and background moves append the tab to the end of the target's first tabs group (first pane) via the existing `moveLeafBetweenTrees`/first-Tabs lookup; multi-pane placement is out of scope for this pass and remains a follow-up.
- **Close-empty interaction.** Foreground: if the source loses its last tab and close-empty is enabled, the source space closes as before (the target is already the active destination). If close-empty is disabled, the source remains empty and open while the target becomes active.

## Actions and settings

Add to `src/core/actions.ts`:

```ts
// ids: space:goto-1 ... space:goto-9, group "workspace"
// command name: "Workspaces > Go to Space 1" ...
// defaultEnabled: false, no default hotkeys
```

Grouped toggle:

```ts
{
  id: "space:goto",
  name: "Go to Space 1–9",
  description: "Enable commands that jump directly to space 1 through 9 in workspace order.",
  group: "workspace",
  defaultEnabled: false,
  ids: ["space:goto-1", ..., "space:goto-9"],
}
```

- The toggle is rendered automatically by `settings/schema.ts` from `ACTION_TOGGLES`; no new settings schema field or migration is needed (`normalizeCommandActions` already falls back to `defaultEnabled` for missing keys and drops unknown keys).
- `ACTION_GROUP_ORDER` and `actionToggle` already handle grouped toggles; no ribbon entry is added.
- Goto actions carry `hiddenInPicker: true` (or equivalent) so `actionItems()` excludes them while still deriving the rest of the picker list from registered commands.
- `CommandController` resolves a dynamic command name per action (or accepts a name provider) and exposes `refreshNames()`; wire it from the workspace-change callback (`WorkspaceController` `onChange` in `main.ts`, currently `updateStatusBar`) plus after initialize/settings sync. Names update in place on the `Command` object returned by `addCommand`; when a slot has fewer workspaces than its index, use the generic `Go to Space N` name.
- `space:move-tab` keeps its current entry, `defaultEnabled: true`, and its already-renamed command name `Workspaces > Tab > Move Tab to Space…`; its description becomes `Move the focused tab to another space.` and its label becomes `Move Tab to Space…`. The Settings toggle and picker Actions row (domain prefix stripped) read `Tab > Move Tab to Space….` The move picker placeholder becomes `Move focused tab to space…`; selection hint stays `↵ move tab`, background hint `Ctrl+↵ move in background`.
- Settings defaults: space jumps off (`space:goto` absent → false), move-tab on (absent → true).
- Command names for jumps: `Go to Space 1 - Daily notes`, etc. (normal hyphen) when the slot index exists in `workspaces.names`; `Go to Space 5` when empty/out of range. Target resolution still reads the live workspace order at invoke time, so names and jump target cannot drift.

## Numbered jumps

- `src/features/action-context.ts`: add `gotoSpace(index: number): void`.
- `src/features/action-runner.ts`: map `space:goto-1`..`space:goto-9` to `context.gotoSpace(1..9)`.
- `src/main.ts`: implement `gotoSpace(index)`; resolve `this.workspaces.names[index - 1]`, return if missing or equal to `activeName`, else `void this.workspaces.load(name)`.
- Loading runs through `WorkspaceController`'s existing operation lane and `CycleQueue`-compatible load path; no new queue or state.
- `actionItems()` in the picker lists registered `omux:*` commands by default; goto actions filter out via `hiddenInPicker`, so they stay out of both base and actions modes regardless of registration state.

## Move Tab picker flow

- `moveCurrentTabToSpace()` in `src/main.ts` keeps opening `UnifiedPickerModal(this, { initialModes: ["workspace", "spaces"], moveTab: true })`; the picker stays spaces-only with the move hint and no create row (`creationForMode`/`buildItems` hide creation while `moveTab`).
- Breadcrumb follows the plural naming fix: `omux > workspaces > spaces`; placeholder `Move focused tab to space…`; empty state `No other spaces`; selection closes the modal and calls `workspaces.moveCurrentTab(name)`.
- No `moveTabStage`, no `pendingMoveTab`, no tab-list stage, and no tab-row close/hint changes are needed.
- Focused-tab resolution in `WorkspaceController.moveCurrentTabOp`: pick the active main-area leaf if it is focused; otherwise use `getMostRecentMainLeaf()`; currently it always uses `getMostRecentMainLeaf()`, so verify/adjust for a focused split pane. If none exists, Notice and abort as today.
- Planner/apply: `planMoveCurrentTabWorkspace` must always set the target as active (`targetName`) and the moved leaf as the target active leaf, regardless of whether the source becomes empty; use moved pane state/cache and existing operation rollback.
- Source focus after the focused tab leaves resolves through existing `resolveActiveLeafId` (first non-empty leaf in tree order; not MRU or explicit left-neighbor); background apply preserves this invariant.
- If the focus falls in a non-main sidebar pane, keep the existing most-recent-main-leaf fallback uniformly; test it as the normal invariant rather than a special case.

## Files expected to change

- `src/core/actions.ts` — nine jump actions (`hiddenInPicker: true`), grouped `space:goto` toggle, keep `space:move-tab` default true; optional dynamic-name metadata.
- `src/features/command-controller.ts` — name resolution/refresh for dynamic jump commands; filter/expose registration state.
- `src/picker/unified-picker.ts` — `actionItems()` skips `hiddenInPicker` actions.
- `src/features/action-context.ts`, `src/features/action-runner.ts` — `gotoSpace` contract and handlers.
- `src/main.ts` — `gotoSpace`; move-tab command keeps opening target-space picker.
- `src/picker/unified-picker.ts` — no staged move flow; `actionItems()` skips `hiddenInPicker` actions; existing move picker behavior.
- `src/app/workspace-controller.ts` — optional load planned/failure callbacks for goto HUD; focused-tab resolution and `moveCurrentTabOp` target activation/focus/rollback; background move operation (source live reconcile, target saved update/cache, no target activation) and background close-empty handling.
- `src/domain/workspace.ts` — `planMoveCurrentTabWorkspace` always activates target and focuses moved leaf (foreground); background planner updates target without changing active workspace; append-at-end-of-first-tabs-group for both.
- `src/picker/unified-picker.ts` — move picker target rows keep space name + existing tab preview; `Ctrl/Cmd+Enter` background-move action/hint and dispatch.
- `src/ui/navigation-hud.ts` — general static/no-animation option or API on `NavigationHud` for jumps; reuse existing render/sizer/timers (800 ms + 250 ms) and HUD enabled setting.
- Tests: `tests/unit/settings.test.ts`, `tests/unit/picker-actions.test.ts`, `tests/unit/picker-modes.test.ts`, `tests/unit/domain-planners.test.ts`, plus action-runner/command tests covering jump dispatch and move-tab flow.
- Docs: `docs/product/interface.md` (commands/picker paths), `docs/product/workspaces.md` (numbered jump semantics and move-tab flow) after implementation.

## Implementation phases

1. **Space jump actions.** Add actions and grouped toggle; wire `gotoSpace` through context/runner/main; confirm default-off registration and settings checkbox.
2. **Move-tab focus and planner.** Resolve the focused main-area tab in `moveCurrentTabOp`; update `planMoveCurrentTabWorkspace` so target workspace is always active and moved leaf focused, with moved pane state and rollback; preserve spaces-only target picker behavior (no creation, excludes source, name + tab preview rows); append to the end of the target's first tabs group.
3. **Background move.** Add Ctrl/Cmd+Enter in the move picker and controller/planner path that updates target layout/cache and reconciles the source live layout without activating target; add hint; if the move empties the source and close-empty is enabled, fall back to foreground behavior (source closes, target opens, moved tab focused).
4. **Move-tab verification.** Cover focused tab in splits/sidebar fallback, target opens and focuses moved tab when source remains non-empty, close-empty on/off behavior, operation rollback, background move keeps source active and updates target saved layout, no duplicate/lost tab, and appended position.
5. **Cleanup.** Remove any obsolete helpers/tests made unreachable; do not introduce staged picker state.
6. **Docs and verification.** Live/headless verification: with `space:goto` enabled and a space renamed, the command palette shows the updated `Go to Space N - <name>`; an Obsidian hotkey bound to that command id still fires; deleting spaces leaves the slot registered with its generic name and jump does nothing; palette contains no duplicate ids. Fallback remove/add only if this check shows a stale name. Update product docs after implementation; run `bun run verify:fast` and targeted tests.

## Tests and acceptance

Unit coverage:

- Default settings: `space:goto-*` commands are not registered/enabled by default; `space:move-tab` is enabled by default.
- Enabling `space:goto` registers all nine commands; disabling unregisters them, keeping existing hotkey IDs; settings normalization keeps the grouped toggle value.
- Goto commands never appear in picker Actions (base or actions mode) whether on or off.
- Dynamic names: occupied slots show `Go to Space N - <space name>`, empty slots show `Go to Space N`; names refresh on create/rename/delete/reorder and after initialization; command IDs and bound hotkeys remain unchanged.
- Registration stability: toggling on registers all nine commands and they remain registered after renaming spaces or deleting down to fewer than N spaces (empty slots keep generic names and no-op); the palette name updates after rename/reorder; a hotkey bound to a slot still invokes the right space after rename/reorder; no duplicate command ids after repeated refresh.
- Jump handlers: index 1..9 dispatch to corresponding workspace in name order; out-of-range index and active-space index do nothing; action toggle mapping resolves each action id to the group toggle.
- Picker modes: move picker uses `omux > workspaces > spaces`, placeholder `Move focused tab to space…`, empty text `No other spaces`, lists only spaces other than the source, shows space name + existing tab preview rows (empty target name-only; no active badge or close button), suppresses creation/new-space rows, and disables sort/swap/rename/delete/newPane while moving.
- Move flow: command moves the focused tab; picker rows show space name and existing tab preview; Enter on target closes picker, opens the target space, and focuses moved tab (source non-empty and close-empty cases); Ctrl/Cmd+Enter on target moves to target in background when source remains non-empty, keeps source active, updates target saved layout and pane cache, and focuses no tab in target; if the background move empties the source and close-empty is enabled, fall back to the foreground behavior (source closes, target opens, moved tab focused); no staged tab selection.
- Append position: moved tab lands at the end of target's first tabs group for both Enter and Ctrl/Cmd+Enter.
- Dynamic-name refresh uses workspace order/list change paths and is updated when a workspace is renamed, created, closed, or reordered.
- Numbered jump HUD: successful jump shows the static navigation HUD (no slide/move animation) for the target space with its index; title `Open · Space`; hides on failed switch; no HUD on out-of-range/active-space no-op or when Navigation HUD setting is off.
- Planner/controller: planMoveCurrentTabWorkspace always activates target and focuses moved leaf; moves append to target's first tabs group; close-empty on/off behavior covered (background empty-source + close-empty falls back to foreground); source focus after focused-tab removal resolves to the first non-empty leaf in tree order; rollback restores prior live space on failure; existing swap-next/previous tab moves unaffected.

Required checks after the last edit:

```sh
bun run verify:fast
```

Targeted headless E2E or picker-level smoke if the picker flow cannot be covered purely by unit tests: focus a tab (including in a split), invoke Move Tab to Space, verify target rows show space names with tab previews, Enter opens target with moved tab focused, Ctrl/Cmd+Enter moves in background while keeping source active and appends to target's first pane, and source close-empty behavior matches settings (background move with emptied source + close-empty enabled falls back to foreground: source closes, target opens with moved tab focused). Do not run full benchmarks or stress suites unless asked.

Acceptance criteria:

- Space 1–9 commands exist only when the grouped toggle is enabled; off by default; never appear in the picker; display names reflect current workspace order (`Go to Space N - <name>` or generic when empty); jumps target workspace list order; out-of-range/active jumps are no-ops.
- Numbered jumps briefly show the navigation HUD with the landed space and position (static, no move animation, default 800 ms hold + 250 ms fade), respecting the Navigation HUD setting.
- Move Tab to Space remains default-enabled and appears in the picker Actions list as `Tab > Move Tab to Space…`; command name is `Workspaces > Tab > Move Tab to Space…`.
- Move Tab to Space targets the focused main-area tab (most recent main leaf fallback when focus is outside main area), shows only the target-space picker with space name and existing tab previews, appends the moved tab to the end of the target's first tabs group, opens the target space and focuses the moved tab on Enter, and moves in background (Ctrl/Cmd+Enter) without opening/focusing the target.
- No new keybinds, schema changes, or sidebar behavior changes.

## Risks and limitations

- Numbered jumps map to mutable workspace order; reordering spaces changes which name a number targets. This is intentional and matches the picker list.
- Moves append to the end of the target's first tabs group only; no insertion-position UI and no multi-pane target selection in this sprint.
- Move operations still run through `OperationCoordinator`; rapid confirmations are serialized and a failed apply restores the previous live layout via the existing move-tab rollback path.
- Background move emptying the source with close-empty enabled degrades to foreground behavior (source closes, target opens and focuses the moved tab); with close-empty off, source remains active and empty.
- Move Tab uses the existing focused-main-leaf resolution everywhere. Close-empty stays uniform except one deliberate rule: a background move that empties the source falls back to foreground behavior (opens target, focuses moved tab) rather than the generic successor selection.
