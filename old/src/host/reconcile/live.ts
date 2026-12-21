import type { Workspace, WorkspaceLeaf, WorkspaceSplit } from "obsidian";
import type { AnyCtor, LiveNodeLike } from "./types";

export function isLiveLeaf(node: LiveNodeLike): boolean {
  return node.type === "leaf" && "view" in node;
}

export function isLiveTabs(node: LiveNodeLike): boolean {
  return node.type === "tabs";
}

export function isLiveSplit(node: LiveNodeLike): boolean {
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

export function collectLiveNodes(root: unknown): LiveNodeLike[] {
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

export function findTabsCtor(workspace: Workspace, root: unknown): AnyCtor | null {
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

export function findSplitCtor(root: unknown): AnyCtor | null {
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
