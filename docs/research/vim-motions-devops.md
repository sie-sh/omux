---
updated: 2026-12-31
---

# Vim Motions devops, testing, and agent-tooling reference

> **Historical snapshot.** The Omux comparison below was captured at commit `688ef8e`. Its statements about Omux's then-stale `development.md`, missing test/config typechecks, and non-self-building E2E are superseded: current commands and test layout are in [Development and testing](../architecture/development.md), and `verify:fast`, `check:tests`, `check:config`, self-building `test:e2e`, failure diagnostics, `artifacts/e2e-timings.log`, and `tests/flaky-inventory.md` are implemented. Build artifacts `main.js` and `styles.css` are now tracked and committed before pushes for BRAT installs (commit `1d799e0`), and the manifest platform flag has since changed from the snapshot’s values. The Vim Motions reference findings and adoption checklist remain useful background.

Practical study of `ref/motions` (Vim Motions) for Omux. Shorthand used below: `ref/motions/...`
means the sibling reference checkout; `omux/...` means this repository root.

## 1. Provenance and scope

| Item | Value |
| --- | --- |
| Reference repo | `https://github.com/saberzero1/motions.git` (`origin` verified) |
| Reference HEAD | `93edb6f35ab22fd189f3d04c67df91055f6d9d2d`, 2026-11-30, `docs(ci): build the docs site with quartz-community/action (#268)` |
| Reference size | 1,033 tracked files; 592-line / 127 KB `AGENTS.md`; 45 docs pages; 160 `.test.ts` unit files; 271 `.e2e.ts` specs (269 sharded); 32 Neovim golden JSON files |
| Prior seed study | Local untracked agent session note |
| Omux snapshot inspected | HEAD `688ef8e` (`docs: separate general agent context from sprint delegation`), working tree with local `tests/support/fixtures.mjs` modification and untracked `tests/bench/workspace-switch/` |
| Method | Read-only file/config/git inspection on 2026-12-22. No dependency install, no test/bench/coverage runs, no network, no live Obsidian/vault access. |

Purpose: make the reference's verification and agent practices usable for Omux without copying Vim-Motions-specific machinery (WDIO, Neovim parity, Quartz, `.mjs` vs Bun, etc.).

### Corrections to the prior seed study (Omux facts that changed or were wrong)

- **Omux unit tests are real `bun:test` cases now**, not `.mjs` top-level assertion scripts loading built `main.js`: `omux/tests/unit/*.test.ts` (7 files, 23 `test(...)` cases) import `src/**` directly and use `describe`/`test`/`expect` from `bun:test`. No `mock-obsidian.mjs` exists in the current tree.
- **`omux/bun.lock` is tracked** (seed said untracked). `omux/.npmrc` sets `tag-version-prefix=""`.
- **`omux/AGENTS.md` is now ~5 KB with real sections** (verification/headless Obsidian, docs map, reference material/private API boundary, working constraints), not a 7-line file.
- **At capture time, `docs/architecture/development.md` was stale**: it listed `test:sidebar`, `tests/sidebar/`, `verify` including sidebar + E2E, unit tests loading built `main.js` through a mock, and `bun test` reporting zero registered tests. It has since been rewritten to match the current commands and test layout; see [Development and testing](../architecture/development.md).
- **Seed study's reference counts are still accurate** (160 unit files, 271 specs, 32 golden datasets, 6 ast-grep rules, 4 skills, 45 docs pages). One reference-side drift: `ref/motions/AGENTS.md` says "233 spec files (232 sharded)" in its runtime estimate, while the checkout has 271 specs / 269 sharded.
- **Local Omux work exists** (`tests/support/fixtures.mjs` modified, `tests/bench/workspace-switch/` untracked, referenced by `omux/AGENTS.md`). Treat those as active work, not a stable baseline.

## 2. Testing and verification stack

### 2.1 Static gates and scripts

All commands are real `ref/motions/package.json` scripts:

| Gate | Command | Tooling / config | Notes |
| --- | --- | --- | --- |
| Typecheck source | `npm run typecheck` | `tsc -noEmit -skipLibCheck`, `tsconfig.json` (`src/**/*.ts`) | `build` also runs this before esbuild |
| Typecheck tests | `npm run typecheck:tests` | `tsc -p tsconfig.test.json --noEmit -skipLibCheck` | `tsconfig.test.json` comments explain why tests were previously unchecked |
| Typecheck config/scripts | `npm run typecheck:config` | `tsconfig.config.json` | Covers `wdio.conf.mts`, `eslint.config.mts`, `vitest.config.ts`, `esbuild.config.mjs`, `version-bump.mjs`, `scripts/*.mjs`; uses `moduleResolution: "nodenext"`, `allowJs/checkJs` |
| Lint | `npm run lint` | ESLint 9 flat config, `ref/motions/eslint.config.mts` | `eslint-plugin-obsidianmd`, `typescript-eslint`, `@vitest/eslint-plugin`, `eslint-plugin-wdio`; `import/no-nodejs-modules` for `src/` |
| Format | `npm run format:check` / `format` | Prettier pinned `3.9.6`; `.prettierignore` excludes `test-vault` | CI and local agree because the version is pinned |
| Pattern rules | `npm run lint:patterns` | `ast-grep scan`, `sgconfig.yml` → `.ast-grep/rules/*.yml` | 6 rules listed below |
| Dead code | `npm run lint:deadcode` | `knip`, `knip.jsonc` | Ignores include inline reasons in JSONC |
| Combined | `npm run verify` | Chains all seven static gates | `build` + these run in `lint.yml` |

**CI**: `.github/workflows/lint.yml` runs Node `22.x`, `24.x`, `26.x`; `npm i -g npm@11.16.0`, `npm ci`, `npm run build --if-present`, then `typecheck:tests`, `typecheck:config`, `lint`, `format:check`, `lint:patterns`, `lint:deadcode`, `test:unit`. The three-Node matrix is why lockfile generation uses the oldest npm (see §3.5).

**ast-grep rules** (`ref/motions/.ast-grep/rules/`)—each exists because a real defect shipped:

- `editor-view-double-cm.yml`: flags `.cm.cm` in `src/` (CM6 `EditorView` vs CM5 adapter; caused 108 releases of silent no-ops); scope deliberately excludes `test/`, where `.cm.cm` is the sanctioned adapter path.
- `promise-owned-listener.yml`: event listener inside a `Promise` executor must have an abort/release path (shipped key leak in `getcharstr`).
- `unguarded-disposer-loop.yml`: cleanup loops must isolate exceptions (shipped `destroyState` skip/leak).
- `treesitter-handle-leak.yml`: `TreeCursor` must be deleted on all paths (shipped WASM use-after-free/segfault); flow-insensitive known limitation is documented in the rule note.
- `neovim-coordinate-boundary.yml`: routes host coordinates through `coordinates.ts` (shipped byte/UTF-16 leaks); exceptions tracked by `coordinate-boundary-rule.test.ts`.
- `solo-self-reported-success.yml`: flags an E2E `it()` whose only assertion is `toHaveProperty('success', true)` (shipped silent no-ops in `:changes`, `:edit!`, `:violations!`).

**Rule-writing discipline** (`ref/motions/CONTRIBUTING.md:53-72`): prove a new rule fires on a pre-fix file from git history (`git show <commit-before-fix>:...` into a scratch tree, then `ast-grep scan --rule ...`); remember `has` is direct-child unless `stopBy: end`, and `this.foo` is `property_identifier`. Suppressions must name an owning plan and the ignore directive must be the immediately preceding line (`CONTRIBUTING.md:84-94`).

