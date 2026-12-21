import type {
  LeafHistoryState,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
} from "../types";
import { deepClone, randomId } from "./utils";

export function isLeaf(node: TreeNode | null | undefined): node is TreeLeafNode {
  return !!node && node.type === "leaf";
}

export function isTabs(node: TreeNode | null | undefined): node is TreeTabsNode {
  return !!node && node.type === "tabs";
}

export function isSplit(node: TreeNode | null | undefined): node is TreeSplitNode {
  return !!node && node.type === "split";
}

export function cloneTree<T extends TreeNode>(node: T): T {
  return deepClone(node);
}

export function walkLeaves(
  node: TreeNode | null | undefined,
  visit: (leaf: TreeLeafNode, parentTabs: TreeTabsNode | null) => void,
  parentTabs: TreeTabsNode | null = null,
): void {
  if (!node) return;
  if (isLeaf(node)) {
    visit(node, parentTabs);
    return;
  }
  if (isTabs(node)) {
    for (const child of node.children) walkLeaves(child, visit, node);
    return;
  }
  for (const child of node.children) walkLeaves(child, visit, parentTabs);
}

export function collectLeaves(node: TreeNode | null | undefined): TreeLeafNode[] {
  const out: TreeLeafNode[] = [];
  walkLeaves(node, (leaf) => out.push(leaf));
  return out;
}

export function findLeafById(node: TreeNode | null | undefined, id: string): TreeLeafNode | null {
  if (!node) return null;
  if (isLeaf(node)) return node.id === id ? node : null;
  for (const child of node.children) {
    const found = findLeafById(child, id);
    if (found) return found;
  }
  return null;
}

export function firstLeafId(node: TreeNode | null | undefined): string | null {
  if (!node) return null;
  if (isLeaf(node)) return node.id;
  for (const child of node.children) {
    const id = firstLeafId(child);
    if (id) return id;
  }
  return null;
}

export function findFirstTabs(node: TreeNode | null | undefined): TreeTabsNode | null {
  if (!node) return null;
  if (isTabs(node)) return node;
  if (isSplit(node)) {
    for (const child of node.children) {
      const tabs = findFirstTabs(child);
      if (tabs) return tabs;
    }
  }
  return null;
}

export function collectViewTypes(node: TreeNode | null | undefined): string[] {
  const out: string[] = [];
  walkLeaves(node, (leaf) => {
    if (leaf.viewType) out.push(leaf.viewType);
  });
  return out;
}

interface CanonicalizeOptions {
  sidebar?: boolean;
  rootDirection?: "horizontal" | "vertical";
}

function normalizeViewState(
  raw: unknown,
  viewType: string,
): Record<string, unknown> {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const type = typeof src.type === "string" && src.type ? src.type : viewType;
  const state = src.state && typeof src.state === "object" && !Array.isArray(src.state)
    ? deepClone(src.state as Record<string, unknown>)
    : {};
  return { type, state };
}

function parseLeafHistory(raw: unknown): LeafHistoryState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const normalize = (value: unknown): Record<string, unknown>[] => {
    if (!Array.isArray(value)) return [];
    return value
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry))
      .map((entry) => deepClone(entry));
  };
  const backHistory = normalize(src.backHistory);
  const forwardHistory = normalize(src.forwardHistory);
  if (backHistory.length === 0 && forwardHistory.length === 0) return undefined;
  return { backHistory, forwardHistory };
}

function parseNode(raw: unknown, sidebar: boolean): TreeNode | null {
  if (Array.isArray(raw)) {
    const views = raw.filter((item): item is string => typeof item === "string" && item.length > 0);
    if (views.length === 0) return null;
    return {
      type: "split",
      direction: "horizontal",
      children: [{
        type: "tabs",
        children: views.map((viewType) => ({ type: "leaf" as const, id: randomId(), viewType })),
        currentTab: 0,
      }],
    };
  }
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  if (src.type === "leaf") {
    const serialized = "state" in src && !("viewType" in src);
    const rawState = serialized ? src.state : undefined;
    const stateObj = rawState && typeof rawState === "object" && !Array.isArray(rawState)
      ? rawState as Record<string, unknown>
      : undefined;
    const normalizedViewState = src.viewState && typeof src.viewState === "object" && !Array.isArray(src.viewState)
      ? src.viewState as Record<string, unknown>
      : undefined;
    const viewType = typeof src.viewType === "string" && src.viewType
      ? src.viewType
      : typeof normalizedViewState?.type === "string"
        ? normalizedViewState.type
        : typeof stateObj?.type === "string"
          ? stateObj.type
          : "empty";
    if (sidebar) {
      return {
        type: "leaf",
        id: typeof src.id === "string" && src.id ? src.id : randomId(),
        viewType,
      };
    }
    const viewState = normalizedViewState
      ? normalizeViewState(normalizedViewState, viewType)
      : stateObj
        ? normalizeViewState(stateObj, viewType)
        : { type: viewType, state: {} };
    const leaf: TreeLeafNode = {
      type: "leaf",
      id: typeof src.id === "string" && src.id ? src.id : randomId(),
      viewType,
      viewState,
    };
    const history = parseLeafHistory(src.history);
    if (history) leaf.history = history;
    if (src.pinned === true || stateObj?.pinned === true) leaf.pinned = true;
    return leaf;
  }
  if (src.type === "tabs" || src.type === "mobile-drawer") {
    const children = (Array.isArray(src.children) ? src.children : [])
      .map((child) => parseNode(child, sidebar))
      .filter((child): child is TreeLeafNode => !!child && isLeaf(child));
    if (children.length === 0) return null;
    const out: TreeTabsNode = { type: "tabs", children };
    if (typeof src.id === "string" && src.id) out.id = src.id;
    if (typeof src.currentTab === "number" && src.currentTab > 0) {
      out.currentTab = Math.min(Math.floor(src.currentTab), children.length - 1);
    }
    if (src.stacked === true) out.stacked = true;
    if (typeof src.dimension === "number") out.dimension = src.dimension;
    return out;
  }
  if (src.type === "split") {
    const children: Array<TreeTabsNode | TreeSplitNode> = [];
    for (const rawChild of Array.isArray(src.children) ? src.children : []) {
      const child = parseNode(rawChild, sidebar);
      if (!child) continue;
      if (isLeaf(child)) children.push({ type: "tabs", children: [child], currentTab: 0 });
      else children.push(child);
    }
    if (children.length === 0) return null;
    const out: TreeSplitNode = {
      type: "split",
      direction: src.direction === "horizontal" ? "horizontal" : "vertical",
      children,
    };
    if (typeof src.id === "string" && src.id) out.id = src.id;
    if (typeof src.dimension === "number") out.dimension = src.dimension;
    return out;
  }
  return null;
}

