---
updated: 2026-12-30
---

# Refactor 2 architecture

> **Status: historical first-wave target design.** The module boundaries below (`features/`, `state/`, `core/` split) were later completed and evolved into the current `app` / `domain` / `runtime` / `host` model documented in [Architecture overview](../../architecture/overview.md). Use that document for current dependency direction and ownership; this file is the sprint design record.

## Purpose

Refactor 2 keeps the product behavior of the current rewrite—normalized tree layouts, workspaces, sidebar presets, picker, HUD, settings, and recovery—while removing duplicated state ownership, capture paths, apply pipelines, and rollback logic. The target is a small shared spine that domains plug into; domain policy stays explicit rather than being reimplemented in each manager and host method.

The governing principle is one owner per state:

| State | Owner | Lifetime |
| --- | --- | --- |
| Persisted document (`OmuxData`: workspaces, sidebars, settings, recency, visuals) | document store | disk (`data.json`) |
| Live Obsidian leaves, views, focus, and bindings | host adapter | current app session |
| Deep pane state (cursor, selection, scroll, history, file-explorer state) | session leaf cache | session only |
| Ephemeral UI state (picker mode/input, HUD, status bar) | UI controllers/modals | component lifetime |

Managers and UI never write another owner's state directly. A switch is a coordinated transition across the three state owners, not a side effect threaded through several layers.

## Module boundaries

```text
src/
  base/       shared domain types only (tree, data, pane state, picker IDs)
  core/       pure helpers: canonicalization, migration, tree/workspace/sidebar transforms, actions, cycle queue
  state/      session cache, operation lane, document store, transition coordination
  storage/    injected-I/O persistence: data.json and native workspaces mirror
  host/       all Obsidian API and private-API access: capture, apply, verify, reconcile, interop
  features/   user operations/controllers: workspace and sidebar commands
  picker/     picker data, keybinds, symbols, modal UI
  settings/   settings model, schema, settings tab
  ui/         HUD, status bar, modals
  logging.ts  session log and error bundle
  errors.ts   user-visible error reporting
  main.ts     plugin lifecycle and composition root
```

Dependency direction is inward:

```mermaid
flowchart LR
  UI[ui / picker / settings] --> F[features]
  F --> S[state]
  F --> H[host]
  S --> C[core]
  H --> C
  S --> B[base]
  H --> B
  C --> B
  Storage[storage] --> C
  Storage --> B
  H -. imports .-> Obsidian[obsidian / private API]
```

- `base/` has no imports from other source folders. Shared persisted/runtime data types live here so dependency direction is explicit and `types.ts`-style monoliths do not return.
- `core/` is deterministic domain logic with no Obsidian runtime imports and no I/O. Migration and canonicalization belong here; runtime apply/planner code assumes the current schema.
- `state/` owns session state and orchestration primitives. It has no Obsidian imports: adapters and host ports are passed in. `OperationLane` serializes async work and recovers its tail after a rejection; `LeafCache` stores session-only pane state.
- `storage/` owns file/native-mirror I/O through injected adapters. `DataStore` handles `data.json` load/backup/save; `NativeWorkspaceMirror` handles the native workspaces read/write payload. Neither imports `obsidian`, touches global plugin state, shows notices, or persists during `load()`.
- `host/` is the only layer that imports `obsidian` or touches undocumented APIs (`insertChild`, `removeChild`, `setDimension`, `setStacked`, `selectTab`, `requestSaveLayout`, etc.). Capability checks and fallbacks stay here. Host methods expose capture/apply/verify results rather than calling managers.
- `features/` coordinates a single user intent. It does not mutate layout objects directly, run cleanup/rollback ad hoc, or perform capture/apply itself. User commands are routed through the operation lane and shared transition flow.
- `picker/`, `settings/`, and `ui/` present state and emit actions. They do not read/write the document store or private workspace internals; action definitions and availability come from `core/actions.ts` and the feature controllers.
- `main.ts` is composition only: load/migrate data through storage, construct host/state/features/UI, register lifecycle and interop hooks, and dispose them.

## Shared switch transition

Workspaces and sidebar presets use the same transition shape. The domain supplies policy; the spine supplies ordering, serialization, snapshots, verification, and failure handling.

1. **Enter lane.** A state-mutating operation queues on the operation lane. Rapid navigation is coalesced to the latest requested target by the cycle queue before it enters the lane; autosave/debounce timers are cancelled or suppressed for the span.
2. **Snapshot.** Capture the previous persisted state relevant to the operation and keep one pre-apply snapshot of the live/session context (bindings, cache, active/focus metadata). There is no incremental step rollback.
3. **Capture once.** Ask the domain host adapter for the current live capture: layout/preset tree, leaf bindings, active leaf/tab, and session pane cache entries. Capture is skipped while a mutation is already applying or when live panels are not associated with the active persisted record.
4. **Resolve policy and plan.** Merge the target item with domain policy (workspace `viewState`/`pinned`; sidebar placement-only payload, open/width flags, mobile/unique-pane rules). Plan reusable leaves by stable identity and reconcile each surface as a tree. Reuse policy is an explicit strategy input; it never falls back to positional or occurrence-only matching.
5. **Apply through host.** The host adapter reconciles live trees in place and applies open/width/focus/visibility behavior. Missing view creators are skipped and reported per leaf; a structural apply failure aborts. The host suppresses native transitions for the apply window and restores any temporary hooks in `finally`.
6. **Verify.** Read the live result independently: target layout/model, leaf/header identity and DOM order, active leaf/tab, focus guard, open/width state, scroll/cache restoration, and cleanup of transient UI. Verification is not a second capture pipeline and must not write persistence.
7. **Commit and persist.** Only after verification, commit the new active name/item/recency in the store and persist `data.json` through the serialized storage queue. After a verified workspace change, update the native workspaces mirror through `NativeWorkspaceMirror`; never write an unverified or corrupt layout to Obsidian's workspace file.
8. **Report and settle.** Publish status/HUD/UI updates after the commit. A persistence failure, apply/verify failure, or structural error shows a native Notice, logs the structured error, restores the pre-apply persisted and live snapshot through the safe previous path, and leaves future operations usable. A native mirror failure is reported while plugin data remains authoritative.

