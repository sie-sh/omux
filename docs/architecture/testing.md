---
updated: 2026-12-30
---

# Testing guide

Authoritative guide for writing and reviewing tests in Omux. The portable, project-independent
version is [Testing philosophy](../research/testing-philosophy.md); commands and test layout are in
[Development and testing](development.md); the current rewrite plan is
`docs/sprint/26.12.30 test-suite/README.md`.

## Core thesis

Tests are **executable evidence for risk-reducing invariants**. Keep the smallest suite that makes
important failures visible through observable outcomes. Prefer a few strong, behavior-focused
assertions over many shallow tests. Use the lowest layer that can observe the failure, and use
real Obsidian only for behavior that cannot be proven without it: DOM/private APIs, events, focus,
scroll/history, and native persistence.

A test earns its place by protecting a meaningful contract, naming an independent expected outcome,
being able to fail for the right reason, and being cheap enough to run often. Coverage percentages,
test counts, and mirrored implementation details are not goals.

## Choose the layer

| Behavior to prove | Put it in | Notes |
| --- | --- | --- |
| Types and build config | `tsc` checks / `verify:fast` | Cheapest signal; never skip test/config typechecks |
| Pure logic: trees, planners, migration, storage, coordinator, picker | `tests/unit/` | Small `Host`/`Storage` fakes with explicit failure injection |
| Live Obsidian layout/DOM/focus/scroll/history/persistence | `tests/e2e/` | Isolated headless harness, real Obsidian, shared consistency oracle |
| Animation, geometry, icons, exact visual polish | Separate visual check / rare regression | Not in the blocking state suite unless guarding a specific bug |
| Performance/strategy comparisons | `tests/bench/` | Research tooling, not pass/fail tests or gates |

Do not unit-test private Obsidian internals or reimplement Obsidian's workspace in a large mock.
Keep fake objects identity-preserving and small; give them explicit failure knobs (for example
`failInsert`, failed save, unavailable view) instead of monkeypatching production internals.

## Writing a test

1. **Name one contract or failure mode.** Prefer the real user-visible consequence: “failed sidebar
   switch keeps active preset and live layout”, not “apply helper returns false”. Add the lowest
   layer that observes it.
2. **Arrange an isolated, deterministic state.** Use the shared fixture generator or a small local
   fixture. Reset state completely; use a fixed seed or report the generated seed. Never depend on
   live vaults or previous tests.
3. **Act and assert observable outcomes.** Assert model, visible DOM, focus, persistence, and error
   state as relevant—not just “did not throw” or an internal call count. Expected values must be
   independent of the code under test. Do not echo inputs or assert source text.
4. **Prove it can fail.** For a bug, write the failing regression first (red-first). Otherwise
   sabotage the subject, invert an assertion, or run a negative control and record concrete
   expected vs actual evidence. Apply the vacuity checklist: no tautologies, no unused mocks, no
   unawaited/conditional assertions, no assertion that never calls the subject. If a test cannot be
   made to fail, replace or delete it.
5. **Make it deterministic.** Wait for a state predicate, not a fixed sleep. Clean up temp dirs,
   observers, hooks, and processes in `finally`. A flaky test is a defect: classify test-side vs
   product-side with evidence in `tests/flaky-inventory.md`; never end an entry at “flaky”.
6. **Keep it maintainable.** Use strict helpers that throw with context. Add one small test per
   contract/failure class; table-drive repetitive cases. Keep comments to contracts and
   non-obvious setup. Never weaken assertions, delete failing tests, or silence failures to get
   green.

## Live E2E rules

- `test:e2e` must build fresh `main.js` first; never test a stale bundle.
- Use the isolated launcher (`tests/e2e/harness.mjs`) with temporary vault/profile/runtime/home.
  Never touch the user's running Obsidian or vault.
- After every mutating action, call `assertLiveConsistency(ctx, options, label)` from
  `tests/support/live-oracle.mjs`. It captures and asserts: canonical document/store state, active
  IDs, live main/sidebar tree and order, visible headers/leaves and active classes, focus, open/width
  state, scroll/history samples, persisted `data.json`, native mirror, and error-bundle entries.
  Pass `focus: "main"` where main-leaf focus is part of the contract; use `focus: "any"` only where
  headless startup/API calls leave focus on body. Deliberate mismatches must make the oracle throw
  (covered by `tests/unit/live-oracle.test.mjs`).
- Use `generateCanonicalFixture()` from `tests/support/fixtures.mjs` for deterministic live
  scenarios (seed 1: 8 spaces, 6 tabs per space, 3 presets, 12 notes) unless the scenario explicitly
  needs the stress fixture. Report the seed in artifacts and reset the fixture between scenarios.
  Current blocking suites: `core.mjs` (7 scenarios), `startup.mjs` (1 lifecycle scenario),
  `faults.mjs` (5 failure/concurrency/reset scenarios); `test:e2e` runs all 13 after one build.
  Stress (`test:e2e:stress`) is non-blocking; visual animation/geometry polish stays in
  benchmark/manual QA rather than the blocking state suite.
- Pure tests use the shared seams in `tests/support/fakes.ts`: `FakeStorageAdapter` (in-memory
  files, call logs, `failNext`/predicate injection) and `FakeHost` (workspace/sidebar model,
  call counts, `failNext(method)`). Add failure knobs at these seams instead of monkeypatching
  production methods or emulating Obsidian internals.
- `getLayout()` is model serialization only; always verify visible DOM, order, active classes,
  visibility, focus, and open state too. Open state is checked after reconciliation because empty
  sidedocks can collapse as a side effect of mutation.
- Run scenarios independently, reset the fixture between them, and report all failures rather than
  letting one early failure hide the rest. On failure, preserve bounded diagnostics (error stack,
  plugin error bundle, state/DOM summary, temp paths, launch-log tail) and clean up processes.
- Keep fault injection at the host/storage seam. Pure failure contracts belong in unit tests; keep
  only the live rollback/compensation paths in E2E.

## Anti-patterns to reject

- Tautological or shallow assertions; tests that only assert a call happened or no exception was
  thrown.
- Implementation-detail assertions, large private-API mocks, hand-copied defaults that drift.
- Fixed sleeps, shared mutable fixtures, test order dependence, or cleanup that can mask failure.
- Broad UI/animation/geometry assertions in the consistency gate without a known regression.
- Duplicating the same failure contract in both unit and E2E without a distinct live reason.
- Deleting or weakening a test to make a failing run green.

## Review checklist

- Does the test fail for the intended reason if the behavior is broken?
- Does it assert an independent, observable oracle at the lowest sufficient layer?
- Is setup isolated, deterministic, and cleaned up?
- Is it behavior-focused and resistant to refactoring rather than coupled to implementation quirks?
- Are failure/rollback paths covered where the change touches persistence, apply, or queueing?
- Does it duplicate an existing contract? If so, keep the stronger layer and remove the duplicate.

## Limits

Runtime interop checks guard optional/private Obsidian methods at the host boundary; they cannot
guarantee future Obsidian behavior. Live E2E is the source of truth for that behavior. `old/` is
historical reference only; current tests have no imports from it.
