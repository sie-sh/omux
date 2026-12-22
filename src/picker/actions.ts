import type { IconName } from "obsidian";

export type PickerActionId = "all" | "workspace" | "tabs" | "sidebar" | "actions" | "individual";

export interface PickerActionDefinition {
  id: PickerActionId;
  name: string;
  description: string;
  ribbonTitle: string;
  icon: IconName;
  defaultRibbon: boolean;
  desktopOnly?: boolean;
}

export const PICKER_ACTIONS: PickerActionDefinition[] = [
  {
    id: "all",
    name: "All",
    description: "Open the unified picker in all mode.",
    ribbonTitle: "Omux: all",
    icon: "lucide-layers",
    defaultRibbon: true,
  },
  {
    id: "workspace",
    name: "Workspaces (workspace)",
    description: "Open the workspace picker.",
    ribbonTitle: "Omux: workspaces (workspace)",
    icon: "lucide-folder-open",
    defaultRibbon: true,
  },
  {
    id: "tabs",
    name: "Individual tabs",
    description: "Open the individual tab picker.",
    ribbonTitle: "Omux: individual tabs",
    icon: "lucide-file",
    defaultRibbon: false,
  },
  {
    id: "sidebar",
    name: "Sidebar",
    description: "Open the sidebar preset picker.",
    ribbonTitle: "Omux: sidebar",
    icon: "lucide-panel-right",
    defaultRibbon: false,
    desktopOnly: true,
  },
  {
    id: "actions",
    name: "Actions",
    description: "Open the Omux actions picker.",
    ribbonTitle: "Omux: actions",
    icon: "lucide-zap",
    defaultRibbon: false,
  },
  {
    id: "individual",
    name: "Individual panes",
    description: "Open the individual sidebar pane picker.",
    ribbonTitle: "Omux: individual panes",
    icon: "lucide-square-dashed",
    defaultRibbon: false,
    desktopOnly: true,
  },
];

export const PICKER_ACTION_IDS = new Set<string>(PICKER_ACTIONS.map((action) => action.id));

export function pickerActionById(id: string): PickerActionDefinition | undefined {
  return PICKER_ACTIONS.find((action) => action.id === id);
}
