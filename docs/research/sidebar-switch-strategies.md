---
updated: 2026-12-30
---

# Sidebar switch strategies and sidedock animation findings

Canonical research report for sidebar preset apply performance, stress behavior, and sidedock
open/close animation suppression. The harness and CLI live in `tests/bench/sidebar-switch/`.

Isolated headless Obsidian benchmark for sidebar preset switching. It measures the current
`applySidebarPresetInner` path against benchmark-only host strategy overlays on deterministic
standard/stress fixtures, plus bounded high-volume stress and injected-failure scenarios.
Candidate code lives in `tests/bench/sidebar-switch/experiments/experimental-strategies.mjs`
and is bundled into a temporary benchmark-only `main.js` by the runner (baseline always runs the
normal build).

> **Implementation status:** recommendations 1–3 are now production defaults in
> `src/host/obsidian-host.ts` and `src/host/reconcile/apply.ts`. Re-measured production
> baseline: standard apply median 25.2 ms with 27/7/7 leaf reuse and no-op step 0.8 ms
> (0 resize/save); stress apply median 24.9 ms with pane restoration passing. The tables
> below are the pre-implementation comparison that drove the change.

## Recommendation

**Bake occurrence-based live-leaf reuse and the per-side structural no-op fast path into the
default host/runtime path. Do not add a user-visible strategy framework for these results.**

1. **Occurrence reuse is the main win and also fixes pane-state restoration on recreated panes.**
   On the standard fixture, median per-switch method time dropped from 44.8 ms to 29.1 ms
   (−35%; apply stage 43.2 → 27.5 ms), sidebar DOM mutation records per switch dropped from
   635 to 214 (−66%), and leaf/header/container reuse went from 0 to 27 per sample (created
   34 → 7). On the stress fixture, apply time dropped 59.8 → 26.1 ms and reuse was
   48/8/8 (reused/created/removed) vs 0/56/56. It also fixes a real baseline pane-state gap:
   baseline recreates panels on `preset-d → preset-a`, and a duplicate outline pane's restored
   scrollTop is reset from 63 to 0; occurrence reuse keeps the mounted view and restores it.
   On the stress fixture the same baseline pane check fails while every reuse-based candidate
   passes.
2. **Bake per-side structural skip + conditional resize/native-save.** A side whose live tree
   already matches the target (structure/order/types/currentTab/stacked/dimensions, plus
   open/width when unchanged) does not need `reconcileTree`; a full no-op switch also needs
   neither `requestResize()` nor `saveNativeLayout()`. Standard fixture full no-op step
   (`preset-d → preset-a`, sample 0): baseline apply 28.0 ms with 242+195 sidebar mutation
   records and 1 resize + 1 native save; occurrence 3.1 ms with 9+6 records and 1/1 calls;
   changed-side 0.7 ms with 6+4 records and 0/0 calls. Over two standard runs, total
   `requestResize`/`saveNativeLayout` calls fell 10/10 → 8/8. On stress, 5/5 → 4/4.
3. **Minimal reconcile guards are small but positive; keep them internal.**
   `minimal-diff` skips tab recompute/header cleanup when a tabs group's children/order/selection/
   stacked state did not change, and only calls `loadIfDeferred` for actually deferred leaves.
   Standard apply median 27.4 ms vs 28.7 ms for changed-side (within noise), stress apply
   median 25.0 ms vs 26.9 ms; sidebar mutations identical at the reported precision (211/186).
   Low risk, modest gain; worth folding into `reconcileTree` as default guards, not a strategy.
4. **Do not prioritize ordering/finalization churn.** `ordered-finalize` (defer width/open until
   after both reconciles, restore history in the cache loop, verify after) showed no reliable
   improvement over changed-side/minimal (standard 28.4 ms apply, stress 26.8 ms vs 25.0 ms;
   mutations identical at 211/186). Rationale is cleaner orchestration, not measured speed.
5. **Reject broad deferred/hidden-side work as a default.** The measured safe subset
   (`deferred-hidden`: skip `loadIfDeferred` only on collapsed target sides) was indistinguishable
   from ordered-finalize within noise. Deferring mounting/pane restoration for hidden sides would
   rest on undocumented plugin view-mount assumptions and would risk missing pane state when a
   user expands a sidebar without switching presets; keep full pane/state restoration even on
   collapsed sides. Not viable as a default.
