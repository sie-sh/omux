---
updated: 2026-12-30
---

# Rewrite documentation

> **Implementation record.** Current behavior and module boundaries are documented in [Architecture overview](../../../architecture/overview.md) and `docs/product/`; current commands and test layout are in [Development and testing](../../../architecture/development.md). This folder records the clean-room rewrite spec and its decisions; where a planning checkbox differs from the source, the source and current docs win.

Working spec and implementation record for the Omux sidebar/workspace rewrite.

- [Specification](spec.md)
- [Implementation plan](plan.md)
- [Performance and benchmark plan](performance.md)
- [Testing and verification plan](testing.md)

Current product/architecture/research docs remain under `docs/product`, `docs/architecture`, and `docs/research`.

## Current decisions

- **Clean-room rewrite:** move existing implementation files into `old/` at the repo root and leave them untouched as reference. New implementation is written fresh in the normal source locations; old files are not imported, built, or tested.
- **Migration required:** read existing `data.json` and migrate the current workspace setup, sidebar presets, settings, and recency into the new schema without losing the current workspace state.
- **Do not chase the old sidebar bug first:** clean-room rewrite; re-evaluate only if the same symptom appears in the new implementation.
- Terminology: **sidebar** and **sidebar preset** (not side dock). Use `Sidebar*` code names.
- Shared architecture, domain-specific implementations: workspaces and sidebar presets are named collections of layouts applied to surfaces; each domain has one capture function and one apply function.
- Shallow persisted placement + session-only deep leaf cache (`ephemeral` + DOM scroll snapshots), keyed by stable leaf ID.
- Main workspace capture persists tree placement, stable leaf IDs, full `viewState`, `pinned`, `activeLeafId`; cursor/selection and scroll go in the deep cache.
- Sidebar capture persists left/right surface placement, stable leaf IDs, `viewType`, active-tab metadata, tree `dimension`, and policy-gated `open`/`width`; plugin view state and contextual/file-bound behavior are ignored in the first implementation. Cursor/selection and scroll go in the deep cache.
- Flex `dimension` is always captured/restored. Sidebar `width` is optional (default off); open-sidebar capture is optional (default on).
- Workspace reuse: `applyWorkspace` matches stable leaf ID + matching view signature first, then signature (`viewType|state.file`) and `viewType` fallback according to `reuse: "exact" | "signature" | "viewType"` (default `"viewType"`). Sidebar applies use stable ID bindings; `SidebarRuntime.bindLiveToTarget` maps target IDs onto live leaves by view-type occurrence when IDs differ.
- Sidebar apply is strict: leaves not represented in the target preset are detached, not preserved. No per-plugin ownership list.
- Focus: sidebar switches keep keyboard focus/cursor in the main note/current location; preserve active tab per tabs group/side and cursor/scroll for all leaves. Workspace `activeLeafId` is the focused main leaf.
- Switch motion: workspace apply wraps reconciliation in `src/host/switch-motion.ts` guards: smooth main-tab scroll becomes instant, sliding/visibility updates are deferred to `finalize()` before verification, and header WAAPI animations finish immediately. `.app-container.no-transition` is held for the apply window plus 500 ms; sidebar apply uses transition suppression only.
- Workspace internal shape is ours; native `.obsidian/workspaces.json` writes use Obsidian’s serialized workspace shape. Live layout (including sidebars) is saved to Obsidian’s `workspace.json` via undocumented `Workspace.saveLayout()` after sidebar changes.
- Missing view creator: skip the leaf, continue applying, and toast the failed view-type IDs. Abort/restore only when the apply cannot continue structurally or persistence fails.
- First install/no data: seed main workspaces from native Obsidian workspaces; seed one sidebar preset from a live capture of current sidebars (no per-workspace sidebar import).
- Missing native workspaces: do not read it; capture the current live main workspace and write normally on the next relevant workspace change. Corrupt native workspaces: toast, capture current live main workspace, regenerate.
- Corrupted `data.json`: move it to a dated backup, then regenerate from native Obsidian workspaces (main only) + live sidebar capture. Backup naming/format is an implementation detail.
- Apply order: apply → verify → persist plugin data and native workspaces mirror. Never mirror an unverified layout.
- Errors always show an Obsidian native toast. Persistence or apply failure restores the pre-apply snapshot; no incremental step rollback.
- Logging writes one session file per plugin activation, not `data.json`. Errors are always recorded; verbose events only when debug is on. Settings provides an error-bundle export/copy action (default copy + download).
- Persistence migration is versioned and runs on load; canonicalization is a separate idempotent shape conversion.

## Future/non-blocking

- Further workspace reuse strategies beyond exact/signature/viewType and sidebar mapping rules.
- Sidebar `pinned` capture.
- Real-plugin compatibility exceptions discovered by the compatibility test matrix.
