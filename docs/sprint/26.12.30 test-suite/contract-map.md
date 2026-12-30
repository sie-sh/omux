---
updated: 2026-12-30
---

# Test contract map

Phase 1 output for the test-suite rewrite. Current tree at `e086cf8` (source/tests unchanged
since `fb06731`). Maps every active test to a target contract/layer and disposition.

**Phase 1 foundation landed:** shared live oracle (`tests/support/live-oracle.mjs`), canonical
fixture (`generateCanonicalFixture` in `tests/support/fixtures.mjs`), and reusable fake seams
(`tests/support/fakes.ts`). Core boot/workspace/sidebar flow now calls the oracle after mutations;
oracle negative controls are in `tests/unit/live-oracle.test.mjs`.

## Conventions

- **Target contract** — the behavior the rewritten test must protect, independent of the old test
  name or file.
- **`keep`** — retain the contract at the same layer; tighten or rewrite as needed.
- **`consolidate`** — merge with siblings into a table/property/flow/scenario, or move the
  contract to the lower layer that observes it best.
- **`delete`** — remove because the contract is already covered by the shared oracle or a
  replacement; no information is lost.
- **`visual`** — move to optional visual/manual QA or keep only as a targeted regression outside
  the blocking state suite.

## Summary

- **Unit:** 93 cases, 17 files → target roughly 40–55 pure contract cases.
- **E2E:** 51 cases (34 core, 3 startup, 11 fault, 3 stress) → target roughly 10–15 live
  scenarios plus separate non-blocking stress.
- Cross-cutting replacements: shared consistency oracle, fake `Host`/`Storage` seams with
  explicit failure injection, seeded property loops for pure code, and isolated scenario/reset
  reporting. Current tests stay green until replacements are proven.

## Unit mappings (93)

### `tests/unit/core.test.ts` (11)

- `normalizes legacy arrays and wraps leaves in a root split`; `clamps currentTab and strips invalid values` → `tree-canonicalization` (unit/property) → `consolidate`.
- `preserves serialized leaf icons outside view state` → `sidebar-model` (unit) → `keep`.
- `append pane creates stable leaf ids and policy strips optional fields`; `adds new panes to the top tabs split`; `maps recent, calendar, and sync panes to fallback icons`; `accumulates observed pane visuals and skips unchanged scans` → `sidebar-model` (unit) → `consolidate`.
- `captures and restores native history` → `pane-history` (unit) → `keep`.
- `moves a tab between trees and resolves active leaves`; `removing the last tab leaves an empty workspace tree` → `workspace-tree-ops` (unit/property) → `consolidate`.
- `swaps key positions while preserving each value` → `safe-record-keys` (unit) → `consolidate`.

### `tests/unit/cycle-queue.test.ts` (2)

- `coalesces rapid cycles to the latest pending target`; `runs the latest pending target after an in-flight cycle` → `cycle-queue` (unit) → `keep`.

### `tests/unit/diagnostics.test.ts` (3)

- `bounds error, probe state, timings, and launch log in the report`; `writes a safe probe-error marker and bounded log tail when the live probe fails`; `reports probe state from a live eval result and returns null instead of throwing when writing fails` → `diagnostics-bounds` (unit) → `consolidate` (one bounds contract + one failure/write contract).

### `tests/unit/domain-planners.test.ts` (13)

- `rename returns a new document and leaves the input untouched`; `reorder swaps records and recency`; `only inactive workspaces can be removed`; `seeds empty document from native or live fallback`; `seeds missing presets and targets existing active preset` → `workspace-planners` (unit/property) → `consolidate`.
- `live workspace plans return next document and active target`; `cross-workspace tab move plans source cleanup and live target`; `current-tab move planner switches active workspace when source empties`; `returns null for an unknown leaf and closes empty active workspace when enabled` → `workspace-planners` (unit/property) → `consolidate`.
- `preset rename and recency are pure`; `preset reorder and inactive removal`; `live preset plans return next document and live target`; `pane order planner swaps known panes only` → `sidebar-planners` (unit/property) → `consolidate`.

### `tests/unit/fault-regressions.test.ts` (2)

- `swapRecordKeys keeps own __proto__ keys without changing prototypes`; `migrateOmuxData rejects or preserves own __proto__ workspace and preset keys` → `safe-record-keys` (unit) → `consolidate`.

### `tests/unit/logging.test.ts` (1)

- `records errors when debug is off and verbose events only when enabled` → `logging-error-bundle` (unit) → `keep`.

### `tests/unit/migration.test.ts` (2)

- `migrates old workspace setup and sidebar presets to the new schema`; `returns defaults for no data and rejects unsupported shapes` → `migration-fixtures` (unit) → `keep`.

### `tests/unit/operation-lane.test.ts` (2)

