---
updated: 2026-12-30
---

# Scratch workspaces sprint

> **Status: planned.** This sprint adds per-device active workspace state and a per-device scratch workspace while keeping shared workspaces and sidebar presets synced through `data.json`.

## Thesis

Omux stores all workspace state in one synced plugin `data.json`. Two pieces of workspace state must belong to a physical device instead: which workspace is currently open, and a scratch workspace used for throwaway work. Obsidian Sync syncs the plugin data file as a whole, so fields cannot simply be excluded from sync. Instead, each device gets a stable local ID and stores its local state under that ID in `data.json`; every device reads and writes only its own record while shared workspace items remain global.

The scratch workspace is a main-area workspace only. It sits behind a setting that is off by default. When enabled, it appears as workspace 1, can be moved, and cannot be deleted. Sidebar behavior is unchanged: `sidebars.mobile` remains a single global reserved mobile preset, and there is no scratch sidebar preset and no platform field on device records.

## Scope

In scope:

- Stable per-device identity stored outside synced vault data.
- Device records in `data.json` keyed by device ID.
- Per-device active workspace and workspace recency.
- Per-device scratch main workspace behind an off-by-default option.
- Scratch ordering, move support, delete protection, and close-empty protection.
- Settings UI for the scratch option and device name.
- Persistence migration, storage canonicalization, picker/status/HUD support, and native-mirror filtering.
- Unit coverage and an isolated headless E2E smoke test.

Out of scope:

- Per-device sidebar presets or changes to `sidebars.mobile`.
- Sync-conflict merging beyond device-keyed records inside the single synced file.
- Multi-device management UI listing or deleting other device records.
- Excluding `data.json` fields from Obsidian Sync.

## Decisions

- **Device ID storage.** Use public `App.loadLocalStorage(key)` / `App.saveLocalStorage(key, value)` (vault-scoped, not a vault file, not synced) for the device ID. Generate with `crypto.randomUUID()` on first load.
- **Device naming.** Store a human-readable `name` in each device record. Default from platform (`Desktop` or `Mobile`) plus a short ID suffix when the record is created; allow editing in Settings. Platform is not persisted on the record.
- **Shared vs device state.** Shared workspace layouts stay in `workspaces.items`; per-device `active`, `recent`, `scratch`, and scratch order live under `devices[deviceId]`.
- **Scratch representation.** Scratch is a single per-device `WorkspaceItem`, not an entry in shared `workspaces.items`. Expose it through a reserved internal workspace key and display label `Scratch` so shared workspace names cannot collide with it. Rename and delete are disabled for scratch.
- **Scratch ordering.** Scratch defaults to index 0 (workspace 1). Moving it changes only its position among effective workspaces; moving shared workspaces continues to change shared item order.
- **Option behavior.** `scratchWorkspace` defaults to false. When off, scratch is hidden from every list and never created. Existing scratch data is preserved while hidden. Turning it off while scratch is active switches to a fallback shared workspace first.
- **No platform field.** Do not add `platform` to device records. `Platform` may inform the default name at creation only.
- **Mobile sidebar unchanged.** Keep `sidebars.mobile`, mobile initialization, and mobile capture paths exactly as they are.
- **Sync boundary.** Shared workspaces and settings sync; device records are keyed so each device updates only its own entry. Whole-file sync conflicts remain possible and are accepted.

## Data model

Bump `OmuxData.version` to `5`.

```ts
interface DeviceWorkspaceState {
  name: string;
  active: string;
  recent?: string[];
  scratch?: WorkspaceItem;
  scratchIndex?: number;
}

interface WorkspacesState {
  items: Record<string, WorkspaceItem>;
}

interface OmuxData {
  version: number;
  workspaces?: WorkspacesState;
  devices?: Record<string, DeviceWorkspaceState>;
  settings?: OmuxSettings; // adds scratchWorkspace?: boolean
  sidebars?: SidebarsState;
  // existing fields unchanged
}
```

Rules:

- `devices` keys are device IDs and must pass the existing unsafe-record-key checks.
- `active` is either a shared workspace name or the scratch sentinel when scratch is enabled.
- `recent` holds valid workspace names for that device, including scratch when enabled.
- `scratchIndex` is a non-negative integer; reads clamp it to `0..sharedCount`.
- `workspaces.items` remains the authoritative shared workspace collection and contains no scratch sentinel.
- Corrupt or missing device records are repaired on load; missing active falls back to the first valid shared workspace, then scratch only if no shared workspace exists.

## Migration (v4 -> v5)

