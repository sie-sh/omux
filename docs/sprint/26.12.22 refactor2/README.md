---
updated: 2026-12-30
---

# Refactor 2 sprint

> **Status: completed historical sprint plan.** The source now lives under `src/app`, `src/domain`, `src/runtime`, `src/host`, `src/state`, `src/storage`, `src/picker`, `src/settings`, and `src/ui`; current architecture is in [Architecture overview](../../architecture/overview.md) and current test commands/layout in [Development and testing](../../architecture/development.md). Paths in the lane map and shared-ownership section below describe the sprint-time worktrees, not current imports.

## Thesis

Omux keeps one simple shared domain model—the normalized split / tabs / leaf tree—and one persisted data model, while collapsing switching into a single serialized, verified transition architecture. A switch operates over three explicitly owned states: persisted layout data in the Store, live Obsidian leaves and bindings in the host, and the session-only pane cache. The pipeline captures once, applies through a narrow host/strategy boundary, verifies the live result independently, and only then commits state and persistence; any failure restores the pre-apply snapshot through the baseline safe path.

Workspaces and sidebar presets share that pipeline, operation lane, cache, and persistence boundary while keeping their domain-specific policies for view state, leaf matching, dimensions/open state, and failure handling. Controllers expose commands and UI behavior without mutating the store or touching private Obsidian APIs; storage services own data validation, migration, backups, and native-mirror writes. This deletes duplicated manager/transaction/host logic and whole classes of race, silent partial-apply, rollback, and reset bugs, makes alternative switch strategies and a hand-test dropdown safe behind the same verifier, and reduces source size by removing duplication rather than compressing behavior.

This sprint removes whole classes of state, persistence, apply, and UI-lifecycle bugs and reduces source size. Implementations run in isolated Git worktrees; the orchestrator owns integration and the shared spine.

## Goals and budgets

- Fix every audit failure class through structure, not local patches: serialized operations, verified transitions, structured apply failures, validated persistence, recoverable mirror writes, and owned focus/lifecycle services.
- Net `src` budget: current baseline **9,661 lines**; hard ceiling after integration **8,100 lines**; stretch **7,600–7,800**.
- No phase may silently increase total `src` lines without an explicit orchestrator decision.
- Tests may grow. Never delete or weaken a test to hit a line target.

## Authority order

1. The lane's own spec in this directory.
2. Current tests and runtime behavior not intentionally changed by the spec.
3. Current source code.
4. Local docs as fallback reference: `docs/architecture/development.md`, `docs/architecture/overview.md`, `docs/architecture/interop.md`, `docs/architecture/reconciler.md`, `docs/product/*.md`, `docs/sprint/26.12.22 refactor2/rewrite/spec.md`, `docs/research/obsidian-api-support.md`, `docs/sprint/26.12.22 refactor2/architecture.md`.

Some docs are stale or contradictory (for example `docs/sprint/26.12.22 refactor2/rewrite/spec.md` conflicts on sidebar leaf preservation and docs reference removed module folders). Report discrepancies; do not rewrite docs in a code lane.

## Lane map (initial wave)

| Lane | Branch | Worktree | Spec |
| --- | --- | --- | --- |
| Picker cleanup | `omos/picker-cleanup` | `.agent/worktrees/picker-cleanup` | `lane-01-picker-cleanup.md` |
| Storage boundary | `omos/storage-boundary` | `.agent/worktrees/storage-boundary` | `lane-02-storage-boundary.md` |
| Isolated fixes | `omos/isolated-fixes` | `.agent/worktrees/isolated-fixes` | `lane-03-isolated-fixes.md` |
| Fault regressions | `omos/fault-regressions` | `.agent/worktrees/fault-regressions` | `lane-04-fault-regressions.md` |

Wave 2 (workspace/sidebar domain/host/controller slices) gets specs after the orchestrator lands the shared `src/state/**` contracts.

## Post-merge lane quality retrospective

The first-wave agents produced useful behavior and test coverage, but the output was not uniformly minimal, integrated, or legible enough to merge without substantial owner review.

| Lane | Strong | Fell short |
| --- | --- | --- |
| Storage boundary | Clean ownership split, thorough tests, failure/backup cases covered | Not wired into `main.ts`; style doc arrived after; had to replace a duplicate queue helper and adapt imports |
| Fault regressions | Good acceptance suite; all ten scenarios became real assertions and passed after fixes | 1,511-line E2E file; stale `src/types` import; duplicate-agent leftovers; style only partly applied |
| Benchmark round 2 | Broad metrics, fixtures, sidebar/cleanup checks; baseline smoke passed | Very heavy: 4,261-line `renderer.js`, 1,208-line `run.mjs`; stress/cold/throttle results remain agent-reported; only baseline was independently verified |
| Picker cleanup | Closest to brief: met line targets, tests passed, clean merge | Review was mostly diff-level; style compliance was not uniformly audited |

Pattern: agents were good at finding and enforcing behavior and writing tests, but less disciplined at minimal code, self-contained integration, and legibility. Part of that was dispatch: the style doc arrived late, and lane acceptance had no strict size/self-review gate. Treat subagent output as a solid draft requiring owner review, not as merge-ready.

Improvements for the next wave:

