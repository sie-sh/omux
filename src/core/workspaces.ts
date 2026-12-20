import type {
  OwnedWorkspace,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  WorkspaceTab,
} from "../types";
import { deepClone, randomLayoutId } from "../utils";
import {
  cloneTree,
  collectLeaves,
  findFirstTabs,
  findLeafById,
  firstLeafId,
  isLeaf,
  isSplit,
  isTabs,
  normalizeTreeNode,
  walkLeaves,
} from "./tree";

export interface WorkspaceTabEntry {
  tab: WorkspaceTab;
  id?: string;
}

function ensureWorkspaceIds(node: TreeNode): TreeNode {
  if (isLeaf(node)) {
    if (!node.id) node.id = randomLayoutId();
    return node;
  }
  if (!node.id) node.id = randomLayoutId();
  for (const child of node.children) ensureWorkspaceIds(child);
  return node;
}

function isSerializedLeaf(node: Record<string, unknown>): boolean {
  return node.type === "leaf" && "state" in node && !("viewType" in node);
}

function firstLeafNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  const item = node as Record<string, unknown>;
  if (item.type === "leaf") return item;
  if (Array.isArray(item.children)) {
    for (const child of item.children) {
      const found = firstLeafNode(child);
      if (found) return found;
    }
  }
  return null;
}

function treeHasSerializedLeaves(node: unknown): boolean {
  const leaf = firstLeafNode(node);
  return !!leaf && isSerializedLeaf(leaf);
}

function parseSerializedNode(node: unknown): TreeNode | null {
  if (!node || typeof node !== "object") return null;
  const item = node as Record<string, unknown>;
  if (item.type === "leaf") {
    const rawState = item.state && typeof item.state === "object"
      ? (item.state as Record<string, unknown>)
      : { type: "empty", state: {} };
    const viewType = typeof rawState.type === "string" && rawState.type ? rawState.type : "empty";
    const leaf: TreeLeafNode = {
      type: "leaf",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      viewType,
      viewState: deepClone(rawState),
      ...(item.pinned === true || rawState.pinned === true ? { pinned: true } : {}),
    };
    return leaf;
  }
  if (item.type === "tabs") {
    const children = (Array.isArray(item.children) ? item.children : [])
      .map((child) => parseSerializedNode(child))
      .filter((child): child is TreeLeafNode => !!child && isLeaf(child));
    if (children.length === 0) return null;
    const out: TreeTabsNode = {
      type: "tabs",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      children,
    };
    if (typeof item.currentTab === "number" && item.currentTab > 0) out.currentTab = item.currentTab;
    if (item.stacked === true) out.stacked = true;
    if (typeof item.dimension === "number") out.dimension = item.dimension;
    return out;
  }
  if (item.type === "split") {
    const children: Array<TreeTabsNode | TreeSplitNode> = [];
    for (const child of Array.isArray(item.children) ? item.children : []) {
      const parsedChild = parseSerializedNode(child);
      if (!parsedChild) continue;
      if (isLeaf(parsedChild)) {
        children.push({ type: "tabs", id: randomLayoutId(), children: [parsedChild] });
      } else if (isTabs(parsedChild) || isSplit(parsedChild)) {
        children.push(parsedChild);
      }
    }
    if (children.length === 0) return null;
    const out: TreeSplitNode = {
      type: "split",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      direction: item.direction === "horizontal" ? "horizontal" : "vertical",
      children,
    };
    if (typeof item.dimension === "number") out.dimension = item.dimension;
    return out;
  }
  return null;
}

function parseNormalizedNode(node: unknown): TreeNode | null {
  if (!node || typeof node !== "object") return null;
  const item = node as Record<string, unknown>;
  if (item.type === "leaf") {
    const viewState = item.viewState && typeof item.viewState === "object"
      ? deepClone(item.viewState as Record<string, unknown>)
      : undefined;
    const viewType = typeof item.viewType === "string" && item.viewType
      ? item.viewType
      : typeof viewState?.type === "string"
        ? viewState.type
        : "empty";
    const leaf: TreeLeafNode = {
      type: "leaf",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      viewType,
      ...(viewState ? { viewState } : {}),
      ...(item.pinned === true ? { pinned: true } : {}),
    };
    return leaf;
  }
  if (item.type === "tabs") {
    const children = (Array.isArray(item.children) ? item.children : [])
      .map((child) => parseNormalizedNode(child))
      .filter((child): child is TreeLeafNode => !!child && isLeaf(child));
    if (children.length === 0) return null;
    const out: TreeTabsNode = {
      type: "tabs",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      children,
    };
    if (typeof item.currentTab === "number" && item.currentTab > 0) out.currentTab = item.currentTab;
    if (item.stacked === true) out.stacked = true;
    if (typeof item.dimension === "number") out.dimension = item.dimension;
    return out;
  }
  if (item.type === "split") {
    const children: Array<TreeTabsNode | TreeSplitNode> = [];
    for (const child of Array.isArray(item.children) ? item.children : []) {
      const parsedChild = parseNormalizedNode(child);
      if (!parsedChild) continue;
      if (isLeaf(parsedChild)) {
        children.push({ type: "tabs", id: randomLayoutId(), children: [parsedChild] });
      } else if (isTabs(parsedChild) || isSplit(parsedChild)) {
        children.push(parsedChild);
      }
    }
    if (children.length === 0) return null;
    const out: TreeSplitNode = {
      type: "split",
      id: typeof item.id === "string" && item.id ? item.id : randomLayoutId(),
      direction: item.direction === "horizontal" ? "horizontal" : "vertical",
      children,
    };
    if (typeof item.dimension === "number") out.dimension = item.dimension;
    return out;
  }
  return null;
}

