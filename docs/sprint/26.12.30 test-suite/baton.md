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
- Branch: `main`; HEAD at baton write: `e9e6384` (`docs: add test contract map`).
- Active source/tests are unchanged since `fb06731`; commits since then are docs/research only.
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

Not started:
- Shared live oracle/fakes, pure-layer rewrite, live-layer rewrite, fault/stress split, regression
  proof, cutover, and legacy test deletion.

Verification status:
- `bun run verify:fast` was re-run after the contract map slice: 93 unit tests passed, 551 expect
  calls, all typechecks/build passed. Earlier live verification: core+startup E2E 37 pass, fault
  E2E 11 pass; stress 3 passed before the final sidedock guard.
- No source/test code was changed by the current docs-only planning slices.

Temporary scaffolding: none. Current `tests/` stays authoritative until replacements are proven.

## Next action

Continue **Phase 1**: implement the shared live consistency oracle and canonical fixture contract.
Create `tests/support/live-oracle.mjs` (or extend the harness if cleaner) to collect and assert
model, active IDs, live tree/order/active classes, focus, open/width, applicable scroll/history,
`data.json`, native mirror, and error bundle. Wire it into one existing live scenario (boot or
workspace) and prove the oracle fails on a deliberate state mismatch before applying it across
scenarios.

Verify this slice: `bun run verify:fast` stays green; `bun run test:e2e` passes; the deliberate
mismatch produces the expected assertion; `git diff --check` and doc checks pass. Keep the old
suite intact; commit code/tests with the baton/plan update.

## Checklist

- [x] Research, comparable-plugin survey, testing guide, plan, and decisions.
- [x] **Phase 1 — map and foundation:** contract map for all active tests.
- [ ] **Phase 1 — oracle/fakes:** shared live consistency oracle/canonical fixture.
- [ ] **Phase 1 — seams:** fake `Host`/`Storage` boundaries with explicit failure injection.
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
