import type { PickerKeybindAction } from "./core/picker-keybinds";
import type { SidebarPreset } from "./core/sidebars/schema";

export interface WorkspaceTab {
  title: string;
  type: string;
  stacked?: boolean;
}

export interface PaneOption {
  type: string;
  label: string;
  icon?: string;
}

export interface SerializedLayout {
  main?: unknown;
  left?: unknown;
  right?: unknown;
  active?: string;
  lastOpenFiles?: string[];
  "left-ribbon"?: unknown;
  [key: string]: unknown;
}

export interface TreeLeafNode {
  type: "leaf";
  id?: string;
  viewType: string;
  viewState?: Record<string, unknown>;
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
  /** Flex-grow dimension within a parent split. */
  dimension?: number;
}

export type TreeNode = TreeLeafNode | TreeTabsNode | TreeSplitNode;
export type WorkspaceTree = TreeNode;
export type SidebarNode = TreeNode;

export interface OmuxSettings {
  uniqueSidebarPanes?: boolean;
  showNavigationHud?: boolean;
  /** Capture and restore sidebar widths and split dimensions in presets. */
  saveSidebarDimensions?: boolean;
  /** Capture and restore which sidebars are open in presets. */
  captureSidebarOpenState?: boolean;
  debugLogging?: boolean;
  pickerKeybinds?: Partial<Record<PickerKeybindAction, string>>;
  /** Legacy setting key from earlier versions. */
  autoSelectSidebarWithPane?: boolean;
}

export interface OwnedWorkspace {
  /** Normalized main-area tree; leaves carry stable ids and Obsidian view state. */
  main: WorkspaceTree;
  activeLeafId?: string;
}

export interface OwnedWorkspacesState {
  active: string;
  items: Record<string, OwnedWorkspace>;
  /** Most-recently-used workspace names, newest first. */
  recent?: string[];
}

export interface OmuxData {
  /** Schema version for the persisted plugin data. */
  version: number;
  workspaces?: OwnedWorkspacesState;
  sidebars?: {
    active: string;
    presets: Record<string, SidebarPreset>;
    /** Reserved preset used only on mobile. */
    mobile?: SidebarPreset;
  };
  sidebarSideRecency?: Array<"left" | "right">;
  /** Most-recently-used sidebar preset names, newest first. */
  sidebarPresetRecency?: string[];
  /** Most-recently-used/ordered sidebar pane types, newest first. */
  paneRecency?: string[];
  settings?: OmuxSettings;
}

export interface ViewRegistryLike {
  viewByType?: Record<string, unknown>;
  typeByExtension?: Record<string, string>;
}