6. **No strategy UI/seam needed now.** If a seam is kept internally, it should only be a small
   options object (`{ occurrenceRebind, skipUnchangedSides, minimalReconcile }`, defaults on)
   inside the host/runtime boundary; it must not own capture, verification, rollback, or
   persistence. Native `changeLayout` control was not run/shipped: rebuilding the main workspace
   violates main-state/focus/cache preservation and would require weakening validation.

## Exact production change recommended

The benchmark overlay is the exact implementation measured; port it into production as default
behavior (remove benchmark-only names/strategy switch and keep the mobile-drawer fallback):

- `src/host/obsidian-host.ts`:
  - Add occurrence rebinding equivalent to `__omuxBenchOccurrenceBindings` in
    `experiments/experimental-strategies.mjs`: per side, walk live leaves in tree order, reverse
    current bindings to stable IDs (assigning a stable ID to any unbound live leaf), queue live
    leaves by live view type, and bind target leaves in target tree order to consumed live leaves
    (deleting the stale old binding ID when it differs). Run it on the target preset and current
    bindings before the side loop, then pass the rebound bindings into the existing match logic
    (`bindings.get(desired.id)` now reuses shared panes instead of detaching/creating them).
  - In `applySidebarPresetInner`, port `__omuxBenchTreeMatches` and the per-side skip from
    `__omuxBenchApplyFast`: compare canonical desired root against the live side including
    directions, children counts/order, tabs currentTab/stacked, numeric dimensions, and leaf
    view types tied to matched live leaves. When structurally equal, skip `reconcileTree` for
    that side; still bind target IDs to live leaves, restore cache/history, apply open/width only
    if they differ, preserve focus, and run verification. Track `layoutChanged` whenever a
    reconcile runs or open/width actually changes; call `interop.requestResize()` and
    `await saveNativeLayout()` only if `layoutChanged`. Keep the existing failed-view retry loop
    for changed sides and keep the existing mobile-drawer fallback path unchanged.
  - Add optional `minimal` option to `reconcileTree` (or make guards default): skip
    `recomputeChildrenDimensions`/`cleanupStaleTabHeaders` when the tabs children array,
    selected leaf/currentTab, and stacked state are unchanged; only push
    `loadIfDeferred()` when the current leaf is actually deferred. The exact source transform
    used by the benchmark is `transformReconcileApply` in the overlay file and applies to
    `src/host/reconcile/apply.ts`.
- No controller/coordinator persistence changes: after applying, the existing coordinator still
  saves `data.json` once; when layout is unchanged the sidebar apply skips only redundant
  resize/native-save work. Rollback snapshots and verification remain controller/host owned.

## Fixture and harness

`tests/bench/sidebar-switch/fixture.mjs` generates deterministic standard/stress fixtures:

- 4 presets, sequence `preset-a -> preset-b -> preset-c -> preset-b -> preset-d -> preset-a`:
  `preset-a`/`preset-d` are structurally identical mirrors with fresh leaf IDs (full no-op test);
  `preset-a`/`preset-b` share an identical left side (changed-side test); `preset-b` has a nested
  split/vertical tabs group and duplicate view types; `preset-c` is collapsed (left) with stacked
  tabs and duplicate types; all presets have explicit open state and 280–360 px widths and
  `saveSidebarWidth`/`captureSidebarOpenState` enabled. Stress fixture adds larger duplicate
  tab sets and more split/stacked combinations.
- Notes have deterministic headings/paragraphs; `setupSidebarPaneState` creates temp-vault
  folders/files, expands/collapses file-explorer folders, scrolls file-explorer/outline/content
  containers, and seeds native leaf history via `history.deserialize`. Pane state is established
  on the start preset and one revisited preset and validated after round trips; main editor
  cursor/selection/scroll and main workspace tree/focus are also checked.
- Per switch the harness records method/apply/capture/settle/verify timing, host call counts
  (`createSidebarLeaf`, `createLeafInParent`, `detach`, `requestResize`, `saveNativeLayout`),
  leaf/header/container reuse/create/remove via live object and DOM identity, sidebar/main DOM
  mutation records via scoped `MutationObserver`s, focus/main preservation, open/width/order/
  selected-tab validation, pane cache/scroll/history restoration, error bundles, and leak counts.
  All observers/spies/listeners are restored in `finally`; hooks restoration is asserted.
  1600x900 viewport, warm reset between samples, isolated temp vault/profile/runtime with cleanup.

