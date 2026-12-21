import type { TreeNode } from "../../types";
import type { SidebarPreset, SidebarSide } from "./schema";

export type SidebarFieldMode = "ignore" | "optional" | "exact";

export interface SidebarComparePolicy {
  dimensions: SidebarFieldMode;
  openState: SidebarFieldMode;
}

export const SIDEBAR_COMPARE_FULL: SidebarComparePolicy = {
  dimensions: "exact",
  openState: "exact",
};

export const SIDEBAR_COMPARE_OPTIONAL: SidebarComparePolicy = {
  dimensions: "optional",
  openState: "optional",
};

export function sidebarComparePolicy(options: {
  saveSidebarDimensions: boolean;
  captureSidebarOpenState: boolean;
  allowMissingFields?: boolean;
}): SidebarComparePolicy {
  const mode = (enabled: boolean): SidebarFieldMode =>
    !enabled ? "ignore" : options.allowMissingFields === false ? "exact" : "optional";
  return {
    dimensions: mode(options.saveSidebarDimensions),
    openState: mode(options.captureSidebarOpenState),
  };
}

function compareNumber(
  a: number | undefined,
  b: number | undefined,
  mode: SidebarFieldMode,
  tolerance: number,
): boolean {
  if (mode === "ignore") return true;
  if (a === undefined || b === undefined) return mode === "optional" ? true : a === b;
  return Math.abs(a - b) < tolerance;
}

function compareBoolean(
  a: boolean | undefined,
  b: boolean | undefined,
  mode: SidebarFieldMode,
): boolean {
  if (mode === "ignore") return true;
  if (a === undefined || b === undefined) return mode === "optional" ? true : a === b;
  return a === b;
}

function compareTrees(
  a: TreeNode | null,
  b: TreeNode | null,
  dimensions: SidebarFieldMode,
): boolean {
  if (!a || !b) return a === b;
  if (a.type !== b.type) return false;
  if (a.type === "leaf" && b.type === "leaf") return a.viewType === b.viewType;
  if (a.type === "tabs" && b.type === "tabs") {
    return (
      a.currentTab === b.currentTab &&
      a.stacked === b.stacked &&
      compareNumber(a.dimension, b.dimension, dimensions, 0.01) &&
      a.children.length === b.children.length &&
      a.children.every((child, index) => compareTrees(child, b.children[index] ?? null, dimensions))
    );
  }
  if (a.type === "split" && b.type === "split") {
    return (
      a.direction === b.direction &&
      compareNumber(a.dimension, b.dimension, dimensions, 0.01) &&
      a.children.length === b.children.length &&
      a.children.every((child, index) => compareTrees(child, b.children[index] ?? null, dimensions))
    );
  }
  return false;
}

function compareSide(a: SidebarSide, b: SidebarSide, policy: SidebarComparePolicy): boolean {
  return (
    compareTrees(a.tree, b.tree, policy.dimensions) &&
    compareNumber(a.width, b.width, policy.dimensions, 0.5) &&
    compareBoolean(a.open, b.open, policy.openState)
  );
}

export function compareSidebarPresets(
  a: SidebarPreset,
  b: SidebarPreset,
  policy: SidebarComparePolicy,
): boolean {
  return compareSide(a.left, b.left, policy) && compareSide(a.right, b.right, policy);
}
