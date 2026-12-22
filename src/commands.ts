import { Platform, type Hotkey } from "obsidian";
import type OmuxPlugin from "./main";

export type CommandCategory = "workspace" | "sidebar" | "general";

export interface OmuxCommandAction {
  id: string;
  name: string;
  description: string;
  category: CommandCategory;
  defaultEnabled: boolean;
  desktopOnly?: boolean;
  hotkeys?: Hotkey[];
  run(plugin: OmuxPlugin): void | Promise<void>;
}

export const COMMAND_ACTIONS: OmuxCommandAction[] = [
  {
    id: "workspace:open-picker",
    name: "Open Workspace…",
    description: "Open the workspace picker.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "Y" }],
    run: (plugin) => plugin.openWorkspacePicker(),
  },
  {
    id: "tab:open-picker",
    name: "Open Tab…",
    description: "Open the individual tab picker.",
    category: "workspace",
    defaultEnabled: true,
    run: (plugin) => plugin.openTabPicker(),
  },
  {
    id: "workspace:next",
    name: "Next Workspace",
    description: "Switch to the next workspace in cycle order.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "P" }],
    run: (plugin) => plugin.cycleWorkspace(1),
  },
  {
    id: "workspace:previous",
    name: "Previous Workspace",
    description: "Switch to the previous workspace in cycle order.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt"], key: "U" }],
    run: (plugin) => plugin.cycleWorkspace(-1),
  },
  {
    id: "workspace:move-next",
    name: "Move Workspace Next",
    description: "Move the active workspace one step later in cycle order.",
    category: "workspace",
    defaultEnabled: false,
    run: (plugin) => plugin.workspaces.moveActive("next"),
  },
  {
    id: "workspace:move-last",
    name: "Move Workspace Last",
    description: "Move the active workspace to the end of cycle order.",
    category: "workspace",
    defaultEnabled: false,
    run: (plugin) => plugin.workspaces.moveActive("last"),
  },
  {
    id: "workspace:recent",
    name: "Recent Workspace",
    description: "Switch to the most recent other workspace.",
    category: "workspace",
    defaultEnabled: true,
    run: (plugin) => plugin.workspaces.loadMostRecent(),
  },
  {
    id: "workspace:new",
    name: "New Workspace",
    description: "Create a new workspace.",
    category: "workspace",
    defaultEnabled: true,
    run: (plugin) => plugin.newWorkspace(),
  },
  {
    id: "workspace:rename",
    name: "Rename Workspace",
    description: "Rename the active workspace.",
    category: "workspace",
    defaultEnabled: true,
    hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }],
    run: (plugin) => plugin.openRenameWorkspaceModal(),
  },
  {
    id: "workspace:close",
    name: "Close Workspace",
    description: "Close the active workspace.",
    category: "workspace",
    defaultEnabled: true,
    run: (plugin) => plugin.workspaces.closeCurrent(),
  },
  {
    id: "workspace:move-tab",
    name: "Move Tab to Workspace…",
    description: "Move the current tab to another workspace.",
    category: "workspace",
    defaultEnabled: true,
    run: (plugin) => plugin.moveCurrentTabToWorkspace(),
  },
  {
    id: "sidebar:open-preset-picker",
    name: "Open Sidebar…",
    description: "Open the sidebar preset picker.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }],
    run: (plugin) => plugin.openSidebarPresetPicker(),
  },
  {
    id: "sidebar:new",
    name: "New Sidebar Preset…",
    description: "Create a new sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    run: (plugin) => plugin.openNewSidebarPresetModal(),
  },
  {
    id: "sidebar:next",
    name: "Next Sidebar",
    description: "Switch to the next sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }],
    run: (plugin) => plugin.cycleSidebar(1),
  },
  {
    id: "sidebar:previous",
    name: "Previous Sidebar",
    description: "Switch to the previous sidebar preset.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }],
    run: (plugin) => plugin.cycleSidebar(-1),
  },
  {
    id: "sidebar:move-next",
    name: "Move Sidebar Next",
    description: "Move the active sidebar preset one step later in cycle order.",
    category: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
    run: (plugin) => plugin.sidebars.moveActive("next"),
  },
  {
    id: "sidebar:move-last",
    name: "Move Sidebar Last",
    description: "Move the active sidebar preset to the end of cycle order.",
    category: "sidebar",
    defaultEnabled: false,
    desktopOnly: true,
    run: (plugin) => plugin.sidebars.moveActive("last"),
  },
  {
    id: "pane:open-picker",
    name: "Open Pane…",
    description: "Open the sidebar pane picker.",
    category: "sidebar",
    defaultEnabled: true,
    desktopOnly: true,
    run: (plugin) => plugin.openAddPaneFlow(),
  },
  {
    id: "go-anywhere:open-picker",
    name: "Open…",
    description: "Open the all picker.",
    category: "general",
    defaultEnabled: true,
    run: (plugin) => plugin.openGoAnywherePicker(),
  },
  {
    id: "commands",
    name: "Commands…",
    description: "Open the Omux actions picker.",
    category: "general",
    defaultEnabled: true,
    run: (plugin) => plugin.openCommandsPicker(),
  },
];

export function registerCommands(plugin: OmuxPlugin): void {
  plugin.syncCommandActions();
}

export function commandActionEnabled(plugin: OmuxPlugin, action: OmuxCommandAction): boolean {
  if (action.desktopOnly && Platform.isMobile) return false;
  return plugin.getCommandActionEnabled(action.id);
}