- Move existing `workspaces.active` and `workspaces.recent` into the current device's `devices[deviceId]` record during load.
- Keep shared `workspaces.items` unchanged.
- Leave `sidebars` and `sidebars.mobile` untouched.
- Do not create scratch data during migration; `scratchWorkspace` stays off unless already enabled in a future schema.
- If a v5 document has no record for the current device ID (fresh device or data synced from another device), create its record on initialization with the first shared workspace active and no scratch unless the option is enabled.
- Shared workspace rename updates matching `active` and `recent` entries in every device record. Shared deletion removes/replaces dangling references in every device record. Canonicalization also repairs stale references on load.
- Migration requires current-device context (`{ id, name }`) so the old active state lands in the right record; fresh/no-workspace data does not require a device record yet.

## Device identity and naming

New module (`src/device.ts` or equivalent) with injectable local storage:

- `loadOrCreateDeviceId()` reads the persisted ID; if missing or invalid, generates a UUID and saves it.
- Main wires the module to `app.loadLocalStorage` / `app.saveLocalStorage` under a plugin-specific key such as `omux:device-id`.
- Default name format: platform word plus short ID suffix, for example `Desktop 4f2a`.
- Settings provides a device-name text control. Renaming updates only `devices[currentId].name`.
- Losing local storage creates a new device ID and record; old scratch data remains orphaned in `data.json`.

## Device-scoped workspace layer

Add a pure adapter (`src/domain/device-workspace.ts`) used by `WorkspaceController`:

- **Project:** build an effective workspace document for the current device: shared `items` plus scratch inserted at `scratchIndex` under the reserved key when enabled, device `active`, and device `recent`.
- **Merge:** take a planned effective document and write back shared items, scratch item, scratch index, device active/recent, while preserving all other device records and sidebar/settings state.
- Existing workspace planners keep their current pure input/output shape and operate on the projected document.
- Effective names drive picker lists, cycle order, recency, status bar, HUD, tab moves, and controller reads.
- Ensure `WorkspaceController` wraps all planner calls through project/merge so no planner can accidentally write the scratch sentinel into shared items.

Ordering rules:

- Effective order is shared item order with scratch inserted at clamped `scratchIndex`.
- Reordering two shared workspaces changes shared item order only.
- Reordering scratch with a neighbor changes `scratchIndex` only and leaves shared relative order unchanged.
- Creating a new shared workspace appends after existing shared names; scratch keeps its index.
- Renaming/deleting shared workspaces repairs or clamps scratch index/active/recent as needed.

## Scratch behavior

### Enabled state

- Setting: **Scratch workspace** under Settings -> Behavior, default off.
- Enabling on a device creates `scratch` as an empty workspace item if absent and sets `scratchIndex` to its existing value or `0`.
- Enabling does not activate scratch; the current active workspace remains active.
- While enabled, scratch appears in the effective workspace collection as workspace 1 (unless moved) with display label `Scratch`.

### Allowed operations

- Switch to and from scratch.
- Open, close, move, and reorder tabs inside scratch.
- Move tabs between scratch and shared workspaces.
- Move scratch in workspace order via picker reorder and swap-next/swap-previous.
- Capture and autosave scratch layout into the current device record.
- Select scratch as the target of tab moves.

### Prohibited operations

- Delete or close workspace: `delete`, `Workspaces > Space > Close Space`, picker delete/X, and status-bar delete refuse scratch with a Notice.
- Rename: rename command, picker rename, and status-bar rename refuse scratch.
- Close-on-empty deletion: closing scratch's last tab, or moving its last tab out with close-empty enabled, leaves scratch empty instead of deleting it.
- Startup/load repair must never drop the scratch item.

### Disable behavior

- Turning the option off hides scratch from lists/cycle/status/picker immediately.
- If scratch is active when disabling, switch live to a fallback shared workspace before hiding it, then persist the setting.
- Scratch data stays in the device record; re-enabling restores it.

### Rollback and failure

- Setting changes and scratch creation/removal participate in the existing coordinator operation lane: snapshot, apply, save, mirror, rollback on failure.
- If disabling cannot switch away from scratch, leave the option enabled and report the failure.
- Scratch apply/switch failures use the existing workspace restore path and never overwrite the saved scratch layout with a failed live capture.

## Settings

Add:

- `scratchWorkspace?: boolean` in `OmuxSettings`, default false, normalized in `settings/model.ts`.
- Behavior toggle: **Scratch workspace** with a description stating it is saved only for this device and is not synced across devices.
- A device-name text setting (or a small Device section) reading/writing `devices[currentId].name`.

Update product docs (`docs/product/workspaces.md`, `docs/product/interface.md`) after implementation to describe per-device active state and scratch behavior.

## UI integration

- Picker:
  - Include scratch in workspace and spaces modes when enabled, with label `Scratch`.
  - Typing `Scratch` selects the existing scratch row rather than offering a duplicate create row.
  - Workspace action availability disables rename/delete for scratch; swap/reorder/load/tab actions remain available.
- Status bar and menu:
  - Show `Scratch` label when active; update optimistically/rollback like other workspaces.
  - Disable or omit rename/delete entries for scratch.
