# Space actions sprint

> **Status: planned.** Adds optional "Go to Space 1–9" commands and a staged picker flow for moving any open tab to another space.

## Thesis

Omux already has next/previous space cycling and a direct "Move Tab to Space…" command that moves only the active tab from a target-space picker. Two gaps remain for tmux-style navigation: jumping straight to a numbered space, and moving an arbitrary open tab from the picker. Numbered jumps are nine commands behind one off-by-default toggle. The move-tab command keeps its default-on state and becomes a staged picker flow: choose a tab under `workspace > tabs`, then choose a target space under `workspace > tabs > move to space…`.

## Scope

In scope:

- Nine workspace jump commands (`Go to Space 1` … `Go to Space 9`) behind one grouped command toggle, default off.
- Staged move-tab picker: source tab selection across spaces, then target-space selection, using the existing move planner and verified apply path.
- Picker breadcrumbs, placeholders, empty-state text, and creation-row suppression for the move stages.
- Settings/action toggle registration, picker action listing, tests, and docs.

Out of scope:

- Default hotkeys for space jumps (users bind them in Obsidian's Hotkeys UI).
- New picker keybinds or symbols for moving tabs.
- Choosing an insertion position within the target space; the moved tab appends to the target's first tab group.
- Moving sidebar panes between presets.
- Changes to sidebar presets, scratch/device state, or workspace data schema.

## Decisions

- **Numbering order.** Space N maps to index N−1 in `workspaces.names` (the order shown in Settings/picker tree order). The active space occupies its normal slot; jumps are absolute, not relative to the active space.
- **Command toggle shape.** One grouped `ACTION_TOGGLES` entry `space:goto` with label "Go to Space 1–9", `group: "workspace"`, `defaultEnabled: false`, `actionIds` listing all nine actions. Enabling the toggle registers all nine commands; disabling unregisters them through the existing command registry refresh.
- **Out-of-range and active jumps.** Index beyond the current space count or pointing at the active space is a no-op (no Notice, no load).
- **Jump implementation.** `gotoSpace(index)` resolves the name, then calls the existing `workspaces.load(name)` so cycle queue, operation coordinator, verification, rollback, and switch-motion guards apply unchanged.
- **Move-tab default.** Existing `space:move-tab` action stays `command.defaultEnabled: true`; it stays in picker Actions (`Commands > Workspace`) when enabled.
- **Staged picker flow.** `UnifiedPickerOptions` replaces the boolean-only `moveTab` hint with explicit move state: stage 1 (`pick-tab`) starts in `workspace > tabs` listing all tabs across spaces; choosing a tab stores `{ sourceName, tabId }` and switches the same modal to stage 2 (`pick-space`) with breadcrumb `omux > workspace > tabs > move to space…` and only other spaces listed. Choosing a target calls `workspaces.moveTabAcrossWorkspaces(sourceName, tabId, targetName, null, "after")` and closes.
- **Append semantics.** Passing `targetTabId: null` makes `insertTabInTree` append to the target's first tabs group (or create one), setting that group's `currentTab` to the moved tab.
- **No forced active-tab path in the picker.** The command no longer grabs the most-recent leaf implicitly; any listed tab may be chosen. If `moveCurrentTab` / `planMoveCurrentTabWorkspace` have no remaining callers after the picker change, delete them and their tests rather than keeping a parallel path.
- **Close-empty interaction.** Existing `planMoveTabWorkspace` behavior applies: moving the last tab out of a space closes that space when close-empty is enabled; active source/target spaces are reapplied live through the existing move-tab controller operation.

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
- `ACTION_GROUP_ORDER` and `actionToggle` already handle grouped toggles; no ribbon entry or picker action path is added for numbered jumps.
- `space:move-tab` keeps its current entry, name `Workspaces > Space > Move Tab to Space…`, and `defaultEnabled: true`.
- Settings defaults: space jumps off (`space:goto` absent → false), move-tab on (absent → true).

## Numbered jumps

- `src/features/action-context.ts`: add `gotoSpace(index: number): void`.
- `src/features/action-runner.ts`: map `space:goto-1`..`space:goto-9` to `context.gotoSpace(1..9)`.
- `src/main.ts`: implement `gotoSpace(index)`; resolve `this.workspaces.names[index - 1]`, return if missing or equal to `activeName`, else `void this.workspaces.load(name)`.
- Loading runs through `WorkspaceController`'s existing operation lane and `CycleQueue`-compatible load path; no new queue or state.
- `actionItems()` in the picker already lists registered `omux:*` commands, so enabled jumps appear under picker Actions automatically; disabled ones stay hidden because the command is not registered.

## Staged move-tab picker

State on `UnifiedPickerModal`:

- Replace `moveTab: boolean` with a small move state, e.g. `moveTabStage: "pick-tab" | "pick-space" | null` plus `pendingMoveTab?: { sourceName: string; tabId: string; label: string }`.
- `UnifiedPickerOptions` accepts the move mode for opening; callers pass the stage-1 form.
- `primaryHint`: stage 1 tab rows show `↵ move tab`; stage 2 workspace rows show `↵ move to space`.
- `availablePickerActions`: while in either move stage, disable sort/swap/rename/delete/newPane as the current `moveTab` flag does; keep list navigation and filtering.
- `orderedWorkspaceNames` / `buildItems`: in stage 1 show `tabs` mode across all spaces (no create row, no workspace targets); in stage 2 show only spaces other than `pendingMoveTab.sourceName` (no tabs, no "New space" row).
- `placeholderForMode` / `emptyStateForMode`: stage 1 uses the existing tabs wording; stage 2 uses `Move "tab" to space…` (or `Move to space…`) and `No other spaces`.
- Breadcrumb: stage 1 `omux > workspace > tabs`; stage 2 `omux > workspace > tabs > move to space…`. Keep `PICKER_MODE_META` as the single source with a move-stage override rather than adding a new mode key unless the mode table needs it.
- `onChooseItem`:
  - stage 1 + `item.kind === "tab"`: do not close; store `pendingMoveTab` from `item.workspaceName`/`item.tabId`/`item.label`; switch stage to 2; call `updateModeUi()` and `refreshList()`.
  - stage 2 + `item.kind === "workspace"`: close; call `void this.plugin.workspaces.moveTabAcrossWorkspaces(sourceName, tabId, targetName, null, "after")`.
  - tabs with no `workspaceName`/`tabId` and workspaces not in target list remain ignored.
- `moveCurrentTabToSpace()` in `src/main.ts`: open `UnifiedPickerModal(this, { initialModes: ["workspace", "tabs"], moveTabStage: "pick-tab" })`.
- Reuse the existing `WorkspaceController.moveTabAcrossWorkspaces` operation (counter/mirror/rollback); no controller signature change.
- Picker does not offer "New space" as a move target in this sprint.
- Escape/close midway drops pending move state without side effects.
- Hide tab close buttons (existing `closeTabItem` already returns early while moving).

## Files expected to change

- `src/core/actions.ts` — nine jump actions, grouped `space:goto` toggle, keep `space:move-tab` default true.
- `src/features/action-context.ts`, `src/features/action-runner.ts` — `gotoSpace` contract and handlers.
- `src/main.ts` — `gotoSpace`, `moveCurrentTabToSpace` opening the staged picker.
- `src/picker/types.ts` — move stage state/options; `PickerAvailableActions` if needed.
- `src/picker/picker-modes.ts` — move-stage placeholder/empty/breadcrumb helpers.
- `src/picker/picker-actions.ts` — availability during move stages.
- `src/picker/unified-picker.ts` — staged flow, breadcrumbs, stage-1 stay-open, target filtering, move call.
- `src/app/workspace-controller.ts`, `src/domain/workspace.ts` — remove `moveCurrentTab` / `planMoveCurrentTabWorkspace` if unreferenced after the picker change.
- Tests: `tests/unit/settings.test.ts`, `tests/unit/picker-actions.test.ts`, `tests/unit/picker-modes.test.ts`, `tests/unit/domain-planners.test.ts`, plus action-runner/command tests covering jump dispatch and move-tab flow.
- Docs: `docs/product/interface.md` (commands/picker paths), `docs/product/workspaces.md` (numbered jump semantics and move-tab flow) after implementation.

## Implementation phases

1. **Space jump actions.** Add actions and grouped toggle; wire `gotoSpace` through context/runner/main; confirm default-off registration and settings checkbox.
2. **Move-tab picker state.** Replace boolean move flag with staged state; implement stage-1 tab selection, stage-2 target list, breadcrumb/placeholder/empty text, and creation suppression.
3. **Move action wiring.** Call `moveTabAcrossWorkspaces(..., null, "after")` from stage 2; verify close-empty, active-source/target, and rollback behavior through existing controller operation.
4. **Cleanup.** Remove now-unused `moveCurrentTab`/`planMoveCurrentTabWorkspace` paths and obsolete tests if no callers remain.
5. **Docs and verification.** Update product docs; run `bun run verify:fast` and targeted tests.

## Tests and acceptance

Unit coverage:

- Default settings: `space:goto-*` commands are not registered/enabled by default; `space:move-tab` is enabled by default.
- Enabling `space:goto` registers all nine commands; disabling unregisters them; settings normalization keeps the grouped toggle value.
- Jump handlers: index 1..9 dispatch to corresponding workspace in name order; out-of-range index and active-space index do nothing; action toggle mapping resolves each action id to the group toggle.
- Picker modes: stage-2 placeholder/empty text; target list excludes source space; breadcrumb shows `workspace > tabs > move to space…`; creation rows suppressed in both stages; move stage disables rename/delete/swap/sort.
- Picker flow: choosing a tab in stage 1 stays open and enters stage 2 with the tab recorded; choosing a workspace in stage 2 calls `moveTabAcrossWorkspaces` with `null` target tab and `"after"`; closing mid-flow performs no move.
- Planner/controller: moving an arbitrary tab appends it to the target's first tabs group; close-empty source behavior unchanged; existing swap-next/previous tab moves unaffected.

Required checks after the last edit:

```sh
bun run verify:fast
```

Targeted headless E2E or picker-level smoke if the picker flow cannot be covered purely by unit tests: open the Move Tab command, pick a tab, pick a target space, confirm the tab moved and source close-empty behavior matches settings. Do not run full benchmarks or stress suites unless asked.

Acceptance criteria:

- Space 1–9 commands exist only when the grouped toggle is enabled; off by default; jumps target workspace list order; out-of-range/active jumps are no-ops.
- Move Tab to Space remains default-enabled and appears in the picker Actions list.
- The picker exposes `workspace > tabs > move to space…`: any listed tab can be chosen, then any other space, appending the tab there through the verified move path.
- No new keybinds, schema changes, or sidebar behavior changes.

## Risks and limitations

- Numbered jumps map to mutable workspace order; reordering spaces changes which name a number targets. This is intentional and matches the picker list.
- Stage 2 appends only; no insertion-position UI in this sprint.
- Removing `moveCurrentTab`/`planMoveCurrentTabWorkspace` changes existing picker behavior from "move active tab" to "choose a tab"; tests and docs must reflect the new flow.
- Move operations still run through `OperationCoordinator`; rapid stage-2 confirms are serialized and a failed apply restores the previous live layout via the existing move-tab rollback path.
