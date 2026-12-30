---
updated: 2026-12-30
---

# Test suite rewrite sprint

**Status:** completed 2026-12-30. Baseline inspected at `main @ 1ca8c52`; implementation landed
in `21e2def`..`f6db0cb` followed by live-layer rewrite/cutover commits. New agents should use
[Testing guide](../../architecture/testing.md), [research index](../../research/README.md), and
[regression matrix](regression-matrix.md); current product behavior and architecture remain
authoritative in `docs/product/` and `docs/architecture/`.

Test-writing playbook: [Testing guide](../../architecture/testing.md). Portable philosophy:
[Testing philosophy](../../research/testing-philosophy.md).

## Thesis

Rewrite the test suite around **state invariants and one shared consistency oracle**, not around
implementation branches or individual UI details. The goal is the smallest suite that reliably
catches regressions in Omux's riskiest behavior: workspace/sidebar switching, persistence,
rollback, focus, and Obsidian DOM/private-API integration.

The current suite is useful but oversized by surface area: 144 active cases, several duplicated
between unit and E2E, many long inline browser scripts, and UI polish assertions mixed into the
blocking E2E path. Pure contracts belong in fast unit tests; live E2E should prove only what real
Obsidian is needed for.

## Baseline

| Area | Current | Role / issue |
| --- | --- | --- |
| Unit | 93 cases, 17 files, 2,488 lines | Fast pure coverage; `storage.test.ts` is 32 cases / 922 lines |
| E2E core + startup | 37 (34 + 3), ~2.0k lines | Real Obsidian flows; one `core.mjs` file and fail-fast runner |
| E2E faults | 11, 1,518 lines | Injected failures and races; overlaps unit failure contracts |
| E2E stress | 3, 734 lines | Repeated switch/coalescing/recovery; separate manual runner |
| Support / harness | ~1.4k lines | Fixture, headless launcher, diagnostics, eval helpers |
| Bench harnesses | 10,020 lines | Research/strategy tooling; not pass/fail tests |
| Smoke | 2 scripts, 237 lines | Legacy manual migration check; not wired into a package script |
| `old/` | reference only | Excluded from active runs and gates |

Current commands: `verify:fast` (build, source/test/config typechecks, unit tests),
`test:e2e` (core + startup), `test:e2e:stress`, and manual `run-faults.mjs`.
No single default command runs every consistency-critical E2E scenario.

## Problems to remove

- **Broad, shallow tests:** E2E cases check exact animation timing, icon alignment, offscreen HUD
  width, and settings ordering alongside core state correctness. Keep visual polish in a small
  optional visual check or only as a regression for a real bug.
- **Duplication:** `__proto__` safety, storage/backup failures, and mirror failures are covered in
  both unit and fault E2E. Keep pure failure contracts in unit; keep only live rollback/compensation
  paths in E2E.
- **Repetitive storage cases:** many adapter branch/call-order tests can be table-driven or grouped
  by failure class without losing coverage.
- **Brittle waits and fail-fast:** long inline eval scripts use many short sleeps, and one core E2E
  failure skips remaining cases. Replace sleeps with state predicates and collect scenario
  failures independently.
- **Metadata noise:** benchmark harnesses are counted alongside tests in line totals but are not
  part of the verification gate.

## Target suite

### 1. Static checks

Keep typechecks for source, tests, and build config; build must run before live E2E. No new
framework or test runner dependency unless clearly earning its keep.

### 2. Pure contract suite (`tests/unit/`)

Target roughly 40–60 high-signal cases, organized by contract rather than source file:

- **Migration/canonicalization:** old-to-current fixtures, round-trip invariants, missing/corrupt
  shapes, prototype-safe keys.
- **Workspace/sidebar planners:** table-driven commands plus small seeded property/invariant loops
  for active/recency/order/close-empty/tab-move/empty-tree rules.
- **Storage:** one contract per class — load/migration/corrupt, backup/collision/failure,
  save/recovery/order, native-mirror read/write/fallback/failure. Failure paths stay; repeated
  branch setup collapses.
- **Coordinator/state machine:** snapshot → apply/verify → save → mirror → commit with failure
  injected at every phase; rollback, serialization, queue recovery, and live-restore callbacks.
- **Picker/settings/controls:** table-driven mode, action availability, keybind, and symbol
  mapping; one test per rule.
- **Infrastructure:** transitions guard restoration, logging/error capture, bounded diagnostics.

Introduce a small fake host boundary (capture/apply/verify/restore) for coordinator tests so fault
injection does not depend on monkeypatching private Obsidian methods.

