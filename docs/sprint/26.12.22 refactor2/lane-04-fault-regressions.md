---
updated: 2026-12-30
---

# Lane 04 — Fault regression tests (test-only acceptance lane)

> **Historical lane spec.** The suite landed as `tests/unit/fault-regressions.test.ts`, `tests/e2e/run-faults.mjs`, and `tests/e2e/suites/faults.mjs`; the source paths named below were replaced by `src/app/*-controller.ts`, `src/domain/**`, `src/runtime/**`, and the current host files.

- Branch: `omos/fault-regressions`
- Worktree: `.agent/worktrees/fault-regressions`
- Base: main commit recorded in the dispatch message (includes this spec and AGENTS.md)
- Owned files: **new** test/runner files only, e.g. `tests/unit/fault-regressions.test.ts`, `tests/e2e/suites/faults.mjs`, `tests/e2e/run-faults.mjs`
- Forbidden: all production files, existing tests/harness files, docs, benchmark/fixture files. Do not edit `tests/e2e/harness.mjs`, `tests/e2e/run.mjs`, `tests/e2e/suites/core.mjs`, `tests/unit/migration.test.ts`, or `tests/support/fixtures.mjs`.

## Read first

1. `docs/architecture/development.md`, `docs/architecture/overview.md`, `docs/architecture/interop.md`, `docs/sprint/26.12.22 refactor2/rewrite/spec.md` (fallback; note stale/conflicting lines).
2. Existing tests: `tests/e2e/harness.mjs`, `tests/e2e/run.mjs`, `tests/e2e/suites/core.mjs`, `tests/e2e/suites/startup.mjs`, `tests/unit/*.test.ts`.
3. Current source for target APIs: `src/main.ts`, `src/app/workspace-controller.ts`, `src/app/sidebar-controller.ts`, `src/domain/*`, `src/runtime/*`, `src/host/obsidian-host.ts`, `src/host/interop.ts`, `src/core/migration.ts`, `src/core/utils.ts`. (At lane dispatch these were `src/features/workspace-manager.ts` and `src/features/sidebar-manager.ts`.)

## Purpose

Write deterministic acceptance/regression tests for the audit's failure classes. These tests define desired behavior against the current public manager/host APIs and will be used to verify the refactor. Most are expected to **fail on the base commit** for the intended bug, not compile errors or harness crashes. Do not weaken assertions to make broken behavior pass and do not edit production code.

## Required scenarios

Implement each scenario as a focused test; keep tests isolated, deterministic, and cleaned up. Use new files only. For E2E, copy the pattern of reading the existing harness via a new standalone runner; do not modify existing suites or fixture defaults. You may construct/modify the isolated temp vault's `data.json`/workspace files directly through `ctx` between plugin reloads.

1. **Workspace view mount failure does not overwrite saved target.**
   - Inject a failure for one target view mount (e.g. wrap `p.host`/leaf `setViewState` in renderer to throw once for a target view type, or build a known view condition); assert `workspaces.load(target)` rejects/fails with a Notice/error, active workspace/layout store and saved target item remain unchanged, and no empty/wrong leaf is persisted as target.
   - Expected base failure: apply swallows failure and saves empty/wrong target.

2. **Sidebar one pane failure skips/report, not whole preset.**
   - Create/select a target preset with one broken/registered-but-failing view plus valid panes; assert valid panes apply, active preset behavior follows the chosen policy (skip leaf and report failed type), and the previous preset is not wholesale restored when structure remains feasible.
   - Use a controlled host/leaf wrapper so test is deterministic. Base fails by rejecting/restoring whole preset.

3. **Focus guard installed after sidebar switch.**
   - After a successful sidebar switch while main note focused, trigger an asynchronous sidebar `workspace.setActiveLeaf(sidebarLeaf)` (setTimeout after apply); assert focus remains/returns to main leaf during the guard window; trigger pointerdown or explicit focus and assert guard cancels. Assert no wrapper/timer remains after timeout/unload.
   - Base has no installed guard, so focus moves to sidebar.

4. **Workspace rename during in-flight load cannot corrupt state.**
   - Delay `p.host.applyWorkspace` with a controllable gate; start `workspaces.load(target)`, call `workspaces.rename(newName, target/current as appropriate)` while loading, release gate; assert saved names/active item are consistent (no resurrected old key/stale active) and subsequent switch works.
   - Base may create duplicate/stale keys; if API serialization is implemented by refactor, test should still pass (rename waits/rejects cleanly).