## Standard fixture comparison (seed 1, 2 measured runs + 1 warmup)

Artifact: `artifacts/sidebar-switch/sidebar-switch-standard-seed1-2026-12-23T04-06-31-385Z.json`

| method | method med ms | apply med ms | settle med ms | sample total med ms | leaf R/C/Rm per sample | header R/C | container R/C | sidebar mut med (rec/add/rem/attr) | main mut med/total | resize/save total | pane | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: |
| baseline | 44.8 | 43.2 | 78.8 | 807.8 | 0/34/34 | 0/34 | 0/34 | 635/71/46/499 | 88/886 | 10/10 | yes | 0 |
| occurrence | 29.1 | 27.5 | 72.0 | 674.7 | 27/7/7 | 27/7 | 27/7 | 214/31/22/156 | 43/320 | 10/10 | yes | 0 |
| changed-side | 30.5 | 28.7 | 72.9 | 675.1 | 27/7/7 | 27/7 | 27/7 | 211/31/22/153 | 43/320 | 8/8 | yes | 0 |
| minimal-diff | 29.2 | 27.4 | 72.2 | 674.6 | 27/7/7 | 27/7 | 27/7 | 211/31/22/153 | 43/320 | 8/8 | yes | 0 |
| ordered-finalize | 29.8 | 28.4 | 69.7 | 674.6 | 27/7/7 | 27/7 | 27/7 | 211/31/22/153 | 43/320 | 8/8 | yes | 0 |
| deferred-hidden | 27.0 | 25.5 | 73.7 | 675.5 | 27/7/7 | 27/7 | 27/7 | 211/31/22/153 | 43/320 | 8/8 | yes | 0 |

All methods passed all 5-step structural/open/width/DOM/focus/main/persisted/leak checks with
zero errors on the standard fixture. `createSidebarLeaf` call total per 2 samples was 68 for
baseline and 14 for all reuse-based candidates; `requestResize`/`saveNativeLayout` were 1/1 per
changed/no-op step for baseline/occurrence and 0 on the full no-op step for changed-side and the
other fast-side methods.

## Stress fixture comparison (seed 1, 1 run)

Artifact: `artifacts/sidebar-switch/sidebar-switch-stress-seed1-2026-12-23T04-07-07-690Z.json`

| method | method med ms | apply med ms | settle med ms | sample total ms | leaf R/C/Rm per sample | header R/C | container R/C | sidebar mut med (rec/add/rem/attr) | main mut med/total | resize/save total | pane | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: |
| baseline | 66.1 | 59.8 | 125.0 | 1022.6 | 0/56/56 | 0/56 | 0/56 | 987/100/117/747 | 124/670 | 5/5 | **no** | 0 |
| occurrence | 29.2 | 26.1 | 71.8 | 780.1 | 48/8/8 | 48/8 | 48/8 | 191/25/17/143 | 35/179 | 5/5 | yes | 0 |
| changed-side | 30.1 | 26.9 | 71.1 | 773.9 | 48/8/8 | 48/8 | 48/8 | 186/25/17/138 | 35/179 | 4/4 | yes | 0 |
| minimal-diff | 29.0 | 25.0 | 71.2 | 786.0 | 48/8/8 | 48/8 | 48/8 | 186/25/17/138 | 35/179 | 4/4 | yes | 0 |
| ordered-finalize | 30.3 | 26.8 | 71.7 | 773.2 | 48/8/8 | 48/8 | 48/8 | 186/25/17/138 | 35/179 | 4/4 | yes | 0 |
| deferred-hidden | 28.2 | 25.4 | 72.5 | 787.5 | 48/8/8 | 48/8 | 48/8 | 186/25/17/138 | 35/179 | 4/4 | yes | 0 |

Baseline's only failure on the stress fixture is pane restoration:
`left:3:outline.scroll[DIV.node-insert-event.view-content#0]: expected 63 got 0` for both
`start` and `target-preset-b` checks; all structure/open/width/DOM/main/persisted/leak checks
passed. Every occurrence/reuse-based candidate restored the same entries (history checked
10/12, file-explorer 1, scroll 1) and passed all checks. The baseline method sample is marked
failed by the harness because pane restoration is part of sample `ok`, not weakened.

