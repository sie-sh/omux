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
- Branch: `main`; HEAD at baton write: `21e2def` (`test: add shared live oracle and host/storage fake seams`).
- Production `src/` is unchanged since `fb06731`; test support, test seams, and core E2E wiring changed in `21e2def`.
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
  (`docs/refs/similar-plugins/`), and clone/analysis of ten reference repos under ignored `ref/`.
- Baseline counts recorded in the plan: 93 unit cases; 37 core+startup E2E, 11 fault E2E, 3
  stress E2E; bench harnesses are non-gating; `tests/smoke` is legacy/manual.
- Phase 1 mapping: [contract map](contract-map.md) maps all 144 active cases (93 unit + 51 live)
  to target contracts/layers and dispositions (`keep`/`consolidate`/`delete`/`visual`).
- Phase 1 foundation landed in `21e2def`: `tests/support/live-oracle.mjs` (shared consistency
  oracle + `assertLiveConsistency`), `generateCanonicalFixture()` in `tests/support/fixtures.mjs`,
  and `tests/support/fakes.ts` (`FakeStorageAdapter`/`FakeHost` with failure injection). Core
  boot/workspace/sidebar flow calls the oracle after mutations; oracle unit negative controls in
  `tests/unit/live-oracle.test.mjs`.

Not started:
- Pure-layer rewrite, live-layer rewrite, fault/stress split, regression proof, cutover, and
  legacy test deletion.

Verification status:
- After `21e2def`: `bun run verify:fast` passed 95 unit tests / 560 expect calls; `bun run test:e2e`
  (run via `OMUX_SKIP_BUILD=1 bun tests/e2e/run.mjs` after fresh build) passed 37 core/startup
  tests with oracle checks active. Live oracle negative control against a canonical-fixture vault
  failed as expected: `workspace.live.children[0].children[0]: expected viewType markdown got
  deliberate-mismatch`. Earlier fault E2E 11 pass and stress 3 pass were before this test-only
  slice and were not re-run here.
- Production `src/` unchanged by Phase 1; no deploy needed.

Temporary scaffolding: none. Current `tests/` stays authoritative until replacements are proven.

## Next action

Begin **Phase 2 — pure layer** with deterministic seeded property/invariant coverage. Create
`tests/unit/property-invariants.test.mjs` (or extend the closest pure test only after proving it)
with fixed-seed loops for: tree canonicalization/round-trip idempotence, workspace plan
active/order/close-empty invariants, and sidebar plan normalization/order/pane invariants using
`generateCanonicalFixture()` and the pure `src/core`/`src/domain` APIs. Keep all existing tests
green; add one deliberate-sabotage check proving an invariant fails when broken, then commit and
update this baton.

Verify this slice: `bun run verify:fast` stays green; `git diff --check` and doc checks pass. Do
not delete existing tests or change production `src/` in this slice.

## Checklist

- [x] Research, comparable-plugin survey, testing guide, plan, and decisions.
- [x] **Phase 1 — map and foundation:** contract map for all active tests.
- [x] **Phase 1 — oracle/fakes:** shared live consistency oracle/canonical fixture.
- [x] **Phase 1 — seams:** fake `Host`/`Storage` boundaries with explicit failure injection.
- [ ] **Phase 2 — pure layer:** consolidate migration/planner/storage/coordinator/picker tests.
- [ ] **Phase 2 — property/invariants:** seeded deterministic loops for pure trees/planners/migration.
- [ ] **Phase 3 — live layer:** rewrite core/startup scenarios around the shared oracle.
- [ ] **Phase 3 — UI/visual split:** keep animation/geometry/polish out of blocking E2E.
- [ ] **Phase 3 — failure reporting:** independent scenarios, all failures reported, diagnostics kept.
- [ ] **Phase 4 — faults/stress:** pure fault contracts in unit; 1–3 live failure paths; stress
      non-blocking; replace/remove `tests/smoke`.
- [ ] **Phase 5 — proof:** historical bug regression matrix and negative controls/sabotage.
- [ ] **Phase 5 — cutover:** update commands/docs; delete only proven-redundant old tests.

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
