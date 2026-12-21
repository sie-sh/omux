import type { TreeNode } from "../../types";
import { deepClone } from "../../utils";
import type { SidebarPreset, SidebarSide } from "./schema";

export interface SidebarCapturePolicy {
  dimensions: boolean;
  openState: boolean;
}

function stripDimensions(node: TreeNode | null): TreeNode | null {
  if (!node) return null;
  if (node.type === "leaf") return deepClone(node);
  if (node.type === "tabs") {
    return {
      type: "tabs",
      ...(node.id ? { id: node.id } : {}),
      children: node.children.map((child) => deepClone(child)),
      ...(typeof node.currentTab === "number" ? { currentTab: node.currentTab } : {}),
      ...(node.stacked === true ? { stacked: true } : {}),
    };
  }
  return {
    type: "split",
    ...(node.id ? { id: node.id } : {}),
    direction: node.direction,
    children: node.children
      .map((child) => stripDimensions(child))
      .filter((child): child is Exclude<TreeNode, { type: "leaf" }> => !!child && child.type !== "leaf"),
  };
}

function applySide(side: SidebarSide, policy: SidebarCapturePolicy): SidebarSide {
  const out: SidebarSide = {
    tree: policy.dimensions ? deepClone(side.tree) : stripDimensions(side.tree),
  };
  if (policy.openState && typeof side.open === "boolean") out.open = side.open;
  if (policy.dimensions && typeof side.width === "number") out.width = side.width;
  return out;
}

export function applySidebarCapturePolicy(
  preset: SidebarPreset,
  policy: SidebarCapturePolicy,
): SidebarPreset {
  return {
    version: preset.version,
    left: applySide(preset.left, policy),
    right: applySide(preset.right, policy),
  };
}