### 3. Live Obsidian contract suite (`tests/e2e/`)

Target roughly 10–15 independent scenarios, reusing one isolated harness and one consistency
oracle. Each scenario resets the fixture, runs a small user flow, and calls the oracle after every
mutating action:

1. Startup: clean load, migration, corrupt-data backup/regenerate, quiet reload.
2. Workspace: create/switch/rename/delete plus tab moves/close-empty on mixed layouts.
3. Workspace cycle/coalescing: next/previous across complex spaces, repeated queued triggers.
4. Sidebar: create/add/switch/delete, duplicate panes, reuse, mount/scroll/history preservation.
5. Sidebar open/width/focus: collapsed/open docks and main-note focus preservation.
6. Sidebar partial failure: one unavailable pane skips/reports; target remains consistent.
7. Workspace/sidebar injected failure: live restore, HUD retraction, error Notice, saved target
   unchanged.
8. Persistence/mirror boundary: save and native mirror behavior after a successful apply.
9. Picker/actions smoke: open, mode switch, representative action dispatch and close.
10. HUD/status/settings smoke: planned target, minimal status bar, one settings round-trip.
11. Mobile smoke only if mobile behavior remains in scope.

The oracle checks at least: canonical document state, active IDs, live tree/order/types/current
tab, active leaf and visible DOM classes, focus, sidebar open/width, expected scroll/history,
persisted `data.json`, native mirror, and zero unexpected error-bundle entries or leaked nodes.

Run scenarios independently and report all failures; keep diagnostics/error bundle/DOM snapshot on
failure. No arbitrary sleeps: wait on explicit state predicates (frame waits only in visual tests
that are not part of this block).

### 4. Non-blocking tooling

- Stress scenario(s) remain useful; move them to a manual/nightly stress command rather than a
  per-change gate. Keep one representative repeated-switch + coalesced-trigger + failure-recovery
  scenario.
- Bench/strategy harnesses remain research; do not count them as tests or run them in `verify`.
- Remove `tests/smoke` duplication or replace it with one fixture-based startup scenario.

## Comparable-plugin testing survey

All ten reports under [`docs/research/similar-plugins/`](../../research/similar-plugins/README.md) now include a
`## Testing approach` section. The useful patterns and cautions:

- **Pure logic + identity-preserving fake workspace with injectable failures is the strongest
  reusable pattern.** Sidebar Layouts models `FakeLeaf`/`FakeParent` identity-preserving parent
  operations and injects `failInsert`; Sidebar Columns uses mocked fault-injection and ownership
  rollback cases. This matches the planned unit layer.
- **Live Obsidian checks are valuable but usually not gated.** Context Workspaces has three
  macOS-oriented CDP issue scenarios, Window Spaces has six manual CDP integration checks,
  Sidebar Columns has Windows-only runtime acceptance scripts, and Workspace Navigator has
  guarded but stale CDP scripts. Use one isolated live harness with explicit guards and
  diagnostics, and make it the pre-deploy gate rather than accumulating manual scripts.
- **CI must execute the tests.** Sidebar Layouts runs lint/typecheck/coverage/knip/styles in a
  single check, and Workspace++ runs a 17-command check with coverage and test-only ratchets;
  Supercharged, Workspaces Plus, and Window Spaces leave their test suites outside CI. Keep
  `verify:fast` genuinely blocking and add one live gate.
- **Regression tests tied to real failures beat broad UI coverage.** Context Workspaces focuses on
  switch races and cross-device sync; Workspaces Plus ties tests to issues #69 and #135. Keep known
  Omux bugs as named regression contracts.
- **Test volume and mocks buy less confidence.** Workspace++ has around 566 cases / 21k test lines,
  Window Spaces around 363 cases / 11.5k lines, largely jsdom/Obsidian mocks; Sidebar Columns'
  adapter mock alone is 1,445 lines. Keep fakes at the host/storage seam and use real Obsidian for
  the last mile.
- **Coverage and property tools are selective.** Sidebar Layouts uses coverage thresholds and
  fast-check property tests; Workspace++ uses coverage ratchets. Use property checks on pure
  trees/planners and coverage only on pure modules; neither is proof by itself.
- **Real UI behavior needs separate checks.** Sidebar Layouts explicitly leaves panel placement and
  events to manual Obsidian verification. Keep animation/geometry assertions out of the blocking
  E2E suite.
- **Zero-test plugins exist** (Obsidian Tmux, Pane Relief); popularity is not validation.

Implication: keep the target of roughly 60–70 active cases, but borrow the fake-host failure knobs,
issue-regression discipline, selective property/coverage checks, strict CI gate, guarded live
harness ideas, and the accompanying warnings about mock drift.