- `serializes tasks and returns each result`; `recovers after a rejected task` → `operation-lane` (unit) → `keep`.

### `tests/unit/picker-actions.test.ts` (3)

- `allows raw pane add and swap actions in base and panes modes`; `disables swap while alphabetically sorted and all actions while moving a tab` → `picker-actions` (unit/table) → `consolidate`.
- `restores canonical order and groups contiguous matches under the first heading` → `picker-ordering` (unit) → `keep`.

### `tests/unit/picker-keybinds.test.ts` (2)

- `resolves default, ctrl, and custom choices`; `round-trips custom keybinds with labels and hints` → `picker-keybinds` (unit/table) → `consolidate`.

### `tests/unit/picker-modes.test.ts` (6)

- `defines breadcrumb, placeholder, empty text, and symbol hints for every mode`; `applies moveTab placeholder and empty-state overrides`; `gates typed creation by mode, kind, moveTab, and mobile desktop-only modes`; `maps base and nested mode symbols to explicit mode paths`; `blocks desktop-only symbols on mobile while keeping workspace symbols` → `picker-modes` (unit/table) → `consolidate`.
- `uses canonical order and calls fuzzy matching only for non-empty queries` → `picker-ordering` (unit) → `keep`.

### `tests/unit/settings.test.ts` (2)

- `fills defaults and maps legacy keys`; `keeps only known toggle and symbol keys and groups move actions` → `settings-normalize` (unit/table) → `consolidate`.

### `tests/unit/sidebar-controller.test.ts` (2)

- `failed startup apply preserves the saved preset`; `sidebar autosave writes the native layout after document save` → `sidebar-controller` (unit/fake host) → `keep`.

### `tests/unit/state-refactor.test.ts` (6)

- `rolls back document and calls live restore when commit fails`; `restores when apply fails`; `does not roll back document when a post-commit mirror fails` → `coordinator-rollback` (unit/fake host) → `consolidate` (one phase-failure matrix).
- `serializes operations` → `coordinator-rollback` (unit) → `consolidate`.
- `LeafCache clone and replace preserve independent entries` → `leaf-cache` (unit) → `keep`.
- `throwing onPlanned does not poison later cycles` → `cycle-queue` (unit) → `consolidate` (coalescing/callback resilience).

### `tests/unit/storage-backup.test.ts` (2)

- `returns null when data.json is absent`; `backs up an existing data.json` → `storage-backup` (unit) → `consolidate`.

### `tests/unit/storage.test.ts` (32)

- `missing data.json loads as fresh defaults without reading or writing`; `loads, canonicalizes current-version data, and never rewrites data.json`; `migrates old-version data, reports migrated, and filters recent names`; `rejects malformed current-version containers as corrupt and backs up the original`; `repairs active names and filters recency to existing entries`; `removes empty workspace and sidebar collections while preserving mobile`; `removes an empty sidebars collection when no mobile preset remains`; `corrupt JSON backs up the original and leaves data.json untouched`; `a failed read of an existing file is corrupt, not fresh`; `a failed existence check is corrupt, not fresh`; `backup read or write failures return backupError and no backupPath` → `storage-load` (unit/table) → `consolidate`.
- `throws for a missing source or missing adapter methods`; `propagates read and write failures instead of returning a path`; `disambiguates collisions via exists and never overwrites an existing backup`; `reports explicit failures when collision probing throws or never resolves` → `storage-backup` (unit/table) → `consolidate`.
- `writes formatted JSON and creates the plugin directory when needed`; `tolerates an already-existing directory error from mkdir`; `rejects mkdir failures that are not already-exists errors`; `writes when adapter.mkdir is absent`; `rejects a failed write and recovers for the next save`; `preserves call order for pending writes` → `storage-save` (unit/table) → `consolidate`.
- `reports missing via adapter.exists without reading`; `prefers readConfigJson over the adapter file`; `falls back to adapter.read at the configured workspaces path`; `returns corrupt for unreadable, invalid, non-object, and unavailable sources`; `lets the read decide when the existence probe fails` → `mirror-read` (unit/table) → `consolidate`.
- `builds the serialized native payload and prefers writeConfigJson`; `falls back to adapter.write with formatted JSON`; `rejects when no writer is available and does not sync`; `rejects a failed write without syncing and recovers for the next write`; `serializes pending writes and syncs each after its write`; `propagates syncNative failures and still allows later writes` → `mirror-write-sync` (unit/table) → `consolidate`.

### `tests/unit/transitions.test.ts` (2)

- `suppresses animate for one toggle and restores inherited method after throw`; `restores an existing own animate and runs safely without a sidedock element` → `transitions-guard` (unit) → `consolidate`.

## Live E2E mappings (51)

### `tests/e2e/suites/core.mjs` (34)

