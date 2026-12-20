export interface SessionTab {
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
  mtime?: string;
  "left-ribbon"?: unknown;
  [key: string]: unknown;
}

export interface SidebarNode {
  type: "split" | "tabs" | "leaf";
  direction?: "horizontal" | "vertical";
  dimension?: number;
  currentTab?: number;
  stacked?: boolean;
  viewType?: string;
  children?: SidebarNode[];
}

export interface SidebarPreset {
  left: SidebarNode | null;
  right: SidebarNode | null;
}

export interface OmuxSettings {
  uniqueSidebarPanes?: boolean;
  /** Legacy setting key from earlier versions. */
  autoSelectSidebarWithPane?: boolean;
}

export interface OmuxData {
  sidebars?: {
    active: string;
    presets: Record<string, SidebarPreset>;
  };
  sidebarSideRecency?: Array<"left" | "right">;
  settings?: OmuxSettings;
}

export interface WorkspacePluginInstance {
  activeWorkspace: string;
  workspaces: Record<string, SerializedLayout>;
  saveData(): Promise<void>;
}

export interface CoreWorkspacePlugin {
  enabled: boolean;
  instance: WorkspacePluginInstance;
  enable(byUser?: boolean): Promise<void>;
}

export interface InternalPlugins {
  getPluginById?(id: string): CoreWorkspacePlugin | null;
  plugins?: Record<string, CoreWorkspacePlugin>;
}

export interface ViewRegistryLike {
  viewByType?: Record<string, unknown>;
  typeByExtension?: Record<string, string>;
}

