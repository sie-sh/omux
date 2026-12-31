---
updated: 2026-12-31
---

# Development and testing

## Commands

```sh
bun run check        # tsc --noEmit on src/
bun run check:tests  # tsc --noEmit on tests/unit + tests/e2e/diagnostics.ts (bun:test types)
bun run check:config # tsc --noEmit/checkJs on esbuild.config.mjs
bun run build        # check + esbuild bundle -> main.js; copies src/styles.css -> styles.css
bun run test         # bun test tests/unit
bun run verify:fast  # build + check:tests + check:config + test
bun run test:e2e     # build, then core/startup (run.mjs) + fault (run-faults.mjs) live Obsidian gate
bun run test:e2e:stress # non-blocking high-volume workspace switch stress suite
bun run verify       # alias for verify:fast
bun run bench        # manual benchmark harness (tests/bench/run.mjs)
```

 `test:e2e` always rebuilds `main.js` first, so it cannot run against a stale bundle. `check:tests` runs with `@types/bun` for `bun:test`; `check:config` uses `allowJs`/`checkJs` for the root build config. Tests and config are in separate tsconfigs (`tsconfig.tests.json`, `tsconfig.config.json`) from `src/` (`tsconfig.json`).

## Build artifacts

`main.js` and root `styles.css` are generated build artifacts but are tracked at the repository root so BRAT and default-branch installs work without depending on release assets. Before every push, run `bun run build` (or `bun run verify:fast`), then commit the rebuilt `main.js` and `styles.css` together with any source change and matching `manifest.json` version. Never hand-edit the generated files; if a rebase or merge changes source, rebuild and include the result.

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
  support/  canonical fixture, live consistency oracle, fake seams, grouped-case helper
  bench/    manual benchmark harnesses (run, workspace-switch, sidebar-switch)
```

- `tests/unit/` uses `bun:test` (`describe`/`test`/`expect`) across 18 contract files / 71 tests: model and migration contracts, planner and seeded invariants, storage/backup/mirror failure classes, coordinator/lane/cache/cycle state, actions and dynamic command names, picker/settings, workspace-controller tab moves, HUD options, diagnostics/logging, transitions, sidebar controller, and live-oracle negative controls. Cases share `tests/support/fakes.ts` and `tests/support/cases.ts`.
- `tests/e2e/` launches an isolated headless Obsidian vault (`harness.mjs`) with the canonical fixture (`generateCanonicalFixture()`, seed 1) and runs `suites/core.mjs` (9 oracle-backed scenarios) + `suites/startup.mjs` (1 combined recovery lifecycle) via `run.mjs`. `run-faults.mjs` runs `suites/faults.mjs` (5 live failure/concurrency/reset scenarios); `bun run test:e2e` runs all 15 blocking live tests sequentially after one build. The harness prefers the installed `/opt/Obsidian/obsidian` package (legacy Electron + `app.asar` fallback), clicks through vault trust, and pins `activeWindow` to the main vault window for modal/eval parity.
- `tests/e2e/run-stress.mjs` is the non-blocking stress gate (`tests/bench`/stress research support) against the 10-workspace complex fixture: sequential 32-switch walk, coalesced 126-trigger bursts, and injected apply failure recovery; artifact `artifacts/e2e-stress-*.json`.
- `tests/support/live-oracle.mjs` is the shared consistency oracle (`assertLiveConsistency`): model/document, live tree/order, visible DOM/active classes, focus, open/width, scroll/history samples, `data.json`, native mirror, and error bundle. Every mutating blocking E2E scenario calls it. `tests/support/fakes.ts` holds reusable `FakeStorageAdapter`/`FakeHost` seams; `tests/support/fixtures.mjs` holds canonical/stress fixture generators.
- `tests/e2e/diagnostics.ts` collects bounded failure artifacts; `run.mjs` writes timings to `artifacts/e2e-timings-*.json` and `artifacts/e2e-timings.log` and keeps diagnostics/temp artifacts on failure; `run-faults.mjs` writes `artifacts/fault-e2e-*.json` and cleans up; `run-stress.mjs` writes `artifacts/e2e-stress-*.json`.
- Active blocking suite: 71 unit + 15 live = 86 tests. Stress (3) and benchmark harnesses are non-blocking research tooling.
- Strategy/harness reports: [workspace-switch harness](../../tests/bench/workspace-switch/README.md), [workspace switch strategies](../research/workspace-switch-strategies.md), [sidebar switch strategies](../research/sidebar-switch-strategies.md), and the [research index](../research/README.md).

## Testing guidance

Test philosophy, layer selection, oracle checks, fault-injection rules, and the review checklist
live in [Testing guide](testing.md). The portable version for other projects is
[Testing philosophy](../research/testing-philosophy.md). The current rewrite plan is recorded in
`docs/sprint/26.12.30 test-suite/README.md`.

Runtime interop checks guard optional/private Obsidian methods at the host boundary; they cannot
guarantee future Obsidian behavior. Live E2E is the source of truth.
