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

## Testing guidance

Test philosophy, layer selection, oracle checks, fault-injection rules, and the review checklist
live in [Testing guide](testing.md). The portable version for other projects is
[Testing philosophy](../research/testing-philosophy.md). The current rewrite plan is recorded in
`docs/sprint/26.12.30 test-suite/README.md`.

Runtime interop checks guard optional/private Obsidian methods at the host boundary; they cannot
guarantee future Obsidian behavior. Live E2E is the source of truth. `old/` is historical reference
only; current tests have no imports from it.