export function emptyWorkspaceTree(): TreeSplitNode {
  const leaf: TreeLeafNode = {
    type: "leaf",
    id: randomLayoutId(),
    viewType: "empty",
    viewState: { type: "empty", state: {} },
  };
  return {
    type: "split",
    id: randomLayoutId(),
    direction: "vertical",
    children: [
      {
        type: "tabs",
        id: randomLayoutId(),
        currentTab: 0,
        children: [leaf],
      },
    ],
  };
}

export function emptyOwnedWorkspace(): OwnedWorkspace {
  const main = emptyWorkspaceTree();
  const first = firstLeafId(main);
  return { main, ...(first ? { activeLeafId: first } : {}) };
}

export function normalizeWorkspaceTree(raw: unknown): TreeSplitNode {
  if (!raw || typeof raw !== "object") return emptyWorkspaceTree();
  const serialized = treeHasSerializedLeaves(raw);
  const parsed = serialized ? parseSerializedNode(raw) : parseNormalizedNode(raw);
  if (!parsed) return emptyWorkspaceTree();
  const normalized = normalizeTreeNode(parsed, true) ?? emptyWorkspaceTree();
  let root: TreeSplitNode;
  if (isSplit(normalized)) {
    root = normalized;
  } else if (isTabs(normalized)) {
    root = {
      type: "split",
      id: randomLayoutId(),
      direction: "vertical",
      children: [normalized],
    };
  } else {
    root = {
      type: "split",
      id: randomLayoutId(),
      direction: "vertical",
      children: [
        {
          type: "tabs",
          id: randomLayoutId(),
          children: [normalized],
        },
      ],
    };
  }
  return ensureWorkspaceIds(root) as TreeSplitNode;
}

export function serializeWorkspaceTree(tree: TreeNode): unknown {
  if (isLeaf(tree)) {
    const viewState = tree.viewState
      ? deepClone(tree.viewState)
      : { type: tree.viewType, state: {} };
    return {
      id: tree.id ?? randomLayoutId(),
      type: "leaf",
      ...(tree.pinned ? { pinned: true } : {}),
      state: viewState,
    };
  }
  if (isTabs(tree)) {
    const out: Record<string, unknown> = {
      id: tree.id ?? randomLayoutId(),
      type: "tabs",
      children: tree.children.map((child) => serializeWorkspaceTree(child)),
    };
    if (typeof tree.currentTab === "number" && tree.currentTab > 0) out.currentTab = tree.currentTab;
    if (tree.stacked === true) out.stacked = true;
    if (typeof tree.dimension === "number") out.dimension = tree.dimension;
    return out;
  }
  const out: Record<string, unknown> = {
    id: tree.id ?? randomLayoutId(),
    type: "split",
    direction: tree.direction,
    children: tree.children.map((child) => serializeWorkspaceTree(child)),
  };
  if (typeof tree.dimension === "number") out.dimension = tree.dimension;
  return out;
}

export function collectWorkspaceTabEntries(tree: TreeNode | null | undefined): WorkspaceTabEntry[] {
  const out: WorkspaceTabEntry[] = [];
  walkLeaves(tree, (leaf, parentTabs) => {
    if (leaf.viewType === "empty") return;
    const inner = leaf.viewState?.state as Record<string, unknown> | undefined;
    let title = typeof leaf.viewState?.title === "string" ? leaf.viewState.title : "";
    if (!title && typeof inner?.file === "string") {
      const file = inner.file;
      title = file.split("/").pop()?.replace(/\.md$/i, "") ?? file;
    }
    if (!title) title = leaf.viewType;
    const stacked = parentTabs?.stacked === true;
    out.push({
      tab: stacked ? { title, type: leaf.viewType, stacked: true } : { title, type: leaf.viewType },
      id: leaf.id,
    });
  });
  return out;
}

export function collectWorkspaceTabs(tree: TreeNode | null | undefined): WorkspaceTab[] {
  return collectWorkspaceTabEntries(tree).map((entry) => entry.tab);
}

function clampTabs(tabs: TreeTabsNode, children: TreeLeafNode[]): TreeTabsNode {
  const out: TreeTabsNode = { ...tabs, children };
  if (typeof out.currentTab === "number" && out.currentTab > 0) {
    out.currentTab = Math.min(out.currentTab, children.length - 1);
  }
  return out;
}