- `boot: plugin initializes generated fixture vault` → `live-startup` (E2E) → `keep`.
- `workspace: create, switch, rename, delete` → `live-workspace-flow` (E2E + oracle) → `consolidate`.
- `sidebar: create, add pane, switch, delete`; `sidebar actions: rename and close commands update presets` → `live-sidebar-flow` (E2E + oracle) → `consolidate`.
- `sidebar: Ctrl+Enter adds a new pane regardless of unique mode`; `sidebar: base raw pane Ctrl+Enter adds a new pane to the active preset` → `live-pane-action-flow` (E2E) → `consolidate`.
- `sidebar: restore prunes extra live panes` → `live-sidebar-strict-apply` (E2E) → `keep`.
- `sidebar: file explorer preserves scroll and folder expansion` → `live-pane-state` (E2E) → `keep`.
- `picker: opens with entries and closes`; `picker: base mode adds unselectable Workspaces and Sidebar headings`; `tabs picker: $ within workspace mode lists tabs only and Open Tabs action exists`; `picker: hints and keybind actions follow the selected row type`; `actions picker: groups commands by General, Picker, Workspace, Sidebar with indentation` → `live-picker-flow` (E2E) → `consolidate` (drop style-only indentation/detail assertions).
- `panes: built-in available and preset rows resolve icons`; `tabs: captures non-file view icons in tab picker` → `live-pane-visuals` (E2E) → `consolidate`.
- `picker: row icons are vertically centered with labels` → `visual-polish` → `visual`.
- `hud: revolver animation on first and repeat cycles`; `hud: swap keeps current centered and moves the other item across it`; `hud: loading exit uses the normal fade-out transition` → `visual-hud-motion` → `visual`.
- `hud: repeated workspace swaps wrap and keep updating` → `live-hud-navigation` (E2E) → `consolidate` (keep state/labels, not motion timings).
- `native: sidebar apply saves Obsidian workspace layout` → `live-native-mirror` (E2E) → `keep`.
- `loading: picker and HUD show loading before initialization` → `live-startup-loading` (E2E) → `keep`.
- `commands: toggles default and swap workspace/sidebar order`; `ribbon: picker and management items default to All and Workspace` → `live-command-ribbon-flow` (E2E) → `consolidate`.
- `settings: customization page and group ordering`; `settings: minimal status bar is one iconless item that opens the picker` → `live-settings-statusbar` (E2E) → `consolidate` (behavioral contract, not exact style).
- `state: no error entries after core flows` → `shared-consistency-oracle` → `delete` (oracle checks error bundle after every action).
- `status bar: full and minimal variants show planned targets and retract on failure` → `live-statusbar-optimistic-rollback` (E2E) → `consolidate` with `live-settings-statusbar`.
- `navigation: next follows tree order and HUD keeps next underneath` → `live-navigation-hud` (E2E) → `keep`.
- `hud: stable width renders all entries offscreen with numbers and 20-char truncation` → `visual-hud-geometry` → `visual` (retain order/truncation behavior only if a regression test requires it).
- `native: workspace mirror names follow all space actions` → `live-native-mirror` (E2E) → `keep`.
- `settings: close workspace when all tabs are closed can be disabled` → `live-workspace-flow` close-empty setting case (E2E) → `consolidate`.
- `sidebar: failed switch keeps active preset and target layout` → `live-failure-rollback` (E2E) → `keep`.
- `sidebar: partial failed switch preserves target preset` → `live-sidebar-failure` (E2E) → `delete` (duplicate of fault `sidebar one-pane failure` and shared rollback oracle).

### `tests/e2e/suites/startup.mjs` (3)

- `startup: missing data initializes from the live layout` → `live-startup-recovery` (E2E) → `consolidate` with boot.
- `startup: corrupt data backs up and regenerates` → `live-startup-recovery` (E2E) → `keep`.
- `startup: normal reload stays quiet when debug logging is off` → `live-startup-recovery` (E2E logging invariant) → `consolidate`.

### `tests/e2e/suites/faults.mjs` (11)

- `faults: workspace view mount failure keeps saved target` → `live-failure-rollback` (E2E) → `keep`.
- `faults: sidebar one-pane failure skips and reports` → `live-sidebar-partial-failure` (E2E) → `keep`.
- `faults: focus guard installed after sidebar switch` → `live-focus-guard` (E2E) → `keep`.
- `faults: workspace rename during in-flight load stays consistent` → `live-concurrency` (E2E) → `keep`.
- `faults: reset ignores native mirror and clears state` → `live-reset` (E2E) → `keep`.
- `faults: corrupt backup failure aborts overwrite` → `storage-corrupt-backup` (unit/live startup) → `consolidate` (pure backup contract in unit; keep one corrupt startup path).
- `faults: native mirror write recovers after one failure` → `mirror-write-sync` (unit) → `consolidate`.
- `faults: current-version malformed data is repaired or corrupt-handled` → `storage-load` + `live-startup-recovery` → `consolidate`.
- `faults: cross-workspace tab move transfers cache and close-empty policy` → `workspace-planners` + `live-workspace-flow` → `consolidate`.
- `faults: __proto__ workspace create is safe`; `faults: __proto__ workspace rename is safe` → `safe-record-keys` (unit) → `consolidate`.