**Knip limits** (`ref/motions/knip.jsonc`, `CONTRIBUTING.md:73-83`): catches unreferenced files/exports/types/deps, but not class members; dynamically named entries (`mocha`, `wdio-obsidian-reporter`, `@wdio/local-runner`, `puppeteer-core`, `nvim`) need reasoned ignores. `tsconfig.json` enables `noUnusedLocals` (catches unused private members), `strict`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`, `isolatedModules`.

**Why the test/config typechecks matter** (`ref/motions/tsconfig.test.json`, `tsconfig.config.json` comments): a broken test import previously passed typecheck/lint/format and failed only at runtime; `wdio.conf.mts`'s `afterTest` hook had 22 errors on first measurement. `typecheck:tests` includes `src/**/*.d.ts` and `src/types/globals.ts` so ambient `__DEV__`, `*.lua`, `*.wasm`, `*.json` declarations resolve. Specs cannot value-import `src/**/*.ts` (caused a dual-`VimApi` collision), so specs restate constants and pin them with unit tests.

### 2.2 Unit tests, golden/oracle tests, benchmarks, coverage

- **Framework/config**: Vitest 4 (`ref/motions/vitest.config.ts`): include `test/unit/**/*.test.ts`, benchmark include `test/bench/**/*.bench.ts`, `globals: true`, `setupFiles: ['test/unit/setup.ts']`, `define: { __DEV__: 'true' }`, alias `obsidian` → `test/unit/__mocks__/obsidian.ts`, plus `wasmBinaryPlugin()` and `luaTextPlugin()` from `test/helpers.ts` so unit tests can import bundled wasm/text assets.
- **Setup/mock**: `test/unit/setup.ts` defines a `window` proxy over `globalThis` when absent. `__mocks__/obsidian.ts` is a minimal hand-written surface (`View`, `MarkdownView`, `App`, `Modal`, `Notice`, `Plugin`, `Setting`, `SuggestModal`, `TFile`, `Platform`, `prepareFuzzySearch`, etc.)—enough to import source modules without an Obsidian runtime.
- **Layout/count**: 160 `.test.ts` files across `test/unit/{unit areas…, fengari, lua, picker, rpc, snippets, table, treesitter, util, vim, workspace}`; includes 23 fengari files (6 fork-specific + 17 upstream). Tests are small behavior-focused cases; e.g. `SmoothCursor` unit tests check snap/tick/smoothness/convergence with concrete numeric expectations.
- **Golden Neovim oracle** (`test/neovim/`): `test-definitions.ts` is the single source for both golden recording and E2E; 32 committed datasets in `golden-data/`; `deviations.ts` classifies known differences (`intentional`, `infra-limitation`, `upstream-bug`, `upstream-unsupported`, `recording-issue`); `test-wrapper.ts:169-174` throws `Missing golden case ...` instead of silently passing when neither golden nor deviation exists. Commands: `npm run test:neovim-record`, `NEOVIM_COMPARE=1 npm run test:e2e`, `npm run test:neovim-smoke`. Tier 1 specs use `testWithNeovim()`; viewport-dependent behavior uses ordinary tests because headless Neovim has no viewport.
- **Coverage report**: `npm run test:coverage` → `tsx test/coverage-report.ts` reads `test/neovim-command-index.yaml` and checks every referenced spec file exists; reports tracked/tested/pending/skipped/N-A and broken refs. `AGENTS.md` currently documents 427 commands tracked / 379 tested.
- **Benchmark**: `npm run test:bench` → `vitest bench`; `test/bench/matcher.bench.ts` benchmarks `createUFuzzyMatcher` vs `createObsidianMatcher` over generated 1k/5k/10k item sets and query strings. Separate from correctness specs.
- **Shape guards**: `test/unit/spec-shape-guards.test.ts` parses specs/source to catch hand-written plugin casts that claim non-existent members (a spec passed 12 tests against invalid Lua because its cast included a member that never existed).

**How unit tests catch vacuity/regression:** typed assertions and explicit expected values; lint rules (`expect-expect`, `valid-expect` with `alwaysAwait`, `no-conditional-expect`, `no-standalone-expect`, `no-identical-title`, `no-focused-tests`); the negative-control requirement for every new/modified test; golden case enforcement and deviation registry; fixtures that deliberately avoid masking the product (see `test/fixtures/nvim/init.lua` comment: swapfiles were removed from the fixture because they hid a real user bug); explicit negative-control records (e.g. `test/unit/lua/key-broker.test.ts`, `vim-v-context.test.ts` end with a control that flips if the fix is reverted; `test/fixtures/neovim-coordinate-controls.md` and `test/specs/rpc-*-negative-controls.md` record sabotage mutations, exact command, observed actual/expected, exit status, restored green result).

### 2.3 E2E stack: WebDriverIO + wdio-obsidian-service

**Setup** (`ref/motions/wdio.conf.mts`):

- WebdriverIO v9 + Mocha, `services: ['obsidian']`, reporter `obsidian`, `cacheDir: '.obsidian-cache'`.
- Capability `browserName: 'obsidian'`, `browserVersion: '1.13.7'`, `vault: 'test-vault'`, `installerVersion: process.platform === 'win32' ? 'latest' : 'earliest'` (Windows `earliest`/1.5.8 installer crashes GPU every ~2.3 s on current runner image; latest installer recorded no crashes).
- Test plugins disabled by default via `wdio:obsidianOptions.plugins` (own `'.'` plus `omnisearch`, `obsidian-tasks-plugin`, `dataview`, `obsidian-meta-bind-plugin`, `open-tab-settings` disabled; the last is enabled only by its spec). Pinned third-party Lua plugins come from `test/fixtures/test-plugins.json` (github repo + 40-char commit SHA + files/dirs), fetched by `scripts/fetch-test-plugins.sh` into ignored `test-vault/lua/...`; missing fetched fixtures are skipped with `fs.existsSync` + `this.skip()` so one fetch failure does not produce 20 misleading assertions.
- **Build-before-test trap**: `test:e2e` = `npm run build:ci-test && wdio run ./wdio.conf.mts`. A bare `npx wdio run` does not rebuild `main.js`; source changes are absent and failures look like the fix not working (or a sabotage negative control wrongly passes). `build:ci-test` is esbuild-only and does **not** typecheck; `npm run build` runs `tsc` first.
- **Focus/modal recovery** (worth copying conceptually): `onPrepare` deletes committed `test-vault/.obsidian/workspace.json`; `beforeSuite` calls CDP `Page.bringToFront`, then `waitUntil(() => browser.execute(... document.hasFocus() ...))` and tries Electron `remote.getCurrentWindow().focus()`, because an unfocused window makes CM6/Live Preview render differently (8/8 cold macOS failures correlated with `document.hasFocus() === false`); then toggles the plugin's Vim mode off/on to catch toggle regressions. `beforeTest` monkey-patches `Modal.prototype.open/close` to track live modal instances. `afterTest` logs `FAILDIAG {...}` with `docHasFocus`, `cmFocused`, active element, callout/fold/canvas counts, reduced motion, doc length, viewport, notices; then removes overlays/notices, dispatches Escape to picker input, clicks modal close buttons, sends `<Esc>` if vim insert/visual, verifies no `.vim-motions-picker`/modal/overlay remnants, and calls `close()` on tracked modals in a second pass. Helpers note that removing modal DOM without `close()` leaves Obsidian `Scope` on the keymap stack and eats the next test's first keystroke.
- **Execution/CI** (`ref/motions/.github/workflows/e2e.yml`): `discover` job finds specs, excludes `rpc-latency.e2e.ts` and `rpc-connect-cycle.e2e.ts`, round-robin distributes up to `MAX_SHARDS=36` with stable `{index, specs}` names; `e2e` job runs in GHCR `e2e-runner` image (`ref/motions/.github/docker/e2e-runner/Dockerfile`: Ubuntu 24.04, Xvfb, herbstluftwm, Node 24, pinned Neovim 0.12.5, Electron libs), starts Xvfb + herbstluftwm with readiness polling, fetches test plugins, builds `build:ci-test`, caches `.obsidian-cache`, runs `npx wdio ... --spec ...`; on failure `node scripts/report-e2e-failures.mjs e2e.log "<label>" >> $GITHUB_STEP_SUMMARY`. Linux container uses `--shm-size=2g`, `DISPLAY=:99`.
- **Cross-platform**: `e2e-cross-platform` runs macOS/Windows shards, Node 24, 40-min timeout, `CSC_IDENTITY_AUTO_DISCOVERY=false`; Windows retries up to 3 times only on `EPERM` (file-lock during Obsidian installer rename) and explicitly exits nonzero if all retries fail (a prior loop exhausted retries and reported green).
- **Non-blocking latency**: `e2e-latency` runs `rpc-latency.e2e.ts` only, writes p50/p95/p99 per condition + delay control to the job summary via `scripts/report-latency.mjs`, emits `::warning::` on failure, always exits 0. Documented as trend, not threshold, because shared runners move percentiles (~cf. certified local figures in `docs/features/neovim-backend.md`).
- **Failure reporting**: `scripts/report-e2e-failures.mjs` strips ANSI, collects `✖` titles and `Error/AssertionError/TimeoutError` + `Expected`/`Received`/`Number of calls` lines; if a session-level abort produces no test titles, falls back to the last 15 non-empty log lines.
- **Flake investigation**: `.github/workflows/e2e-stress.yml` (`workflow_dispatch` with `spec`, `iterations`, `parallel`, `variant`, `os`) repeats one spec/shard N times, counts pass/fail, extracts diagnostic markers (`FOLDTRACE`, `CURSORENV`, `RPCCYCLES`, ...), uploads traces/failing-tests, and tails `/tmp/nvim-debug.log`; used to characterize cold-start failure rates and isolate the first breaking test. `ref/motions/test/flaky-inventory.md` rules: every intermittent failure is test-side or product-side (environmental conditions are still test-side if unasserted/unskipped); **no entry may terminate at "flaky"**; classification needs a root cause or forced failure; forcing failure comes before fixing; a fix is proven by the forcing probe going green. Inventory rows record observed platform/rate/status, including resolved product/test/environment cases and a few still "Unknown" rows with evidence.
- **Local Linux execution**: `nix develop` provides pinned tools and `e2e-headless <command>` (`ref/motions/flake.nix`): private Xvfb display `:90-:99`, herbstluftwm (window manager required because Chromium starves `requestAnimationFrame` for unmapped windows; real-key specs need focus), clears `WAYLAND_DISPLAY`, runs at `-dpi 96`; this keeps Obsidian windows off the user's desktop. Bare `npm run test:e2e` on Linux needs Xvfb/herbst; ChromeDriver mismatch is fixed by using the Nix shell, not installing ChromeDriver globally.

**Local fixtures**: committed `test-vault/` (`Welcome.md`, `Target.md`, `.obsidian/{app,community-plugins,core-plugins,hotkeys,workspaces}.json`, `fixtures/{hint-mode,jump-list,table-nav}/...`); `build:dev` copies `main.js`, `manifest.json`, `styles.css` into `test-vault/.obsidian/plugins/vim-motions/`; `.gitignore` excludes generated plugin files, `.obsidian-cache/`, fetched Lua plugin dirs, and generated `test/fixtures/nvim/lua/`.

**E2E helper API** (`ref/motions/test/helpers.ts`, ~46 KB): strict helpers throw with context when no `MarkdownView` (rather than returning defaults): `setupEditor`, `vimKeys`, `vimRawKeys`, `vimHandleKeys`, `vimHandleKeysSync`, `getCursorPos`, `getEditorValue`, `getSelection`, `getVimMode`, `getRegisterContent`, `sendVimEscape`, `loadSingleFileWorkspace`, `loadTwoFileWorkspace`, `handleEx` (returns `unknownCommand`, `dispatchedCommands`, messages), `getWorkspaceSnapshot`, `getVimMarkLetters`, `getInfoModalTitles`, `ensureLivePreview`/`ensureSourceMode`, `setPluginSetting`, `setPluginSettingAndReload`, `unsupported`, `deviation`, etc. Many use `waitUntil` to verify a state change, not a fixed pause. Documented rules: open `Welcome.md` in `before` (CI starts with no file open); outer-scope variables are unavailable inside `executeObsidian`; use `editor.focus()`, not a DOM click; `<`/`>` cannot reliably be sent through `browser.keys`/`Vim.handleKey`; assert a modal is absent before and present after, and close modal instances (not just DOM) to avoid leaking the `Scope`; don't assert on-disk content for save commands because Obsidian autosave masks broken `:w` (assert `handleEx().dispatchedCommands`); use `.workspace-leaf.mod-active .cm-editor` when querying active DOM.

**Failure diagnostics/traps**: `wdio.conf.mts` raises `connectionRetryTimeout` to 180 s so a busy renderer does not surface as a transport error in an unrelated hook; `afterTest` diagnostics are guarded so a probe failure does not replace the test failure; `test/specs/rpc-latency-negative-controls.md` etc. record measurement controls. Documented traps include: a browser-side result carrying truthy `error` is interpreted by WebdriverIO as a W3C error and thrown (name the result field `failure`); `$$(...)` is not awaitable as an array (`await $$(sel).getElements()`); `browser.reloadObsidian({ vault })` wipes vault writes while `browser.reloadObsidian()` reboots in place; Obsidian-owned keys are captured before the editor and look like missing features (pick unbound chords); a subagent must bound each `wdio` call (≤10 specs, explicit 900 s bash timeout) and check orphan processes after aborts.

**Limits of this stack** (why not to copy wholesale): each spec launches a fresh Obsidian; ~23 s/spec normally, ~36 s/spec for heavy suites; `AGENTS.md` says the full suite took 1:26:49 on 2026-09-07 and warns that figure is old (and its spec count is stale); CI shards are sized for ~36 runners and 256-job GitHub caps; ChromeDriver/Electron coupling requires Nix; Windows has installer/EPERM quirks; headless Neovim cannot verify viewport behavior; DOM timing/focus issues are common enough that the suite has a flake inventory and stress workflow. It is a mature high-parity Vim plugin, not a template for a ~25 s isolated CLI harness.

### 2.4 Negative-control / issue-repro methodology

From `.agents/skills/negative-control/SKILL.md` and `issue-repro/SKILL.md`, with enforcement in `CONTRIBUTING.md:709-716`:

- **Applies to every new or modified test**—unit, E2E, golden—not only issue repros. "Passing is not evidence; failing on demand is."
- Control order: **red first** (test must fail before fix, for the expected reason, not import/timeout/syntax error) → **sabotage the subject** (invert comparison, return constant, delete protected line; run, observe failure, restore, re-run green) → **invert assertion** (weakest; proves assertion executes only).
- **Evidence must be concrete**: actual vs expected values or delta (e.g. "fold ends at offset 21 instead of 12"), not "it failed".
- **Vacuity checklist**: assertion holds for any implementation; test never calls subject; name claims behavior not asserted; only `toBeDefined`/`toBeTruthy`/`not.toThrow`; mock path unused; setup silently no-op; unawaited async assertion; assertion inside never-run branch; expected value produced by same code under test. If a test cannot be made to fail, delete or replace it and say which.
- **Lint is necessary, not sufficient**: `expect-expect` trusts helpers named in `assertFunctionNames` without inspecting them. Never add `expect(true).toBe(true)`, an `eslint-disable`, or widen `assertFunctionNames` to quiet a test-quality finding; never weaken assertions or delete a failing test to get green.
- **Issue repro workflow** (`issue-repro/SKILL.md`): read full issue (body + comments); extract initial state, exact keys/action, expected vs actual, settings/mode; choose Tier 1 (`test/specs/vim-builtin/` + `testWithNeovim()`/definitions/golden re-record) or Tier 2 (`test/specs/`); write a test that asserts the **correct** behavior and **fails before the fix**; if it passes unfixed, rewrite it; fix minimally without refactoring; verify test fails before/passes after, run `npm run test:unit` and related specs; report issue, root cause, files, test name, before/after results. It also requires recording the concrete failure (wrong reason is not a repro) and running the vacuity checklist.
- **Flake methodology** (`test/flaky-inventory.md`): forcing a failure must precede fixing; N green runs do not prove determinism; a fix is proven only when the forcing probe goes green; classify test-side vs product-side with evidence.

## 3. General engineering and tooling

### 3.1 Dev loop and runtime invariants

- `npm run dev` watches with esbuild; `npm run build:dev` rebuilds with `__DEV__: true`, inline sourcemaps, and copies `main.js`/`manifest.json`/`styles.css` into `test-vault/.obsidian/plugins/vim-motions/` (`ref/motions/esbuild.config.mjs`).
- **Do not use `npm run build` for manual testing** (`CONTRIBUTING.md:95-104`): production strips `__DEV__` assertions and minifies. `__DEV__` is injected by esbuild (`define: { __DEV__: prod ? 'false' : 'true' }`).
- Runtime invariants (`src/util/invariant.ts`, `CONTRIBUTING.md:652-658`, `AGENTS.md:220`): `invariant(condition, msg)` always runs, logs + Notice (5 s cooldown, max 200 stored), type-narrows; `devAssert` runs only when `__DEV__`. Violations are inspectable with `:violations` (or `:viol` alias, `src/workspace/commands.ts:1333`); neither throws.
- `build:ci-test` is a third esbuild mode used by E2E; `esbuild.config.mjs` exits after one rebuild for `prod || ciTest` (does not watch).

### 3.2 Release, version, changelog automation

- `npm version <x.y.z>` runs the `version` lifecycle script (`node version-bump.mjs && git add manifest.json versions.json`). `version-bump.mjs` requires `npm_package_version`, throws if run directly (otherwise it wrote an empty manifest and `"undefined"` key), updates `manifest.json`, `versions.json[version] = minAppVersion`, `package.json`, and inserts `## [<version>] - YYYY-MM-DD` after `## [Unreleased]` in `CHANGELOG.md`. `justfile` wraps `bump`, `tag`, `check`, `lint`; `just bump` runs lint, `npm_package_version=… node version-bump.mjs`, `npm i -D`, Prettier.
- Release workflow `.github/workflows/release.yml` triggers on any tag push, uses `obsidianmd/obsidian-workflows@v1` with `mode: release`, `GITHUB_TOKEN`, and permissions `contents: write`, `id-token: write`, `attestations: write`. Release rules (`AGENTS.md:335-342`): manifest SemVer, tag exactly matches `manifest.json` with no leading `v` (also `.npmrc` `tag-version-prefix=""`), attach `manifest.json`, `main.js`, `styles.css`; update community catalog after initial release.
- `CHANGELOG.md` follows Keep a Changelog plus project sections; `AGENTS.md:343-352` requires order `Added → Changed → Removed → Fixed → Tests → Documentation`, at most one of each per release, and warns that inserting a heading mid-list re-parents entries and ships mislabeled docs (docs workflow publishes it verbatim). Entries name issue links and `- Plugin:` / `- Fork:` / `- Styles:` file bullets.
- `.agents/skills/release/SKILL.md` deliberately **only** updates `docs/index.md` "What's new in X.Y.Z" from the already-updated CHANGELOG; it forbids running `just check/bump/tag`, editing manifest/versions/package/CHANGELOG, or committing/tagging—the user owns those steps.

