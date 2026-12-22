import type { Hotkey, IconName } from "obsidian";

export type ActionGroup = "general" | "workspace" | "sidebar" | "picker";

export const ACTION_GROUP_ORDER: ActionGroup[] = ["general", "picker", "workspace", "sidebar"];

export const ACTION_GROUP_HEADINGS: Record<ActionGroup, string> = {
  general: "General",
  workspace: "Workspace",
  sidebar: "Sidebar",
  picker: "Picker",
};

export type PickerActionId = "all" | "workspace" | "spaces" | "tabs" | "sidebar" | "presets" | "panes" | "actions";

export type PickerPath =
  | "all"
  | "workspace"
  | "workspace > spaces"
  | "workspace > tabs"
  | "sidebar"
  | "sidebar > presets"
  | "sidebar > panes"
  | "actions";

export interface ActionCommand {
  name: string;
  hotkeys?: Hotkey[];
  defaultEnabled: boolean;
}

export interface ActionRibbon {
  icon: IconName;
  defaultEnabled: boolean;
}

export interface ActionPickerEntry {
  path: PickerPath;
}

export interface ActionDefinition {
  id: string;
  label: string;
  description: string;
  group: ActionGroup;
  desktopOnly?: boolean;
  command?: ActionCommand;
  ribbon?: ActionRibbon;
  picker?: ActionPickerEntry;
}

