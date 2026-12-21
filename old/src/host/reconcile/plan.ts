import type { WorkspaceLeaf } from "obsidian";
import { collectLiveLeaves, isLiveLeaf, isLiveSplit, isLiveTabs } from "./live";
import type {
  AnyCtor,
  ContainerPlan,
  DesiredLeaf,
  DesiredNode,
  DesiredSplit,
  DesiredTabs,
  LeafPlanEntry,
  LiveNodeLike,
  SplitPlan,
  TabsPlan,
} from "./types";

export function normalizeDesired(node: DesiredNode, isRoot = false): DesiredNode {
  if (node.type === "leaf") return node;
  if (node.type === "tabs") {
    const leaves: DesiredLeaf[] = [];
    for (const child of node.children) {
      if (child.type === "leaf") leaves.push(child);
    }
    return { ...node, children: leaves };
  }
  const children: (DesiredTabs | DesiredSplit)[] = [];
  for (const child of node.children) {
    const normalized = normalizeDesired(child);
    if (normalized.type === "split") {
      if (normalized.children.length === 1) {
        const only = normalized.children[0];
        if (only) children.push(only);
      } else {
        children.push(normalized);
      }
    } else if (normalized.type === "tabs") {
      children.push(normalized);
    }
  }
  if (!isRoot && children.length === 1 && children[0]?.type !== "split") {
    // Single-child splits are redundant and Obsidian auto-collapses them on edits.
    return children[0] as DesiredNode;
  }
  return { ...node, children };
}

export function rootDesired(desiredRoot: DesiredNode | null): DesiredSplit {
  if (!desiredRoot) return { type: "split", direction: "vertical", children: [] };
  const normalized = normalizeDesired(desiredRoot, true);
  if (normalized.type === "split") return normalized;
  const tabs =
    normalized.type === "tabs"
      ? normalized
      : ({ type: "tabs", children: [normalized], currentTab: 0 } as DesiredTabs);
  return { type: "split", direction: "vertical", children: [tabs] };
}

export function collectDesiredLeaves(node: DesiredNode | null): DesiredLeaf[] {
  const out: DesiredLeaf[] = [];
  const walk = (current: DesiredNode | null): void => {
    if (!current) return;
    if (current.type === "leaf") {
      out.push(current);
      return;
    }
    for (const child of current.children) walk(child);
  };
  walk(node);
  return out;
}

export function desiredDirection(desired: DesiredNode | null, root: LiveNodeLike): string | undefined {
  if (desired?.type === "split") return desired.direction ?? "horizontal";
  if ((root as unknown as { side?: string }).side) return "horizontal";
  return undefined;
}

export function desiredKind(node: DesiredNode): "tabs" | "split" | "leaf" {
  return node.type;
}

export function liveKind(node: LiveNodeLike): "tabs" | "split" | "leaf" {
  if (isLiveLeaf(node)) return "leaf";
  if (isLiveTabs(node)) return "tabs";
  return "split";
}

export function containerLeaves(node: LiveNodeLike): Set<WorkspaceLeaf> {
  return new Set(collectLiveLeaves(node));
}

export function matchSplitChildren(
  desiredChildren: DesiredNode[],
  liveChildren: LiveNodeLike[],
  matched: Map<DesiredLeaf, WorkspaceLeaf>,
  oldLiveLeaves: Set<WorkspaceLeaf>,
  parent: SplitPlan | null,
): ContainerPlan[] {
  const candidates = liveChildren
    .map((node, index) => ({ node, index, kind: liveKind(node), leaves: containerLeaves(node) }))
    .filter((entry) => entry.kind === "tabs" || entry.kind === "split");
  const used = new Set<LiveNodeLike>();
  const plans: ContainerPlan[] = [];

  const wrappedChildren = desiredChildren.map((child) => {
    if (child.type === "leaf") {
      return { type: "tabs", children: [child], currentTab: 0 } as DesiredTabs;
    }
    return child;
  });

  for (let desiredIndex = 0; desiredIndex < wrappedChildren.length; desiredIndex += 1) {
    const desiredChild = wrappedChildren[desiredIndex];
    if (!desiredChild) continue;
    const desiredKindValue = desiredKind(desiredChild);
    if (desiredKindValue === "leaf") continue;
    const desiredMatchedLeaves = collectDesiredLeaves(desiredChild)
      .map((leaf) => matched.get(leaf))
      .filter((leaf): leaf is WorkspaceLeaf => !!leaf && oldLiveLeaves.has(leaf));
    let best: (typeof candidates)[number] | null = null;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      if (used.has(candidate.node) || candidate.kind !== desiredKindValue) continue;
      let overlap = 0;
      for (const leaf of desiredMatchedLeaves) {
        if (candidate.leaves.has(leaf)) overlap += 1;
      }
      let score = overlap * 100;
      if (desiredChild.type === "split") {
        const desiredDir = desiredChild.direction ?? "horizontal";
        if (candidate.node.direction === desiredDir) score += 20;
      } else if (desiredChild.type === "tabs") {
        const desiredCount = collectDesiredLeaves(desiredChild).length;
        if (candidate.leaves.size === desiredCount) score += 5;
      }
      score -= Math.abs(candidate.index - desiredIndex);
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    let live: LiveNodeLike | null = null;
    if (best) {
      used.add(best.node);
      live = best.node;
    }
    const plan = planContainer(desiredChild, live, matched, oldLiveLeaves, parent);
    plans.push(plan);
  }
  return plans;
}

export function planContainer(
  desired: DesiredTabs | DesiredSplit,
  live: LiveNodeLike | null,
  matched: Map<DesiredLeaf, WorkspaceLeaf>,
  oldLiveLeaves: Set<WorkspaceLeaf>,
  parent: SplitPlan | null,
): ContainerPlan {
  if (desired.type === "tabs") {
    const desiredLeaves = desired.children.filter((child): child is DesiredLeaf => child.type === "leaf");
    const leaves: LeafPlanEntry[] = desiredLeaves.map((leaf) => {
      const old = matched.get(leaf);
      return { desired: leaf, matched: old && oldLiveLeaves.has(old) ? old : null };
    });
    return {
      kind: "tabs",
      desired,
      live: live && isLiveTabs(live) ? live : null,
      leaves,
      parent,
    };
  }
  const desiredSplit = desired as DesiredSplit;
  const plan: SplitPlan = {
    kind: "split",
    desired: desiredSplit,
    live: live && isLiveSplit(live) ? live : null,
    children: [],
    parent,
  };
  const liveChildren = plan.live && Array.isArray(plan.live.children) ? plan.live.children.slice() : [];
  plan.children = matchSplitChildren(desiredSplit.children, liveChildren, matched, oldLiveLeaves, plan);
  return plan;
}

export function collectPlans(plan: ContainerPlan, out: { tabs: TabsPlan[]; splits: SplitPlan[] }): void {
  if (plan.kind === "tabs") {
    out.tabs.push(plan);
    return;
  }
  out.splits.push(plan);
  for (const child of plan.children) collectPlans(child, out);
}