## High-volume stress results (200 requested switches, seed 1, 1 run, warmup 0)

Commands and artifacts:

- Standard baseline stress:
  `bun tests/bench/sidebar-switch/run.mjs --method stress-high-volume,stress-injected-failure --fixture standard --runs 1 --warmup 0 --stress-switches 200`
  → `artifacts/sidebar-switch/sidebar-switch-standard-seed1-2026-12-23T04-07-28-099Z.json`
- Stress-profile baseline stress:
  `bun tests/bench/sidebar-switch/run.mjs --method stress-high-volume,stress-injected-failure --fixture stress --runs 1 --warmup 0 --stress-switches 200`
  → `artifacts/sidebar-switch/sidebar-switch-stress-seed1-2026-12-23T04-07-53-044Z.json`
- Stress-profile occurrence stress:
  `bun tests/bench/sidebar-switch/run.mjs --method stress-high-volume-occurrence,stress-injected-failure-occurrence --fixture stress --runs 1 --warmup 0 --stress-switches 200`
  → `artifacts/sidebar-switch/sidebar-switch-stress-seed1-2026-12-23T04-08-26-516Z.json`
- Standard occurrence stress:
  `bun tests/bench/sidebar-switch/run.mjs --method stress-high-volume-occurrence,stress-injected-failure-occurrence --fixture standard --runs 1 --warmup 0 --stress-switches 200`
  → `artifacts/sidebar-switch/sidebar-switch-standard-seed1-2026-12-23T04-08-51-345Z.json`

| profile/method | mode | method ms | apply ms | calls (total/select/cycle) | apply calls | batches ok | coalesced | expected failures | expected/unexpected plugin errors | false/rejected | createLeaf/detach/resize/save | leaks | status |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| standard baseline | high-volume | 4719.2 | 3869.1 | 201/121/80 | 112 | 4/4 | 1 | 0 | 0/0 | 0/0 | 728/728/112/112 | 0/0/0 | ok |
| standard baseline | injected-failure | 4702.8 | 3652.9 | 200/122/78 | 113 | 6/6 | 1 | 1 observed | 1/0 | 0/0 | 733/733/113/113 | 0/0/0 | ok |
| stress baseline | high-volume | 6235.7 | 5436.8 | 201/121/80 | 112 | 1/4 | 1 | 0 | 0/0 | 0/0 | 1232/1232/112/112 | 0/0/0 | failed pane check |
| stress baseline | injected-failure | 6751.9 | 5676.3 | 200/122/78 | 113 | 3/6 | 1 | 1 observed | 1/0 | 0/0 | 1242/1242/113/113 | 0/0/0 | failed pane check |
| standard occurrence | high-volume | 2468.9 | 1885.5 | 201/121/80 | 112 | 4/4 | 1 | 0 | 0/0 | 0/0 | 148/148/112/112 | 0/0/0 | ok |
| standard occurrence | injected-failure | 2670.0 | 1887.1 | 200/122/78 | 113 | 6/6 | 1 | 1 observed | 1/0 | 0/0 | 149/149/113/113 | 0/0/0 | ok |
| stress occurrence | high-volume | 3052.7 | 2424.5 | 201/121/80 | 112 | 4/4 | 1 | 0 | 0/0 | 0/0 | 192/192/112/112 | 0/0/0 | ok |
| stress occurrence | injected-failure | 3385.1 | 2488.6 | 200/122/78 | 113 | 6/6 | 1 | 1 observed | 1/0 | 0/0 | 189/189/113/113 | 0/0/0 | ok |

Stress verification per batch checked: active preset name, live sidebar structure/types/order/
tabs/open/width/DOM order/selected headers, main workspace state/focus, `data.json` active preset
and stored shape, `.obsidian/workspaces.json` mirror readability/active/main, native
`.obsidian/workspace.json` left/right/main/active presence, pane cache/scroll/history restoration
whenever a batch landed on the start preset, and leaf/header/container leak counts. `cycle`
batches fired 80 calls in one burst and coalesced to 0–1 apply calls (e.g. standard high-volume
`cycle-coalesced` 60 calls → 0 apply calls when already cycling/target match; injected runs
coalesced to one apply), confirming CycleQueue behavior. Injected failure observed the expected
single `omux bench injected sidebar failure`, rolled back to previous preset/live state,
preserved the target preset record, and completed remaining select/cycle/interleaved batches
in every case; no unexpected plugin/window/cleanup errors occurred.

