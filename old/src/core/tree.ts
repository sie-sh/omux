import type {
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
} from "../types";
import { deepClone } from "../utils";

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
  if (isLeaf(node)) return node.id ?? null;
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

export function normalizeTreeNode(node: TreeNode, isRoot = false): TreeNode | null {
  if (isLeaf(node)) {
    const viewType = typeof node.viewType === "string" && node.viewType ? node.viewType : "empty";
    const out: TreeLeafNode = {
      type: "leaf",
      viewType,
      ...(node.id ? { id: node.id } : {}),
      ...(node.viewState ? { viewState: deepClone(node.viewState) } : {}),
      ...(node.pinned ? { pinned: true } : {}),
    };
    return out;
  }
  if (isTabs(node)) {
    const children = (node.children ?? [])
      .filter(isLeaf)
      .map((child) => normalizeTreeNode(child) as TreeLeafNode);
    if (children.length === 0) return null;
    const out: TreeTabsNode = { type: "tabs", children };
    if (node.id) out.id = node.id;
    if (typeof node.currentTab === "number" && node.currentTab > 0) {
      out.currentTab = Math.min(Math.floor(node.currentTab), children.length - 1);
    }
    if (node.stacked === true) out.stacked = true;
    if (typeof node.dimension === "number") out.dimension = node.dimension;
    return out;
  }
  const children: Array<TreeTabsNode | TreeSplitNode> = [];
  for (const child of node.children ?? []) {
    const normalized = normalizeTreeNode(child);
    if (!normalized) continue;
    if (isSplit(normalized)) {
      if (normalized.children.length === 1) {
        const only = normalized.children[0];
        if (only) children.push(only);
      } else if (normalized.children.length > 1) {
        children.push(normalized);
      }
    } else if (isTabs(normalized)) {
      children.push(normalized);
    } else if (isLeaf(normalized)) {
      children.push({ type: "tabs", children: [normalized] });
    }
  }
  if (!isRoot && children.length === 0) return null;
  if (!isRoot && children.length === 1 && children[0] && children[0].type !== "split") {
    return children[0];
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
