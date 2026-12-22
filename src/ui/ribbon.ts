import type { IconName } from "obsidian";
import type OmuxPlugin from "../main";

export type RibbonItemId = "all" | "workspace" | "tabs" | "sidebar" | "actions" | "individual";

export interface RibbonItemDefinition {
  id: RibbonItemId;
  name: string;
  description: string;
  title: string;
  icon: IconName;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  open(plugin: OmuxPlugin): void;
}

export const RIBBON_ITEMS: RibbonItemDefinition[] = [
  {
    id: "all",
    name: "All",
    description: "Open the unified picker in all mode.",
    title: "Omux: all",
    icon: "lucide-layers",
    defaultEnabled: true,
    open: (plugin) => plugin.openGoAnywherePicker(),
  },
  {
    id: "workspace",
    name: "Workspaces (workspace)",
    description: "Open the workspace picker.",
    title: "Omux: workspaces (workspace)",
    icon: "lucide-folder-open",
    defaultEnabled: true,
    open: (plugin) => plugin.openWorkspacePicker(),
  },
  {
    id: "tabs",
    name: "Individual tabs",
    description: "Open the individual tab picker.",
    title: "Omux: individual tabs",
    icon: "lucide-file",
    defaultEnabled: false,
    open: (plugin) => plugin.openTabPicker(),
  },
  {
    id: "sidebar",
    name: "Sidebar",
    description: "Open the sidebar preset picker.",
    title: "Omux: sidebar",
    icon: "lucide-panel-right",
    defaultEnabled: false,
    desktopOnly: true,
    open: (plugin) => plugin.openSidebarPresetPicker(),
  },
  {
    id: "actions",
    name: "Actions",
    description: "Open the Omux actions picker.",
    title: "Omux: actions",
    icon: "lucide-zap",
    defaultEnabled: false,
    open: (plugin) => plugin.openCommandsPicker(),
  },
  {
    id: "individual",
    name: "Individual panes",
    description: "Open the individual sidebar pane picker.",
    title: "Omux: individual panes",
    icon: "lucide-square-dashed",
    defaultEnabled: false,
    desktopOnly: true,
    open: (plugin) => plugin.openAddPaneFlow(),
  },
];
