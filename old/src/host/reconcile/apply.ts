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
import { debugLog } from "../../debug";

export async function reconcileTree(options: ReconcileTreeOptions): Promise<Map<DesiredLeaf, WorkspaceLeaf>> {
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
    oldNodes: oldNodes.length,
    oldLeaves: oldLiveLeaves.size,
    oldContainers: oldContainers.length,
    matchedLeaves: matched.size,
    applyDimensions,
  }));
  const matchedOldLeaves = new Set<WorkspaceLeaf>();
  for (const leaf of matched.values()) {
    if (oldLiveLeaves.has(leaf)) matchedOldLeaves.add(leaf);
  }

  const desired = rootDesired(options.desiredRoot);
  const rootPlan: SplitPlan = {
    kind: "split",
    desired,
    live: root,
    children: [],
    parent: null,
  };
  const oldRootChildren = Array.isArray(root.children) ? root.children.slice() : [];
  rootPlan.children = matchSplitChildren(desired.children, oldRootChildren, matched, oldLiveLeaves, rootPlan);

  // Create missing containers and attach them alongside old children before any
  // leaf is moved or closed, so the root and sidedocks never transiently empty.
  preparePlans(rootPlan, root, ws, tabsCtor, splitCtor);

  const plans: { tabs: TabsPlan[]; splits: SplitPlan[] } = { tabs: [], splits: [] };
  collectPlans(rootPlan, plans);
  debugLog("reconcile", "plans collected", () => ({
    desiredType: desired.type,
    desiredDirection: desired.type === "split" ? desired.direction : undefined,
    tabsPlans: plans.tabs.length,
    splitPlans: plans.splits.length,
    matchedLeaves: matched.size,
  }));

  for (const plan of plans.splits) {
    if (!plan.live) continue;
    const desiredDir = plan.desired.direction ?? "horizontal";
    if (plan.live !== root && plan.live.direction !== desiredDir) {
      if (typeof plan.live.setDirection !== "function") {
        throw new Error("omux: split does not support setDirection");
      }
      plan.live.setDirection(desiredDir);
    }
  }

  const closedOldLeaves = new Set<WorkspaceLeaf>();

  for (const tabsPlan of plans.tabs) {
    const tabs = tabsPlan.live;
    if (!tabs) continue;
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
        const index = tabs.children?.length ?? 0;
        insertChildLike(tabs, index, liveLeaf);
        options.onMovedLeaf?.(leaf);
      } else if (created) {
        options.onMovedLeaf?.(leaf);
      }
      if (entry.desired.pinned) {
        try {
          leaf.setPinned?.(true);
        } catch (err) {
          console.error("omux: failed to restore pinned leaf", err);
        }
      }
    }
    const desiredSet = new Set<LiveNodeLike>(desiredActual as unknown as LiveNodeLike[]);
    for (const child of (tabs.children ?? []).slice()) {
      if (desiredSet.has(child)) continue;
      if (isLiveLeaf(child)) {
        const childLeaf = child as unknown as WorkspaceLeaf;
        if (oldLiveLeaves.has(childLeaf) && matchedOldLeaves.has(childLeaf)) {
          if ((childLeaf as unknown as LiveNodeLike).parent === tabs) removeLeafFromParent(childLeaf);
        } else if (!closedOldLeaves.has(childLeaf)) {
          closedOldLeaves.add(childLeaf);
          try {
            childLeaf.detach();
          } catch (err) {
            console.error("omux: failed to close old leaf", err);
          }
        }
      }
    }
    reorderTabLeaves(tabs, desiredActual, options.onMovedLeaf);
    const count = desiredActual.length;
    const desiredCurrent = count > 0
      ? Math.max(0, Math.min(count - 1, typeof tabsPlan.desired.currentTab === "number" ? tabsPlan.desired.currentTab : 0))
      : 0;
    const selectedLeaf = count > 0 ? desiredActual[desiredCurrent] : undefined;
    if (selectedLeaf) {
      if (typeof tabs.selectTab === "function") {
        tabs.selectTab(selectedLeaf);
      } else if (typeof tabs.selectTabIndex === "function") {
        tabs.selectTabIndex(desiredCurrent);
      } else {
        throw new Error("omux: workspace tabs do not expose tab selection");
      }
    }
    const wantStacked = tabsPlan.desired.stacked === true;
    const wasStacked = tabs.isStacked === true;
    if (wasStacked !== wantStacked) {
      if (typeof tabs.setStacked !== "function") {
        throw new Error("omux: workspace tabs do not support setStacked");
      }
      tabs.setStacked(wantStacked);
    }
    if (wantStacked && (wasStacked !== wantStacked || tabs.currentTab !== desiredCurrent)) {
      tabs.scrollIntoView?.(tabs.currentTab ?? desiredCurrent);
    }
    if (typeof tabs.recomputeChildrenDimensions === "function") tabs.recomputeChildrenDimensions();
    else tabs.updateTabDisplay?.();
    // Obsidian's stacked-tab update leaves previously removed leaf headers in
    // the header strip; clear any header that is not a current child.
    cleanupStaleTabHeaders(tabs, desiredActual);
  }

  for (const leaf of oldLiveLeaves) {
    if (matchedOldLeaves.has(leaf) || closedOldLeaves.has(leaf)) continue;
    const liveLeaf = leaf as unknown as LiveNodeLike;
    if (!liveLeaf.parent) continue;
    closedOldLeaves.add(leaf);
    try {
      leaf.detach();
    } catch (err) {
      console.error("omux: failed to close old leaf", err);
    }
  }

  const keptContainers = new Set<LiveNodeLike>();
  for (const split of plans.splits) if (split.live) keptContainers.add(split.live);
  for (const tabs of plans.tabs) if (tabs.live) keptContainers.add(tabs.live);
  const oldContainersPostOrder: LiveNodeLike[] = [];
  const collectPostOrder = (node: LiveNodeLike): void => {
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (!isLiveLeaf(child)) collectPostOrder(child);
      }
    }
    oldContainersPostOrder.push(node);
  };
  for (const node of oldContainers) collectPostOrder(node);
  const seenOldContainers = new Set<LiveNodeLike>();
  for (const container of oldContainersPostOrder) {
    if (seenOldContainers.has(container)) continue;
    seenOldContainers.add(container);
    if (keptContainers.has(container)) continue;
    const parent = container.parent;
    if (parent && Array.isArray(parent.children) && parent.children.includes(container)) {
      try {
        removeChildLike(parent, container);
      } catch (err) {
        console.error("omux: failed to remove old layout node", err);
      }
    }
  }

  for (const plan of plans.splits) {
    if (!plan.live || !Array.isArray(plan.live.children)) continue;
    const ordered = plan.children
      .map((child) => child.live)
      .filter((child): child is LiveNodeLike => !!child);
    reorderChildContainers(plan.live, ordered);
    if (applyDimensions) {
      for (const childPlan of plan.children) {
        const childLive = childPlan.live;
        if (!childLive) continue;
        applyDimension(childLive, childPlan.desired.dimension, "layout container");
      }
    }
  }

  const direction = desiredDirection(desired, root);
  if (direction && root.direction !== direction) {
    if (typeof root.setDirection !== "function") {
      throw new Error("omux: root split does not support setDirection");
    }
    root.setDirection(direction);
  }
  if (applyDimensions) {
    applyDimension(root, desired.dimension, "root split");
    applySidedockWidth(root, options.sidedockWidth, "root split");
  }
  if (typeof root.recomputeChildrenDimensions === "function") root.recomputeChildrenDimensions();
  if (plans.splits.length > 0 && wasCollapsed === false && rootState.collapsed === true) {
    rootState.expand?.();
  }

  const loadPromises: Promise<void>[] = [];
  for (const tabsPlan of plans.tabs) {
    const tabs = tabsPlan.live;
    if (!tabs || !Array.isArray(tabs.children) || tabs.children.length === 0) continue;
    const index = Math.max(0, Math.min(tabs.children.length - 1, tabs.currentTab ?? 0));
    const current = tabs.children[index];
    if (current && typeof current.loadIfDeferred === "function") {
      loadPromises.push(
        Promise.resolve(current.loadIfDeferred()).catch((err) => {
          console.error("omux: failed to load deferred leaf", err);
        }),
      );
    }
  }
  if (loadPromises.length > 0) await Promise.all(loadPromises);
  requestWorkspaceResize(ws);
  debugLog("reconcile", "complete", () => ({
    matchedLeaves: matched.size,
    closedOldLeaves: closedOldLeaves.size,
    deferredLoads: loadPromises.length,
  }));

  return matched;
}

export function findDesiredLeafById(node: DesiredNode | null, leafId: string): DesiredLeaf | null {
  if (!node || typeof node !== "object") return null;
  if (node.type === "leaf") return node.id === leafId ? node : null;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findDesiredLeafById(child, leafId);
      if (found) return found;
    }
  }
  return null;
}

export function findDesiredLeaf(
  node: DesiredNode | null,
  predicate: (leaf: DesiredLeaf) => boolean,
): DesiredLeaf | null {
  if (!node || typeof node !== "object") return null;
  if (node.type === "leaf") return predicate(node) ? node : null;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findDesiredLeaf(child, predicate);
      if (found) return found;
    }
  }
  return null;
}