## Rewrite sequence

1. **Oracle and baseline mapping:** build the shared consistency oracle and canonical fixture;
   map every existing case to a contract, noting duplicates and UI-only assertions. Keep the
   current suite green during this step.
2. **Pure-layer rewrite:** add fake host/storage boundaries, consolidate storage/picker/state
   tests, retain every distinct failure class, add invariant/property checks for planners.
3. **Live-layer rewrite:** replace monolithic `core.mjs` scenarios with the small contract suite
   above; centralize harness helpers and result collection; remove brittle visual assertions from
   the blocking path.
4. **Fault/stress decision:** keep pure fault contracts in unit; keep only 1–3 live failure
   scenarios. Move stress to the non-blocking command.
5. **Proof and cutover:** run the rewritten suite against known historical bug classes
   (sidebar mismatch, focus stealing, failed-switch rollback, persistence failure, duplicate-pane
   scroll). Negative-control critical oracle assertions (sabotage subject and record actual vs
   expected). Delete obsolete tests only after the replacement proves it fails for the same reason.

## Acceptance

- One consistent oracle is used by every live scenario; no scenario relies on `getLayout()` or
  “did not throw” alone.
- Every pure contract has one obvious home; duplicated unit/E2E failure coverage is removed or
  justified.
- Known historical regressions are covered and proven able to fail.
- `verify:fast` stays fast and deterministic; the live consistency gate runs with one clear
  command before deploy/release, with no arbitrary sleeps in state tests.
- Visual animation/geometry polish and benchmark strategy research are outside the blocking
  suite.
- Active test count is materially smaller (target roughly 60–70 cases), while failure and rollback
  coverage stays intact.

## Outcome (2026-12-30)

- Baseline: 144 active cases (93 unit, 37 core+startup, 11 fault, 3 stress) plus 10k lines of bench
  tooling and legacy `tests/smoke`.
- Final blocking suite: **57 unit tests / 12 files + 13 live tests (7 core + 1 startup recovery +
  5 fault) = 70 tests**. Stress remains 3 non-blocking scenarios; visual animation/geometry checks
  moved out of blocking E2E to benchmark/manual verification; `tests/smoke` removed; benchmark
  harnesses remain non-gating.
- Foundation: shared live oracle + canonical fixture + reusable fake Host/Storage seams; oracle
  negative controls in `tests/unit/live-oracle.test.mjs` and a live mismatch probe failed with
  `workspace.live... expected viewType markdown got deliberate-mismatch`; property-invariant
  planner sabotage also failed as expected before restore.
- Gates: `bun run verify:fast` (57 unit tests / 42,904 expects, build, source/test/config
  typechecks) and `bun run test:e2e` (build + 8 core/startup + 5 fault tests on canonical fixture).
  `bun run test:e2e:stress` is non-blocking (3 scenarios passed on final check).
- Deviations recorded: core/startup scenarios remain one ordered stateful flow and fail fast;
  the fault suite independently resets and reports all five failure/focus/concurrency/reset
  scenarios (plan originally said 1–3 live failure paths). Visual animation/geometry checks were
  removed from blocking E2E without a separate tracked visual suite (covered by benchmarks/manual
  QA). `storage.test.ts` keeps 32 focused failure-class cases rather than being merged further.

## Decisions

- No `fast-check` dependency initially; use small deterministic seeded property/invariant loops.
- `verify:fast` (types + pure suite) blocks every change; the live Obsidian consistency gate is an
  explicit pre-deploy/release command rather than a per-edit run.
- Remove/replace `tests/smoke/` with one fixture-based startup scenario during cutover.
- Keep bench harnesses under `tests/bench/` for now, excluded from gates and test counts.
- Mobile runtime coverage is an optional smoke scenario; unit tests own platform gating.
- Target roughly 60–70 active cases; no global coverage threshold; optional mutation/negative
  controls only on critical pure contracts.
- Begin with the contract map and shared oracle/fake seams; keep the old suite green until
  replacement tests are proven to fail for the right reasons.

Genuine open items: none blocking the rewrite; record any discovered tradeoff in this section and
the baton.

## References

- [Research index](../../research/README.md)
- [Vim Motions devops reference](../../research/vim-motions-devops.md)
- [Workspace switch strategies](../../research/workspace-switch-strategies.md)
- [Sidebar switch strategies](../../research/sidebar-switch-strategies.md)
- [Development and testing](../../architecture/development.md)
- [Rewrite testing record](../refactor2/rewrite/testing.md)