Stress-profile baseline failures are all the same duplicate-outline scroll restoration issue on
batches returning to `preset-a` (strict pane check); structural, persistence, focus/main, and leak
checks passed. Occurrence-based stress runs pass all batches on both profiles and run ~48–50%
faster on the stress profile.

## Commands run and verification

- `bun tests/bench/sidebar-switch/run.mjs --method baseline,occurrence,changed-side,minimal-diff,ordered-finalize,deferred-hidden --fixture standard --runs 2 --warmup 1` → exit 0, all 6 methods pass (12 measured samples + 6 warmup).
- `bun tests/bench/sidebar-switch/run.mjs --method baseline,occurrence,changed-side,minimal-diff,ordered-finalize,deferred-hidden --fixture stress --runs 1 --warmup 0` → exit 1: baseline fails pane check as described; other 5 pass.
- Stress commands above with `--stress-switches 200`: standard baseline variants exit 0 (2 methods ok); stress-profile baseline variants exit 1 (pane check only); occurrence variants exit 0 on both profiles (4 methods ok).
- `bun tests/bench/sidebar-switch/run.mjs --list` → lists 10 methods at that checkpoint (13 after
  the sidedock methods below); `--help` prints usage.
- `node --check` on `run.mjs`, `renderer.js`, `strategies.js`, `fixture.mjs`, `experiments/experimental-strategies.mjs` → all pass.
- `bun run verify:fast` → build/typechecks pass, 91 tests pass, 0 fail (541 expect calls).

## Limitations / residual risks

- Instrumentation (MutationObservers, rAF settle polling, method spies, history/scroll snapshots,
  viewport/CDP hooks) adds overhead; absolute times are comparable within this harness, not
  bare-metal values. CPU-throttle and cold-reset options exist but these tables use warm reset
  at throttle 1.
- Fixture view types are the installed core/community-safe set (`file-explorer`, `outline`,
  `search`, `backlink`, `tag`, `all-properties`, `bookmarks`, `outgoing-link`); unavailable or
  third-party panes are not exercised. Flex `dimension` on connector splits is not asserted in
  the fixture because headless Obsidian exposes `dimension: null` after `setDimension(0.55)` in
  probing; numeric dimensions in input fixtures are ignored for this reason.
- Pane scroll/history setup is synthetic in the temp vault (folders/files, seeded native
  history). File-explorer expanded folders/scroll and outline scroll restoration are checked;
  plugin-specific internal state outside captured pane state (e.g. search query, graph controls,
  localgraph settings timing) is not asserted.
- Baseline pane failure on the stress fixture is inside the existing recreated-outline path,
  not a harness artifact: file-explorer and history restore elsewhere, and reuse strategies pass
  the identical checks on the same fixture.
- The stress stream serializes rapid `select()` calls with awaits while firing `cycle()` bursts
  unawaited to exercise CycleQueue coalescing. Concurrent unawaited `select()` calls were not
  included in the committed stress pass criterion; controller `select()` captures live/document
  snapshots before entering the coordinator lane, so concurrent selects are a separate
  orchestration risk worth covering separately if rapid programmatic selects are supported.
- Deferred/hidden-side mounting beyond `loadIfDeferred` on collapsed sides was intentionally not
  shipped or measured as a pass candidate because of plugin view-mount and pane-restoration
  assumptions; it is marked rejected for production default.

## Sidedock open/close animation suppression validation

Follow-up benchmark on `dd48974` (sidebar reuse/fast-path defaults) validating `WorkspaceSidedock`
open/close animation suppression. `preset-c` now collapses **both** left and right sides in
standard and stress fixtures, so `preset-b -> preset-c` collapses both docks and
`preset-c -> preset-b` expands both; each open/collapse transition is measured separately from
the steady steps. Baseline/control uses production `applySidebarPreset` (`beginNoTransitions()`,
which adds `.app-container.no-transition`); candidates wrap only desktop `expand()`/`collapse()`
in benchmark-only overlay code (`experiments/experimental-strategies.mjs`):

- `sidedock-no-transition-control`: explicit `.no-transition`-only control (same production path
  with the experimental bundle; no sidedock hook).