export const ACTIONS: ActionDefinition[] = [
  {
    id: "all",
    label: "All",
    description: "Open the all picker.",
    group: "general",
    command: { name: "Open All…", defaultEnabled: true },
    ribbon: { icon: "lucide-layers", defaultEnabled: true },
    picker: { path: "all" },
  },
  {
    id: "actions",
    label: "Actions",
    description: "Open the Omux actions picker.",
    group: "general",
    command: { name: "Actions…", defaultEnabled: true },
    ribbon: { icon: "lucide-zap", defaultEnabled: false },
    picker: { path: "actions" },
  },
  {
    id: "space:new",
    label: "New Space",
    description: "Create a new saved space.",
    group: "workspace",
    command: { name: "Workspaces > New Space", defaultEnabled: true },
    ribbon: { icon: "lucide-plus", defaultEnabled: false },
  },
  {
    id: "space:rename",
    label: "Rename Workspace",
    description: "Rename the active workspace.",
    group: "workspace",
    command: { name: "Workspaces > Space > Rename Workspace…", hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }], defaultEnabled: true },
    ribbon: { icon: "lucide-pencil", defaultEnabled: false },
  },
  {
    id: "space:close",
    label: "Close Workspace",
    description: "Close the active workspace.",
    group: "workspace",
    command: { name: "Workspaces > Space > Close Workspace", defaultEnabled: true },
    ribbon: { icon: "lucide-x", defaultEnabled: false },
  },
  {
    id: "space:next",
    label: "Next Space",
    description: "Switch to the next space in cycle order.",
    group: "workspace",
    command: { name: "Workspaces > Next Space", hotkeys: [{ modifiers: ["Alt"], key: "P" }], defaultEnabled: true },
  },
  {
    id: "space:previous",
    label: "Previous Space",
    description: "Switch to the previous space in cycle order.",
    group: "workspace",
    command: { name: "Workspaces > Previous Space", hotkeys: [{ modifiers: ["Alt"], key: "U" }], defaultEnabled: true },
  },
  {
    id: "space:swap-next",
    label: "Swap Workspace with Next",
    description: "Swap the active workspace with the next workspace in cycle order.",
    group: "workspace",
    command: { name: "Workspaces > Space > Swap Workspace with Next", defaultEnabled: false },
  },
  {
    id: "space:swap-previous",
    label: "Swap Workspace with Previous",
    description: "Swap the active workspace with the previous workspace in cycle order.",
    group: "workspace",
    command: { name: "Workspaces > Space > Swap Workspace with Previous", defaultEnabled: false },
  },
  {
    id: "space:recent",
    label: "Recent Space",
    description: "Switch to the most recent other space.",
    group: "workspace",
    command: { name: "Workspaces > Recent Space", defaultEnabled: true },
  },
  {
    id: "preset:new",
    label: "New Preset",
    description: "Create a new sidebar preset.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > New Preset…", defaultEnabled: true },
    ribbon: { icon: "lucide-plus", defaultEnabled: false },
  },
  {
    id: "preset:rename",
    label: "Rename Preset",
    description: "Rename the active sidebar preset.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Preset > Rename Preset…", defaultEnabled: true },
    ribbon: { icon: "lucide-pencil", defaultEnabled: false },
  },
  {
    id: "preset:close",
    label: "Close Preset",
    description: "Close the active sidebar preset.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Preset > Close Preset", defaultEnabled: true },
    ribbon: { icon: "lucide-x", defaultEnabled: false },
  },
  {
    id: "preset:next",
    label: "Next Preset",
    description: "Switch to the next sidebar preset in cycle order.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Next Preset", hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }], defaultEnabled: true },
  },
  {
    id: "preset:previous",
    label: "Previous Preset",
    description: "Switch to the previous sidebar preset in cycle order.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Previous Preset", hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }], defaultEnabled: true },
  },
  {
    id: "preset:swap-next",
    label: "Swap Preset with Next",
    description: "Swap the active sidebar preset with the next preset in cycle order.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Preset > Swap Preset with Next", defaultEnabled: false },
  },
  {
    id: "preset:swap-previous",
    label: "Swap Preset with Previous",
    description: "Swap the active sidebar preset with the previous preset in cycle order.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Preset > Swap Preset with Previous", defaultEnabled: false },
  },
  {
    id: "preset:recent",
    label: "Recent Preset",
    description: "Switch to the most recent other sidebar preset.",
    group: "sidebar",
    desktopOnly: true,
    command: { name: "Sidebars > Recent Preset", defaultEnabled: true },
  },
  {
    id: "workspace",
    label: "Workspace",
    description: "Open the workspace picker.",
    group: "picker",
    command: { name: "Open Workspace…", hotkeys: [{ modifiers: ["Alt"], key: "Y" }], defaultEnabled: true },
    ribbon: { icon: "lucide-folder-open", defaultEnabled: true },
    picker: { path: "workspace" },
  },
  {
    id: "spaces",
    label: "Spaces",
    description: "Open the saved spaces picker.",
    group: "picker",
    command: { name: "Workspaces > Open Spaces…", defaultEnabled: true },
    ribbon: { icon: "lucide-folder", defaultEnabled: false },
    picker: { path: "workspace > spaces" },
  },
  {
    id: "tabs",
    label: "Tabs",
    description: "Open the individual tabs picker.",
    group: "picker",
    command: { name: "Workspaces > Open Tabs…", defaultEnabled: true },
    ribbon: { icon: "lucide-file", defaultEnabled: false },
    picker: { path: "workspace > tabs" },
  },
  {
    id: "sidebar",
    label: "Sidebar",
    description: "Open the sidebar picker.",
    group: "picker",
    desktopOnly: true,
    command: { name: "Open Sidebar…", hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }], defaultEnabled: true },
    ribbon: { icon: "lucide-panel-right", defaultEnabled: false },
    picker: { path: "sidebar" },
  },
  {
    id: "presets",
    label: "Presets",
    description: "Open the sidebar presets picker.",
    group: "picker",
    desktopOnly: true,
    command: { name: "Sidebars > Open Presets…", defaultEnabled: true },
    ribbon: { icon: "lucide-list", defaultEnabled: false },
    picker: { path: "sidebar > presets" },
  },
  {
    id: "panes",
    label: "Panes",
    description: "Open the sidebar panes picker.",
    group: "picker",
    desktopOnly: true,
    command: { name: "Sidebars > Open Panes…", defaultEnabled: true },
    ribbon: { icon: "lucide-square-dashed", defaultEnabled: false },
    picker: { path: "sidebar > panes" },
  },
  {
    id: "space:move-tab",
    label: "Move Tab",
    description: "Move the current tab to another space.",
    group: "picker",
    command: { name: "Workspaces > Move Tab to Space…", defaultEnabled: true },
  },
];

