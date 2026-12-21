import type { TreeSplitNode } from "../../types";
import { collectLeaves } from "../tree";
import type { SidebarComparePolicy } from "./compare";
import { sidebarRootForPreset } from "./migrate";
import type { SidebarPreset, SidebarSideId } from "./schema";

export type SidebarFocusIntent = "auto" | "preserve-main" | "focus-main";
export type SidebarFocusAction = "restore-sidebar" | "focus-main" | "preserve-main" | "none";

export interface SidebarApplyOptions {
  applyDimensions?: boolean;
  comparePolicy?: SidebarComparePolicy;
  focusIntent?: SidebarFocusIntent;
}

export interface SidebarApplyPlanInput {
  desired: SidebarPreset;
  liveOpen: Record<SidebarSideId, boolean>;
  liveViewTypes: Record<SidebarSideId, string[]>;
  activeSide: SidebarSideId | null;
  activeIsMain: boolean;
  focusIntent?: SidebarFocusIntent;
}

export interface SidebarOpenAction {
  side: SidebarSideId;
  action: "expand" | "collapse";
}

export interface SidebarApplyPlan {
  desired: SidebarPreset;
  roots: Record<SidebarSideId, TreeSplitNode>;
  matches: Record<SidebarSideId, number[]>;
  openActions: SidebarOpenAction[];
  effectiveOpen: Record<SidebarSideId, boolean>;
  focus: SidebarFocusAction;
}

/**
 * Match desired leaves to live leaves by view type and occurrence order.
 * Result indexes correspond to collectLeaves(desiredRoot); -1 means create new.
 */
export function matchSidebarLeaves(
  desiredRoot: TreeSplitNode,
  liveViewTypes: string[],
): number[] {
  const queues = new Map<string, number[]>();
  liveViewTypes.forEach((viewType, index) => {
    const queue = queues.get(viewType) ?? [];
    queue.push(index);
    queues.set(viewType, queue);
  });
  return collectLeaves(desiredRoot).map((desired) => {
    const queue = queues.get(desired.viewType);
    if (!queue || queue.length === 0) return -1;
    return queue.shift() ?? -1;
  });
}

export function planSidebarApply(input: SidebarApplyPlanInput): SidebarApplyPlan {
  const roots: Record<SidebarSideId, TreeSplitNode> = {
    left: sidebarRootForPreset(input.desired.left.tree),
    right: sidebarRootForPreset(input.desired.right.tree),
  };
  const matches: Record<SidebarSideId, number[]> = {
    left: matchSidebarLeaves(roots.left, input.liveViewTypes.left),
    right: matchSidebarLeaves(roots.right, input.liveViewTypes.right),
  };
  const effectiveOpen: Record<SidebarSideId, boolean> = {
    left: input.desired.left.open ?? input.liveOpen.left,
    right: input.desired.right.open ?? input.liveOpen.right,
  };
  const openActions: SidebarOpenAction[] = [];
  for (const side of ["left", "right"] as const) {
    const desiredOpen = input.desired[side].open;
    if (typeof desiredOpen !== "boolean") continue;
    if (desiredOpen === input.liveOpen[side]) continue;
    openActions.push({ side, action: desiredOpen ? "expand" : "collapse" });
  }
  let focus: SidebarFocusAction;
  if (input.focusIntent === "focus-main") focus = "focus-main";
  else if (input.focusIntent === "preserve-main") {
    focus = input.activeIsMain ? "preserve-main" : "focus-main";
  } else if (input.activeSide) {
    focus = effectiveOpen[input.activeSide] ? "restore-sidebar" : "focus-main";
  } else {
    focus = input.activeIsMain ? "preserve-main" : "none";
  }
  return {
    desired: input.desired,
    roots,
    matches,
    openActions,
    effectiveOpen,
    focus,
  };
}
