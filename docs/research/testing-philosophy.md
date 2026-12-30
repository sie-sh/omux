---
updated: 2026-12-30
---

# Testing philosophy

A portable thesis synthesized from testing literature and a survey of comparable Obsidian plugins.
The Omux-specific playbook is [Testing guide](../architecture/testing.md).

## Core thesis

**A test suite exists to make important regressions cheap to detect, not to prove that code is
correct.** The right target is the smallest set of trustworthy tests that protects real behavior
and invariants while staying easy to understand, change, and run.

A test earns its place on four axes:

1. **Risk covered** — it protects a contract whose failure would hurt users or make changes unsafe.
2. **Oracle strength** — it compares actual outcomes to an independent, explicit expectation.
3. **Resistance to refactoring** — it asserts observable behavior and outcomes, not private
   structure, call sequences, or incidental implementation details.
4. **Cost** — it is deterministic, fast enough to run often, and cheap to maintain.

Coverage percentages, test counts, and passing runs alone do not establish quality. Tests should
make failure visible on demand: a test that cannot fail for the intended reason is not evidence.

## Principles

- **Test behavior and invariants, not implementation.** Choose the expected outcome from the
  problem statement or domain rules. Avoid assertions that merely echo what the code produced or
  that break on harmless refactors.
- **Use the lowest layer that can observe the failure.** Pure logic gets fast unit tests. Boundary
  adapters get contract tests with small fakes and explicit failure injection. Real integration
  tests are reserved for behavior whose risk lives in the real runtime, filesystem, DOM, or event
  loop.
- **Make the oracle independent and explicit.** Every meaningful test needs a clear definition of
  expected state. For stateful systems, one shared consistency oracle is more reliable than
  scattered ad hoc checks.
- **Fewer, stronger tests.** Rich scenarios with multiple assertions often provide more
  regression protection than many shallow tests over the same surface. Prefer one contract per
  failure class; use table-driven cases and property checks for input variations.
- **Failure paths are first-class.** Rollback, persistence failure, partial apply, stale state,
  malformed input, and concurrency/queue behavior are where systems differ; test them directly at
  the lowest layer that can reproduce them.
- **Prove tests can fail.** For bugs, write the failing regression first. For critical invariants,
  use sabotage/negative controls or mutation-style checks and record concrete expected vs actual
  evidence. Apply the vacuity checklist; delete tests that cannot distinguish correct from broken.
- **Determinism is part of the contract.** Use seeded fixtures, complete reset, explicit
  predicates instead of fixed sleeps, and cleanup in `finally`. Treat intermittent failures as
  defects: classify test-side vs product-side with evidence and never terminate at “flaky”.
- **Two gates, both real.** Keep a fast hermetic gate for changes (types + unit contracts) and an
  explicit integration gate for the real runtime before deployment. CI or a named local command
  must actually execute tests; tests that only live in a manual script are not a gate.
- **Separate exploration and presentation from gates.** Strategy benchmarks, performance trends,
  exploratory testing, screenshots, and visual polish need their own workflows; do not pin them as
  brittle blocking unit tests unless they guard a known regression.
- **Test code is production code.** It needs clear names, small fixtures, strict helpers, stable
  seams, and deliberate removal of duplication. Test smells make a suite expensive even when it
  stays green.

## Applying this to a new project

1. **Inventory risk, not files.** List user-visible contracts, failure modes, data migrations,
   external boundaries, and historical bugs. Ask what failure would be costly or hard to detect.
2. **Find the seams.** Identify pure domain logic and external ports (storage, network, host UI,
   clock, filesystem). Define small interfaces and fakes with explicit failure injection instead of
   mocking everything in place.
3. **Define one oracle per domain.** Decide what “consistent” means across model, UI, persisted
   data, and side effects. Put those checks in one reusable place.
4. **Choose the minimum layers.** Unit/contract tests for deterministic logic and failure classes;
   one small integration suite for real runtime behavior; property/generated tests where the input
   space is rich; named regression tests for real bugs.
5. **Set the two gates.** Fast static + unit gate on every change; integration/real-environment
   gate before release or deploy. Make both executable as single commands and ensure CI runs the
   fast gate.
6. **Prove and prune.** Sabotage critical assertions, record expected/actual failure evidence,
   remove duplicate and vacuous coverage, and track escaped bugs, flake rate, and suite runtime
   rather than line coverage alone.

## Sources and further reading

- **Books:** Khorikov, *Unit Testing Principles, Practices, and Patterns*; Meszaros, *xUnit Test
  Patterns*; Feathers, *Working Effectively with Legacy Code*; Fowler, *Refactoring*; Beck, *TDD
  by Example*; Freeman & Pryce, *Growing Object-Oriented Software, Guided by Tests*; Winters et
  al., *Software Engineering at Google*; Myers, *The Art of Software Testing*; Kaner, Bach &
  Pettichord, *Lessons Learned in Software Testing*; Osherove, *The Art of Unit Testing*.
- **Papers:** Barr et al., “The Oracle Problem in Software Testing”; Inozemtseva & Holmes,
  “Coverage Is Not Strongly Correlated with Test Suite Effectiveness”; Smith et al., “Assertions
  Are Strongly Correlated with Test Suite Effectiveness”; DeMillo et al., mutation testing; Jia
  & Harman, mutation-testing survey; Just et al., “Are Mutants a Valid Substitute for Real
  Faults?”; Claessen & Hughes, QuickCheck; Luo et al., “An Empirical Analysis of Flaky Tests”;
  Yoo & Harman, regression-testing survey; Van Deursen et al., “Refactoring Test Code”; Rafique &
  Mišić, TDD meta-analysis.
- **Reference survey:** [Comparable plugin studies](../refs/similar-plugins/README.md) and
  [Vim Motions devops reference](vim-motions-devops.md).