### 3.3 Docs routing and generation

- 45 markdown pages under `ref/motions/docs/` deployed by Quartz v5 via `.github/workflows/docs.yml` and `quartz-community/action@v1`; `quartz.config.yaml` uses `extends: default` with overrides.
- `docs.yml` triggers on `docs/**`, `quartz.config.yaml`, `quartz/**`, `CHANGELOG.md`, `KNOWN_LIMITATIONS.md`; before build it **generates** `docs/reference/changelog.md` from root `CHANGELOG.md` and `docs/reference/known-limitations.md` from root `KNOWN_LIMITATIONS.md`, prepending frontmatter. These generated pages must never be edited manually (`update-docs/SKILL.md`).
- `AGENTS.md:403-483` defines change-to-page routing and page ownership by feature area; keybinding tables are single-sourced in `reference/keybindings.md` and transcluded (`![[keybindings#Section]]`); every page requires frontmatter (`title`, `description`, `tags` from a fixed set) and content style conventions.
- `.agents/skills/update-docs/SKILL.md` treats docs as part of completion: always check `CHANGELOG.md`, `AGENTS.md`, `CONTRIBUTING.md`, `KNOWN_LIMITATIONS.md`, `README.md`, and routed `docs/` pages; always add a `### Documentation` CHANGELOG section last listing every doc touched; keep AGENTS/CONTRIBUTING file trees synchronized; mark fixed limitations with `~~strikethrough~~`; match existing style rather than restructuring unrelated sections.