- `sidedock-animate-null`: during `expand()`/`collapse()`, temporarily overrides the affected
  split's `containerEl.animate` to return `null`, then restores/deletes the own property in
  `finally`. Obsidian's `P7` returns null, so `Re` takes its immediate fallback (applies final
  width/cleanup and calls the completion callback/`requestResize` synchronously).
- `sidedock-finish`: during `expand()`/`collapse()`, calls the original method and immediately
  `containerEl.getAnimations().forEach(a => a.finish())`, restoring the instance method wrappers
  in `finally`. `finish()` triggers Obsidian's animation completion/cleanup rather than avoiding
  animation creation.

Commands (both pass all checks, 2 measured runs + 1 warmup):

```bash
bun tests/bench/sidebar-switch/run.mjs --method baseline,sidedock-no-transition-control,sidedock-animate-null,sidedock-finish --fixture standard --runs 2 --warmup 1
bun tests/bench/sidebar-switch/run.mjs --method baseline,sidedock-no-transition-control,sidedock-animate-null,sidedock-finish --fixture stress --runs 2 --warmup 1
```

Artifacts:

- `artifacts/sidebar-switch/sidebar-switch-standard-seed1-2026-12-23T05-21-49-445Z.json`
- `artifacts/sidebar-switch/sidebar-switch-stress-seed1-2026-12-23T05-22-41-231Z.json`

### Standard fixture (seed 1, 2 runs; 4 open/collapse steps + 6 steady steps across samples)

| method | runs ok | method med ms | apply med ms | open apply mean ms | open settle mean/min/max ms | steady apply/settle mean ms | sidebar WAAPI root calls (dur ms) | no-transition at call | active at resolve | anim-blocked frames | sidebar mut add/rem med | resize/wsResize/save totals |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline | 2/2 | 23.6 | 22.3 | 31.95 | 187.1 / 174.8 / 195.2 | 13.82 / 62.53 | 8 (140) | 8 | 8 | 31 | 31 / 22 | 8 / 104 / 8 |
| no-transition control | 2/2 | 25.7 | 24.4 | 35.75 | 181.6 / 171.9 / 191.8 | 14.87 / 64.62 | 8 (140) | 8 | 8 | 30 | 31 / 22 | 8 / 104 / 8 |
| animate-null | 2/2 | 25.8 | 24.4 | 30.50 | 61.25 / 46.5 / 76.9 | 15.88 / 63.60 | **0** | 0 | **0** | **0** | 26 / 21 | 8 / 104 / 8 |
| finish | 2/2 | 30.3 | 28.7 | 36.40 | 55.95 / 41.2 / 72.2 | 14.40 / 62.33 | 8 (140; finished to idle) | 8 | **0** | **0** | 26 / 21 | 8 / 104 / 8 |

### Stress fixture (seed 1, 2 runs; 4 open/collapse steps + 6 steady steps across samples)

| method | runs ok | method med ms | apply med ms | open apply mean ms | open settle mean/min/max ms | steady apply/settle mean ms | sidebar WAAPI root calls (dur ms) | no-transition at call | active at resolve | anim-blocked frames | sidebar mut add/rem med | resize/wsResize/save totals |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline | 2/2 | 28.2 | 26.0 | 44.88 | 179.7 / 175.6 / 188.5 | 12.02 / 64.55 | 8 (140) | 8 | 8 | 29 | 25 / 17 | 8 / 90 / 8 |
| no-transition control | 2/2 | 29.5 | 27.3 | 49.18 | 171.9 / 162.8 / 177.9 | 13.12 / 63.02 | 8 (140) | 8 | 8 | 28 | 25 / 17 | 8 / 90 / 8 |
| animate-null | 2/2 | 28.2 | 26.4 | 41.20 | 57.9 / 49.5 / 65.2 | 13.38 / 62.83 | **0** | 0 | **0** | **0** | 25 / 17 | 8 / 90 / 8 |
| finish | 2/2 | 29.9 | 28.1 | 42.95 | 61.8 / 52.6 / 79.6 | 14.33 / 64.82 | 8 (140; finished to idle) | 8 | **0** | **0** | 25 / 17 | 8 / 90 / 8 |

### Findings and recommendation

