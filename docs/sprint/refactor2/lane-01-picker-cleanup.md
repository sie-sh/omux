---
updated: 2026-12-30
---

# Lane 01 — Picker cleanup

- Branch: `omos/picker-cleanup`
- Worktree: `.agent/worktrees/picker-cleanup`
- Base: main commit recorded in the dispatch message (includes this spec and AGENTS.md)
- Owned files: `src/picker/**`, `tests/unit/picker*.test.ts`
- Forbidden: every other file (especially `src/main.ts`, `src/base/**`, `src/ui/**`, `tests/e2e/**`, docs, benchmark/fixture files)

## Read first

1. `src/picker/unified-picker.ts`, `src/picker/types.ts`, `src/picker/picker-actions.ts`, `src/picker/picker-suggestions.ts`, `src/picker/keybinds.ts`, `src/picker/symbols.ts`.
2. `docs/product/interface.md` and `docs/architecture/development.md` (fallback docs).
3. Picker tests: `tests/unit/picker-actions.test.ts`, `tests/unit/picker-keybinds.test.ts`, and picker/settings cases in `tests/e2e/suites/core.mjs`.

## Current context

`src/picker/` is already split into types, actions, suggestions, keybinds, symbols, and `unified-picker.ts`. The modal still mixes mode metadata (breadcrumb, placeholder, empty-state text, creation eligibility, symbol transitions), item building/suggestion grouping, row rendering, action dispatch, and modal lifecycle. Current picker source total is about 1,474 lines; `unified-picker.ts` is 982 lines. The sprint wants fewer lines and clearer ownership, not more files.

## Required outcome

1. Put per-mode metadata in one compact table/function instead of parallel mode switches/if-chains for:
   - breadcrumb path;
   - placeholder;
   - empty-state text;
   - whether typed creation is allowed and what kind it creates;
   - symbol transition rules where a data table is clearer than nested conditionals.
   Keep dynamic behaviors (keys, hints, sorting, UI updates) as explicit functions; do not build a generic framework.
2. Separate item/suggestion preparation from modal UI in a way that removes repeated order-map/heading-insertion code. Existing `orderedSuggestions` / `orderPickerMatches` behavior must remain identical (canonical order, first heading per section/group, base sections Workspaces/Sidebar/Commands > group/Panes).
3. Split row rendering by row kind/group into small cohesive functions or a compact renderer module if it removes nesting and repeated `paddingLeft`/icon/label/close-button blocks. Keep `unified-picker.ts` as the modal shell and orchestration.
4. Do not increase behavior surface. Preserve all existing behavior:
   - base sections and unselectable headings; command group headings under `Commands > ...`;
   - dynamic bottom hints by selected row type;
   - `Ctrl+Enter` adds a new pane from base raw pane rows and individual pane mode;
   - raw panes support swap reorder, no rename/delete/sort; alphabetical sort disables swap for all row types;
   - workspace/sidebar/preset creation, rename, delete, open, move-tab mode, loading states, picker symbols, keybind customization, `SidePickerModal`, icons, path separators, heading padding, and existing CSS classes.
5. Keep `SidePickerModal` separate unless it can be simplified in place; do not force it into the unified mode table.
6. Add/update unit tests for extracted pure logic (mode metadata and any new pure helpers). Existing picker unit/E2E coverage must stay green.

## Line target

- `src/picker/` total: **≤ 1,320 lines** (from ~1,474); stretch ≤ 1,250.
- `src/picker/unified-picker.ts`: **≤ 780 lines**.
- Net line count of all files you own must decrease. If behavior parity requires more lines than the target, stop and report why; do not compress unreadably.

## Quality directives

- No new dependencies. No `any` proliferation; reuse existing exported types.
- No duplicate mode/action/heading rules in two places.
- Keep accessible labels, keyboard handling, DOM classes, and event cleanup unchanged.
- Do not change docs or tests outside `tests/unit/picker*.test.ts`; report doc mismatches instead.
- Do not introduce files whose only job is a one-line wrapper.

## Commands

Run in your worktree:

```sh
bun run verify:fast
bun run test:e2e
git diff --stat main...HEAD
wc -l src/picker/*.ts
```

## Good work conditions

You know you did good work when:

- `bun run verify:fast` passes in the worktree (typecheck, build, all unit tests).
- `bun run test:e2e` passes with all picker/action/hint/icon/settings flows green.
- `src/picker/` total is ≤ 1,320 lines and `unified-picker.ts` is ≤ 780 lines.
- Only files under `src/picker/**` and `tests/unit/picker*.test.ts` changed.
- Mode behavior is defined once, suggestion ordering/grouping is defined once, and no existing behavior or CSS class contract regressed.
- One focused commit exists on `omos/picker-cleanup`; final report includes diff stat, LOC numbers, commands/results, risks.
