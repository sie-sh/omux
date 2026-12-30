---
updated: 2026-12-30
---

# Shared reconciler

```text
src/host/reconcile/
  types.ts   live-node adapter types, plan types, reconcile options
  live.ts    live-node inspection, constructors, leaf creation/activation
  plan.ts    desired-tree normalization and container matching
  dom.ts     parent/DOM sync, dimensions, tab/container ordering, header cleanup, resize request
  apply.ts   reconcileTree orchestration
  index.ts   public reconciler surface
```

The reconciler is shared by workspace and sidebar appliers. It is split by responsibility because it is the highest-risk adapter surface: it calls live `WorkspaceParent`/`WorkspaceTabs`/`WorkspaceSplit` methods behind runtime checks. Keeping planning, DOM operations, and orchestration separate makes capability failures and ordering bugs localized.

## Non-obvious rules

- **Containers before leaves.** Missing containers are created and attached alongside old children before any leaf is moved or closed, so the root and sidedocks never transiently empty.
- **Plan matching.** Desired children are matched to live containers by leaf overlap, kind, direction/count, and index proximity. This preserves mounted views and limits DOM churn.
- **Leaf identity over index.** Tabs are selected by leaf identity when available; index selection is the fallback.
- **Dimensions only when defined.** `applyDimension` leaves live sizing untouched when the desired tree omits `dimension`. A tree without dimensions therefore preserves current sizing instead of resetting it to `null`.
- **Sidedock width is explicit.** Width is not a tree property. The applier passes `sidedockWidth` from the side wrapper; the reconciler calls `setSize` only when provided.
- **DOM order matches the model.** `syncChildDomOrder`, `reorderTabLeaves`, and `reorderChildContainers` repair live `children` and container DOM order instead of assuming model order is visible.
- **Stacked-tab cleanup.** Obsidian's stacked-tab update can leave stale headers in the header strip. `cleanupStaleTabHeaders` removes headers not belonging to current children.
- **Skip unchanged tabs work.** When a tabs group's child order, `currentTab`, and stacked state did not change, tab recompute and header cleanup are skipped. Deferred loading calls `loadIfDeferred()` only for selected leaves that report `isDeferred`.
- **Motion stays with the host.** Selection and `setStacked` may trigger their own scroll/geometry work; `reconcileTree` does not suppress motion itself. Workspace apply wraps the reconcile in `beginSwitchMotionGuards` and calls `finalize()` once before verification; sidebar apply disables per-side resize and the host requests one resize and saves the native layout only when a side changed.
- **No silent model-only success.** Missing required methods throw a logged apply failure instead of updating only the in-memory model.

## Focus and open-state ordering

The host apply path, not the reconciler, owns focus and open-state policy. The sidebar host apply sets target open state after reconciliation because reconciliation can collapse an empty sidedock; focus restoration runs after open state is settled. Workspace host apply explicitly activates the selected target leaf after reconciliation and before verification.