- **Negative control confirms `.no-transition` does not remove the sidedock WAAPI delay.**
  Baseline and explicit control both have `.app-container.no-transition` active during every
  sidebar-root `animate` call (`noTransitionAtCallEvents=8`; `.no-transition` present at method
  resolve on all 10 steps) and still create two 140 ms WAAPI animations per open/collapse step;
  those animations are active at method resolve and block settle (`activeAtResolve=8`,
  `animBlockedFrames=29–31`). Open/collapse settle stays ~172–187 ms versus ~62–65 ms steady.
  This matches installed runtime `WorkspaceSidedock.collapse/expand -> Re/De(Zk) -> P7 ->
  Element.animate` (140 ms) and `.app-container.no-transition *{transition:none!important}`.
- **Both candidates remove the observable animation delay and pass every correctness check.**
  On standard, open settle drops from 187.1 ms baseline (181.6 ms control) to 61.25 ms
  animate-null / 55.95 ms finish (about 126–131 ms saved per open/collapse step). On stress it
  drops from 179.7 ms (171.9 ms control) to 57.9 / 61.8 ms. `animate-null` creates **zero**
  sidebar-root WAAPI animations; `finish` creates the same 140 ms animations but immediately
  drives them out of active/running state (artifact states idle after completion; active at
  resolve = 0). Both keep `requestResize`/`workspace.requestResize`/`saveNativeLayout` counts
  identical to baseline (the completion callback runs synchronously rather than after 140 ms),
  preserve open/width/DOM order/focus/main/pane state, and report 0 errors/leaks; hook checks
  confirm split `expand`/`collapse` wrappers, `containerEl.animate`, and
  `Element.prototype.animate` spies are restored.
- **Prefer `sidedock-animate-null`.** It avoids creating WAAPI animation objects and avoids
  `getAnimations`/`finish()` bookkeeping; standard method median 25.8 vs 30.3 ms for finish and
  open-apply mean 30.5 vs 36.4 ms (stress 28.2 vs 29.9 ms method, 41.2 vs 43.0 ms open apply).
  `finish` open-settle was ~5 ms lower on standard but ~4 ms higher on stress (within run
  variance); overall total open-step work is similar and `animate-null` has fewer moving parts.
  Production implementation is localized to desktop `WorkspaceSidedock` open-state
  application (same wrapper as overlay `__omuxBenchWrapSidedockToggles("animate-null")`):
  before calling `sideRoot.expand()/collapse()` in `applySidebarPresetInner`, save whether
  `sideRoot.containerEl` has own `animate`, set `containerEl.animate = () => null`, call
  expand/collapse in `try`, restore/delete in `finally`; keep `beginNoTransitions()` for CSS
  transitions and keep the existing mobile drawer path untouched.
- **Limitations:** tested in desktop headless Obsidian at 1600×900 with no concurrent dock
  drag/plugin animation. `animate-null` intercepts all WAAPI created on the affected dock root
  during the single `expand`/`collapse` call; if a plugin concurrently animates that same root
  element at that instant, it would also see the fallback. `finish()` would finish any animation
  returned by `containerEl.getAnimations()` at that moment. Mobile uses
  `WorkspaceMobileDrawer`/spring `Nm` and was not tested with these hooks. Drag resize
  (`disableCssTransition` pointer lifecycle) and programmatic plugin toggles remain outside
  this fixture; production should scope and restore the override per call and retain the
  existing mobile branch.
 - **Verification:** `node --check` on `renderer.js`, `run.mjs`, `fixture.mjs`, `strategies.js`,
   and `experiments/experimental-strategies.mjs` passes; `bun run verify:fast` passes build,
   `check:tests`, `check:config`, and unit tests (91 pass, 0 fail, 541 expect calls).

### Production implementation

The recommended guard is now in `src/host/transitions.ts` (`withInstantSidedockAnimation`) and
called from `ObsidianHost.applySidebarPresetInner` around desktop sidedock `expand()/collapse()`;
the mobile drawer path is unchanged. Re-measured production baseline (`--method baseline
--fixture standard/stress --runs 1 --warmup 0`): both fixtures pass with `waapi rootCalls=0`,
`openAnimBlockedMed=0`, and open settle means 60.0ms standard / 53.6ms stress (previously
~187/180ms baseline), while all DOM/focus/pane/persisted/width/hook checks pass with 0
errors/leaks. `bun run verify:fast` passes 93 unit tests; core E2E passes 37 tests; fault E2E
passes 11 tests.
