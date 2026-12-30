---
updated: 2026-12-30
---

# Bench deduplication sprint

**Status:** completed 2026-12-30. Describes the benchmark tooling at `main @ f17b356`; this is a
research-only refactor, not a product behavior change. Current bench inventory and research
context live in
[`tests/bench/workspace-switch/README.md`](../../../tests/bench/workspace-switch/README.md),
[workspace switch strategies](../../research/workspace-switch-strategies.md), and
[sidebar switch strategies](../../research/sidebar-switch-strategies.md).

## Goal

Remove strictly duplicated infrastructure between `tests/bench/workspace-switch/` and
`tests/bench/sidebar-switch/` while preserving both domain measurement models, historical
strategy methods, and artifact semantics. Reduce maintenance drift; do not build a generic
benchmark/observation framework.

## Baseline

Bench is ~10,020 LOC across the two research harnesses. The duplication is not the renderer
domain logic: it is shared CLI/math, launch/reset/cleanup, artifact framing, and a small set of
pure renderer helpers.

| Piece | LOC | Duplicate / keep |
| --- | ---: | --- |
| Workspace runner / renderer | 1,208 / 4,261 | lifecycle + pure helpers shared; observation stays |
| Sidebar runner / renderer | 915 / 2,088 | lifecycle + pure helpers shared; observation stays |
| Sidebar strategy experiments | 490 | keep as historical documentation |
| Sidebar fixture / CDP / strategies | 334 / 216 / 27 | keep; share fixture RNG/shuffle only |
| Methods (workspace + sidebar) | 390 | keep all historical method arms |
| Top-level quick bench | 91 | keep; reuse shared math helper |

Byte-identical helpers in both runners: `parsePositiveInt`, `parseNonNegativeInt`,
`discoverMethods`, `evalInRenderer`, `round2`, `fmt`, `sum`. Near-identical runner lifecycle:
`parseViewport`, `parseArgs`, `percentile`, `launchPack`, `closePack`, `resetEnvironment`, and
active-context cleanup. Renderers have exact/near-identical pure helpers too: `round`,
`deepClone`, `errorInfo`, `serializeMeta`, `waitFrame`, `leafId`, `isLiveLeaf`,
`collectLiveLeaves`, `mainRootEl`, `sidebarRoot`, `arraysEqual`, `findMethodOwner`,
`compileMethod`, `pluginErrorEntries`, `writeResult`, `documentElementCount`, `disablePlugin`,
`enablePlugin`.

The sidebar fixture also duplicates `mulberry32`/`shuffle` with
[`tests/support/fixtures.mjs`](../../../tests/support/fixtures.mjs); top-level
`tests/bench/run.mjs` duplicates `percentile`.

## Scope

### Shared runner module — `tests/bench/common.mjs`

Plain functions, no profile/domain interface:

- common CLI validation/parser with runner-specific extra flags;
- method discovery, math/formatting helpers, renderer eval;
- lifecycle: active-context cleanup, launch/close pack, warm reset helper with options;
- common artifact footer/failure reporting.

Keep runner-specific: fixtures, profile/seed loops, method metadata (including experimental
sidebar overlay), `summarizeMethod`, `formatExtras`, summary tables, and `runMethod` orchestration.
Shared launch accepts options/hooks for sidebar's temporary `main.js` override, extra
`strategies.js` injection, and reset differences (settle delay; removing `workspace.json`).

### Shared renderer prelude — `tests/bench/common-renderer.js`

Inject before each renderer and expose only pure helpers through one namespace. Renderer files
explicitly destructure what they use; no implicit globals. Lift only helpers verified identical or
generic after normalizing the small differences. Leave domain capture, validation, history/pane
state, stress, and aggregation untouched.

### Small duplicate cleanup

- Export `mulberry32`/`shuffle` from a shared fixture utility used by support and sidebar fixtures.
- Import shared `percentile` into `tests/bench/run.mjs`.
- Update bench README/docs with module boundaries and injection order.

## Non-goals

- No generic `BenchProfile`/adapter interface, plugin registry, or unified observation schema.
- No changes to production `src/`, fixtures' topology/content, method semantics, metrics,
  artifact fields, or table layouts.
- Do not remove historical strategy overlays/methods; they remain as documentation alongside the
  findings. Keep their sidebar-only launch machinery isolated in that runner.

## Phases

1. **Runner dedupe:** add `tests/bench/common.mjs`; migrate exact helpers and parameterized
   lifecycle; preserve CLI/help/list behavior and reset differences.
2. **Renderer prelude:** add shared pure helpers, inject before renderers, switch both to explicit
   destructuring.
3. **Small cleanup + docs:** RNG/shuffle, top-level `percentile`, bench README/injection notes.

## Verification

- `node --check` every changed bench file.
- `--list` and `--help` for both runners produce the same methods and options.
- Run one baseline sample per harness (`--method baseline --runs 1 --warmup 0`) and compare
  artifact key shape/status with a pre-change artifact.
- Run one preserved experimental sidebar method (`--method occurrence --runs 1 --warmup 0`) to
  confirm the benchmark-only bundle/main override path still works.
- Check no temp dirs/processes are left; `git diff --check`; docs link/frontmatter checks.

Expected result: ~400–600 LOC removed; each runner retains only domain orchestration and output,
with one source for shared lifecycle and pure renderer helpers. This improves maintainability;
renderer observation complexity remains intentionally domain-specific.

## Outcome

- Added `tests/bench/common.mjs`: shared CLI parser/validators, method discovery, math helpers,
  `evalInRenderer`, active-context lifecycle, isolated launch/close/reset lifecycle, and summary
  footer. Both runners keep their own fixture/profile loops, summaries, formats, and method
  metadata.
- Added `tests/bench/common-renderer.js`: injected prelude exposing pure helpers used by both
  renderers: `round`, `deepClone`, `waitFrame`, `compileMethod`, `findMethodOwner`, `sidebarRoot`,
  `mainRootEl`, `leafId`, `arraysEqual`, `writeResult`, `disablePlugin`, `enablePlugin`.
  `errorInfo`, `serializeMeta`, `isLiveLeaf`, `collectLiveLeaves`, `pluginErrorEntries`, and
  `documentElementCount` stay local because their semantics differ.
- Shared fixture `mulberry32`/`shuffle` in `tests/support/random.mjs`; top-level
  `tests/bench/run.mjs` imports shared `percentile`.
- Preserved historical strategy methods/overlays and their sidebar-only `main.js` override and
  `strategies.js` injection path.
- Deferred: workspace renderer folder split and esbuild bundling; renderer source stays in one
  injected file for now. Sidebar renderer also stays one file.
- Net bench LOC reduction is modest (~100 lines) after counting the new shared modules; the main
  gain is one authoritative lifecycle/CLI/prelude source and consistent runner behavior.

Verification: syntax checks; both `--list`/`--help` outputs and extra flags; baseline smoke on
both harnesses (valid artifact shape/status); preserved sidebar `occurrence` experimental run;
`bun run verify:fast`; temp-dir/process cleanup; doc link/frontmatter and `git diff --check`.
