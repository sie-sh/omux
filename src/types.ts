import type { PickerKeybindAction } from "./picker/keybinds";
import type { PickerSymbolAction } from "./picker/symbols";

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

export interface WorkspaceItem {
  surfaces: {
    main: SurfaceLayout;
  };
}

export type SidebarSurface = SurfaceLayout;

export interface SidebarPreset {
  surfaces: {
    left: SidebarSurface;
    right: SidebarSurface;
  };
}

export interface WorkspacesState {
  active: string;
  items: Record<string, WorkspaceItem>;
  recent?: string[];
}

export interface SidebarsState {
  active: string;
  presets: Record<string, SidebarPreset>;
  recent?: string[];
  mobile?: SidebarPreset;
}

export interface OmuxSettings {
  uniqueSidebarPanes?: boolean;
  saveSidebarWidth?: boolean;
  captureSidebarOpenState?: boolean;
  closeEmptyWorkspaces?: boolean;
  showNavigationHud?: boolean;
  minimalStatusBar?: boolean;
  debugLogging?: boolean;
  pickerKeybinds?: Partial<Record<PickerKeybindAction, string>>;
  pickerSymbols?: Partial<Record<PickerSymbolAction, string>>;
  commandActions?: Record<string, boolean>;
  ribbonItems?: Record<string, boolean>;
}

export interface PaneVisual {
  label?: string;
  icon?: string;
}

export interface OmuxData {
  version: number;
  workspaces?: WorkspacesState;
  sidebars?: SidebarsState;
  sidebarSideRecency?: Array<"left" | "right">;
  paneRecency?: string[];
  paneVisuals?: Record<string, PaneVisual>;
  settings?: OmuxSettings;
}

export interface WorkspaceTab {
  title: string;
  type: string;
  icon?: string;
  stacked?: boolean;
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
