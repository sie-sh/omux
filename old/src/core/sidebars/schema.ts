import type { TreeNode } from "../../types";

export const SIDEBAR_PRESET_VERSION = 1;

export type SidebarSideId = "left" | "right";

export interface SidebarSide {
  tree: TreeNode | null;
  /** Whether this sidebar was open when captured. */
  open?: boolean;
  /** Pixel width of the top-level sidedock. */
  width?: number;
}

export interface SidebarPreset {
  version: number;
  left: SidebarSide;
  right: SidebarSide;
}