export const PICKER_ACTION_IDS: PickerActionId[] = [
  "all",
  "workspace",
  "spaces",
  "tabs",
  "sidebar",
  "presets",
  "panes",
  "actions",
];

export const RIBBON_ACTION_IDS: string[] = [
  "all",
  "workspace",
  "spaces",
  "tabs",
  "sidebar",
  "presets",
  "panes",
  "actions",
  "space:new",
  "space:rename",
  "space:close",
  "preset:new",
  "preset:rename",
  "preset:close",
];

export function actionById(id: string): ActionDefinition | undefined {
  return ACTIONS.find((action) => action.id === id);
}

export function commandIdForAction(action: ActionDefinition): string {
  return action.id;
}

export function actionCommandId(actionId: string): string {
  const action = actionById(actionId);
  return action?.command ? `omux:${commandIdForAction(action)}` : "";
}

export interface ActionToggle {
  id: string;
  name: string;
  description: string;
  group: ActionGroup;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  actionIds: string[];
}

const GROUPED_TOGGLES: Array<Omit<ActionToggle, "actionIds"> & { ids: string[] }> = [
  {
    id: "space:navigate",
    name: "Next / Previous Space",
    description: "Enable switching to the next or previous space in cycle order.",
    group: "workspace",
    defaultEnabled: true,
    ids: ["space:next", "space:previous"],
  },
  {
    id: "space:swap",
    name: "Swap Workspace with Next / Previous",
    description: "Enable swapping the active workspace with the next or previous workspace in cycle order.",
    group: "workspace",
    defaultEnabled: false,
    ids: ["space:swap-next", "space:swap-previous"],
  },
  {
    id: "preset:navigate",
    name: "Next / Previous Preset",
    description: "Enable switching to the next or previous sidebar preset in cycle order.",
    group: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    ids: ["preset:next", "preset:previous"],
  },
  {
    id: "preset:swap",
    name: "Swap Preset with Next / Previous",
    description: "Enable swapping the active sidebar preset with the next or previous preset in cycle order.",
    group: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
    ids: ["preset:swap-next", "preset:swap-previous"],
  },
];

export const ACTION_TOGGLES: ActionToggle[] = (() => {
  const out: ActionToggle[] = [];
  const seen = new Set<string>();
  for (const action of ACTIONS) {
    if (!action.command) continue;
    const grouped = GROUPED_TOGGLES.find((group) => group.ids.includes(action.id));
    if (grouped) {
      if (seen.has(grouped.id)) continue;
      seen.add(grouped.id);
      out.push({
        id: grouped.id,
        name: grouped.name,
        description: grouped.description,
        group: grouped.group,
        defaultEnabled: grouped.defaultEnabled,
        ...(grouped.desktopOnly ? { desktopOnly: true } : {}),
        actionIds: [...grouped.ids],
      });
      continue;
    }
    out.push({
      id: action.id,
      name: actionMenuLabel(action),
      description: action.description,
      group: action.group,
      defaultEnabled: action.command.defaultEnabled,
      ...(action.desktopOnly ? { desktopOnly: true } : {}),
      actionIds: [action.id],
    });
  }
  return out;
})();

export function actionToggle(idOrActionId: string): ActionToggle | undefined {
  return ACTION_TOGGLES.find(
    (toggle) => toggle.id === idOrActionId || toggle.actionIds.includes(idOrActionId),
  );
}

export const RIBBON_ACTIONS: ActionDefinition[] = RIBBON_ACTION_IDS
  .map((id) => actionById(id))
  .filter((action): action is ActionDefinition => !!action && !!action.ribbon);

export function actionMenuLabel(action: ActionDefinition): string {
  return (action.command?.name ?? action.label).replace(/^(Workspaces|Sidebars) > /, "");
}