### 3.4 Platform / TypeScript / esbuild floor

- `tsconfig.json` and `esbuild.config.mjs` both target `ES2021`; `tsconfig.json` lib is `["ES2021", "DOM"]`; `AGENTS.md:9-37` says do **not** raise it: `manifest.json` has `isDesktopOnly: false`, so the WebView is the floor—Android 5.1 is the binding constraint (still Play Store minimum) and iOS 15 is below Safari 16.4. At `es2022` esbuild emitted 8 `static {}` blocks (need Safari 16.4). Do not use TC39 explicit resource management (`using`, `await using`, `Symbol.dispose`, `DisposableStack`): WebKit/iOS WKWebView cannot parse native `using`, downlevelled `using` needs an unverifiable polyfill, and `DisposableStack` costs ~17 kB gzipped. Use `runCleanups` (`src/util/cleanup.ts`), `Component.register*`, or single-owner-with-abort (precedent `src/lua/key-broker.ts`).
- ESLint `import/no-nodejs-modules` applies to `src/` only (tests/config/tooling may use Node); test blocks use type-unaware config because tests sit outside `src/**/*.ts`.
- Three TypeScript configs with separate responsibilities (source / tests / root config+scripts), each extends the base and includes ambient declarations needed; `tsconfig.config.json` explicitly uses `moduleResolution: "nodenext"` for `.mts` and `allowJs/checkJs` for `.mjs` scripts.

### 3.5 Dependencies, forks, lockfile policy

- Package manager: **npm** requires stack; `package.json` has 5 runtime deps, peer deps on `@codemirror/{language,state,view}`, and devDeps for typecheck/lint/format/test/build/docs scripts.
- Forks are consumed as **npm aliases** to registry packages: `"@replit/codemirror-vim": "npm:@saberzero1/codemirror-vim@^6.4.20"` and `"@codemirror/autocomplete": "npm:@saberzero1/codemirror-autocomplete@^6.20.3"`, so source import specifiers stay unchanged; `overrides` and `pnpm.overrides` pin CodeMirror singletons. `AGENTS.md` requires registry sources (not git URL/local path) because npm 12 `allowScripts` blocks install scripts from non-registry sources; forks publish via OIDC trusted publishing from `publish.yml` (filename is the trusted-publisher key) and only when the fork's `package.json` version is bumped.
- **Lockfile policy** (`CONTRIBUTING.md:25-41`): CI runs `npm ci` on Node 22/24/26 (npm 10, 11, 11); a lock generated by npm 11/12 can be rejected by npm 10 (`EUSAGE Missing: ...`). After dependency changes, regenerate with the oldest npm and verify all three:
  ```bash
  npx -y npm@10 install --package-lock-only
  npx -y npm@10 ci --dry-run
  npx -y npm@11 ci --dry-run
  npx -y npm@latest ci --dry-run
  ```
