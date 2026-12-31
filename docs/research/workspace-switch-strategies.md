---
updated: 2026-12-30
---

# Workspace switch strategy experiments

Harness: [`tests/bench/workspace-switch/`](../../tests/bench/workspace-switch/README.md). Source study of Obsidian's animations:
[Workspace switch animations](workspace-switch-animations.md). Implemented behavior:
[performance record](<../sprint/26.12.22 refactor2/rewrite/performance.md>) and `src/host/switch-motion.ts`.

**Status:** historical experiment record that selected the workspace switch motion guard. Numbers are
from the workspace-switch harness, not production benchmarks or gates.

## Setup

- Fixture: deterministic standard profile, seed 1, 12 spaces (`space-1-1-tabs-1` through
  `space-1-10-tabs-10`, one stacked 4-tab space, one split `2x3` space), 14 notes.
- Each sample runs 12 switches: `tabs-1 -> tabs-2 -> ... -> tabs-10 -> stacked-4 -> split-2x3 -> tabs-1`.
- 2 measured runs plus 1 warmup per method, warm reset between samples, isolated headless Obsidian
  process per method, `1600x900` viewport.
- Every method was validated against target workspace tree/active leaf/focus, return-to-start,
  sidebar preservation, leaks, and runtime errors. All five methods passed those checks in both
  measured runs with zero plugin/window errors and no leaf/header/container leaks.

## Methods and results (medians across 2 measured runs)

| Method | What it did | Step method ms | Sequence settle ms | Changed frames | DOM mutation records | Leaf reuse/create/remove |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `baseline` | Current `workspaces.load()` with view-type reuse; smooth Obsidian scrolling and header WAAPI animations active | 22.7 | 1184.7 | 41 | 3046 | 54 / 10 / 10 |
| `css-transition-disable` | Added `.no-transition` via `app.disableCssTransition()` for the switch, restored in `finally` | 26.0 | 1191.7 | 43 | 3080 | 54 / 10 / 10 |
| `waapi-tab-animation-suppress` | Temporarily wrapped `Element.animate` on tab headers and immediately finished created animations | 22.2 | 1095.7 | 42 | 3053 | 54 / 10 / 10 |
| `instant-stacked-scroll` | Converted main tab-container smooth `scrollTo`/`scrollIntoView` to `auto` during the switch, restored hooks and scroll position in `finally` | 23.5 | 707.5 | 15 | 2956 | 54 / 10 / 10 |
| `change-layout-control` | Serialized target layout and called public `Workspace.changeLayout()` as a full-rebuild control | 23.8 | 700.8 | 17 | 3649 | 0 / 64 / 64 |

Per-step example from the same artifact: baseline recorded 28 scroll-motion frame changes
(total absolute delta 1520 px) during the 12-switch sequence; `instant-stacked-scroll` recorded 2
changes (total 600 px). `change-layout-control` replaced every reused leaf/header (0 reuse,
64 created and removed) and produced 5 transient issue frames vs 1 for the incremental methods.

## Findings and decisions

1. **Do not switch via full `changeLayout`.** It rebuilt every leaf/header instead of reusing mounted
   views. That loses live view instances, pane/cache/history state, and increases DOM churn; it was
   kept only as a control. Omux's reconcile/reuse path stays the default.
2. **Instant stacked/tab scrolling was the largest single motion win.** Eliminating smooth native
   scrolling reduced sequence settle from 1184.7 ms to 707.5 ms and changed frames from 41 to 15
   with identical leaf reuse and no correctness regressions. It became the core of the production
   switch-motion guard.
3. **CSS transition suppression alone is not a settle fix.** `.app-container.no-transition` had no
   measurable gain in this fixture because Obsidian's tab-header width/opacity animation is WAAPI
   and stacked scroll uses smooth `scrollTo`, not CSS transitions. Keep `.no-transition` only as a
   complementary CSS guard.
4. **Header WAAPI suppression helps churn but is not the whole delay.** Finishing tab-header
   animations alone gave a small sequence-settle reduction (1184.7 -> 1095.7 ms) without reducing
   changed frames/mutations here. The production guard finishes header `Element.animate` calls as
   part of the combined motion policy because header creation/removal otherwise leaves 200 ms
   animations and late DOM work.
5. **Implemented guard.** `src/host/switch-motion.ts` scopes all hooks to the main root for one
   workspace apply and restores them in `finally`: converts smooth tab `scrollTo`/`scrollIntoView`
   to instant, suppresses `updateSlidingTabs`/`onContainerScroll` during reconciliation, finishes
   header WAAPI animations, and finalizes geometry/stacked scroll once before verification.
   `src/host/transitions.ts` keeps `.app-container.no-transition` for the apply window plus 500 ms
   and separately suppresses desktop sidedock WAAPI toggles.
6. **Verification order matters.** Geometry refresh and stacked scrolling run after the final tree
   mutation and before live verification; tests assert target tree/active leaf/focus, saved
   `data.json`, native workspace mirror, sidebar preservation, and no leaks.

## Limitations

- Synthetic fixture uses core/fixture view types; no third-party plugin animations were present.
- Timings are relative in headless Obsidian under the harness's MutationObserver/rAF instrumentation,
  not absolute user-machine latency.
- Standard notes are short; long-note scroll/cursor/file-explorer restoration is exercised by the
  stress fixture (`--fixture stress`), not this strategy table.
- The tested `change-layout-control` only covers main-area layout replacement; sidebar behavior is
  covered by [Sidebar switch strategies](sidebar-switch-strategies.md).
