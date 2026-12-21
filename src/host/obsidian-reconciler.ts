import type { Workspace, WorkspaceLeaf, WorkspaceSplit } from "obsidian";
import type {
  TreeLeafNode as DesiredLeaf,
  TreeSplitNode as DesiredSplit,
  TreeTabsNode as DesiredTabs,
  TreeNode as DesiredNode,
} from "../types";
import { randomLayoutId } from "../utils";

type AnyCtor = new (...args: never[]) => LiveNodeLike;

interface LiveNodeLike {
  type?: string;
  id?: string;
  children?: LiveNodeLike[];
  parent?: LiveNodeLike | null;
  view?: unknown;
  containerEl?: HTMLElement | null;
  tabsContainerEl?: HTMLElement | null;
  tabHeaderEl?: HTMLElement;
  currentTab?: number;
  isStacked?: boolean;
  direction?: string;
  dimension?: number | null;
  insertChild?(index: number, child: LiveNodeLike): void;
  removeChild?(child: LiveNodeLike): void;
  replaceChild?(index: number, child: LiveNodeLike): void;
  setParent?(parent: LiveNodeLike | null): void;
  setDimension?(dimension: number | null): void;
  recomputeChildrenDimensions?(): void;
  setDirection?(direction: string): void;
  setStacked?(stacked: boolean): void;
  updateTabDisplay?(): void;
  selectTab?(leaf: WorkspaceLeaf): void;
  selectTabIndex?(index: number): void;
  scrollIntoView?(index: number): void;
  loadIfDeferred?(): Promise<void>;
  setPinned?(pinned: boolean): void;
  expand?(): void;
}

export interface ReconcileTreeOptions {
  workspace: Workspace;
  root: unknown;
  desiredRoot: DesiredNode | null;
  matchedLeaves?: Map<DesiredLeaf, WorkspaceLeaf>;
  createLeaf: (tabs: unknown, index: number, desired: DesiredLeaf) => Promise<WorkspaceLeaf>;
  /** Reports leaves created, moved, or reordered so callers can restore scroll state. */
  onMovedLeaf?: (leaf: WorkspaceLeaf) => void;
}

function isLiveLeaf(node: LiveNodeLike): boolean {
  return node.type === "leaf" && "view" in node;
}

function isLiveTabs(node: LiveNodeLike): boolean {
  return node.type === "tabs";
}

function isLiveSplit(node: LiveNodeLike): boolean {
  return !isLiveLeaf(node) && !isLiveTabs(node) && Array.isArray(node.children);
}

export function collectLiveLeaves(root: unknown): WorkspaceLeaf[] {
  const out: WorkspaceLeaf[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const live = node as LiveNodeLike;
    if (isLiveLeaf(live)) {
      out.push(node as unknown as WorkspaceLeaf);
      return;
    }
    if (Array.isArray(live.children)) {
      for (const child of live.children) walk(child);
    }
  };
  walk(root);
  return out;
}

function collectLiveNodes(root: unknown): LiveNodeLike[] {
  const out: LiveNodeLike[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const live = node as LiveNodeLike;
    out.push(live);
    if (Array.isArray(live.children)) {
      for (const child of live.children) walk(child);
    }
  };
  walk(root);
  return out;
}

function findTabsCtor(workspace: Workspace, root: unknown): AnyCtor | null {
  const roots = [
    root,
    (workspace as unknown as { leftSplit?: unknown }).leftSplit,
    (workspace as unknown as { rightSplit?: unknown }).rightSplit,
    (workspace as unknown as { rootSplit?: unknown }).rootSplit,
  ];
  for (const candidateRoot of roots) {
    for (const node of collectLiveNodes(candidateRoot)) {
      if (!isLiveTabs(node)) continue;
      const ctor = (node as unknown as { constructor?: AnyCtor }).constructor;
      if (typeof ctor === "function" && ctor !== Object) return ctor;
    }
  }
  return null;
}

