import type {
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
} from "../../types";
import { deepClone } from "../../utils";
import { walkLeaves } from "../tree";

/** Leaves visible as the active tab of each tabs group, in tree order. */
export function selectedSidebarLeaves(node: TreeNode | null | undefined): TreeLeafNode[] {
  if (!node) return [];
  if (node.type === "leaf") return [node];
  if (node.type === "tabs") {
    if (node.children.length === 0) return [];
    const index = Math.max(0, Math.min(node.children.length - 1, node.currentTab ?? 0));
    const selected = node.children[index];
    return selected ? [selected] : [];
  }
  return node.children.flatMap((child) => selectedSidebarLeaves(child));
}

export function collectSidebarViewTypes(node: TreeNode | null | undefined): string[] {
  const out: string[] = [];
  walkLeaves(node, (leaf) => {
    if (leaf.viewType) out.push(leaf.viewType);
  });
  return out;
}

export function appendSidebarPane(node: TreeNode | null, viewType: string): TreeNode {
  const leaf: TreeLeafNode = { type: "leaf", viewType };
  if (!node) {
    return {
      type: "split",
      direction: "horizontal",
      children: [{ type: "tabs", children: [leaf], currentTab: 0 }],
    };
  }
  const root = deepClone(node);
  if (root.type === "leaf") {
    return {
      type: "split",
      direction: "horizontal",
      children: [{ type: "tabs", children: [root, leaf], currentTab: 1 }],
    };
  }
  if (root.type === "tabs") {
    root.children = [...root.children, leaf];
    root.currentTab = root.children.length - 1;
    return { type: "split", direction: "horizontal", children: [root] };
  }
  const last = root.children[root.children.length - 1];
  if (last && last.type === "tabs") {
    last.children = [...last.children, leaf];
    last.currentTab = last.children.length - 1;
  } else {
    root.children.push({ type: "tabs", children: [leaf], currentTab: 0 });
  }
  return root;
}

export function sidebarTreeContainsType(node: TreeNode | null | undefined, viewType: string): boolean {
  let found = false;
  walkLeaves(node, (leaf) => {
    if (leaf.viewType === viewType) found = true;
  });
  return found;
}

export function sidebarSideRoot(node: TreeNode | null): TreeSplitNode {
  if (!node) return { type: "split", direction: "horizontal", children: [] };
  const root = deepClone(node);
  if (root.type === "split") {
    root.direction = "horizontal";
    return root;
  }
  return {
    type: "split",
    direction: "horizontal",
    children: [
      root.type === "tabs"
        ? root
        : { type: "tabs", children: [root], currentTab: 0 },
    ],
  };
}

export function isSidebarSideEmpty(side: { tree: TreeNode | null } | null | undefined): boolean {
  return !side?.tree;
}

export function presetHasSidebarPane(
  preset: { left: { tree: TreeNode | null }; right: { tree: TreeNode | null } } | undefined,
  viewType: string,
): boolean {
  if (!preset) return false;
  return sidebarTreeContainsType(preset.left.tree, viewType) ||
    sidebarTreeContainsType(preset.right.tree, viewType);
}