- `package.json` has `allowScripts` allowlist for `@ast-grep/cli` and `esbuild`; Node matrix in CI is 22/24/26, `flake.nix` devShell uses Node 26, Docker runner Node 24.

### 3.6 Issue templates and repo hygiene

- `.github/ISSUE_TEMPLATE/bug_report.yml` demands preflight checks (checked `KNOWN_LIMITATIONS.md`, searched issues, built-in Vim mode disabled), plugin version (`:version`), Obsidian version, platform, description, steps, optional `.obsidian.vimrc`, `init.lua`, and other Vim-related plugins. Also feature request, general template, config, FUNDING, LICENSE, `.editorconfig` (4 spaces, single quotes, LF), `.prettierignore`, `.gitignore`, `.npmrc`.
- No Dependabot config was present in `.github/`. Commit subjects use conventional prefixes (e.g. `feat:`, `fix(rpc):`, `docs(ci):`).

### Generic vs Vim-Motions-specific

| Practice | Verdict |
| --- | --- |
| Separate typecheck configs for src/tests/config; test lint rules; negative-control rule; issue-repro test-first; changelog + bump guard; docs routing; issue templates; pinned tool versions; lockfile oldest-tool policy | **Generic**—transferable to any TypeScript/Obsidian plugin with adaptation |
| ast-grep rules for `.cm.cm`, Neovim coordinate boundary, tree-sitter cursor leaks; Neovim golden datasets/deviation registry; `:violations` invariants; dual-vim settings rules; fork alias publishing | **Vim-Motions-specific** (defect-driven; copy the *method*—write rules only after a shipped defect—not the rules) |
| WDIO + `wdio-obsidian-service`, 36-shard CI, macOS/Windows sharding, Xvfb/herbstluftwm Nix helper, GHCR runner, e2e-stress | **Specific to its scale and stack**; concepts (fixtures pinned by SHA, focus/modal recovery, failure diagnostics, flake stress) transfer, machinery does not |
| Quartz docs site + generated changelog/limitations pages | **Specific**; single-source generation and routing tables transfer if Omux grows root changelog/limitations |

## 4. Agent-specific tooling

### 4.1 `AGENTS.md` map (ref/motions)

`ref/motions/AGENTS.md` is 592 lines / ~127 KB of long lines; use headings and targeted reads rather than loading it whole.

| Lines | Section | What it gives agents |
| --- | --- | --- |
| 1-8 | Project overview | Plugin entry point `src/main.ts` → `main.js`; release artifacts |
| 9-37 | Environment & tooling | Node/npm/esbuild; **ES2021/Android WebKit floor**; no `using`/`Symbol.dispose`; obsidian-typings boundaries; fork alias rules; fengari/Lua/tree-sitter/coordinate contracts; many measured traps |
| 38-48 | Parity target | Neovim by default; Obsidian-specific deviations need measurement + recording |
| 49-83 | Dual-vim architecture; install/dev/prod commands | Built-in Vim stands plugin down; bundled fork/bridge; build commands |
| 84-112 | Linting and verification gates | Seven gates; why `typecheck:tests`/`typecheck:config` exist; strict `tsc` results; `$$` typing, `reloadObsidian({vault})`, `{error}` result, spec casts, tree-sitter/editor traps |
| 113-195 | File & folder conventions | Ownership map for `src/**`, what each subsystem owns; externalized API notes |
| 196-209 | Manifest rules | Stable plugin id/version/minAppVersion etc. |
| 210-321 | Testing | Manual (`build:dev`, `:violations`); automated WDIO (focus, sharding, plugin pre-fetch, ChromeDriver/Nix, build-before-test trap, bounded subagent runs, orphan cleanup); Neovim golden; test organization; Tier 1 recipe |
| 322-370 | Commands/settings, versioning/releases, security, UX, performance, coding | Dual settings tab rule; release tag/artifacts; privacy/no remote code; UI copy; performance |
| 382-387 | Mobile | `isDesktopOnly`/mobile constraints |
| 388-402 | Agent do/don't | Stable command IDs, defaults/validation, idempotent cleanup, no unannounced network/cloud |
| 403-483 | Documentation maintenance | Quartz build, change-to-page routing table, page ownership table, transclusion, frontmatter, content style |
| 484-577 | Common tasks | Code organization, add command, persist settings, register listeners safely |
| 578-585 | Troubleshooting | Plugin not loading, commands missing, settings persistence, mobile |
| 586-592 | References | Obsidian sample plugin, API docs, policies, style guide |

Agent-relevant behavior encoded there: verify commands and gate rationale; read code/tests before claims; treat docs that conflict with source as a discrepancy to report, not silently update; use strict helpers; don't invent conclusions from stale docs; identify platform constraints before choosing syntax; isolate private Obsidian APIs; keep tests/behavior first.

### 4.2 `.agents/skills/*` playbooks

| Skill | Trigger | Required workflow | Hard boundaries / traps it encodes |
| --- | --- | --- | --- |
| `negative-control` (`SKILL.md`) | Any new/modified test, or "verify the fix" | Red first → sabotage → invert; record concrete actual/expected; restore and re-run; run vacuity checklist | No tautologies, unused mocks, no-op setups, unawaited assertions, conditional assertions, expected-value-via-subject; never silence with `eslint-disable`, enlarge `assertFunctionNames`, weaken assertions, or delete failing tests; if test can't fail, delete/replace and say so |
| `issue-repro` (`SKILL.md`) | GitHub issue URL/number, "fix #123" | Read full issue → write E2E reproducing **correct** behavior → confirm fails before fix → minimal fix → pass + unit/related specs → report root cause/test/evidence | Must fail before fix for the right reason; must not encode buggy behavior; don't refactor during fix; use helpers (`setupEditor`, `vimKeys`, `handleEx`, etc.); close modals; use `waitUntil`; Tier 1 needs `test-definitions.ts` + golden re-record; run vacuity checklist |
| `release` (`SKILL.md`) | "release X.Y.Z"/"ship it"/"update What's new" | Read CHANGELOG entry for version → condense 4–6 user-facing bullets → replace `What's new in X.Y.Z` in `docs/index.md` → verify old section fully replaced; remind user to review, commit, `just tag` | User already ran `just check`/`just bump`; agent must not run/tag/commit or edit CHANGELOG/manifest/versions/package; match existing style, wikilinks, keep changelog footer; omit purely internal CI/AGENTS changes |
| `update-docs` (`SKILL.md`) | "update docs", after any behavior/architecture/settings/keybinding/Lua/API/test-infra change | Classify change → check all six categories (`CHANGELOG`, `AGENTS`, `CONTRIBUTING`, `KNOWN_LIMITATIONS`, `README`, routed `docs/` pages) → read current state → update matching style → verify consistency | Always add `### Documentation` last to CHANGELOG; include issue links and Plugin/Fork/Styles bullets; keep AGENTS/CONTRIBUTING file trees synchronized; do not edit generated `docs/reference/{changelog,known-limitations}.md`; do not fabricate entries; don't reformat unrelated sections |

**Reusable agent lessons**:

