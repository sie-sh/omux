import type { Workspace, WorkspaceLeaf } from "obsidian";
import { randomId } from "../../core/utils";
import { logError } from "../../logging";
import type { AnyCtor, DesiredSplit, DesiredTabs, LiveNodeLike, SplitPlan } from "./types";

export function requestWorkspaceResize(ws: Workspace): void {
  const requestResize = (ws as unknown as { requestResize?: () => void }).requestResize;
  if (typeof requestResize !== "function") return;
  try {
    requestResize.call(ws);
  } catch (err) {
    logError("reconcile", "request workspace resize failed", () => ({ error: String(err) }));
  }
}

export function setParentLike(child: LiveNodeLike, parent: LiveNodeLike | null): void {
  if (typeof child.setParent === "function") child.setParent(parent);
  else child.parent = parent;
}

export function syncChildDomOrder(parent: LiveNodeLike, ordered: LiveNodeLike[]): void {
  const containerEl = parent.tabsContainerEl ?? parent.containerEl;
  if (!containerEl || ordered.length === 0) return;
  let next: ChildNode | null = containerEl.firstChild;
  for (const child of ordered) {
    const el = child.containerEl;
    if (!el) continue;
    if (el === next) {
      next = next.nextSibling;
      continue;
    }
    containerEl.insertBefore(el, next);
  }
}

export function insertChildLike(parent: LiveNodeLike, index: number, child: LiveNodeLike): void {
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

export function removeChildLike(parent: LiveNodeLike, child: LiveNodeLike): void {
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

export function removeLeafFromParent(leaf: WorkspaceLeaf): void {
  const live = leaf as unknown as LiveNodeLike;
  const parent = live.parent;
  if (!parent) return;
  // Detach/removal is structural: failures must reach the transition rollback, not hide here.
  removeChildLike(parent, live);
}

export function createEmptyContainer(
  desired: DesiredTabs | DesiredSplit,
  workspace: Workspace,
  tabsCtor: AnyCtor | null,
  splitCtor: AnyCtor | null,
): LiveNodeLike {
  if (desired.type === "tabs") {
    if (!tabsCtor) throw new Error("omux: tabs constructor unavailable");
    return new tabsCtor(workspace as unknown as never, randomId() as never);
  }
  if (!splitCtor) throw new Error("omux: split constructor unavailable");
  return new splitCtor(
    workspace as unknown as never,
    (desired.direction ?? "horizontal") as never,
    randomId() as never,
  );
}

export function preparePlans(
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

export function applyDimension(node: LiveNodeLike, desired: number | undefined, label: string): void {
  if (typeof desired !== "number") return;
  const current = typeof node.dimension === "number" ? node.dimension : undefined;
  if (current !== undefined && Math.abs(current - desired) < 0.01) return;
  if (typeof node.setDimension !== "function") throw new Error(`omux: ${label} does not support setDimension`);
  node.setDimension(desired);
}

export function applySidedockWidth(node: LiveNodeLike, desired: number | undefined, label: string): void {
  if (typeof desired !== "number") return;
  const current = typeof node.size === "number" ? node.size : undefined;
  if (current !== undefined && Math.abs(current - desired) < 0.5) return;
  if (typeof node.setSize !== "function") throw new Error(`omux: ${label} does not support setSize`);
  node.setSize(desired);
}

export function reorderTabLeaves(
  tabs: LiveNodeLike,
  ordered: WorkspaceLeaf[],
  onMovedLeaf?: (leaf: WorkspaceLeaf) => void,
): void {
  if (!Array.isArray(tabs.children)) return;
  const wanted = ordered as unknown as LiveNodeLike[];
  const current = tabs.children;
  if (current.length === wanted.length && current.every((child, index) => child === wanted[index])) return;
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

export function cleanupStaleTabHeaders(tabs: LiveNodeLike, leaves: WorkspaceLeaf[]): void {
  const headerContainer = tabs.tabHeaderContainerEl;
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

export function reorderChildContainers(parent: LiveNodeLike, ordered: LiveNodeLike[]): void {
  if (!Array.isArray(parent.children)) return;
  const same = parent.children.length === ordered.length &&
    parent.children.every((child, index) => child === ordered[index]);
  if (same) return;
  parent.children.splice(0, parent.children.length, ...ordered);
  for (const child of ordered) setParentLike(child, parent);
  syncChildDomOrder(parent, ordered);
}