- **Make each lane self-contained at its boundary.** Land shared contracts before dispatch and give the lane either allowed wiring files or a required integration test/harness that exercises its public boundary. A new module with no caller and no runtime path is not complete.
- **Gate size explicitly.** Record before/after `src` lines and per-file size in the lane spec and completion report. Set a hard ceiling for the owned files and require a deletion/reuse note. Tests may grow, but large suites must reuse fixture helpers and be split by scenario/domain instead of copied into one 1,500-line file.
- **Require a legibility self-review.** Every dispatched lane must read and apply `docs/architecture/code-style.md`, run a self-review against it before completion, and report any remaining missing contract/phase comments. The owner re-checks the main switch/apply files before merge.
- **Keep worktrees on current contracts.** Dispatch from the current main commit, place `src/base/**` and shared state primitives in that commit, and require the lane to run `bun run verify:fast` after syncing its base. Adapt imports to the current layout instead of referencing removed modules such as `src/types.ts`.
- **Verify agent-reported results independently.** The benchmark lane must include reproducible commands and artifact paths for stress, cold, and throttled runs; the orchestrator runs at least one representative run of each advertised mode before accepting the results. Do not merge on an agent summary alone.
- **Keep review depth proportional to risk.** Read changed runtime paths line by line (not only diff stats/style markers), run targeted failure cases, and record accepted limitations. Picker-style consolidation needs the same failure/behavior review as host/storage lanes.

At the end of first-wave integration, `src` stood at **9,983 lines** against the **8,100-line** ceiling; Wave 2 focused on reducing duplication rather than adding code. The current tree is larger than the original target after the runtime/planner model and host motion work; do not treat the old ceiling as a current check.

## Worktree protocol

- Worktree agents work **only** in the worktree path named in their spec and only in the base commit recorded by the orchestrator. Do not edit the main checkout.
- Never merge, rebase, push, prune worktrees, create other worktrees, or delete branches.
- Do not touch live Obsidian or existing personal vaults/profiles. Use isolated temporary vaults/profile/runtime directories and clean up child processes and temp directories.
- Setup in a fresh worktree if needed: `bun install --frozen-lockfile` (or a node_modules symlink), `bun run build`.
- Commit one focused commit on the lane branch with only owned files. The worktree must have no unrelated untracked files after finishing.
- The orchestrator reviews the diff, runs gates, and merges conditionally. Rejected lanes stay unmerged and get concrete fix requests.

## Conditional merge review

- Inspect the lane commit(s), `git diff --stat main...<branch>`, and full diff; verify only owned files changed and no forbidden files, new deps, secrets, live-vault access, dead code, or unexplained LOC growth slipped in.
- Run the lane's required commands in the worktree plus `bun run verify:fast` and targeted E2E where applicable; reject/return for fixes on any failure or incomplete behavior.
- Check the lane's Good work conditions and report evidence; merge only after all pass. Rejected lanes stay in their worktree until fixed or explicitly discarded.
- Worktree/branch removal, pruning, and commits on main remain orchestrator actions requiring explicit user approval when destructive.

## Shared ownership (orchestrator only)

Unless a lane spec explicitly grants a file, lanes must not edit:

- `src/app/document-store.ts`, `src/app/operation-coordinator.ts`, `src/app/workspace-controller.ts`, `src/app/sidebar-controller.ts`, `src/main.ts`;
- `src/domain/**`, `src/runtime/**`, `src/state/**`, `src/base/**`;
- `src/host/obsidian-host.ts`, `src/host/interop.ts`, `src/host/switch-motion.ts`, `src/host/transitions.ts`, `src/host/pane-state.ts`, `src/host/reconcile/**`;
- `src/core/migration.ts`, `tests/support/fixtures.mjs`, and benchmark/research files under `tests/bench/workspace-switch/`.

## Common quality directives

- Follow `docs/architecture/code-style.md`: contract comments on non-trivial/long functions, numbered phase comments, explicit commit/rollback points in async apply/manager methods, and named helpers when phases exceed ~6.
- Prefer deletion and reuse over new layers. No helper files that exist only to shorten a function.
- No new runtime dependencies. Standard library/platform behavior first.
- No swallowed errors. A failure that changes visible or persisted state must produce a structured result or throw and be reported by the caller.
- Keep undocumented Obsidian access isolated to host modules, capability-checked where applicable.
- Preserve public behavior unless the lane spec explicitly fixes it.
- Tests must exercise failure behavior, not just happy paths. Tests must be deterministic and clean up.
- No comments narrating the session; comment only non-obvious why/invariants.
- Run commands with bounded output; read full failure detail from files if needed.
- Before completion, run a self-review against `docs/architecture/code-style.md`, record owned-file LOC before/after, run `bun run verify:fast` in the worktree, and report any integration path not wired or independently verified.

## Required completion report from every lane agent

Report in the final message:

1. Branch/worktree path and commit hash.
2. Files changed (`git diff --stat main...HEAD`) and net LOC delta for owned paths.
3. Exact commands run and pass/fail results (with test counts).
4. Behavior changes and deliberate deviations from the spec.
5. Anything not done, blocked, or risky for integration.

A lane is complete only when its spec's **Good work conditions** all pass.