function removeLeafFromTree(
  node: TreeNode,
  leafId: string,
): { node: TreeNode | null; removed: TreeLeafNode | null } {
  if (isLeaf(node)) {
    return node.id === leafId
      ? { node: null, removed: node }
      : { node, removed: null };
  }
  if (isTabs(node)) {
    let removed: TreeLeafNode | null = null;
    const children: TreeLeafNode[] = [];
    for (const child of node.children) {
      if (removed) {
        children.push(child);
        continue;
      }
      const result = removeLeafFromTree(child, leafId);
      if (result.removed) removed = result.removed;
      if (result.node && isLeaf(result.node)) children.push(result.node);
    }
    if (!removed) return { node, removed: null };
    if (children.length === 0) return { node: null, removed };
    return { node: clampTabs(node, children), removed };
  }
  let removed: TreeLeafNode | null = null;
  const children: Array<TreeTabsNode | TreeSplitNode> = [];
  for (const child of node.children) {
    if (removed) {
      children.push(child);
      continue;
    }
    const result = removeLeafFromTree(child, leafId);
    if (result.removed) removed = result.removed;
    if (result.node && (isTabs(result.node) || isSplit(result.node))) children.push(result.node);
  }
  if (!removed) return { node, removed: null };
  if (children.length === 0) return { node: null, removed };
  return { node: { ...node, children }, removed };
}

export function removeTabFromTree(
  tree: TreeNode,
  tabId: string,
): { tree: TreeSplitNode; removed: TreeLeafNode | null } {
  const cloned = cloneTree(tree);
  const result = removeLeafFromTree(cloned, tabId);
  if (!result.removed) return { tree: normalizeWorkspaceTree(tree), removed: null };
  const next = result.node ? normalizeWorkspaceTree(result.node) : emptyWorkspaceTree();
  return { tree: next, removed: result.removed };
}

export function insertTabInTree(
  tree: TreeNode,
  moved: TreeLeafNode,
  targetTabId: string | null,
  position: "before" | "after",
): TreeSplitNode {
  const cloned = normalizeWorkspaceTree(cloneTree(tree));
  const leaf: TreeLeafNode = { ...deepClone(moved), id: moved.id ?? randomLayoutId() };
  let targetParent: TreeTabsNode | null = null;
  let targetIndex = -1;
  if (targetTabId) {
    walkLeaves(cloned, (candidate, parentTabs) => {
      if (targetParent || !parentTabs || candidate.id !== targetTabId) return;
      targetParent = parentTabs;
      targetIndex = parentTabs.children.indexOf(candidate);
    });
  }
  if (targetParent && targetIndex >= 0) {
    const parentTabs = targetParent as TreeTabsNode;
    const insertAt = targetIndex + (position === "after" ? 1 : 0);
    parentTabs.children.splice(insertAt, 0, leaf);
    if (typeof parentTabs.currentTab === "number") {
      parentTabs.currentTab = Math.min(parentTabs.currentTab, parentTabs.children.length - 1);
    }
  } else {
    const tabs = findFirstTabs(cloned);
    if (tabs) {
      tabs.children.push(leaf);
      tabs.currentTab = tabs.children.length - 1;
    } else {
      cloned.children.push({
        type: "tabs",
        id: randomLayoutId(),
        children: [leaf],
        currentTab: 0,
      });
    }
  }
  return normalizeWorkspaceTree(cloned);
}

export function moveLeafBetweenTrees(
  sourceTree: TreeNode,
  targetTree: TreeNode,
  leafId: string,
): { source: TreeSplitNode; target: TreeSplitNode; movedLeafId: string } | null {
  const sourceClone = cloneTree(sourceTree);
  const result = removeLeafFromTree(sourceClone, leafId);
  if (!result.removed) return null;
  const source = result.node ? normalizeWorkspaceTree(result.node) : emptyWorkspaceTree();

  const targetClone = cloneTree(targetTree);
  const target = normalizeWorkspaceTree(targetClone);
  const movedLeafId = result.removed.id ?? randomLayoutId();
  const moved: TreeLeafNode = { ...deepClone(result.removed), id: movedLeafId };
  let tabs = findFirstTabs(target);
  if (!tabs) {
    tabs = { type: "tabs", id: randomLayoutId(), children: [moved], currentTab: 0 };
    target.children.push(tabs);
  } else {
    const existing = tabs.children.filter((child) => child.viewType !== "empty");
    tabs.children = existing.length > 0 ? [...existing, moved] : [moved];
    tabs.currentTab = tabs.children.length - 1;
  }
  return { source, target, movedLeafId };
}

export function resolveActiveLeafId(tree: TreeNode, preferred?: string): string | undefined {
  if (preferred) {
    const leaf = findLeafById(tree, preferred);
    if (leaf && leaf.viewType !== "empty") return preferred;
  }
  const leaves = collectLeaves(tree);
  const nonEmpty = leaves.find((leaf) => leaf.viewType !== "empty");
  if (nonEmpty?.id) return nonEmpty.id;
  return leaves[0]?.id ?? firstLeafId(tree) ?? undefined;
}
