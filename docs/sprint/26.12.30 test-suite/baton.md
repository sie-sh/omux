---
updated: 2026-12-30
---

# Test suite rewrite baton

## Reading order

1. This file — current state and next action.
2. [Plan/spec](README.md) — scope, target suite, rewrite sequence, acceptance.
3. [Testing guide](../../architecture/testing.md) — how to write/review tests in Omux.
4. [Testing philosophy](../../research/testing-philosophy.md) — portable thesis.
5. [Development and testing](../../architecture/development.md) — commands and current layout.
6. [AGENTS.md](../../../AGENTS.md) — repo conventions and verification environment.

## Identity and environment

- Repo: `/home/sisi/src/obsidian/omux` (main checkout; no separate worktree required yet).
- Branch: `main`; HEAD at baton write: `8381a4d` (`docs: lock test suite rewrite decisions`).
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

Not started:
- Contract map, shared live oracle/fakes, pure-layer rewrite, live-layer rewrite, fault/stress
  split, regression proof, cutover, and legacy test deletion.

Verification status:
- Last code verification was after `fb06731`: `bun run verify:fast` passed 93 unit tests; core
  E2E passed 37; fault E2E passed 11. Stress passed 3 on the code before the final sidedock guard
  (docs-only commits followed). Re-run before relying on it after this baton.
- No source/test code was changed by the current docs-only planning slices.

Temporary scaffolding: none. Current `tests/` stays authoritative until replacements are proven.

## Next action

Start **Phase 1**. Create `docs/sprint/26.12.30 test-suite/contract-map.md` mapping every active
current test to its target contract/layer and disposition (`keep`, `consolidate`, `delete`,
`visual`): start from `tests/unit/*.test.ts` (93 cases) and
`tests/e2e/suites/{core,startup,faults,stress}.mjs` (51 E2E cases). Identify duplicates, UI-only
assertions, and pure coverage that belongs in unit tests.

Verify this slice: the map covers all current active cases; `bun run verify:fast` stays green;
`git diff --check` and doc link/frontmatter checks pass; commit the map with the baton update.
Do not edit or delete tests in this slice.

## Checklist

- [x] Research, comparable-plugin survey, testing guide, plan, and decisions.
- [ ] **Phase 1 — map and foundation:** contract map for all active tests.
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
