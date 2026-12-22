import type { Hotkey } from "obsidian";

export type CommandGroup = "general" | "picker" | "workspace" | "sidebar";

export interface CommandActionDefinition {
  id: string;
  name: string;
  description: string;
  group: CommandGroup;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  hotkeys?: Hotkey[];
}

export const COMMAND_ACTIONS: CommandActionDefinition[] = [
  {
    id: "go-anywhere:open-picker",
    name: "Open…",
    description: "Open the all picker.",
    group: "general",
    defaultEnabled: true,
  },
  {
    id: "commands",
    name: "Commands…",
    description: "Open the Omux actions picker.",
    group: "general",
    defaultEnabled: true,
  },
  {
    id: "workspace:open-picker",
    name: "Open Workspace…",
    description: "Open the workspace picker.",
    group: "picker",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "Y" }],
  },
  {
    id: "workspace:next",
    name: "Next Workspace",
    description: "Switch to the next workspace in cycle order.",
    group: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "P" }],
  },
  {
    id: "workspace:previous",
    name: "Previous Workspace",
    description: "Switch to the previous workspace in cycle order.",
    group: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "U" }],
  },
  {
    id: "workspace:recent",
    name: "Recent Workspace",
    description: "Switch to the most recent other workspace.",
    group: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:swap-next",
    name: "Swap Workspace Next",
    description: "Swap the active workspace with the next workspace in cycle order.",
    group: "workspace",
    defaultEnabled: false,
  },
  {
    id: "workspace:swap-previous",
    name: "Swap Workspace Previous",
    description: "Swap the active workspace with the previous workspace in cycle order.",
    group: "workspace",
    defaultEnabled: false,
  },
  {
    id: "workspace:new",
    name: "New Workspace",
    description: "Create a new workspace.",
    group: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:rename",
    name: "Rename Workspace",
    description: "Rename the active workspace.",
    group: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }],
  },
  {
    id: "workspace:close",
    name: "Close Workspace",
    description: "Close the active workspace.",
    group: "workspace",
    defaultEnabled: true,
  },
  {
    id: "tab:open-picker",
    name: "Open Tab…",
    description: "Open the individual tab picker.",
    group: "picker",
    defaultEnabled: true,
  },
  {
    id: "workspace:move-tab",
    name: "Move Tab to Workspace…",
    description: "Move the current tab to another workspace.",
    group: "picker",
    defaultEnabled: true,
  },
  {
    id: "sidebar:open-preset-picker",
    name: "Open Sidebar…",
    description: "Open the sidebar preset picker.",
    group: "picker",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }],
  },
  {
    id: "sidebar:next",
    name: "Next Sidebar",
    description: "Switch to the next sidebar preset.",
    group: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }],
  },
  {
    id: "sidebar:previous",
    name: "Previous Sidebar",
    description: "Switch to the previous sidebar preset.",
    group: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }],
  },
  {
    id: "sidebar:swap-next",
    name: "Swap Sidebar Next",
    description: "Swap the active sidebar preset with the next preset in cycle order.",
    group: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
  },
  {
    id: "sidebar:swap-previous",
    name: "Swap Sidebar Previous",
    description: "Swap the active sidebar preset with the previous preset in cycle order.",
    group: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
  },
  {
    id: "sidebar:new",
    name: "New Sidebar Preset…",
    description: "Create a new sidebar preset.",
    group: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
  },
  {
    id: "pane:open-picker",
    name: "Open Pane…",
    description: "Open the sidebar pane picker.",
    group: "picker",
    defaultEnabled: true,
    desktopOnly: true,
  },
];

export interface CommandActionToggle {
  id: string;
  name: string;
  description: string;
  group: CommandGroup;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  actionIds: string[];
}

const GROUPED_TOGGLES: Array<Omit<CommandActionToggle, "actionIds"> & { ids: string[] }> = [
  {
    id: "workspace:navigate",
    name: "Next / Previous Workspace",
    description: "Enable switching to the next or previous workspace in cycle order.",
    group: "workspace",
    defaultEnabled: true,
    ids: ["workspace:next", "workspace:previous"],
  },
  {
    id: "sidebar:navigate",
    name: "Next / Previous Sidebar",
    description: "Enable switching to the next or previous sidebar preset in cycle order.",
    group: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    ids: ["sidebar:next", "sidebar:previous"],
  },
  {
    id: "workspace:swap",
    name: "Swap Workspace Next / Previous",
    description: "Enable swapping the active workspace with the next or previous workspace in cycle order.",
    group: "workspace",
    defaultEnabled: false,
    ids: ["workspace:swap-next", "workspace:swap-previous"],
  },
  {
    id: "sidebar:swap",
    name: "Swap Sidebar Next / Previous",
    description: "Enable swapping the active sidebar preset with the next or previous preset in cycle order.",
    group: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
    ids: ["sidebar:swap-next", "sidebar:swap-previous"],
  },
];

export const COMMAND_ACTION_TOGGLES: CommandActionToggle[] = (() => {
  const out: CommandActionToggle[] = [];
  const seen = new Set<string>();
  for (const action of COMMAND_ACTIONS) {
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
      name: action.name,
      description: action.description,
      group: action.group,
      defaultEnabled: action.defaultEnabled,
      ...(action.desktopOnly ? { desktopOnly: true } : {}),
      actionIds: [action.id],
    });
  }
  return out;
})();

export function commandActionToggle(idOrActionId: string): CommandActionToggle | undefined {
  return COMMAND_ACTION_TOGGLES.find(
    (toggle) => toggle.id === idOrActionId || toggle.actionIds.includes(idOrActionId),
  );
}