1. Make failure proof procedural, not advisory: define red-first/sabotage and the vacuity checklist, and require recorded actual/expected evidence.
2. Route work explicitly: issue bug → failing E2E first; feature → unit/E2E + docs routing; release → only docs/index, user owns release commands.
3. Put traps next to the command that hits them (e.g. bare `wdio` doesn't rebuild; `reloadObsidian({vault})` wipes writes; modal DOM removal leaks `Scope`), so future agents avoid re-discovering them.
4. Keep test helpers strict (throw with context instead of returning defaults) and assertion surfaces real (state/DOM/`handleEx` results, not fabricated success flags).
5. Bound long-running commands and clean up child processes/temp dirs; never let one aborted run strand Obsidian/ChromeDriver.
6. Keep ownership boundaries explicit: in Omux's sprint, lanes edit only owned files/worktrees, report commands/results/LOC/risks, and acceptance lanes may be expected to fail on base for the intended bug (no weakened assertions).
7. Beware documentation scale/drift: `AGENTS.md`/`CONTRIBUTING.md` are rich but occasionally stale (e.g. spec count; historic anecdotes); verify current behavior against source/tests and report discrepancies.

## 5. Current Omux comparison and transferable playbook

### 5.1 Omux current state (HEAD `688ef8e`)

| Area | Current Omux reality | Gap / note |
| --- | --- | --- |
| Commands (`omux/package.json`) | `bun run check` (`tsc --noEmit -skipLibCheck`, src only); `bun run build` (check + esbuild production); `bun run test` (`bun test --path-ignore-patterns='old/**' tests/unit`); `bun run verify:fast` = `build && test`; `bun run verify` = `verify:fast`; `bun run test:e2e` = `bun tests/e2e/run.mjs` (**no build**); `bun run bench`; `install:vault`; `deploy` | No CI; `test:e2e` has the same stale-`main.js` trap as ref; docs claim nonexistent `verify` scope |
| Static gates | Only `tsc` on `src/**/*.ts`; `tsconfig.json` `lib: ["ES2024","DOM"]` while esbuild target is `es2021`; tests/config/scripts unchecked; no ESLint/Prettier/ast-grep/knip | Align lib with esbuild; add typed/config checks and quality gates incrementally; `noUnusedLocals` absent |
| Unit tests | 7 `.test.ts` files / 23 tests using `bun:test` `describe`/`test`, importing `src/**` directly; no runtime mocks needed; `old/` excluded | Good runner choice; add negative-control/vacuity rules and coverage for storage/fault lanes |
| E2E harness (`omux/tests/e2e/harness.mjs`, `run.mjs`) | Custom isolated headless Obsidian CLI: temp `vault/profile/rt/home`, copies `manifest.json`/`main.js`/`styles.css`, generated seeded fixture (`mulberry32` in `tests/support/fixtures.mjs`), Electron `app.asar` launch with `--ozone-platform=headless --disable-gpu`, `ELECTRON_IS_DEV=0`, `ELECTRON_FORCE_IS_PACKAGED=true`, CLI `eval`/`command`, timing artifacts (`artifacts/e2e-timings-*.json`, `.log`), kills process group + deletes temp on success, keeps temp on failure | Keep this harness; add failure screenshots/DOM/error-bundle artifacts; build-before-e2e fix; split 1,604-line `core.mjs` later |
| E2E coverage | 34 cases in `tests/e2e/suites/core.mjs` + 3 in `startup.mjs` with `node:assert/strict`, generated fixture, fault injection (sidebar apply failure and partial failure), persistence/mirror assertions, model+DOM/scroll/focus checks | Good practical coverage; single fail-fast assertion script means rest of suite stops; no flake inventory/negative-control record yet |
| Smoke/bench | `tests/smoke/run.mjs` duplicates launcher and defaults to live-vault backup/workspace paths (`OMUX_OLD_DATA`/`OMUX_OLD_WORKSPACES`); `tests/smoke/migration-old.mjs`; `tests/bench/run.mjs` deterministic seed 1 (8 workspaces/6 tabs/3 presets/12 notes), median/p95 `load`/`select` + errors → artifacts; `tests/bench/workspace-switch/` is local untracked work | Make smoke fixture/env-only and reuse harness; keep bench manual, not a gate |
| Docs | 16 lean markdown docs; `AGENTS.md` accurate (~5 KB) with isolation rules, docs map, ref/private-API boundary; `docs/sprint/26.12.22 refactor2/*` defines lanes, ownership, merge review, completion report, and test-first lane 04 | Fix stale `docs/architecture/development.md` (lines 8-9, 28, 32-34, 51, 55); update `docs/sprint/26.12.22 refactor2/rewrite/testing.md` status; add a small routing/testing section instead of copying 127 KB |
| Build/dev | `esbuild.config.mjs`: dev watch only, no `__DEV__`, no dev copy; production minify/sourcemap off; `build` runs `tsc`; `main.js` ignored; `src/styles.css` source copied to root `styles.css` at build; `manifest.json` tracked; local install/deploy scripts target live vault paths and are ignored | Keep zero runtime deps; add test build mode or at least ensure e2e builds; do not use deploy scripts in tests |
| Platform/deps | Zero runtime deps; devDeps 4 (`@types/node`, `esbuild`, `obsidian`, `typescript`); `manifest.json` `isDesktopOnly: false`, `minAppVersion: 1.16.0`; `bun.lock` tracked 9.2 KB; `.npmrc` `tag-version-prefix=""`; versions.json one entry | Align ES2021 lib; document mobile/WebView floor; no release/changelog automation yet |

### 5.2 Side-by-side summary

| Dimension | Vim Motions | Omux | Transfer decision |
| --- | --- | --- | --- |
| Static verification | 7 blocking gates + 3-node CI matrix | 1 `tsc` on src; no CI | Adopt typecheck tests/config first, then lint/format/patterns; add CI when hosted |
| Unit tests | Vitest, mocks, 160 files, benchmarks, coverage YAML, golden oracle | `bun:test`, direct source imports, 7 files | Keep Bun; adopt test-quality rules, add missing pure-module tests |
| E2E | WDIO, committed vault + pinned plugins, 271 specs/36 shards, focus/modal recovery, diagnostics | Custom CLI harness, generated vault, ~25 s, 37 cases, timing artifacts | Keep custom harness; adopt self-building E2E, failure diagnostics, flake policy, fixture hygiene |
| Release/docs | `version-bump`, `just`, tag workflow, Quartz, generated reference pages | Lean docs, stale dev/testing pages, single version | Adopt bump/changelog when releasing; route docs without Quartz |
| Agent tooling | Huge AGENTS + 4 skills with enforced evidence/routing | Concise AGENTS + sprint lane specs + worktree protocol | Keep lean; add negative-control/update-docs guidance; keep lane discipline |

### 5.3 Prioritized adoption playbook

#### Do soon (small, high value)

1. **Make E2E self-building and fix stale commands/docs.**
   - Change `omux/package.json`: `"test:e2e": "bun run build && bun tests/e2e/run.mjs"` (or add `"build:test"` esbuild mode with non-minified output/sourcemap if debugging needs it). This mirrors `ref/motions`' `test:e2e` and eliminates the stale-`main.js` trap.
   - Update `omux/docs/architecture/development.md` to the real commands (`build`, `verify:fast`, `test:e2e`, `bench`, `install:vault`), remove `test:sidebar`/`tests/sidebar/`, describe unit tests as `bun:test` importing `src/**` directly, and remove the stale "zero registered tests" limit. *(Done; current layout is in that doc.)*
   - Update `docs/sprint/26.12.22 refactor2/rewrite/testing.md` "Current status"/remaining work so it does not claim the tests/sidebar layout or older suite shape.
2. **Make smoke isolation-safe.** `tests/smoke/run.mjs` currently defaults `OMUX_OLD_DATA` and `OMUX_OLD_WORKSPACES` to live-vault paths. Require explicit fixture paths (or copy a sanitized old-data fixture into the repo) and reuse `createE2EHarness` setup instead of duplicating launch code. Add a `test:smoke` script only if it can run from tracked fixtures.
3. **Close the test/config typecheck hole.**
   - Add a `tsconfig.tests.json` (or `.json`) covering `tests/unit/**/*.ts` with Bun types (e.g. add `@types/bun` devDependency, or another type-only route if no new dep is desired) and a `tsconfig.config.json` with `allowJs`/`checkJs` for `esbuild.config.mjs` and scripts/tests as cleaned; wire `typecheck:tests`/`typecheck:config` into `verify:fast`.
   - Align `omux/tsconfig.json` `lib` to `["ES2021", "DOM"]` to match `esbuild.config.mjs` target `es2021`; consider `noUnusedLocals` after measuring current errors.
4. **Adopt the test-quality contract in Omux.**
   - Add a short `Testing rules` section to `omux/AGENTS.md` (or `.agents/skills/negative-control/SKILL.md` if creating skills): failing proof first (red-first/sabotage/invert), vacuity checklist, concrete actual/expected evidence, never weaken/silence/delete failing tests. Point to `tests/support/fixtures.mjs` and the E2E harness for isolation.
   - For new/changed E2E assertions, record negative controls (e.g. `tests/negative-controls.md` or per-suite markdown) following the ref's `rpc-*-negative-controls.md` pattern.
5. **Add failure diagnostics and a flake rule now, while E2E is small.**
   - On E2E failure, `run.mjs` already prints timings and keeps the temp dir; add saved `artifacts/failure-<stamp>.{png,json,log}` with error bundle (`p.getErrorBundle()`), visible DOM/sidebar/leaf summary, current workspace/preset, launch log tail (custom harness can capture via CLI/eval or CDP; no need for WDIO). Preserve `ctx.cleanup(true)` behavior.
   - Create `omux/tests/flaky-inventory.md` (or `docs/testing/flaky-inventory.md`) with the reference's four rules: test-side vs product-side only, no terminal "flaky", classification needs root cause or forced failure, forcing probe precedes fix; track platform/rate/evidence.
6. **Add a minimal static+unit CI workflow when the repo is on GitHub** (`origin` is `git@github.com:sie-sh/omux.git`, but there is no `.github/`). Proposed `.github/workflows/ci.yml`: setup Bun pinned, `bun install --frozen-lockfile`, `bun run verify:fast`; keep E2E local/self-hosted because the harness requires system `/usr/bin/obsidian`, `/usr/lib/obsidian/app.asar`, Electron 43 and headless GPU flags.

#### Do next (bigger, after the above)

1. **Add lint/format/dead-code/pattern gates with the right scope.** Prettier pinned config/scripts; ESLint flat config using `typescript-eslint` (type-aware `no-floating-promises`/`await-thenable`) and `eslint-plugin-obsidianmd` for `src/`, with `import/no-nodejs-modules` on `src/`; a `lint:patterns` ast-grep rule set only for defects Omux has actually shipped (e.g. swallowed persistence/mirror failures, unguarded disposer loops), each proven against a pre-fix commit. Add `knip` only once exports/scripts grow; its config should carry reasons like `ref/motions/knip.jsonc`.
2. **Split and harden the E2E suites.** Split `omux/tests/e2e/suites/core.mjs` (1,604 lines) by product area (`workspaces`, `sidebar`, `picker`, `hud`, `settings`, `faults`, `startup`) per the plan already in `docs/sprint/26.12.22 refactor2/rewrite/testing.md` and `docs/sprint/26.12.22 refactor2/lane-04`; make one failing case not mask the rest (continue cases and report per-case status), and wrap setup/monkeypatch restoration in `finally` (lane 04 already requires this). Replace fixed sleeps with `ctx.waitFor` phase predicates where practical. Keep `ctx.time` timing artifacts.
3. **Complete fixture/determinism policy.** Keep seeded generated fixtures (`mulberry32`, reported seed) and add pinned third-party sidebar test plugin fixtures only when a concrete compatibility case needs them (manifest with commit SHAs, fetch script with retries, ignore fetched dirs—the `ref/motions/scripts/fetch-test-plugins.sh` pattern). Add failure-path coverage from lane 04 (apply/persist/backup/mirror faults, malformed v4 data, `__proto__` names) before broad UI work.
4. **Add release/version/changelog automation before the first public release.** `omux/scripts/version-bump.mjs` (or root) requiring `npm_package_version`, updating `manifest.json`, `package.json`, `versions.json` (version → `minAppVersion`), and `CHANGELOG.md`; Keep a Changelog with `Added/Changed/Removed/Fixed/Tests/Documentation`; a tag-triggered release workflow attaching `main.js`, `manifest.json`, `styles.css` (only if/when GitHub releases are used). Keep `.npmrc` empty tag prefix. Do not automate live vault installation in tests.
5. **Add docs routing, not a site generator.** A compact routing table in `omux/AGENTS.md` or `docs/architecture/development.md` mapping change type → file(s) (`product/*`, `architecture/*`, `research/*`, `docs/sprint/26.12.22 refactor2/*`); a post-change checklist equivalent to `update-docs` (docs part of completion, verify commands/scripts, no generated docs unless added). If root `CHANGELOG.md`/`KNOWN_LIMITATIONS.md` are added, generate any public reference pages from them rather than hand-editing duplicates.
6. **Add `.agents` skills only for repeated workflows.** Port the substance, not the size: `negative-control` (test proof), `issue-repro` adapted to Omux (failing E2E using `ctx.time`/`actionEval`, fix minimally, report evidence), `update-docs` adapted to Omux docs map, and `release` only when release automation exists. Keep `docs/sprint/26.12.22 refactor2/README.md`'s lane protocol (owned files, authority order, conditional merge review, required completion report) as the delegation model.

#### Optional / later (do not copy blindly)

- **Do not replace the custom isolated Obsidian CLI harness with WDIO/WDIO-obsidian-service** unless Omux needs large-scale user-focus/keyboard regression coverage that the CLI harness cannot express. The ref stack depends on downloadable Obsidian/ChromeDriver, OS window focus, and heavy runner infrastructure; Omux's temp-profile/vault/CLI design is simpler and safely isolated.
- **No Neovim golden oracle** for Omux's workspace/sidebar domain; keep golden fixtures for model serialization/DOM parity instead (existing fault/startup checks are the right direction).
- **No Quartz docs site**; adopt only change→page routing and single-source generation if docs grow.
- **No sharding/Docker/Nix/cross-platform E2E matrix** at Omux's ~25 s / 37-case scale; revisit only if suite runtime or platform-specific regressions justify it.
- **No broad real-plugin compatibility matrix** before concrete failures; pin specific sidebar plugins only when a reported bug requires it (use `docs/research/sidebar-plugin-targets.md` to prioritize).
- **No Dependabot/issue-template/tag workflow work** until repo is public/accepting issues; **no conventional-commit enforcement** unless the team wants it (Omux history is plain descriptive subjects).
- **Benchmark reporting**: `tests/bench/run.mjs` already writes JSON/log; a non-blocking trend summary (like `scripts/report-latency.mjs`) is later, not a gate.

## 6. How to use this reference while building

### Checklist for future agents

**Before changing code**

- Read the assigned lane/spec (`docs/sprint/26.12.22 refactor2/...`) and the relevant `omux/AGENTS.md` sections; check whether local docs conflict with source/tests and report the discrepancy rather than trusting stale docs.
- Find callers/exports (`lsp`/grep) and the existing tests for the module; identify real failure paths and invariants (model vs DOM, persistence/mirror, focus, cleanup).
- Decide evidence before editing: for a bug/issue, write a failing test first that asserts correct behavior and would fail for the right reason; for a behavior change, know the negative control/sabotage you will run.
- Check isolation: use temp vault/profile/runtime only; never touch live Obsidian or personal vaults/profiles; note current `main.js` freshness for E2E.

**Implementation**

- Make the smallest root-cause change; fix shared code once; update all affected callers/tests; preserve schema/migration and fixture defaults; keep undocumented Obsidian access in `src/host/` with capability/runtime guards.
- Add cleanup on every path (`finally`, disposers, restore monkeypatches); no swallowed errors that change persisted/visible state; comment only non-obvious contracts/invariants.
- If behavior/commands/docs changed, update the routed doc(s) and any CHANGELOG/limitations entry if those exist; do not edit generated docs.

**Verification**

- Focused unit: `bun test tests/unit/<file>.test.ts`; then `bun run check`; then `bun run verify:fast`.
- E2E: build first (`bun run build`), then `bun run test:e2e` (once self-building, `test:e2e` handles it); keep runs isolated and bounded; for failures read `artifacts/` temp dir/log/timings and error bundle (`p.getErrorBundle()`).
- Run the negative control (sabotage or red-first) and record observed actual/expected; re-run green after restore. Verify a failure is not an import/harness/timeout error. Treat intermittent failures per flake rules; never call them terminal "flaky".
- Bench when touching workspace/sidebar planning: `bun run bench`; clean up temporary Obsidian/Electron processes and temp dirs.

**Assessment / hand-off**

- A change is done only when: requested behavior works end-to-end; tests fail without the change and pass with it; assertions check observable behavior (model + visible DOM/focus/scroll/persistence/error state), not implementation details or self-set flags; no weakened/deleted tests; docs match commands/behavior; no unrelated files/deps; worktree lane report includes files, LOC delta, exact commands/results, risks and anything undone.
- Report only checks actually run; state unverified assumptions as inference.

### Most useful source files

**Reference (`ref/motions/`)**

- Gates/build: `package.json`, `eslint.config.mts`, `.ast-grep/rules/*.yml`, `sgconfig.yml`, `knip.jsonc`, `tsconfig.json`, `tsconfig.test.json`, `tsconfig.config.json`, `esbuild.config.mjs`, `vitest.config.ts`, `justfile`.
- Tests: `test/unit/setup.ts`, `test/unit/__mocks__/obsidian.ts`, `test/unit/spec-shape-guards.test.ts`, `test/helpers.ts`, `wdio.conf.mts`, `test/neovim/{test-wrapper,deviations,test-definitions}.ts`, `test/neovim/golden-data/*.json`, `test/flaky-inventory.md`, `test/fixtures/test-plugins.json`, `test/fixtures/nvim/init.lua`, `scripts/report-e2e-failures.mjs`, `scripts/report-latency.mjs`, `scripts/fetch-test-plugins.sh`.
- CI/release/docs: `.github/workflows/{lint,e2e,e2e-stress,release,docs,docker-e2e-runner}.yml`, `.github/docker/e2e-runner/Dockerfile`, `version-bump.mjs`, `CHANGELOG.md` (top), `quartz.config.yaml`, `.github/ISSUE_TEMPLATE/bug_report.yml`, `flake.nix`.
- Agent playbooks: `AGENTS.md` (sections at lines 9, 84, 210, 271, 335, 403, 427), `CONTRIBUTING.md` (lines 25, 42, 53, 73, 84, 95, 709, 717, 786, 856, 902), `.agents/skills/{negative-control,issue-repro,release,update-docs}/SKILL.md`.

**Omux (repo root)**

- Rules/commands/build: `AGENTS.md`, `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `manifest.json`, `versions.json`, `.npmrc`, `.gitignore`, `scripts/install-to-vault.sh`, `scripts/deploy.sh`.
- Tests/harness: `tests/e2e/harness.mjs`, `tests/e2e/run.mjs`, `tests/e2e/suites/core.mjs`, `tests/e2e/suites/startup.mjs`, `tests/unit/*.test.ts`, `tests/support/fixtures.mjs`, `tests/bench/run.mjs`, `tests/smoke/run.mjs`, `old/old-tests/`.
- Docs/delegation: `docs/architecture/development.md`, `docs/architecture/{overview,interop,reconciler}.md`, `docs/sprint/26.12.22 refactor2/rewrite/{README,spec,plan,testing,performance}.md`, `docs/product/{workspaces,sidebar-presets,interface}.md`, `docs/research/{obsidian-api-support,sidebar-plugin-targets,sidebar-plugin-source-study}.md`, `docs/sprint/26.12.22 refactor2/README.md`, `architecture.md`, and `lane-*.md`.

## 7. Evidence, snippets, and limits

### Key evidence excerpts (short)

- Seven-gate script: `ref/motions/package.json:21` — `"verify": "npm run typecheck && npm run typecheck:tests && npm run typecheck:config && npm run lint && npm run format:check && npm run lint:patterns && npm run lint:deadcode"`.
- Build-before-E2E: `ref/motions/package.json:25` — `"test:e2e": "npm run build:ci-test && wdio run ./wdio.conf.mts"`; `AGENTS.md:223-240` warns a bare `wdio` leaves `main.js` stale.
- Test fail-first: `ref/motions/.agents/skills/negative-control/SKILL.md` — "Passing is not evidence; **failing on demand** is"; vacuity checklist and sabotage ladder.
- Golden enforcement: `ref/motions/test/neovim/test-wrapper.ts:169-174` — `throw new Error("Missing golden case for ...")` unless deviation registered.
- Flake rule: `ref/motions/test/flaky-inventory.md:20` — "No entry may terminate at \"flaky.\""
- Platform floor: `ref/motions/AGENTS.md:9-37` — target `es2021`; Android 5.1 WebView constraint; no `using`/`Symbol.dispose`; use `runCleanups`.
- Lockfile policy: `ref/motions/CONTRIBUTING.md:25-41` — regenerate with oldest npm in Node 22/24/26 matrix; `npx -y npm@10 install --package-lock-only` + dry-run all three.
- Docs generation: `ref/motions/.github/workflows/docs.yml` — builds `docs/reference/changelog.md` with frontmatter from root `CHANGELOG.md`, same for `KNOWN_LIMITATIONS.md`.
- Omux E2E isolation: `omux/tests/e2e/harness.mjs:9-11` — Electron 43, `/usr/lib/obsidian/app.asar`, `/usr/bin/obsidian`; lines 30-64 temp dirs + generated fixture + `--ozone-platform=headless --disable-gpu`; lines 207-212 cleanup kills process group and removes temp unless kept; `run.mjs` writes timing JSON/log and keeps temp on failure.
- Omux current test runner: `omux/package.json:19` — `"test": "bun test --path-ignore-patterns='old/**' tests/unit"`; `omux/tests/unit/core.test.ts:1` imports `{ describe, expect, test } from "bun:test"` and `src/core/*` directly.
- Omux stale docs at capture: `omux/docs/architecture/development.md:8-9,28,32,51,55` referenced nonexistent `test:sidebar`, `tests/sidebar/`, built-`main.js` unit tests, and zero registered Bun tests; `omux/package.json` has no `test:sidebar` and `verify` = `verify:fast`. Since updated in the current tree.
- Omux smoke default live paths: `omux/tests/smoke/run.mjs` pointed at a live vault's data and workspaces files. (The smoke scripts were later removed.)

### What was not inspected or run

- Not run: any `npm`/`bun` install, typecheck, lint, format, unit, E2E, benchmark, coverage, smoke, or Astro/Quartz build; no network fetches.
- Not inspected exhaustively: all 160 reference unit tests, 271 E2E specs, 45 docs pages, full `CHANGELOG.md` (only top section), full git history, every `AGENTS.md`/`CONTRIBUTING.md` line (targeted section reads only), or Omux's live vaults / Obsidian runtime / `old/src` internals / untracked `tests/bench/workspace-switch/` beyond its README header.
- Reference `AGENTS.md` contains at least one stale count (233/232 spec files vs measured 271/269) and describes conservative runtime estimates; re-measure before relying on timings.
- Omux current state reflects the inspected working tree at HEAD `688ef8e` plus local modifications noted in §1; verification not executed, so "passing" claims in existing docs/bench artifacts are not independently confirmed here.
