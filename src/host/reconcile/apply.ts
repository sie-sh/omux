import type { WorkspaceLeaf } from "obsidian";
import {
  collectLiveLeaves,
  collectLiveNodes,
  findSplitCtor,
  findTabsCtor,
  isLiveLeaf,
  isLiveSplit,
  isLiveTabs,
} from "./live";
import {
  collectPlans,
  desiredDirection,
  matchSplitChildren,
  rootDesired,
} from "./plan";
import {
  applyDimension,
  applySidedockWidth,
  cleanupStaleTabHeaders,
  insertChildLike,
  preparePlans,
  removeChildLike,
  removeLeafFromParent,
  reorderChildContainers,
  reorderTabLeaves,
  requestWorkspaceResize,
} from "./dom";
import type {
  ContainerPlan,
  DesiredLeaf,
  DesiredNode,
  LiveNodeLike,
  ReconcileTreeOptions,
  SplitPlan,
  TabsPlan,
} from "./types";
import { debugLog } from "../../logging";

/**
 * Reconciles one live tree in place to `options.desiredRoot` using already-matched leaves.
 * Structural mutations throw so the caller restores its snapshot; optional cleanup (pinning,
 * deferred loads, resize request) stays best-effort. Callers must verify the live result before commit.
 */
export async function reconcileTree(options: ReconcileTreeOptions): Promise<Map<DesiredLeaf, WorkspaceLeaf>> {
  // 1. Inventory the live tree and build the desired plan.
  const ws = options.workspace;
  const root = options.root as unknown as LiveNodeLike;
  const matched = options.matchedLeaves ?? new Map<DesiredLeaf, WorkspaceLeaf>();
  const tabsCtor = findTabsCtor(ws, root);
  const splitCtor = findSplitCtor(root);
  const applyDimensions = options.applyDimensions !== false;
  const rootState = root as unknown as { collapsed?: boolean; expand?: () => void };
  const wasCollapsed = typeof rootState.collapsed === "boolean" ? rootState.collapsed : null;
  const oldNodes = collectLiveNodes(root);
  const oldLiveLeaves = new Set<WorkspaceLeaf>(collectLiveLeaves(root));
  const oldContainers = oldNodes.filter((node) => node !== root && (isLiveTabs(node) || isLiveSplit(node)));
  debugLog("reconcile", "start", () => ({
    rootType: root.type,
    oldLeaves: oldLiveLeaves.size,
    matchedLeaves: matched.size,
  }));
  const matchedOldLeaves = new Set<WorkspaceLeaf>();
  for (const leaf of matched.values()) {
    if (oldLiveLeaves.has(leaf)) matchedOldLeaves.add(leaf);
  }

  const desired = rootDesired(options.desiredRoot);
  const rootPlan: SplitPlan = { kind: "split", desired, live: root, children: [], parent: null };
  const oldRootChildren = Array.isArray(root.children) ? root.children.slice() : [];
  rootPlan.children = matchSplitChildren(desired.children, oldRootChildren, matched, oldLiveLeaves, rootPlan);
  preparePlans(rootPlan, root, ws, tabsCtor, splitCtor);
  const plans: { tabs: TabsPlan[]; splits: SplitPlan[] } = { tabs: [], splits: [] };
  collectPlans(rootPlan, plans);

  // 2. Match/reconcile tabs: create missing leaves, move reused leaves, close stale leaves.
  for (const plan of plans.splits) {
    if (!plan.live || plan.live === root) continue;
    const dir = plan.desired.direction ?? "horizontal";
    if (plan.live.direction !== dir) {
      if (typeof plan.live.setDirection !== "function") throw new Error("omux: split does not support setDirection");
      plan.live.setDirection(dir);
    }
  }

  const closedOldLeaves = new Set<WorkspaceLeaf>();
  for (const tabsPlan of plans.tabs) {
    const tabs = tabsPlan.live;
    if (!tabs) continue;
    const tabChildrenBefore = Array.isArray(tabs.children) ? tabs.children.slice() : [];
    const tabCurrentBefore = tabs.currentTab;
    const tabStackedBefore = tabs.isStacked === true;
    const desiredActual: WorkspaceLeaf[] = [];
    for (const entry of tabsPlan.leaves) {
      let leaf = matched.get(entry.desired);
      const created = !leaf;
      if (!leaf) {
        const index = tabs.children?.length ?? 0;
        leaf = await options.createLeaf(tabs, index, entry.desired);
        matched.set(entry.desired, leaf);
      }
      desiredActual.push(leaf);
      const liveLeaf = leaf as unknown as LiveNodeLike;
      if (liveLeaf.parent !== tabs) {
        if (liveLeaf.parent) removeLeafFromParent(leaf);
        liveLeaf.setDimension?.(null);
        insertChildLike(tabs, tabs.children?.length ?? 0, liveLeaf);
        options.onMovedLeaf?.(leaf);
      } else if (created) {
        options.onMovedLeaf?.(leaf);
      }
      if (entry.desired.pinned) {
        try {
          leaf.setPinned?.(true);
        } catch (err) {
          debugLog("reconcile", "restore pinned leaf failed", () => ({ error: String(err) }));
        }
      }
    }
    const desiredSet = new Set<LiveNodeLike>(desiredActual as unknown as LiveNodeLike[]);
    for (const child of (tabs.children ?? []).slice()) {
      if (desiredSet.has(child)) continue;
      if (!isLiveLeaf(child)) continue;
      const childLeaf = child as unknown as WorkspaceLeaf;
      if (oldLiveLeaves.has(childLeaf) && matchedOldLeaves.has(childLeaf)) {
        if ((childLeaf as unknown as LiveNodeLike).parent === tabs) removeLeafFromParent(childLeaf);
      } else if (!closedOldLeaves.has(childLeaf)) {
        closedOldLeaves.add(childLeaf);
        childLeaf.detach();
      }
    }
    reorderTabLeaves(tabs, desiredActual, options.onMovedLeaf);
    const targetCount = tabsPlan.leaves.length;
    const desiredCurrent = targetCount > 0
      ? Math.max(0, Math.min(targetCount - 1, typeof tabsPlan.desired.currentTab === "number" ? tabsPlan.desired.currentTab : 0))
      : 0;
    const selectedLeaf = desiredActual[desiredCurrent];
    const alreadySelected = tabs.currentTab === desiredCurrent && tabs.children?.[desiredCurrent] === selectedLeaf;
    if (selectedLeaf && !alreadySelected) {
      if (typeof tabs.selectTab === "function") tabs.selectTab(selectedLeaf);
      else if (typeof tabs.selectTabIndex === "function") tabs.selectTabIndex(desiredCurrent);
      else throw new Error("omux: workspace tabs do not expose tab selection");
    }
    const wantStacked = tabsPlan.desired.stacked === true;
    const wasStacked = tabs.isStacked === true;
    if (wasStacked !== wantStacked) {
      if (typeof tabs.setStacked !== "function") throw new Error("omux: workspace tabs do not support setStacked");
      tabs.setStacked(wantStacked);
    }
    // Selection and setStacked already request their own scroll; the motion guard
    // converts those smooth calls to instant and finalizes geometry once.
    const tabOrderChanged = tabChildrenBefore.length !== desiredActual.length ||
      desiredActual.some((leaf, index) => tabChildrenBefore[index] !== (leaf as unknown as LiveNodeLike));
    const tabSelectionChanged = tabCurrentBefore !== desiredCurrent || tabs.currentTab !== desiredCurrent;
    const tabStackedChanged = tabStackedBefore !== (tabs.isStacked === true);
    if (tabOrderChanged || tabSelectionChanged || tabStackedChanged) {
      if (typeof tabs.recomputeChildrenDimensions === "function") tabs.recomputeChildrenDimensions();
      else tabs.updateTabDisplay?.();
      cleanupStaleTabHeaders(tabs, desiredActual);
    }
  }

  // 3. Close unmatched live leaves and remove unused containers.
  for (const leaf of oldLiveLeaves) {
    if (matchedOldLeaves.has(leaf) || closedOldLeaves.has(leaf)) continue;
    const liveLeaf = leaf as unknown as LiveNodeLike;
    if (!liveLeaf.parent) continue;
    closedOldLeaves.add(leaf);
    leaf.detach();
  }

  const keptContainers = new Set<LiveNodeLike>();
  for (const split of plans.splits) if (split.live) keptContainers.add(split.live);
  for (const tabs of plans.tabs) if (tabs.live) keptContainers.add(tabs.live);
  const postOrder: LiveNodeLike[] = [];
  const collectPostOrder = (node: LiveNodeLike): void => {
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (!isLiveLeaf(child)) collectPostOrder(child);
      }
    }
    postOrder.push(node);
  };
  for (const node of oldContainers) collectPostOrder(node);
  const seen = new Set<LiveNodeLike>();
  for (const container of postOrder) {
    if (seen.has(container)) continue;
    seen.add(container);
    if (keptContainers.has(container)) continue;
    const parent = container.parent;
    if (parent && Array.isArray(parent.children) && parent.children.includes(container)) {
      removeChildLike(parent, container);
    }
  }

  // 4. Order split children, apply dimensions/direction, and load deferred active tabs.
  for (const plan of plans.splits) {
    if (!plan.live || !Array.isArray(plan.live.children)) continue;
    const ordered = plan.children
      .map((child) => child.live)
      .filter((child): child is LiveNodeLike => !!child);
    reorderChildContainers(plan.live, ordered);
    if (applyDimensions) {
      for (const childPlan of plan.children) {
        if (childPlan.live) applyDimension(childPlan.live, childPlan.desired.dimension, "layout container");
      }
    }
  }

  const direction = desiredDirection(desired, root);
  if (direction && root.direction !== direction) {
    if (typeof root.setDirection !== "function") throw new Error("omux: root split does not support setDirection");
    root.setDirection(direction);
  }
  if (applyDimensions) {
    applyDimension(root, desired.dimension, "root split");
    applySidedockWidth(root, options.sidedockWidth, "root split");
  }
  if (typeof root.recomputeChildrenDimensions === "function") root.recomputeChildrenDimensions();
  if (plans.splits.length > 0 && wasCollapsed === false && rootState.collapsed === true) rootState.expand?.();
  if (options.loadDeferred !== false) {
    const loads: Promise<void>[] = [];
    for (const tabsPlan of plans.tabs) {
      const tabs = tabsPlan.live;
      if (!tabs || !Array.isArray(tabs.children) || tabs.children.length === 0) continue;
      const index = Math.max(0, Math.min(tabs.children.length - 1, tabs.currentTab ?? 0));
      const current = tabs.children[index];
      if (current && typeof current.loadIfDeferred === "function" &&
        (current as unknown as { isDeferred?: boolean }).isDeferred === true) {
        loads.push(Promise.resolve(current.loadIfDeferred()).catch((err) => {
          debugLog("reconcile", "deferred leaf load failed", () => ({ error: String(err) }));
        }));
      }
    }
    if (loads.length > 0) await Promise.all(loads);
  }
  if (options.requestResize !== false) requestWorkspaceResize(ws);
  return matched;
}

export function findDesiredLeafById(node: DesiredNode | null, leafId: string): DesiredLeaf | null {
  if (!node) return null;
  if (node.type === "leaf") return node.id === leafId ? node : null;
  for (const child of node.children) {
    const found = findDesiredLeafById(child, leafId);
    if (found) return found;
  }
  return null;
}

export function findDesiredLeaf(
  node: DesiredNode | null,
  predicate: (leaf: DesiredLeaf) => boolean,
): DesiredLeaf | null {
  if (!node) return null;
  if (node.type === "leaf") return predicate(node) ? node : null;
  for (const child of node.children) {
    const found = findDesiredLeaf(child, predicate);
    if (found) return found;
  }
  return null;
}
