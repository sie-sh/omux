import type { Hotkey } from "obsidian";

export type CommandCategory = "workspace" | "sidebar" | "general";

export interface CommandActionDefinition {
  id: string;
  name: string;
  description: string;
  category: CommandCategory;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  hotkeys?: Hotkey[];
}

export const COMMAND_ACTIONS: CommandActionDefinition[] = [
  {
    id: "workspace:open-picker",
    name: "Open Workspace…",
    description: "Open the workspace picker.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "Y" }],
  },
  {
    id: "tab:open-picker",
    name: "Open Tab…",
    description: "Open the individual tab picker.",
    category: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:next",
    name: "Next Workspace",
    description: "Switch to the next workspace in cycle order.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "P" }],
  },
  {
    id: "workspace:previous",
    name: "Previous Workspace",
    description: "Switch to the previous workspace in cycle order.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "U" }],
  },
  {
    id: "workspace:move-next",
    name: "Move Workspace Next",
    description: "Move the active workspace one step later in cycle order.",
    category: "workspace",
    defaultEnabled: false,
  },
  {
    id: "workspace:move-last",
    name: "Move Workspace Last",
    description: "Move the active workspace to the end of cycle order.",
    category: "workspace",
    defaultEnabled: false,
  },
  {
    id: "workspace:recent",
    name: "Recent Workspace",
    description: "Switch to the most recent other workspace.",
    category: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:new",
    name: "New Workspace",
    description: "Create a new workspace.",
    category: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:rename",
    name: "Rename Workspace",
    description: "Rename the active workspace.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }],
  },
  {
    id: "workspace:close",
    name: "Close Workspace",
    description: "Close the active workspace.",
    category: "workspace",
    defaultEnabled: true,
  },
  {
    id: "workspace:move-tab",
    name: "Move Tab to Workspace…",
    description: "Move the current tab to another workspace.",
    category: "workspace",
    defaultEnabled: true,
  },
  {
    id: "sidebar:open-preset-picker",
    name: "Open Sidebar…",
    description: "Open the sidebar preset picker.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }],
  },
  {
    id: "sidebar:new",
    name: "New Sidebar Preset…",
    description: "Create a new sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
  },
  {
    id: "sidebar:next",
    name: "Next Sidebar",
    description: "Switch to the next sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }],
  },
  {
    id: "sidebar:previous",
    name: "Previous Sidebar",
    description: "Switch to the previous sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }],
  },
  {
    id: "sidebar:move-next",
    name: "Move Sidebar Next",
    description: "Move the active sidebar preset one step later in cycle order.",
    category: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
  },
  {
    id: "sidebar:move-last",
    name: "Move Sidebar Last",
    description: "Move the active sidebar preset to the end of cycle order.",
    category: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
  },
  {
    id: "pane:open-picker",
    name: "Open Pane…",
    description: "Open the sidebar pane picker.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
  },
  {
    id: "go-anywhere:open-picker",
    name: "Open…",
    description: "Open the all picker.",
    category: "general",
    defaultEnabled: true,
  },
  {
    id: "commands",
    name: "Commands…",
    description: "Open the Omux actions picker.",
    category: "general",
    defaultEnabled: true,
  },
];

export interface CommandActionToggle {
  id: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  actionIds: string[];
}

const GROUPED_TOGGLES: Array<Omit<CommandActionToggle, "actionIds"> & { ids: string[] }> = [
  {
    id: "workspace:move",
    name: "Move Workspace Next / Last",
    description: "Enable moving the active workspace one step later or to the end.",
    defaultEnabled: false,
    ids: ["workspace:move-next", "workspace:move-last"],
  },
  {
    id: "sidebar:move",
    name: "Move Sidebar Next / Last",
    description: "Enable moving the active sidebar preset one step later or to the end.",
    defaultEnabled: false,
    desktopOnly: true,
    ids: ["sidebar:move-next", "sidebar:move-last"],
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