## Concurrency and capture rules

- All mutations that share the document are serialized. `OperationLane` is the common serialization primitive; the cycle queue is only navigation coalescing, not a second mutation lock.
- Layout events (`layout-change`, `active-leaf-change`, sidebar toggle/open hooks) are evidence, not commands. They schedule debounced autosave only when no apply is in flight and the live surface belongs to the active record. Events caused by the plugin itself are suppressed until the apply settles.
- Autosave and unload paths persist only captured live state that matches the active workspace/preset marker. A failed or partial switch leaves autosave suppressed so the stored target cannot be overwritten by stale live panels.
- A pane cache entry is session-only. It is keyed by stable leaf ID, moved with a moved leaf, cleared when a layout is intentionally discarded, and never merged from outgoing live leaves into incoming slots. History and scroll/cursor restoration are cache concerns; they never enter `data.json`.
- A failure in one independent pane view is reported and skipped only when the rest of the apply remains structurally valid. Errors that leave state/visual model divergent abort and restore the snapshot.

## Domain policies

| Policy | Workspace | Sidebar preset |
| --- | --- | --- |
| Surfaces | `main` only | `left` and `right` |
| Leaf payload | stable ID, viewType, `viewState`, optional `pinned`/icon | stable ID and viewType only; no plugin viewState/metrics |
| Surface metadata | active leaf | active leaf/tab; open state and width when their settings allow |
| Cache scope | leaves belonging to the active workspace | all leaves on both sides, including inactive tabs |
| Focus/input | active main leaf may take focus | never steal focus from the main note; focus guard covers async sidebar focus calls |
| Special behavior | close-on-empty, tab moves, recent/cycle, native mirror | unique-pane eligibility, mobile preset, global-search routing, toggle/open tracing |
| Identity | stable leaf IDs/bindings; reuse exact matches only | stable IDs/bindings per side; placement-only reconciliation |

Dimensions on split/tabs nodes are always captured and restored. Sidebar surface width and open state are explicitly policy-controlled (`saveSidebarWidth`, `captureSidebarOpenState`) rather than implicit fields hidden in a manager.

## Host and strategy seam

`ObsidianHost` owns live capture, reconcile invocation, activation/reveal, layout save/load, native workspace I/O adapters, and private API compatibility. Domain-specific apply policy is passed in or encapsulated by a domain adapter; host methods do not decide whether a workspace or sidebar manager should roll back or persist.

Reuse/apply variants (exact reuse, deferred loading, transition suppression, scroll behavior, and future layout-write strategies) belong behind a small strategy seam with independent verification. A strategy may change how a target layout is mounted; it must not own capture, rollback, persistence, or verification. The benchmark harness mirrors this seam for measurement and must not duplicate production switch logic.

## Storage, initialization, and diagnostics

- `DataStore.load()` distinguishes missing (`fresh`), valid (`ok`, with `migrated` flag), and corrupt (`corrupt`, fresh data, error, backup path/error). It never writes `data.json` during load; a corrupt document is backed up before any overwrite, and a failed backup is explicit so the caller can abort rather than destroy data.
- `DataStore.save()` serializes deterministic JSON writes and recovers its queue after a rejection. `NativeWorkspaceMirror` similarly serializes writes, uses `writeConfigJson` when available with an adapter fallback, and invokes the native sync callback only after a successful write.
- First install seeds main workspaces from native workspaces when valid and otherwise from the live layout; sidebar presets seed from one live capture. Migration upgrades stored versions once; runtime never re-canonicalizes arbitrary input as a side effect of apply.
- Errors are structured and user-visible: `reportError` writes to the session error log even when verbose debugging is off and shows an Obsidian notice. `logger`/the error bundle retain enough context for a user to export diagnostics; do not replace errors with console-only output or silent catches.

## Design constraints

- Follow `docs/architecture/code-style.md` for contract comments, numbered phase comments, commit/rollback boundaries, and splitting long functions.
- Reuse or delete before adding layers. New modules need a clear owner and a dependency direction that keeps `base` and `core` pure.
- One implementation of serialization, capture, planning, verification, backup naming, path joining, and queue recovery. Storage, state, and host share primitives instead of re-growing parallel copies.
- Types are imported from `src/base/**`; domain helpers live in `core/`; runtime orchestration lives in `state/`; Obsidian details stay in `host/`. No compatibility shims or duplicate legacy paths for pre-release internals.
- Comments state invariants, non-obvious Obsidian behavior, or why a failure path exists; no session narratives. Public behavior and user-visible naming remain in `docs/product/` and the rewrite spec.
