import type { OmuxData, PaneOption } from "../types";
import type {
  SidebarApplyOptions,
  SidebarPreset,
} from "../core/sidebars";

export interface SidebarHost {
  captureSidebarPreset(): SidebarPreset;
  applySidebarPreset(preset: SidebarPreset, options?: SidebarApplyOptions): Promise<boolean>;
  revealSidebarPane(type: string, orderedSides: Array<"left" | "right">): Promise<boolean>;
  getAvailablePanes(): PaneOption[];
  cancelFocusGuard?(): void;
}

export type SidebarStateGetter = () => OmuxData;
