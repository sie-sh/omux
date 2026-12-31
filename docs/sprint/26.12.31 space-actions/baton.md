# Baton — space actions implementation

## Reading order

1. `docs/sprint/26.12.31 space-actions/baton.md` (this file)
2. `docs/sprint/26.12.31 space-actions/README.md` (plan/spec)
3. `docs/product/interface.md`, `docs/product/workspaces.md`
4. `src/app/workspace-controller.ts`, `src/domain/workspace.ts`, `src/picker/unified-picker.ts`, `src/ui/navigation-hud.ts`

## Identity and environment

- Repo/worktree: `/home/sisi/src/omux` (main, base `98af8b4`)
- Uncommitted: sprint plan README edits only (this original plan revision)
- Authoritative state: live source + tests; Obsidian packaged install `/opt/Obsidian/obsidian` (local E2E harness still hardcodes `/usr/lib/obsidian/app.asar`; don't touch user vaults)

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

Done in working tree; verify passed and build deployed to sisi2. Remaining before commit: user review; live Obsidian E2E not run (harness path side task).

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
- Live Obsidian E2E blocked by harness path until side task; report what wasn't run.

## Progress log

- 2026-12-31 start — plan clarified (normal hyphen, HUD API, previews, background move/close-empty fallback, focused leaf / successor invariants). Implementation starting.
- 2026-12-31 implemented all phases in working tree; `bun run verify:fast` green (build + check:tests + check:config + 71 unit tests). Built plugin copied to sisi2; live E2E not run (harness path side task).
- Unverified: live Obsidian palette dynamic rename/hotkey retention and picker Ctrl+Enter/preview behavior were unit-covered only.
