---
updated: 2026-12-30
---

# Sidebar Columns (`sidebar-columns`)

Repo: https://github.com/an1uk/obsidian-sidebar-columns. Author: Alan. `ref/obsidian-sidebar-columns` commit `297875a`. Downloads: unknown.
Overlap verdict: narrow structural overlap with Omux's future sidebar layouts; no preset-switching overlap; useful for safety/backup patterns.

## What it does
Adds native experimental column and row arrangements to real sidebars: full-height columns, full-width bottom rows, and splitting a row right. Users then drag existing tabs into empty structures. Includes session-only column collapse, compatibility consent/version overrides, mandatory layout backups and full-workspace restore. Desktop only; baseline Obsidian 1.14.4 (`ref/obsidian-sidebar-columns/manifest.json:1-13`; `ref/obsidian-sidebar-columns/src/main.ts:8`).

## Save / restore mechanism
There is no sidebar preset model. Operations construct and mutate native `WorkspaceSplit`/`WorkspaceTabs` trees through `insertChild`/`removeChild`/`replaceChild`, `createLeafBySplit`, `setDimension` and undocumented sidebar fields (`ref/obsidian-sidebar-columns/src/adapter.ts:1-51,806-824,921-1222`).
Existing views remain loaded: existing branches move as native objects and a new empty leaf/group is moved into the new column or row; no cloning (`ref/obsidian-sidebar-columns/src/adapter.ts:972-1024`). The only restore is full-workspace backup restore through `changeLayout`, which can replace both sidebars, central tabs and pop-outs and discard transient view state (`ref/obsidian-sidebar-columns/src/main.ts:60-62,178-183`).
Scroll, cursor, history and unsaved input survive structural operations because leaves are not recreated. Nothing captures those states explicitly; full restore may lose them. Selection, pinned state, dimensions, focus and tree identity are captured for verification/rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:782-804,845-918,1100-1221`).

## Animation suppression
None. No CSS transition/animation override, WAAPI call or forced class. `nextFrame` waits one animation frame or 250 ms before validating geometry; that is a settle wait, not animation disabling (`ref/obsidian-sidebar-columns/src/adapter.ts:1224-1236`). `styles.css` contains only collapse/control styling.

## Switch speed and async / race handling
No preset switching or debounce. Actions are exclusive: a second operation is rejected rather than queued (`ref/obsidian-sidebar-columns/src/operations.ts:36,57-61`).
Flow: compatibility check, target check, consent, validate full native layout, mandatory backup, revision check, mutate, then frame-settled verification (`ref/obsidian-sidebar-columns/src/operations.ts:66-90`).
No auto-save. Workspace revision is serialized `workspace.getLayout()` before and after backup; stale targets abort (`ref/obsidian-sidebar-columns/src/main.ts:54-56`; `ref/obsidian-sidebar-columns/src/operations.ts:73-81`). Mutations verify precondition tree, owned empty leaf, resulting tree and pixel geometry. Failure rolls back only unchanged operation-owned structure/ratios/focus; concurrent changes stop rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:856-918,1021-1095,1170-1220`).
Backups are validated before write, read back and checksum-verified; baseline is protected and recent snapshots are bounded (`ref/obsidian-sidebar-columns/src/backups.ts:124-176`).

## Sidebar handling
Left/right are independent targets but have no separate presets. `setDimension` adjusts widths for new rows/columns and restores them on rollback; root size/collapse are validated and preserved during operations (`ref/obsidian-sidebar-columns/src/adapter.ts:826-879,921-1024`).
Column collapse is session-only: a 32 px style-only rail that keeps views loaded and expands before resize, drag, layout changes, workspace replacement, unload and geometry measurements (`ref/obsidian-sidebar-columns/src/adapter.ts:357-384,507-576,657-672`). Pop-out targets are rejected (`ref/obsidian-sidebar-columns/src/adapter.ts:232-251`).

## Extras Omux does not have
- Per-version compatibility override gate for Obsidian 1.14.4 (`ref/obsidian-sidebar-columns/src/main.ts:8,130-151`).
- Consent and lifecycle invalidation before first/unsafe operation (`ref/obsidian-sidebar-columns/src/operations.ts:47-64`).
- Protected baseline plus five rotating snapshots with SHA-256 metadata and offline raw `.workspace.json` recovery (`ref/obsidian-sidebar-columns/README.md:67-95`; `ref/obsidian-sidebar-columns/src/backups.ts:124-176`).
- Native-split detection, RTL-aware insertion, gesture-time fold expansion, and geometry/theme-failure rollback (`ref/obsidian-sidebar-columns/src/adapter.ts:292-304,362-384,1100-1130`).

## Gaps vs Omux
No sidebar presets, picker/HUD, main-workspace presets, pane-history or explicit scroll/cursor restore, move-tab command, diffing, mobile support or public API (`ref/obsidian-sidebar-columns/src/main.ts:10-105`).
Focus is preserved around operations and restored after fold expansion, but there is no general focus/history model (`ref/obsidian-sidebar-columns/src/adapter.ts:570-576,647-653`). Failure recovery beyond a single operation is manual full-workspace restore.

## Notable implementation details and weaknesses
- Captures native-tree invariants before/after and restores only values proven unchanged, avoiding clobbering concurrent edits (`ref/obsidian-sidebar-columns/src/adapter.ts:782-804,845-918`).
- Scoped inline-style restoration preserves later plugin edits to the same element (`ref/obsidian-sidebar-columns/src/adapter.ts:578-625`).
- rAF settle has a 250 ms timeout fallback for hidden/background windows (`ref/obsidian-sidebar-columns/src/adapter.ts:1224-1236`).
- Weakness: heavy dependence on undocumented constructors, prototype hooks and private fields; hence the strict version gate (`ref/obsidian-sidebar-columns/src/adapter.ts:157-230,306-360`).
- Weakness: full restore discards transient state; collapse is styling rather than native tree state; frame settle may miss slow theme animations.

## Size breakdown
[Rough; lockfiles excluded] Source ~2.0k lines, almost entirely `src/adapter.ts` (1,237). Tests ~2.3k, including `tests/adapter.test.ts` (1,445 lines) with a fake Obsidian workspace. Runtime acceptance scripts ~1.5k, docs ~0.5k, CSS ~50. `pnpm-lock.yaml` is separately 3,204 generated lines.

## Omux comparison
| Area | Sidebar Columns | Omux |
| --- | --- | --- |
| Scope | Structural sidebar editing | Saved workspaces and sidebar presets |
| View reuse | Reuses leaves for edits; full restore reloads | Reuses and verifies leaves |
| Switching | No presets | Named switch with verification |
| State | Implicit reuse; lost on full restore | Explicit scroll/cursor/history handling |
| Safety | Strong backups and guarded rollback | Preserve-on-fail switch semantics |
