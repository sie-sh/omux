---
updated: 2026-12-30
---

# Test suite rewrite baton

## Reading order

1. This file — current state and next action.
2. [Plan/spec](README.md) — scope, target suite, rewrite sequence, acceptance.
3. [Contract map](contract-map.md) — all current cases mapped to target contracts/dispositions.
4. [Testing guide](../../architecture/testing.md) — how to write/review tests in Omux.
5. [Testing philosophy](../../research/testing-philosophy.md) — portable thesis.
6. [Development and testing](../../architecture/development.md) — commands and current layout.

## Identity and environment

- Repo: `/home/sisi/src/obsidian/omux` (main checkout; no separate worktree required yet).
- Branch: `main`; HEAD at baton write: `84966de` (`test: verify oracle consistency after quiet startup reload`).
- Production `src/` is unchanged since `fb06731`; the test rewrite landed in `21e2def`..`84966de` (docs-only final baton commit follows).
- No live services or servers. Live E2E uses isolated temp vault/profile/runtime dirs and must
  never touch the running Obsidian, `~/o/sisi2`, or `~/o/obsidian-vault`.
- No env files or credentials needed. `scripts/deploy.sh` is local-only; never use deploy/test
  scripts against live vaults for this rewrite.
- References: ignored `ref/` contains cloned comparable plugins; ignored `old/` is historical
  reference only. `src/` and `tests/` are the active codebase.

## Current state

Done:
- Research/planning: [sprint plan](README.md), [testing guide](../../architecture/testing.md),
  [testing philosophy](../../research/testing-philosophy.md), comparable-plugin testing survey
  (`docs/research/similar-plugins/`), and clone/analysis of ten reference repos under ignored `ref/`.
- Baseline counts recorded in the plan: 93 unit cases; 37 core+startup E2E, 11 fault E2E, 3
  stress E2E; bench harnesses are non-gating; legacy `tests/smoke` was removed during cutover.
- Phase 1 mapping: [contract map](contract-map.md) maps all 144 active cases (93 unit + 51 live)
  to target contracts/layers and dispositions (`keep`/`consolidate`/`delete`/`visual`).
- Phase 1 foundation landed in `21e2def`: `tests/support/live-oracle.mjs` (shared consistency
  oracle + `assertLiveConsistency`), `generateCanonicalFixture()` in `tests/support/fixtures.mjs`,
  and `tests/support/fakes.ts` (`FakeStorageAdapter`/`FakeHost` with failure injection). Core
  boot/workspace/sidebar flow calls the oracle after mutations; oracle unit negative controls in
  `tests/unit/live-oracle.test.mjs`.
- Phase 2 pure layer landed: 12 contract files / 57 unit tests (down from 93 across 17 files),
  including deterministic seeded property/invariant coverage in `tests/unit/property-invariants.test.mjs`.
  Model/planner/picker/settings/diagnostics/state assertions preserved with `runCases` grouped subcases.
- Phase 3–5 landed: core live suite is 7 oracle-backed scenarios; startup is 1 combined recovery
  lifecycle; faults are 5 live failure/focus/concurrency/reset scenarios with oracle-checked resets;
  stress remains 3 non-blocking scenarios; smoke scripts deleted; canonical fixture used by default
  live runners; regression/proof matrix added; docs/gates cut over.
- Final active blocking suite: 57 unit + 13 live = 70 tests. `test:e2e:stress` non-blocking.

Not started/blocked:
- None. Known deviations recorded in the plan outcome and below.

Verification status:
- Final verification after `84966de`: `bun run verify:fast` passed 57 unit tests / 42,904 expect
  calls across 12 files; `bun run test:e2e` passed 8 core/startup + 5 fault tests on canonical
  fixture; `OMUX_SKIP_BUILD=1 bun tests/e2e/run-stress.mjs` passed 3 non-blocking stress scenarios;
  all 46 docs have `updated: 2026-12-30` frontmatter; link/diff checks clean.
- Production `src/` unchanged by this test rewrite; no deploy needed.

Temporary scaffolding: none. Current `tests/` stays authoritative until replacements are proven.

## Next action

