import type { WorkspaceManager } from "./workspace-manager";
import type { SidebarManager } from "./sidebar-manager";
import type { SwapDirection } from "../core/order";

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
  swapWorkspace(direction: SwapDirection): Promise<void>;
  swapSidebar(direction: SwapDirection): Promise<void>;
}
