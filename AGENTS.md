# Agent notes

- Primary live Obsidian driving/verification: Obsidian CLI (`bun run test:e2e`), headless and isolated.
- Never touch the user's running Obsidian or `~/o/sisi2`; E2E uses a temporary vault/profile/runtime dir and cleans up.
- Use the mock harness (`bun test`) for fast non-UI checks; Obsidian CLI `dev:cdp` is for keyboard events in E2E.
- Network/CDP flags are not needed to launch the app (`--ozone-platform=headless --disable-gpu`), and Electron env must include `ELECTRON_IS_DEV=0` and `ELECTRON_FORCE_IS_PACKAGED=true` so the Obsidian CLI wrapper shares the single-instance lock.
- Fast checks before E2E: `bun run verify:fast`.

## Refactor worktrees and specs

- Refactor work is specified under `sprint/refactor2/`. Read the assigned lane spec before editing. Do not edit files outside the lane's owned-file list.
- Delegated lanes use separate Git worktrees under `.agent/worktrees/<slug>` with branches `omos/<slug>`, forked from the base commit named in the spec. Lane agents never edit the main checkout, never merge/rebase/push, and never delete or prune worktrees.
- Lane agents commit only their owned files on their lane branch and report changed files, diff stat, LOC delta, commands/results, and remaining risks. The orchestrator reviews and conditionally merges; worktree cleanup requires explicit approval.
- Shared core files (`src/state/**`, shared types, `src/main.ts`, controllers, shared host adapters, and integration wiring) belong to the orchestrator unless a lane spec explicitly grants ownership.
- Local docs under `docs/` are the fallback reference. If docs conflict with current code or the lane spec, report the discrepancy; do not silently rewrite docs inside a code lane.
- Benchmark and research files under `tests/bench/workspace-switch/` and `tests/support/fixtures.mjs` are maintained separately while the refactor runs; do not include them in lane branches.
- Never touch a live Obsidian process or user vault (`~/o/sisi2`, `~/o/obsidian-vault`). All runtime checks use isolated temporary vault/profile/runtime directories and must clean up processes and temp files.
