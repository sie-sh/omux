# Agent notes

Pointers and working tricks for the Omux repo. Feature behavior and authoritative specs live in the listed docs, source, and tests; delegation/roadmap details live in the active sprint directory.

## Verification and headless Obsidian

- Primary live drive/verification: isolated headless Obsidian through the Obsidian CLI, `bun run test:e2e` (self-building: runs `bun run build` first, then core/startup `run.mjs` + fault `run-faults.mjs`; canonical seed-1 fixture; temporary vault/profile/runtime dir; failure artifacts under `artifacts/e2e-failures/`; clean up after). Workspace stress E2E is non-blocking: `bun run test:e2e:stress` (`tests/e2e/run-stress.mjs`). Fault-only: `bun tests/e2e/run-faults.mjs`.
- Never touch the user's running Obsidian or any personal/live vault or profile.
- Headless flags: `--ozone-platform=headless --disable-gpu`; Electron env must include `ELECTRON_IS_DEV=0` and `ELECTRON_FORCE_IS_PACKAGED=true` so the Obsidian CLI wrapper shares the single-instance lock.
- The E2E launcher is `tests/e2e/harness.mjs`; it uses `/usr/bin/obsidian`, `/usr/lib/obsidian/app.asar`, and the temp profile setup. Reuse it rather than inventing another launcher.
- Fast checks before E2E: `bun run verify:fast` (build + `check:tests` + `check:config` + pure unit tests). `bun run check` typechecks `src/`; `check:tests` typechecks `tests/unit` + `tests/e2e/diagnostics.ts` (`@types/bun`); `check:config` checks `esbuild.config.mjs` (`checkJs`); `bun run test` is pure unit tests; `bun run test:e2e` builds fresh `main.js` then runs the isolated Obsidian suite (~25 s).
- Unit tests under `tests/unit/` import source modules directly where possible (no Obsidian runtime); E2E tests use `actionEval`/`evalJs` to reach `app.plugins.plugins.omux` and internals.
- Benchmark/trace runs: `bun run bench` (`tests/bench/run.mjs`), the main-workspace visual-churn harness `tests/bench/workspace-switch/` (contract in its `README.md`; findings in `docs/research/workspace-switch-strategies.md`), and the sidebar strategy/stress harness `tests/bench/sidebar-switch/` (findings in `docs/research/sidebar-switch-strategies.md`). Build first if source changed. Test-suite regression/proof map: `docs/sprint/26.12.30 test-suite/regression-matrix.md`.
- Shared fixture generator: `tests/support/fixtures.mjs` feeds E2E/benchmark suites; preserve default behavior when changing it. Timing output goes to `artifacts/` and `artifacts/e2e-timings.log` (ignored by Git).
- Debugging a session: debug logging is a setting; errors/error context are kept even when debug logging is off. `p.getErrorBundle()` returns the session error bundle JSON; session log files live under the plugin directory (`sessions/`). Check error bundles in E2E assertions when investigating failures.
- E2E failure diagnostics: on failure `tests/e2e/run.mjs` writes a bounded JSON artifact under `artifacts/e2e-failures/` while Obsidian is alive (error/stack, seed, temp/vault paths, timings, plugin error bundle, workspace/preset state, DOM summary, launch-log tail), kills the process group, keeps the temp dir, and exits nonzero. No E2E failure is masked by diagnostics.

## Testing rules

Full playbook: `docs/architecture/testing.md`; portable thesis: `docs/research/testing-philosophy.md`; rewrite plan: `docs/sprint/26.12.30 test-suite/README.md`.

- Choose the lowest layer that observes the behavior; assert independent observable outcomes, not implementation details. Prove new or critical tests can fail (red-first/sabotage/negative control), apply the vacuity checklist, and record concrete expected vs actual evidence.
- Keep runs isolated and deterministic; use state predicates instead of fixed sleeps. Record flaky evidence in `tests/flaky-inventory.md` (test-side vs product-side; no terminal "flaky").
- Never weaken assertions, delete failing tests, or silence failures to get green. `test:e2e` self-builds; never test stale `main.js`.