Rewrite complete. Future work: add or update a named test from
[Testing guide](../../architecture/testing.md), record regression proof in
[regression matrix](regression-matrix.md), then run `bun run verify:fast` and (before deploy)
`bun run test:e2e`; stress remains optional `bun run test:e2e:stress`. Keep the oracle/intention
docs current if new live behaviors are added.

## Checklist

- [x] Research, comparable-plugin survey, testing guide, plan, and decisions.
- [x] **Phase 1 — map and foundation:** contract map for all active tests.
- [x] **Phase 1 — oracle/fakes:** shared live consistency oracle/canonical fixture.
- [x] **Phase 1 — seams:** fake `Host`/`Storage` boundaries with explicit failure injection.
- [x] **Phase 2 — pure layer:** consolidate migration/planner/storage/coordinator/picker tests.
- [x] **Phase 2 — property/invariants:** seeded deterministic loops for pure trees/planners/migration.
- [x] **Phase 3 — live layer:** rewrite core/startup scenarios around the shared oracle.
- [x] **Phase 3 — UI/visual split:** keep animation/geometry/polish out of blocking E2E.
- [x] **Phase 3 — failure reporting:** independent fault scenarios report all failures; ordered
      core/startup flow is fail-fast with diagnostics preserved.
- [x] **Phase 4 — faults/stress:** pure fault contracts in unit; 5 live failure/focus/concurrency/
      reset paths; stress non-blocking; `tests/smoke` removed.
- [x] **Phase 5 — proof:** historical bug regression matrix and negative controls/sabotage.
- [x] **Phase 5 — cutover:** commands/docs updated; obsolete tests removed.

## Guardrails and invariants

- Behavior first: expected outcomes come from the domain/product, not echoed implementation values.
- Use the lowest layer that observes the failure; fake only `Host`/`Storage`/adapter seams. No
  large Obsidian mock or direct private-API calls in unit tests.
- Every live scenario calls the shared consistency oracle after mutations: model/tree, DOM
  headers/leaves/order/classes, focus, open/width, scroll/history, `data.json`, native mirror,
  error bundle, leaks.
- Keep the old suite green while writing replacements. Never weaken/delete a failing test or hide
  failure to get green; prove new tests fail for the intended reason (red-first/sabotage/negative
  control) and record expected vs actual evidence.
- Determinism: fixed seed or reported seed, full fixture reset, `waitFor` state predicates instead
  of fixed sleeps, cleanup in `finally`; flake entries require evidence and cannot end at “flaky”.
- `test:e2e` self-builds `main.js`; never run against stale output. Validate both model and visible
  DOM/state.
- Final deviations to keep in mind: core/startup scenarios are an ordered stateful flow (fail-fast);
  fault scenarios reset independently and report all five results. `storage.test.ts` retains 32
  focused failure-class cases. Visual animation/geometry checks live outside the blocking suite
  (bench/manual).
- Do not add `fast-check` or another dependency in the initial rewrite; no global coverage ratchet;
  no new WDIO/Docker/Nix/CI infrastructure unless the plan is revised.
- Deferred/do-not-build: animation/geometry assertions in blocking tests; benchmark harnesses in
  the gate; mock emulators of Obsidian internals; legacy `old/` imports; manual-only consistency
  checks.

## Decisions and open items

Settled in the plan:
- Target roughly 60–70 active cases; ~40–60 unit contracts and ~10–15 live scenarios.
- `verify:fast` blocks every change; live Obsidian consistency gate runs explicitly before
  deploy/release.
- Seeded loops, no `fast-check` initially.
- `tests/smoke` replaced/removed; `tests/bench` remains non-gating for now.
- Mobile runtime coverage is optional smoke; unit tests own platform gating.
- Failure injection belongs at seams; only 1–3 live rollback scenarios, pure failure contracts in
  unit.
- Shared oracle and fakes come first; cutover only after regression/negative-control proof.

Genuine open items: none blocking the rewrite. Record any deviation from these defaults in the
plan and this baton.

## Commands and verification

