import type {
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  WorkspaceTab,
} from "../base/tree";
import type { WorkspaceItem } from "../base/data";
import { deepClone, randomId } from "./utils";
import {
  canonicalizeRoot,
  cloneTree,
  collectLeaves,
  findFirstTabs,
  findLeafById,
  firstLeafId,
  isLeaf,
  isSplit,
  isTabs,
  walkLeaves,
} from "./tree";

export interface WorkspaceTabEntry {
  tab: WorkspaceTab;
  id?: string;
}

export function workspaceSurface(item: WorkspaceItem) {
  return item.surfaces.main;
}

export function emptyWorkspaceTree(): TreeSplitNode {
  return {
    type: "split",
    id: randomId(),
    direction: "vertical",
    children: [{
      type: "tabs",
      id: randomId(),
      currentTab: 0,
      children: [{
        type: "leaf",
        id: randomId(),
        viewType: "empty",
        viewState: { type: "empty", state: {} },
      }],
    }],
  };
}

export function emptyWorkspaceItem(): WorkspaceItem {
  const root = emptyWorkspaceTree();
  const active = firstLeafId(root) ?? undefined;
  return { surfaces: { main: { root, ...(active ? { activeLeafId: active } : {}) } } };
}

export function canonicalizeWorkspaceItem(raw: unknown): WorkspaceItem {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const surfaces = src.surfaces && typeof src.surfaces === "object" && !Array.isArray(src.surfaces)
    ? src.surfaces as Record<string, unknown>
    : undefined;
  const mainRaw = surfaces?.main ?? src.main ?? src.tree;
  const mainObj = mainRaw && typeof mainRaw === "object" && !Array.isArray(mainRaw)
    ? mainRaw as Record<string, unknown>
    : undefined;
  const treeRaw = mainObj && "root" in mainObj ? mainObj.root : mainRaw;
  const root = canonicalizeRoot(treeRaw, { rootDirection: "vertical" });
  const preferred =
    typeof mainObj?.activeLeafId === "string" ? mainObj.activeLeafId :
    typeof src.activeLeafId === "string" ? src.activeLeafId : undefined;
  const activeLeafId = resolveActiveLeafId(root, preferred);
  return {
    surfaces: {
      main: {
        root,
        ...(activeLeafId ? { activeLeafId } : {}),
      },
    },
  };
}

export function collectWorkspaceTabEntries(tree: TreeNode | null | undefined): WorkspaceTabEntry[] {
  const out: WorkspaceTabEntry[] = [];
  walkLeaves(tree, (leaf, parentTabs) => {
    if (leaf.viewType === "empty") return;
    const inner = leaf.viewState?.state as Record<string, unknown> | undefined;
    let title = typeof leaf.viewState?.title === "string" ? leaf.viewState.title : "";
    if (!title && typeof inner?.file === "string") {
      title = inner.file.split("/").pop()?.replace(/\.md$/i, "") ?? inner.file;
    }
    if (!title) title = leaf.viewType;
    const stacked = parentTabs?.stacked === true;
    out.push({
      tab: {
        title,
        type: leaf.viewType,
        ...(leaf.icon ? { icon: leaf.icon } : {}),
        ...(stacked ? { stacked: true } : {}),
      },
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
    return node.id === leafId ? { node: null, removed: node } : { node, removed: null };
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
  if (!result.removed) return { tree: canonicalizeRoot(tree, { rootDirection: "vertical" }), removed: null };
  const next = result.node ? canonicalizeRoot(result.node, { rootDirection: "vertical" }) : emptyWorkspaceTree();
  return { tree: next, removed: result.removed };
}

export function insertTabInTree(
  tree: TreeNode,
  moved: TreeLeafNode,
  targetTabId: string | null,
  position: "before" | "after",
): TreeSplitNode {
  const cloned = canonicalizeRoot(cloneTree(tree), { rootDirection: "vertical" });
  const leaf: TreeLeafNode = { ...deepClone(moved), id: moved.id || randomId() };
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
    parentTabs.children.splice(targetIndex + (position === "after" ? 1 : 0), 0, leaf);
    if (typeof parentTabs.currentTab === "number") {
      parentTabs.currentTab = Math.min(parentTabs.currentTab, parentTabs.children.length - 1);
    }
  } else {
    const tabs = findFirstTabs(cloned);
    if (tabs) {
      tabs.children.push(leaf);
      tabs.currentTab = tabs.children.length - 1;
    } else {
      cloned.children.push({ type: "tabs", id: randomId(), children: [leaf], currentTab: 0 });
    }
  }
  return canonicalizeRoot(cloned, { rootDirection: "vertical" });
}

export function moveLeafBetweenTrees(
  sourceTree: TreeNode,
  targetTree: TreeNode,
  leafId: string,
): { source: TreeSplitNode; target: TreeSplitNode; movedLeafId: string } | null {
  const sourceClone = cloneTree(sourceTree);
  const result = removeLeafFromTree(sourceClone, leafId);
  if (!result.removed) return null;
  const source = result.node ? canonicalizeRoot(result.node, { rootDirection: "vertical" }) : emptyWorkspaceTree();
  const target = canonicalizeRoot(cloneTree(targetTree), { rootDirection: "vertical" });
  const movedLeafId = result.removed.id || randomId();
  const moved: TreeLeafNode = { ...deepClone(result.removed), id: movedLeafId };
  let tabs = findFirstTabs(target);
  if (!tabs) {
    tabs = { type: "tabs", id: randomId(), children: [moved], currentTab: 0 };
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
  if (nonEmpty) return nonEmpty.id;
  return leaves[0]?.id ?? firstLeafId(tree) ?? undefined;
}