function compactNode(node: TreeNode, isRoot: boolean): TreeNode | null {
  if (isLeaf(node)) return node;
  if (isTabs(node)) {
    if (node.children.length === 0) return null;
    const out: TreeTabsNode = { type: "tabs", children: node.children };
    if (node.id) out.id = node.id;
    if (typeof node.currentTab === "number" && node.currentTab > 0) {
      out.currentTab = Math.min(Math.floor(node.currentTab), node.children.length - 1);
    }
    if (node.stacked === true) out.stacked = true;
    if (typeof node.dimension === "number") out.dimension = node.dimension;
    return out;
  }
  const children: Array<TreeTabsNode | TreeSplitNode> = [];
  for (const child of node.children) {
    const normalized = compactNode(child, false);
    if (!normalized) continue;
    if (isSplit(normalized) && normalized.children.length === 1) {
      const only = normalized.children[0];
      if (only) children.push(only);
    } else if (isTabs(normalized) || isSplit(normalized)) {
      children.push(normalized);
    } else {
      children.push({ type: "tabs", children: [normalized], currentTab: 0 });
    }
  }
  if (!isRoot && children.length === 0) return null;
  if (!isRoot && children.length === 1 && children[0]?.type !== "split") {
    return children[0] ?? null;
  }
  const out: TreeSplitNode = {
    type: "split",
    direction: node.direction === "horizontal" ? "horizontal" : "vertical",
    children,
  };
  if (node.id) out.id = node.id;
  if (typeof node.dimension === "number") out.dimension = node.dimension;
  return out;
}

function ensureNodeIds(node: TreeNode): void {
  if (!node.id) node.id = randomId();
  if (isLeaf(node)) return;
  for (const child of node.children) ensureNodeIds(child);
}

export function canonicalizeRoot(
  raw: unknown,
  options: CanonicalizeOptions = {},
): TreeSplitNode {
  const sidebar = options.sidebar === true;
  const direction = options.rootDirection ?? (sidebar ? "horizontal" : "vertical");
  const parsed = parseNode(raw, sidebar);
  const compacted = parsed ? compactNode(parsed, true) : null;
  let root: TreeSplitNode;
  if (!compacted) {
    root = { type: "split", id: randomId(), direction, children: [] };
  } else if (isSplit(compacted)) {
    root = { ...compacted, direction: sidebar ? "horizontal" : compacted.direction };
  } else if (isTabs(compacted)) {
    root = { type: "split", id: randomId(), direction, children: [compacted] };
  } else {
    root = {
      type: "split",
      id: randomId(),
      direction,
      children: [{ type: "tabs", children: [compacted], currentTab: 0 }],
    };
  }
  ensureNodeIds(root);
  return root;
}

export function serializeWorkspaceTree(node: TreeNode): unknown {
  if (isLeaf(node)) {
    const viewState = node.viewState
      ? deepClone(node.viewState)
      : { type: node.viewType, state: {} };
    return {
      id: node.id,
      type: "leaf",
      ...(node.pinned ? { pinned: true } : {}),
      state: viewState,
    };
  }
  if (isTabs(node)) {
    const out: Record<string, unknown> = {
      id: node.id ?? randomId(),
      type: "tabs",
      children: node.children.map((child) => serializeWorkspaceTree(child)),
    };
    if (typeof node.currentTab === "number" && node.currentTab > 0) out.currentTab = node.currentTab;
    if (node.stacked === true) out.stacked = true;
    if (typeof node.dimension === "number") out.dimension = node.dimension;
    return out;
  }
  const out: Record<string, unknown> = {
    id: node.id ?? randomId(),
    type: "split",
    direction: node.direction,
    children: node.children.map((child) => serializeWorkspaceTree(child)),
  };
  if (typeof node.dimension === "number") out.dimension = node.dimension;
  return out;
}

export function viewStateOf(leaf: TreeLeafNode): Record<string, unknown> {
  return leaf.viewState ?? { type: leaf.viewType, state: {} };
}

export function leafViewTypeFromLive(leaf: { view?: { getViewType?: () => string }; getViewState?: () => { type?: string } }): string {
  try {
    return leaf.view?.getViewType?.() ?? leaf.getViewState?.().type ?? "empty";
  } catch {
    return "empty";
  }
}