```sh
bun run check          # source typecheck
bun run check:tests    # unit + diagnostics typecheck
bun run check:config   # build config check
bun run test           # pure unit tests
bun run verify:fast    # build + all static checks + unit tests
bun run test:e2e       # build then core + startup live Obsidian suite
bun tests/e2e/run-faults.mjs   # fault E2E
bun run test:e2e:stress        # stress E2E (non-blocking)
bun run bench          # manual benchmark harness
```

Evidence required per slice: run the narrowest relevant tests plus `verify:fast`; for docs changes
validate links, frontmatter (`updated: 2026-12-30`), table widths, and `git diff --check`. Run live
E2E only against the isolated harness and clean up temp dirs/processes. Visual/manual QA stays
separate from blocking tests; research/QA agents must not edit production code.

## Progress log

2026-12-30 `f44b7c0` — Added test-suite rewrite sprint plan.
Checks: links/frontmatter/table validation; docs-only. Unverified: implementation not started.

2026-12-30 `cc2738e` — Documented testing approaches for ten comparable plugins from ignored
clones. Checks: links/frontmatter checked; docs-only.

2026-12-30 `b2b458d` — Synthesized comparable-plugin testing lessons into sprint plan.
Checks: links/table/format checks; docs-only.

2026-12-30 `5977001` — Added project testing guide and portable testing philosophy; linked from
AGENTS and research index. Checks: links/frontmatter/table checks; docs-only.

2026-12-30 `8381a4d` — Locked rewrite decisions and linked this baton from the plan.
Checks: docs link/format checks; no code/test changes.

2026-12-30 `e9e6384` — Added `contract-map.md` mapping 144/144 active cases (93 unit + 51 live)
to target contracts/dispositions and documented duplicate/visual/delete targets.
Checks: every active test name verified present; links/frontmatter/diff checks; `bun run verify:fast`
93 pass, 551 expect calls. Unverified: live E2E not re-run (docs-only slice).

2026-12-30 `21e2def` — Landed shared live oracle (`tests/support/live-oracle.mjs`), canonical
fixture helper, `FakeStorageAdapter`/`FakeHost` seams, core oracle wiring, and oracle negative
controls; migrated storage/sidebar-controller unit tests to shared seams.
Checks: `bun run verify:fast` 95 pass / 560 expect calls; `OMUX_SKIP_BUILD=1 bun tests/e2e/run.mjs`
37 pass; live negative control produced expected `workspace.live... expected viewType markdown got
deliberate-mismatch`; links/diff checks clean. Unverified: fault E2E not re-run (test-support changes
only); production `src/` untouched.

2026-12-30 `d1a8ec6` — Added deterministic seeded property/invariant tests for trees, planners,
migration, and settings; verified planner sabotage caused expected failure before restore.
Checks: `bun test tests/unit/property-invariants.test.mjs` 3 pass / 42,344 expect calls;
`bun run verify:fast` 98 pass / 42,904 expect calls.

2026-12-30 `f6db0cb` — Consolidated pure contracts into 12 unit files / 57 tests (core/domain/picker/
settings/diagnostics/state), preserving all assertions through `tests/support/cases.ts`.
Checks: `bun run verify:fast` 57 pass / 42,904 expect calls / 12 files. E2E unchanged since
`21e2def`; not re-run this slice (unit-only).

2026-12-30 `060089f` — Rewrote core live suite to 7 oracle-backed scenarios, combined startup
recovery into one lifecycle, kept 5 live fault/reset scenarios (removed pure duplicates + dead
code), used canonical fixture, removed `tests/smoke`, wired `test:e2e` to run core+startup+faults,
and added regression matrix/docs updates.
Checks: `verify:fast` 57 pass / 42,904 expects; `test:e2e` 8 core/startup + 5 fault pass;
`OMUX_SKIP_BUILD=1 bun tests/e2e/run-stress.mjs` 3 pass; docs frontmatter 46/46; diff checks clean.

2026-12-30 `84966de` — Added live oracle check after quiet startup reload.
Checks: `OMUX_SKIP_BUILD=1 bun run test:e2e` passed 8 + 5 tests on canonical fixture; final
`verify:fast` pass. No production source changes.
