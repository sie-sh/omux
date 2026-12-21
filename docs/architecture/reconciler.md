# Shared reconciler

```text
src/host/reconcile/
  types.ts   live-node adapter types, plan types, reconcile options
  live.ts    live-node inspection, constructors, leaf creation/activation
  plan.ts    desired-tree normalization and container matching
  dom.ts     parent/DOM operations, dimensions, tab ordering/header cleanup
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
- **Stacked-tab cleanup.** Obsidian's stacked-tab update can leave stale headers in the header strip. `cleanupStaleTabHeaders` removes headers not belonging to current children.
- **No silent model-only success.** Missing required methods throw a logged apply failure instead of updating only the in-memory model.

## Focus and open-state ordering

The applier, not the reconciler, owns focus and open-state policy. The sidebar applier applies target open state after reconciliation because reconciliation can collapse an empty sidedock; focus actions run after open state is settled. The workspace applier explicitly activates the selected target leaf after reconciliation.