5. **Reset ignores native workspaces mirror and clears state.**
   - Seed multiple workspaces, ensure native `.obsidian/workspaces.json` exists (mirror written), invoke reset path (accessible private/public method or settings action as tests currently do); assert resulting workspace collection matches current live layout/one fresh state rather than resurrecting all old workspaces; assert stale pane state isn't reused.
   - Base resets from mirror and fails.

6. **Corrupt backup failure aborts overwrite.**
   - Write corrupt/current-invalid `data.json` and make backup write fail (wrap adapter read/write/exists in renderer); trigger plugin reload/initialize/reset; assert original `data.json` bytes remain and an error Notice/report exists; assert no “backed it up” success claim without backup.
   - Base silently treat backup failure as success and overwrites.

7. **Native mirror write recovers after one failure.**
   - Wrap `vault.writeConfigJson`/adapter write to reject once when workspace action writes `.obsidian/workspaces.json`; perform a workspace switch/rename; restore write; perform another workspace action; assert mirror file updates to latest state.
   - Base write chain stays rejected and never recovers.

8. **Current-version malformed data is rejected/repair or corrupt-handled.**
   - Write `data.json` with `version: 4` but invalid active workspace name and/or malformed sidebar preset surface; reload; assert no half-initialized state: either repaired active name or corrupt backup+regeneration with error Notice; original bad file backed up if corrupt.
   - Base trusts version 4 raw.

9. **Cross-workspace tab move transfers cache and respects close-empty.**
   - Create source workspace with one tab and target with tabs; simulate picker cross-workspace move (`moveTabAcrossWorkspaces`) with cached scroll/cursor state; assert moved leaf cache/scroll state is available in target and source workspace closes when setting enabled (or remains empty when disabled); failure injection restores cache snapshot.
   - Base loses cache and leaves empty source.

10. **`__proto__` workspace/preset names are handled safely.**
   - Unit-test pure map helpers (`swapRecordKeys` etc.) and/or manager create/rename with name `"__proto__"`; assert it is either rejected cleanly or stored as own key visible in `Object.keys`, JSON persistence, and switching; no prototype mutation.
   - Base corrupts map behavior.

## Test design rules

- Unit tests must run with `bun test` and no DOM/Obsidian imports beyond pure repo modules. E2E uses isolated `createE2EHarness` and cleans processes/temp dirs on success and failure.
- Use fresh fixture data/cleanup inside each test; do not rely on test execution order. Restore any monkey patches in `finally`.
- Assert observable outcomes (returns, Notices/error bundle, `data.json`, workspace/layout state, DOM/focus/scroll), not implementation details. Avoid brittle exact timestamps.
- If a scenario cannot be made deterministic with current public hooks, implement the closest stable test and report the limitation; do not skip silently.
- Tests must remain valid after the planned refactor (call public manager APIs or stable private test hooks as existing E2E does); document any hook that the refactor must preserve.

## Expected result status

This lane is an acceptance lane: **it is acceptable and expected that new tests fail on the base commit for the intended bug assertions.** You know tests are correctly written when:

- New tests compile/load and run; failures are assertion failures tied to the listed bug, not harness setup errors.
- `bun test tests/unit/fault-regressions.test.ts` (if unit cases) and `bun tests/e2e/run-faults.mjs` produce a concise pass/fail summary.
- Existing tests still pass unchanged when new suite is not included: `bun run verify:fast` limitation must be reported because new failing unit tests will make it fail; report both baseline existing tests result and new expected failures.
- All monkey patches/listeners/processes/temp dirs are cleaned up; rerun is deterministic.
- No production/existing-test files changed; one commit on `omos/fault-regressions`.

## Good work conditions

You know you did good work when:

- All ten scenarios have a clear test or a documented deterministic limitation with closest test; no production edits.
- The report lists each scenario, expected base failure detail (short), test file/line, and cleanup proof.
- New tests are self-contained under the owned files and can be wired into main harness/runner later without rewriting assertions.
- The tests encode the desired behavior from the audit/spec, not the current buggy behavior.
