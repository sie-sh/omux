export interface LeafHistoryState {
  backHistory: Record<string, unknown>[];
  forwardHistory: Record<string, unknown>[];
}

export interface TreeLeafNode {
  type: "leaf";
  id: string;
  viewType: string;
  /** Obsidian serialized view state ({ type, state }); workspace leaves only. */
  viewState?: Record<string, unknown>;
  icon?: string;
  pinned?: boolean;
}

export interface TreeTabsNode {
  type: "tabs";
  id?: string;
  children: TreeLeafNode[];
  currentTab?: number;
  stacked?: boolean;
  dimension?: number;
}

export interface TreeSplitNode {
  type: "split";
  id?: string;
  direction: "horizontal" | "vertical";
  children: Array<TreeTabsNode | TreeSplitNode>;
  dimension?: number;
}

export type TreeNode = TreeLeafNode | TreeTabsNode | TreeSplitNode;

export interface SurfaceLayout {
  root: TreeSplitNode;
  activeLeafId?: string;
  open?: boolean;
  width?: number;
}

export interface WorkspaceTab {
  title: string;
  type: string;
  icon?: string;
  stacked?: boolean;
}

export interface PaneVisual {
  label?: string;
  icon?: string;
}

export interface PaneOption {
  type: string;
  label: string;
  icon?: string;
}

export interface ViewRegistryLike {
  viewByType?: Record<string, unknown>;
  typeByExtension?: Record<string, string>;
}

export interface SerializedLayout {
  main?: unknown;
  left?: unknown;
  right?: unknown;
  active?: string;
  [key: string]: unknown;
}
