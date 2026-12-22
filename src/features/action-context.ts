import type { WorkspaceManager } from "./workspace-manager";
import type { SidebarManager } from "./sidebar-manager";

export interface ActionContext {
  workspaces: WorkspaceManager;
  sidebars: SidebarManager;
  openWorkspacePicker(): void;
  openGoAnywherePicker(): void;
  openCommandsPicker(): void;
  openTabPicker(): void;
  openSidebarPresetPicker(): void;
  openAddPaneFlow(): void;
  openNewSidebarPresetModal(): void;
  openRenameWorkspaceModal(): void;
  newWorkspace(): void;
  moveCurrentTabToWorkspace(): void;
  cycleWorkspace(delta: number): Promise<void>;
  cycleSidebar(delta: number): Promise<void>;
  moveWorkspace(position: "next" | "last"): Promise<void>;
  moveSidebar(position: "next" | "last"): Promise<void>;
}
