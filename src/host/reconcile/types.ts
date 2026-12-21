import type { Workspace, WorkspaceLeaf } from "obsidian";
import type {
  TreeLeafNode as DesiredLeaf,
  TreeSplitNode as DesiredSplit,
  TreeTabsNode as DesiredTabs,
  TreeNode as DesiredNode,
} from "../../types";

export type AnyCtor = new (...args: never[]) => LiveNodeLike;

export interface LiveNodeLike {
  type?: string;
  id?: string;
  children?: LiveNodeLike[];
  parent?: LiveNodeLike | null;
  view?: unknown;
  containerEl?: HTMLElement | null;
  tabsContainerEl?: HTMLElement | null;
  tabHeaderEl?: HTMLElement;
  tabHeaderContainerEl?: HTMLElement | null;
  currentTab?: number;
  isStacked?: boolean;
  direction?: string;
  dimension?: number | null;
  size?: number;
  setSize?(size: number): void;
  insertChild?(index: number, child: LiveNodeLike): void;
  removeChild?(child: LiveNodeLike): void;
  replaceChild?(index: number, child: LiveNodeLike): void;
  setParent?(parent: LiveNodeLike | null): void;
  setDimension?(dimension: number | null): void;
  recomputeChildrenDimensions?(): void;
  setDirection?(direction: string): void;
  setStacked?(stacked: boolean): void;
  updateTabDisplay?(): void;
  selectTab?(leaf: WorkspaceLeaf): void;
  selectTabIndex?(index: number): void;
  scrollIntoView?(index: number): void;
  loadIfDeferred?(): Promise<void>;
  setPinned?(pinned: boolean): void;
  expand?(): void;
}

export interface ReconcileTreeOptions {
  workspace: Workspace;
  root: unknown;
  desiredRoot: DesiredNode | null;
  matchedLeaves?: Map<DesiredLeaf, WorkspaceLeaf>;
  createLeaf: (tabs: unknown, index: number, desired: DesiredLeaf) => Promise<WorkspaceLeaf>;
  onMovedLeaf?: (leaf: WorkspaceLeaf) => void;
  applyDimensions?: boolean;
  sidedockWidth?: number;
  /** Preserve live leaves that are not represented in the desired tree. */
  preserveUnmatched?: boolean | ((leaf: WorkspaceLeaf) => boolean);
  /** Load the current leaf of each tabs group after reconcile. Default true. */
  loadDeferred?: boolean;
  /** Request a workspace resize after reconcile. Default true. */
  requestResize?: boolean;
}

export interface LeafPlanEntry {
  desired: DesiredLeaf;
  matched: WorkspaceLeaf | null;
}

export interface TabsPlan {
  kind: "tabs";
  desired: DesiredTabs;
  live: LiveNodeLike | null;
  leaves: LeafPlanEntry[];
  parent: SplitPlan | null;
}

export interface SplitPlan {
  kind: "split";
  desired: DesiredSplit;
  live: LiveNodeLike | null;
  children: ContainerPlan[];
  parent: SplitPlan | null;
}

export type ContainerPlan = TabsPlan | SplitPlan;
export type { DesiredLeaf, DesiredSplit, DesiredTabs, DesiredNode };