- Navigation HUD:
  - Use display labels when listing names; scratch participates in cycle order when enabled.
- Native mirror:
  - `NativeWorkspaceMirror` receives shared items only; active scratch falls back to the device's last/first valid shared workspace for mirror metadata.
  - No scratch layout is written to `.obsidian/workspaces.json` or synced to the built-in Workspaces plugin.
- Reset:
  - Reset keeps the current device identity.
  - Fresh state has no scratch unless the option is enabled after reset; existing behavior for workspaces/sidebars/settings otherwise unchanged.

## Files expected to change

- `src/base/data.ts` — v5 types, `scratchWorkspace` setting.
- `src/core/migration.ts` — v5 migration with device context.
- `src/storage/data-store.ts` — canonicalize shared workspaces and device records.
- `src/device.ts` (new) — local device ID load/create with injectable storage.
- `src/domain/device-workspace.ts` (new) — project/merge, ordering, scratch helpers.
- `src/domain/workspace.ts` — necessary planner/helper adjustments for scratch guards and shared rename/delete repair.
- `src/app/workspace-controller.ts` — device-scoped reads/writes, initialization, guards, mirror input.
- `src/runtime/workspace-runtime.ts` — shared-only mirror signature if needed.
- `src/main.ts` — device identity wiring, settings/device name accessors.
- `src/settings/model.ts`, `src/settings/schema.ts` — setting and device name control.
- `src/picker/unified-picker.ts`, `src/picker/types.ts` — labels/actions/create matching.
- `src/ui/status-bar.ts`, `src/ui/navigation-hud.ts` — labels and scratch menu actions.
- Tests under `tests/unit/` and targeted additions under `tests/e2e/suites/`.

## Implementation phases

1. **Contracts and migration.** Add types, v5 migration, device context in `DataStore.load`, canonicalization, and migration/canonicalization tests.
2. **Identity and device records.** Add device ID module, default naming, device-name setting, and tests with fake local storage.
3. **Per-device active/recent.** Add device projection/merge adapter; wire `WorkspaceController` initialization and switch/capture paths; update all callers of `workspaces.active`/`workspaces.recent`.
4. **Scratch core.** Add sentinel helpers, scratch option, creation/ordering, move support, delete/rename/close-empty guards, toggle-off fallback, and native mirror exclusion.
5. **UI surfaces.** Update picker, status bar, HUD, settings, and docs.
6. **Verification and cleanup.** Update existing tests/fixtures for v5, add targeted E2E smoke coverage, run verification, remove obsolete helpers.

## Tests and acceptance

Unit coverage:

- Device ID load/create/persist and invalid-value regeneration.
- Migration v4 -> v5 moves active/recent into current device only; shared items and sidebars (including mobile) unchanged; scratch absent by default.
- Canonicalization validates device keys, names, active, recent, scratch item, and scratch index; repairs stale references.
- Projection/merge keeps scratch out of shared items and preserves other device records; scratch ordering/move semantics; hidden scratch when option off.
- Scratch cannot be deleted, renamed, or auto-closed when emptied; can be switched, edited, moved, and used for tab moves.
- Toggling scratch off while active switches to a shared fallback and preserves hidden scratch data.
- Shared workspace rename/delete repairs all device records.

Targeted E2E smoke (isolated headless Obsidian):

- Enable scratch; verify it appears first in workspace list/cycle, switch to it, edit, restart, and confirm persistence.
- Verify `data.json` stores scratch under the device record, not shared items, and the native mirror contains no scratch.
- Simulate a second device ID and verify independent active workspace and scratch state.

Required checks after the last edit:

```sh
bun run verify:fast
```

Run the targeted headless E2E suite for live workspace behavior. Do not run the full benchmark or stress suites for this feature unless asked.

Acceptance criteria:

- Existing workspace, sidebar, picker, HUD, settings, fault, and stress behavior remains intact.
- Per-device active workspace is isolated across devices sharing one synced `data.json`.
- Scratch is off by default; enabled per device; saved only in the owner's device record; appears as workspace 1; can be moved; cannot be deleted.
- `sidebars.mobile` and all sidebar preset behavior are unchanged.
- No device record stores a platform field.

## Risks and limitations

- `data.json` is synced as a whole file. Device-keyed records prevent logical cross-device edits, but concurrent writes can still overwrite another device's record through last-writer-wins sync conflict handling.
- Local storage is vault-scoped; the same physical device in two vaults gets two device IDs, and clearing app storage creates a new device ID with orphaned old records.
- Excluding scratch from the native mirror means Obsidian may briefly restore a shared fallback layout before Omux applies an active scratch workspace on startup.
- Shared workspace renames/deletions performed on one device may only repair stale references in other devices' records when those records are updated or loaded.