### `tests/e2e/suites/stress.mjs` (3)

- `stress: sequential next/previous walk keeps complex workspaces consistent` → `nightly-stress-sequential` → `keep` (non-blocking).
- `stress: coalesced next/previous bursts match queued target` → `nightly-stress-coalescing` → `keep` (non-blocking).
- `stress: workspace apply failure rolls back and queue recovers` → `nightly-stress-recovery` → `keep` (non-blocking).

## Target contract set after consolidation

- **Pure:** `tree-canonicalization`, `workspace-tree-ops`, `sidebar-model`, `pane-history`,
  `safe-record-keys`, `migration-fixtures`, `workspace-planners`, `sidebar-planners`,
  `cycle-queue`, `operation-lane`, `coordinator-rollback`, `leaf-cache`, `sidebar-controller`,
  `storage-load`, `storage-backup`, `storage-save`, `mirror-read`, `mirror-write-sync`,
  `picker-actions`, `picker-ordering`, `picker-keybinds`, `picker-modes`, `settings-normalize`,
  `logging-error-bundle`, `diagnostics-bounds`, `transitions-guard`.
- **Live:** `live-startup-recovery`, `live-workspace-flow`, `live-sidebar-flow`,
  `live-sidebar-strict-apply`, `live-pane-state`, `live-pane-action-flow`, `live-pane-visuals`,
  `live-picker-flow`, `live-command-ribbon-flow`, `live-settings-statusbar`,
  `live-navigation-hud`, `live-hud-navigation`, `live-native-mirror`, `live-focus-guard`,
  `live-concurrency`, `live-failure-rollback`, `live-sidebar-partial-failure`, `live-reset`,
  `live-startup-loading`, `live-workspace-flow` close-empty setting.
- **Visual/manual:** `visual-polish`, `visual-hud-motion`, `visual-hud-geometry`.
- **Non-blocking stress:** `nightly-stress-sequential`, `nightly-stress-coalescing`,
  `nightly-stress-recovery`.

## Post-rewrite landing (2026-12-30)

The baseline mappings above are historical input. Final suite after the rewrite:

- Unit: 12 files, 57 tests (grouped model/planner/picker/settings/diagnostics/state contracts;
  migration/transitions/sidebar-controller/storage/storage-backup contracts; seeded property
  invariants; live-oracle negative controls). `storage.test.ts` remains 32 focused failure-class
  cases; the earlier 17-file/93-case surface was consolidated without dropping its failure
  branches.
- Live: 13 blocking tests — 7 oracle-backed scenarios in `core.mjs` (boot, workspace + close-empty,
  sidebar CRUD/commands/prune, pane state + add-pane shortcut, picker/commands/ribbon, navigation/
  settings/native mirror, failure rollback), 1 combined startup recovery lifecycle in `startup.mjs`,
  and 5 live failure/concurrency/reset scenarios in `faults.mjs`.
- Visual-only cases from the old core suite (exact HUD animation/geometry, picker icon centering,
  loading-fade timing, settings indentation) are not in blocking E2E; animation/geometry remains
  benchmark/manual verification. Duplicate E2E cases (standalone error-bundle check, partial
  sidebar rollback duplicate, pure `__proto__`/backup/mirror/cross-tab duplicates) were removed;
  their contracts live in unit/model/storage/planner suites and the shared oracle.
- Non-blocking: 3 stress scenarios remain under `test:e2e:stress`; `tests/smoke/` removed; bench
  harnesses unchanged and excluded from gates.
- Gate evidence: `verify:fast` 57 pass / 42,904 expect calls; `test:e2e` 8 core/startup + 5 fault
  pass on canonical seed-1 fixture; live oracle and property sabotage negative controls recorded in
  [regression-matrix.md](regression-matrix.md).

## Phase 1 follow-ups

1. Shared live consistency oracle, canonical fixture, and fake seams are landed; use them in every
   replacement scenario.
2. `consolidate` groups are landed as grouped contract files, property invariants, or oracle-backed
   live scenarios.
3. Critical replacements have negative-control/sabotage proof recorded in
   [regression-matrix.md](regression-matrix.md).
4. `delete`/`visual` items are removed from the blocking suite; visual checks remain benchmark/manual.
