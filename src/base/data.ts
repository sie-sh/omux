import type { PaneVisual, SurfaceLayout } from "./tree";
import type { PickerKeybindAction, PickerSymbolAction } from "./picker-ids";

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

export interface OmuxData {
  version: number;
  workspaces?: WorkspacesState;
  sidebars?: SidebarsState;
  sidebarSideRecency?: Array<"left" | "right">;
  paneRecency?: string[];
  paneVisuals?: Record<string, PaneVisual>;
  settings?: OmuxSettings;
}
