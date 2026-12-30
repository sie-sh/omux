---
updated: 2026-12-30
---

# Development and testing

## Commands

```sh
bun run check        # tsc --noEmit on src/
bun run check:tests  # tsc --noEmit on tests/unit + tests/e2e/diagnostics.ts (bun:test types)
bun run check:config # tsc --noEmit/checkJs on esbuild.config.mjs
bun run build        # check + esbuild production bundle -> main.js
bun run test         # bun test tests/unit
bun run verify:fast  # build + check:tests + check:config + test
bun run test:e2e     # build, then isolated headless Obsidian suite (tests/e2e/run.mjs)
bun run test:e2e:stress # build, then high-volume workspace switch stress suite
bun run verify       # alias for verify:fast
bun run bench        # manual benchmark harness (tests/bench/run.mjs)
bun run install:vault [vault] # copy built plugin into $VAULT/.obsidian/plugins/omux/
```

`test:e2e` always rebuilds `main.js` first, so it cannot run against a stale bundle. `check:tests` runs with `@types/bun` for `bun:test`; `check:config` uses `allowJs`/`checkJs` for the root build config. Tests and config are in separate tsconfigs (`tsconfig.tests.json`, `tsconfig.config.json`) from `src/` (`tsconfig.json`).

## Working constraints

- Follow [Code style](code-style.md) for function contracts, numbered phase comments, commit/rollback boundaries, and splitting rules.
- Drive and verify Obsidian through the Obsidian CLI; keep runs headless and isolated.
- Use a temporary `--user-data-dir`, `HOME`, and `XDG_RUNTIME_DIR`. Never touch the user's running Obsidian or vault.
- Keep Obsidian-specific private access in host modules; do not add direct workspace-internal calls to managers or UI code.
- Add new tests under `tests/<area>/` rather than adding to an existing monolith.

## Test layout

```text
tests/
  unit/     pure bun:test cases importing src/** directly
  e2e/      isolated headless Obsidian harness, suites, and failure diagnostics
  support/  shared fixture generator and test support helpers
  bench/    manual benchmark harnesses (run, workspace-switch, sidebar-switch)
  smoke/    legacy migration script (manual, local old-vault paths)
old/        reference-only earlier tests, excluded from unit runs
```

- `tests/unit/` uses `bun:test` (`describe`/`test`/`expect`) and imports source modules directly; no Obsidian runtime or module mocks. Covers migration, settings, logging, tree/workspace helpers, picker actions/keybinds, and `CycleQueue`.
- `tests/e2e/` launches an isolated headless Obsidian vault (`harness.mjs`) and runs `suites/core.mjs` and `suites/startup.mjs` via `run.mjs`: boot/fixture, workspaces, sidebars, picker, HUD, and startup/corrupt-data recovery. `run-faults.mjs` runs `suites/faults.mjs` separately for injected apply/save/backup/mirror failures and concurrency/regression scenarios.
- `tests/e2e/run-stress.mjs` runs `suites/stress.mjs` against the 10-workspace complex fixture (splits, nested splits, stacked tabs, 1-10 tabs): a sequential next/previous walk (32 switches), coalesced next/previous bursts (126 triggers), and an injected apply failure followed by recovery and another burst. It validates live tree/active leaf, persisted `data.json`, native workspace mirror, sidebar preservation, and zero unexpected errors; artifact: `artifacts/e2e-stress-*.json`.
- `tests/e2e/diagnostics.ts` collects bounded failure artifacts; `run.mjs` writes timings to `artifacts/e2e-timings-*.json` and `artifacts/e2e-timings.log` and keeps diagnostics/temp artifacts on failure; `run-faults.mjs` writes `artifacts/fault-e2e-*.json` and cleans up its temp vault; `run-stress.mjs` writes `artifacts/e2e-stress-*.json` and keeps temp/diagnostics on failure.
- `tests/support/fixtures.mjs` generates the seeded E2E/benchmark fixture; preserve its defaults when changing it. The workspace stress fixture is `generateWorkspaceSwitchFixture({ profile: "stress" })`.
- Strategy/harness reports: [workspace-switch harness](../../tests/bench/workspace-switch/README.md), [workspace switch strategies](../research/workspace-switch-strategies.md), [sidebar switch strategies](../research/sidebar-switch-strategies.md), and the [research index](../research/README.md).

## Testing rules

- **Prove a test can fail** before trusting it: red-first for bugs, sabotage the subject, or invert an assertion; record concrete expected vs actual evidence, not "it failed". If a test cannot be made to fail, replace or delete it and say which.
- **Vacuity checklist**: no tautologies (`expect(true)`), the assertion actually calls the subject, no unused mocks, no expected value produced by the same code, no unawaited or conditional assertions.
- Never weaken assertions, delete failing tests, or silence failures with `@ts-ignore`/lint-disable comments to get green.
- **Build freshness**: `test:e2e` self-builds; do not run suites against a stale `main.js`.
- **Failure discipline**: a failed E2E run writes a bounded JSON artifact under `artifacts/e2e-failures/` (error/stack, seed, temp/vault paths, timings summary, plugin error bundle, workspace/preset state, DOM summary, launch-log tail), kills the Obsidian process group, keeps the temp dir, and exits nonzero. Inspect the artifact and temp dir, then clean up leftover dirs/processes.
- **Flakes**: record evidence and classify in [`tests/flaky-inventory.md`](../../tests/flaky-inventory.md); no entry may end at "flaky", and environment conditions count as test-side until asserted or explicitly skipped. See [Vim Motions devops/testing reference](../research/vim-motions-devops.md) for the adopted methodology.

## Why tests are layered

- **Static checks** catch source, test, and build-config type errors before runtime.
- **Unit tests** cover pure logic without Obsidian: migration, comparison/capture policies, planning, keybinds, command registration, and queue semantics.
- **E2E suites** cover live Obsidian behavior: user-facing commands, status bar, picker modes, HUD geometry, global search routing, startup/corrupt-data recovery, and restart/disable-enable.
- **Real-plugin compatibility** can be checked by copying a plugin set read-only into a temporary vault; targets are in [Sidebar plugin compatibility targets](../research/sidebar-plugin-targets.md).

## Non-obvious invariants

- `getLayout()` is model serialization only. Tests must also inspect visible headers, leaf containers, order, active classes, visibility, open state, and focus.
- Open state is checked after reconciliation because empty sidedocks can collapse as a side effect of layout mutation.
- Fault injection is part of the suite: apply failure, persistence failure, overlapping selects, and failed cycling must restore live/store state and retract the HUD.

## Limits

- Runtime interop checks guard optional/private Obsidian methods at the host boundary; they cannot guarantee future Obsidian behavioral compatibility. E2E remains the source of truth for live behavior.
- `old/` is historical reference only; current source and tests have no imports from it.
- Headless Electron can occasionally fail on CDP/GPU startup. Treat that as a test-side environment issue until classified with evidence in `tests/flaky-inventory.md`; a lone rerun is not proof of determinism.