function findSplitCtor(root: unknown): AnyCtor | null {
  const rootCtor = (root as unknown as { constructor?: AnyCtor }).constructor;
  let current: unknown = rootCtor;
  while (typeof current === "function" && current !== Object) {
    const proto = (current as { prototype?: object }).prototype;
    if (proto && Object.prototype.hasOwnProperty.call(proto, "setDirection")) {
      return current as AnyCtor;
    }
    current = Object.getPrototypeOf(current);
  }
  for (const node of collectLiveNodes(root)) {
    const ctor = (node as unknown as { constructor?: AnyCtor }).constructor;
    if (typeof ctor !== "function") continue;
    const proto = ctor.prototype;
    if (proto && Object.prototype.hasOwnProperty.call(proto, "setDirection")) return ctor;
  }
  return null;
}

export function createLeafInTabs(ws: Workspace, tabs: unknown, index: number): WorkspaceLeaf {
  const anyWs = ws as unknown as { setActiveLeaf?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(ws, "setActiveLeaf");
  const original = anyWs.setActiveLeaf;
  try {
    // createLeafInParent activates the new leaf on Obsidian 1.8.7+; suppress that
    // during batch reconciliation so existing focus/scroll is not disturbed.
    anyWs.setActiveLeaf = () => undefined;
    return ws.createLeafInParent(tabs as WorkspaceSplit, index);
  } finally {
    if (hadOwn) anyWs.setActiveLeaf = original;
    else delete anyWs.setActiveLeaf;
  }
}

export function activateLeaf(ws: Workspace, leaf: WorkspaceLeaf, focus = true): void {
  const anyWs = ws as unknown as {
    activeLeaf: WorkspaceLeaf | null;
    activeTabGroup?: { containerEl?: HTMLElement } | null;
  };
  if (anyWs.activeLeaf === leaf && anyWs.activeTabGroup !== leaf.parent) {
    anyWs.activeTabGroup?.containerEl?.classList?.remove("mod-active");
    anyWs.activeLeaf = null;
    anyWs.activeTabGroup = null;
  }
  const parent = (leaf as unknown as { parent?: LiveNodeLike | null }).parent;
  if (parent?.type === "mobile-drawer" && Array.isArray(parent.children)) {
    const index = parent.children.indexOf(leaf as unknown as LiveNodeLike);
    if (index >= 0 && parent.currentTab !== index && typeof parent.selectTabIndex === "function") {
      parent.selectTabIndex(index);
    }
  }
  ws.setActiveLeaf(leaf, { focus });
}

function requestWorkspaceResize(ws: Workspace): void {
  const requestResize = (ws as unknown as { requestResize?: () => void }).requestResize;
  if (typeof requestResize !== "function") return;
  try {
    requestResize.call(ws);
  } catch (err) {
    console.error("omux: failed to request workspace resize", err);
  }
}

function normalizeDesired(node: DesiredNode, isRoot = false): DesiredNode {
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

function rootDesired(desiredRoot: DesiredNode | null): DesiredSplit {
  if (!desiredRoot) return { type: "split", direction: "vertical", children: [] };
  const normalized = normalizeDesired(desiredRoot, true);
  if (normalized.type === "split") return normalized;
  const tabs =
    normalized.type === "tabs"
      ? normalized
      : ({ type: "tabs", children: [normalized], currentTab: 0 } as DesiredTabs);
  return { type: "split", direction: "vertical", children: [tabs] };
}

function collectDesiredLeaves(node: DesiredNode | null): DesiredLeaf[] {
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

function desiredDirection(desired: DesiredNode | null, root: LiveNodeLike): string | undefined {
  if (desired?.type === "split") return desired.direction ?? "horizontal";
  if ((root as unknown as { side?: string }).side) return "horizontal";
  return undefined;
}

interface LeafPlanEntry {
  desired: DesiredLeaf;
  matched: WorkspaceLeaf | null;
}

interface TabsPlan {
  kind: "tabs";
  desired: DesiredTabs;
  live: LiveNodeLike | null;
  leaves: LeafPlanEntry[];
  parent: SplitPlan | null;
}

interface SplitPlan {
  kind: "split";
  desired: DesiredSplit;
  live: LiveNodeLike | null;
  children: ContainerPlan[];
  parent: SplitPlan | null;
}

type ContainerPlan = TabsPlan | SplitPlan;

function desiredKind(node: DesiredNode): "tabs" | "split" | "leaf" {
  return node.type;
}

function liveKind(node: LiveNodeLike): "tabs" | "split" | "leaf" {
  if (isLiveLeaf(node)) return "leaf";
  if (isLiveTabs(node)) return "tabs";
  return "split";
}

function containerLeaves(node: LiveNodeLike): Set<WorkspaceLeaf> {
  return new Set(collectLiveLeaves(node));
}

function matchSplitChildren(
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

function planContainer(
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

function collectPlans(plan: ContainerPlan, out: { tabs: TabsPlan[]; splits: SplitPlan[] }): void {
  if (plan.kind === "tabs") {
    out.tabs.push(plan);
    return;
  }
  out.splits.push(plan);
  for (const child of plan.children) collectPlans(child, out);
}

function setParentLike(child: LiveNodeLike, parent: LiveNodeLike | null): void {
  if (typeof child.setParent === "function") child.setParent(parent);
  else child.parent = parent;
}

function syncChildDomOrder(parent: LiveNodeLike, ordered: LiveNodeLike[]): void {
  const containerEl = parent.containerEl;
  if (!containerEl) return;
  if (ordered.length === 0) return;
  for (const child of ordered) {
    const el = child.containerEl;
    if (el) containerEl.appendChild(el);
  }
}

function insertChildLike(parent: LiveNodeLike, index: number, child: LiveNodeLike): void {
  if (typeof parent.insertChild === "function") {
    parent.insertChild(index, child);
    return;
  }
  if (!Array.isArray(parent.children)) return;
  const clamped = Math.max(0, Math.min(parent.children.length, index));
  const next = parent.children[clamped] ?? null;
  parent.children.splice(clamped, 0, child);
  setParentLike(child, parent);
  const containerEl = parent.tabsContainerEl ?? parent.containerEl;
  const childEl = child.containerEl;
  if (containerEl && childEl) {
    const nextEl = next?.containerEl;
    const before = nextEl && nextEl.parentElement === containerEl ? nextEl : null;
    if (childEl.parentElement !== containerEl || childEl.nextElementSibling !== before) {
      containerEl.insertBefore(childEl, before);
    }
  }
}

function removeChildLike(parent: LiveNodeLike, child: LiveNodeLike): void {
  if (typeof parent.removeChild === "function") {
    parent.removeChild(child);
    return;
  }
  if (!Array.isArray(parent.children)) return;
  const index = parent.children.indexOf(child);
  if (index >= 0) parent.children.splice(index, 1);
  setParentLike(child, null);
  if (child.containerEl?.parentElement) child.containerEl.remove();
}

function removeLeafFromParent(leaf: WorkspaceLeaf): void {
  const live = leaf as unknown as LiveNodeLike;
  const parent = live.parent;
  if (!parent) return;
  try {
    removeChildLike(parent, live);
  } catch (err) {
    console.error("omux: failed to detach leaf for reuse", err);
  }
}

function createEmptyContainer(
  desired: DesiredTabs | DesiredSplit,
  workspace: Workspace,
  tabsCtor: AnyCtor | null,
  splitCtor: AnyCtor | null,
): LiveNodeLike {
  if (desired.type === "tabs") {
    if (!tabsCtor) throw new Error("omux: tabs constructor unavailable");
    return new tabsCtor(workspace as unknown as never, randomLayoutId() as never);
  }
  if (!splitCtor) throw new Error("omux: split constructor unavailable");
  return new splitCtor(
    workspace as unknown as never,
    (desired.direction ?? "horizontal") as never,
    randomLayoutId() as never,
  );
}

function preparePlans(
  plan: SplitPlan,
  parentLive: LiveNodeLike | null,
  workspace: Workspace,
  tabsCtor: AnyCtor | null,
  splitCtor: AnyCtor | null,
): void {
  for (const childPlan of plan.children) {
    if (!childPlan.live) {
      const created = createEmptyContainer(childPlan.desired, workspace, tabsCtor, splitCtor);
      childPlan.live = created;
      if (parentLive) {
        const index = parentLive.children?.length ?? 0;
        insertChildLike(parentLive, index, created);
      }
    }
    if (childPlan.kind === "split") {
      const desiredDir = childPlan.desired.direction ?? "horizontal";
      if (childPlan.live.direction !== desiredDir) {
        if (typeof childPlan.live.setDirection !== "function") {
          throw new Error("omux: split does not support setDirection");
        }
        childPlan.live.setDirection(desiredDir);
      }
      preparePlans(childPlan, childPlan.live, workspace, tabsCtor, splitCtor);
    }
  }
}

function applyDimension(node: LiveNodeLike, desired: number | undefined, label: string): void {
  const target = typeof desired === "number" ? desired : null;
  const current = typeof node.dimension === "number" ? node.dimension : null;
  const same = current === null
    ? target === null
    : target !== null && Math.abs(current - target) < 0.01;
  if (same) return;
  if (typeof node.setDimension !== "function") {
    throw new Error(`omux: ${label} does not support setDimension`);
  }
  node.setDimension(target);
}

function reorderTabLeaves(
  tabs: LiveNodeLike,
  ordered: WorkspaceLeaf[],
  onMovedLeaf?: (leaf: WorkspaceLeaf) => void,
): void {
  if (!Array.isArray(tabs.children)) return;
  const wanted = ordered as unknown as LiveNodeLike[];
  const current = tabs.children;
  if (current.length === wanted.length && current.every((child, index) => child === wanted[index])) {
    return;
  }
  // Direct children reorder matches Obsidian's own SortTabs behavior; selection
  // is restored by leaf identity via selectTab() after all moves are complete.
  const previous = new Set(tabs.children);
  tabs.children.splice(0, tabs.children.length, ...wanted);
  for (const child of wanted) setParentLike(child, tabs);
  syncChildDomOrder(tabs, wanted);
  if (onMovedLeaf) {
    for (const leaf of ordered) {
      if (previous.has(leaf as unknown as LiveNodeLike)) onMovedLeaf(leaf);
    }
  }
}

function cleanupStaleTabHeaders(tabs: LiveNodeLike, leaves: WorkspaceLeaf[]): void {
  const headerContainer = (tabs as unknown as { tabHeaderContainerEl?: HTMLElement | null }).tabHeaderContainerEl;
  if (!headerContainer) return;
  const current = new Set<HTMLElement>();
  for (const leaf of leaves) {
    const headerEl = (leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
    if (headerEl) current.add(headerEl);
  }
  for (const header of Array.from(headerContainer.querySelectorAll(".workspace-tab-header"))) {
    if (!current.has(header as HTMLElement)) header.remove();
  }
}

function reorderChildContainers(parent: LiveNodeLike, ordered: LiveNodeLike[]): void {
  if (!Array.isArray(parent.children)) return;
  const same = parent.children.length === ordered.length &&
    parent.children.every((child, index) => child === ordered[index]);
  if (same) return;
  parent.children.splice(0, parent.children.length, ...ordered);
  for (const child of ordered) setParentLike(child, parent);
  syncChildDomOrder(parent, ordered);
}

export async function reconcileTree(options: ReconcileTreeOptions): Promise<Map<DesiredLeaf, WorkspaceLeaf>> {
  const ws = options.workspace;
  const root = options.root as unknown as LiveNodeLike;
  const matched = options.matchedLeaves ?? new Map<DesiredLeaf, WorkspaceLeaf>();
  const tabsCtor = findTabsCtor(ws, root);
  const splitCtor = findSplitCtor(root);

  const rootState = root as unknown as { collapsed?: boolean; expand?: () => void };
  const wasCollapsed = typeof rootState.collapsed === "boolean" ? rootState.collapsed : null;
  const oldNodes = collectLiveNodes(root);
  const oldLiveLeaves = new Set<WorkspaceLeaf>(collectLiveLeaves(root));
  const oldContainers = oldNodes.filter((node) => node !== root && (isLiveTabs(node) || isLiveSplit(node)));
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
    for (const childPlan of plan.children) {
      const childLive = childPlan.live;
      if (!childLive) continue;
      applyDimension(childLive, childPlan.desired.dimension, "layout container");
    }
  }

  const direction = desiredDirection(desired, root);
  if (direction && root.direction !== direction) {
    if (typeof root.setDirection !== "function") {
      throw new Error("omux: root split does not support setDirection");
    }
    root.setDirection(direction);
  }
  applyDimension(root, desired.dimension, "root split");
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