## Local docs map

- Product behavior: `docs/product/workspaces.md`, `docs/product/sidebar-presets.md`, `docs/product/interface.md`.
- Architecture/ownership: `docs/architecture/overview.md` (shared tree model, migration, concurrency), `docs/architecture/development.md` (commands, test layout), `docs/architecture/testing.md` (test-writing playbook, oracle, fault injection), `docs/architecture/code-style.md` (contract comments, numbered phases, commit/rollback review rules), `docs/architecture/interop.md` (private API boundary, focus guard, hooks), `docs/architecture/reconciler.md` (shared reconciler rules).
- Rewrite rationale (implementation record): `docs/sprint/26.12.22 refactor2/rewrite/README.md`, `spec.md`, `plan.md`, `performance.md`, `testing.md`. Treat these as historical context where they differ from current architecture/product/source.
- Research/API evidence: `docs/research/README.md` indexes current findings, historical studies, and capture rules: `testing-philosophy.md` (portable testing thesis), `obsidian-api-support.md` (public vs undocumented APIs), `workspace-switch-animations.md`, `workspace-switch-strategies.md`, `sidebar-switch-strategies.md`, `sidebar-plugin-source-study.md`, `sidebar-plugin-targets.md`, `notebook-navigator-internal-state.md`, `vim-motions-devops.md` (testing, verification, release/docs, and agent-tooling reference). Comparable plugin source studies live in `docs/research/similar-plugins/` (`README.md` indexes them).
- Completed sprint record: `docs/sprint/26.12.22 refactor2/README.md` and `architecture.md` are historical planning/delegation documents; current architecture is in `docs/architecture/overview.md`, and current behavior is under `docs/product/`. Lane specs beside the sprint README are historical.

## Reference material and tooling tricks

- Local reference repos under the sibling `ref/` directory: `obsidian-api`, `obsidian-developer-docs`, `obsidian-typings`, `motions`, `notebook-navigator`. Use freely for API patterns and source comparisons; they are not part of this repo.
- Obsidian declarations: `node_modules/obsidian/obsidian.d.ts`; installed app for source/UI evidence: `/usr/lib/obsidian/app.asar` (read-only). Unofficial/internal typings are in the reference repos.
- All undocumented/private Obsidian API access is isolated in `src/host/` (host adapter/interop/reconcile/motion/pane-state). Keep new private access there, guard it with runtime checks, and document it in `docs/research/obsidian-api-support.md`.
- `main.js` and root `styles.css` are generated but tracked for BRAT/default-branch installs; edit TypeScript/CSS under `src/`, run `bun run build`/`verify:fast`, and commit the rebuilt root `main.js` and `styles.css` before pushing. `manifest.json` is tracked; the build copies `src/styles.css` to root `styles.css`.
- Shared domain types live in `src/base/{tree,data,pane-state,picker-ids}.ts`; serialization lives in `src/core/tree.ts`, `src/core/workspaces.ts`, `src/core/sidebars.ts`; persistence schema/migration lives in `src/core/migration.ts`. Data changes must preserve existing schema/migration and not break the fixture format.

## Working constraints

- Keep changes focused: reuse existing patterns, delete obsolete code, add no dependency or abstraction unless it removes real duplication.
- Preserve test isolation and cleanup: kill temporary Obsidian/Electron processes, remove temp vault/profile/runtime dirs on success (keep only on explicit debugging failure), and never reuse a live profile.
- Comments should explain contracts, phase order, invariants, or non-obvious Obsidian quirks; no session-history comments or line-by-line narration.
- Local docs can lag source; when docs and current behavior conflict, verify against source/tests and update current-state docs rather than preserving stale claims. Research subagents must land findings in `docs/research/` (or `docs/research/similar-plugins/`) (not only chat/artifacts) per `docs/research/README.md` before finishing.
