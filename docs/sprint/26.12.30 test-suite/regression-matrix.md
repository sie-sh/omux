---
updated: 2026-12-30
---

# Regression and proof matrix

Maps known Omux failure classes and high-risk behaviors to the rewritten tests, with the proof
that the critical oracles can fail. This is a living index for future bug fixes: add the named
test here before closing a regression.

## Historical/bug-class coverage

| Risk or historical failure | Primary coverage | Layer |
| --- | --- | --- |
| Sidebar preset switched internally while live panes did not match / failed switch rollback | `tests/e2e/suites/core.mjs` failure rollback (`sidebar.failedSelect`), `tests/e2e/suites/faults.mjs` sidebar one-pane failure, shared live oracle tree/DOM checks | Live + oracle |
| Sidebar pane duplicate/occurrence reuse and preserved scroll/history | `tests/e2e/suites/core.mjs` file-explorer state (`sidebar.paneState`), `tests/bench/sidebar-switch` stress/strategy fixtures (non-blocking), `tests/unit/model.test.ts` sidebar model contracts | Live + research |
| Focus stealing / async sidebar activation | `tests/e2e/suites/faults.mjs` focus guard scenario; live oracle focus checks (`focus: "main"`) | Live |
| Persistence/backup corruption or rollback failure | `tests/unit/storage.test.ts` (load/backup/save/mirror failure classes), `tests/unit/state.test.ts` coordinator rollback matrix, `tests/e2e/suites/startup.mjs` corrupt restore | Unit + live |
| Workspace next/previous order, rapid triggers, and queue recovery | `tests/unit/state.test.ts` `CycleQueue`; `tests/e2e/suites/stress.mjs` sequential/coalesced/failure recovery (non-blocking); `tests/e2e/suites/core.mjs` navigation smoke | Unit + non-blocking live |
| Workspace close-empty and cross-workspace tab moves | `tests/unit/planners.test.ts`, `tests/unit/property-invariants.test.mjs`, `tests/e2e/suites/core.mjs` close-empty setting | Unit + live |
| Native workspace mirror names/active and `workspace.json` layout save | Live oracle persistence/native checks, `tests/e2e/suites/core.mjs` native mirror smoke, `tests/unit/storage.test.ts` mirror read/write-sync | Unit + live |
| Unsafe `__proto__` record keys / prototype mutation | `tests/unit/model.test.ts` migration and swap-record cases (duplicate live proto faults removed from blocking suite) | Unit |
| Corrupt/malformed startup data and missing data initialization | `tests/e2e/suites/startup.mjs` combined rename/recovery lifecycle; `tests/unit/storage.test.ts` + `tests/unit/migration.test.ts` | Live + unit |
| Sidebar/workspace concurrent rename during in-flight load | `tests/e2e/suites/faults.mjs` rename-during-load scenario | Live |
| Reset ignores native mirror and clears state | `tests/e2e/suites/faults.mjs` reset scenario | Live |
| Picker/action/ribbon/keybind defaults and map semantics | `tests/unit/picker-settings.test.ts`, `tests/e2e/suites/core.mjs` picker/commands smoke | Unit + live |
| Pane transitions/sidedock animation guard restoration | `tests/unit/transitions.test.ts`; exact animation/geometry checks remain benchmark/manual, not blocking E2E | Unit + research/visual |

## Negative-control evidence

- **Live oracle unit controls:** `tests/unit/live-oracle.test.mjs` mutates workspace/persistence/
  native/DOM/focus/error fields and expects the oracle to throw with the matching diff.
- **Live oracle against a real snapshot:** a canonical-fixture snapshot with one mutated leaf
  (`viewType = "deliberate-mismatch"`) failed before acceptance:
  `workspace.live.children[0].children[0]: expected viewType markdown got deliberate-mismatch`.
- **Property invariant sabotage:** temporarily changing `planLoadWorkspace` not to update the active
  workspace made `tests/unit/property-invariants.test.mjs` fail with
  `Expected: "workspace-1-1" / Received: "workspace-1-2"`; source restored before commit.
- **Oracle coverage on live scenarios:** every mutating blocking core scenario calls
  `assertLiveConsistency`; fault scenarios assert their own failure/rollback state, and the runner
  checks a scoped consistency reset after each fixture reload.

## Gates and non-goals

- Blocking gate: `bun run verify:fast` (build + source/test/config typecheck + 57 unit tests) and
  `bun run test:e2e` (build + 8 core/startup + 5 fault live tests on canonical seed-1 fixture).
- Non-blocking: `bun run test:e2e:stress` (3 stress scenarios), benchmark harnesses under
  `tests/bench/`, and manual visual QA for animation/geometry polish.
- Visual animation/geometry assertions are deliberately outside the blocking contract suite; use
  benchmark readings or manual inspection unless adding a targeted regression.
