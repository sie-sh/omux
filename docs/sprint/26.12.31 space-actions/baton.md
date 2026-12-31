# Baton — space actions implementation

## Reading order

1. `docs/sprint/26.12.31 space-actions/baton.md` (this file)
2. `docs/sprint/26.12.31 space-actions/README.md` (plan/spec)
3. `docs/product/interface.md`, `docs/product/workspaces.md`
4. `src/app/workspace-controller.ts`, `src/domain/workspace.ts`, `src/picker/unified-picker.ts`, `src/ui/navigation-hud.ts`

## Identity and environment

- Repo/worktree: `/home/sisi/src/omux` (main, feature commit `c85306f` on base `98af8b4`)
- Uncommitted follow-ups: E2E coverage, harness portability, manifest flag cleanup
- Authoritative state: live source + tests; E2E harness now prefers packaged `/opt/Obsidian/obsidian` (legacy Electron + `app.asar` fallback), handles vault trust, and pins `activeWindow` to the main window

## Current state

- [x] Space 1–9 commands/toggle/dynamic names
- [x] Static jump HUD API + plumbing
- [x] Move-tab focused-tab target + always open/focus on Enter
- [x] Background move (Ctrl/Cmd+Enter) + close-empty foreground fallback
- [x] Unit tests added and passing (`bun run check`, `check:tests`, `bun run test` 71 pass)
- [x] Product doc updates after implementation
- [x] Final `bun run verify:fast`
- [x] Deployed built plugin to sisi2 for manual verification

## Next action

Feature, unit coverage, and live Obsidian E2E coverage are implemented and green in the current worktree; ready for review/commit.

## Checklist

- [x] Phase 1: actions, toggle, picker `hiddenInPicker`, command names/refresh, `gotoSpace`
- [x] Phase 2: HUD static show API and jump planned/failure callbacks
- [x] Phase 3: move-tab focused tab, append + target activation/focus, picker previews/placeholder
- [x] Phase 4: background Ctrl/Cmd+Enter move, hint, close-empty fallback
- [x] Phase 5: cleanup obsolete paths, tests, docs, verify

## Guardrails and invariants

- Follow plan decisions in README; conform edge cases to existing invariants (focused main leaf with most-recent-main-leaf fallback, close-empty successor/fallback rule for background empty source, append to end of target's first tabs group, source focus via existing `resolveActiveLeafId`).
- No new schema/migration, sidebar/scratch changes, or default hotkeys; no goto picker entries.
- Goto names: `Go to Space N - <name>` when slot occupied, `Go to Space N` when empty; fixed IDs `omux:space:goto-1..9`; registration never dropped for empty slots.
- Preserve existing unrelated user edits; don't amend committed history unless asked.
- Move command name `Workspaces > Tab > Move Tab to Space…`; default enabled.

## Commands and verification

- `bun run check`
- `bun run test`
- `bun run verify:fast` after last edit
- Targeted unit tests for actions, picker modes/actions, domain planners, workspace controller/HUD.
- Live Obsidian E2E suite covers dynamic jump names/picker exclusion/HUD/no-ops and move-tab preview/background/foreground/close-empty fallback; `bun run test:e2e` passes 10 core+startup + 5 faults.

## Progress log

- 2026-12-31 start — plan clarified (normal hyphen, HUD API, previews, background move/close-empty fallback, focused leaf / successor invariants). Implementation starting.
- 2026-12-31 implemented all phases; `bun run verify:fast` green (build + check:tests + check:config + 71 unit tests). Committed as `c85306f`; release metadata committed in `34dfb8e`.
- Added E2E coverage for space jumps and move-tab flow; harness portable to installed Obsidian, vault trust handled, main-window eval aliasing fixed; full `bun run test:e2e` passes.
