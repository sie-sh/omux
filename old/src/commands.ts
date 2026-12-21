import { Platform } from "obsidian";
import type OmuxPlugin from "./main";

export function registerCommands(plugin: OmuxPlugin): void {
  plugin.addCommand({
    id: "workspace:open-picker",
    name: "Open Workspace…",
    hotkeys: [{ modifiers: ["Alt"], key: "Y" }],
    callback: () => plugin.openWorkspacePicker(),
  });
  plugin.addCommand({
    id: "workspace:next",
    name: "Next Workspace",
    hotkeys: [{ modifiers: ["Alt"], key: "P" }],
    callback: () => void plugin.cycleWorkspace(1).catch((err) => console.error("omux: failed to cycle workspace", err)),
  });
  plugin.addCommand({
    id: "workspace:previous",
    name: "Previous Workspace",
    hotkeys: [{ modifiers: ["Alt"], key: "U" }],
    callback: () => void plugin.cycleWorkspace(-1).catch((err) => console.error("omux: failed to cycle workspace", err)),
  });
  plugin.addCommand({
    id: "workspace:recent",
    name: "Recent Workspace",
    callback: () => void plugin.workspaces.loadMostRecent(),
  });
  plugin.addCommand({
    id: "workspace:new",
    name: "New Workspace",
    callback: () => plugin.newWorkspace(),
  });
  plugin.addCommand({
    id: "workspace:rename",
    name: "Rename Workspace",
    hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }],
    callback: () => plugin.openRenameWorkspaceModal(),
  });
  plugin.addCommand({
    id: "workspace:close",
    name: "Close Workspace",
    callback: () => void plugin.workspaces.closeCurrent(),
  });
  plugin.addCommand({
    id: "workspace:move-tab",
    name: "Move Tab to Workspace…",
    callback: () => plugin.moveCurrentTabToWorkspace(),
  });
  plugin.addCommand({
    id: "go-anywhere:open-picker",
    name: "Open…",
    callback: () => plugin.openGoAnywherePicker(),
  });
  plugin.addCommand({
    id: "commands",
    name: "Commands…",
    callback: () => plugin.openCommandsPicker(),
  });
  if (!Platform.isMobile) {
    plugin.addCommand({
      id: "sidebar:open-preset-picker",
      name: "Open Sidebar…",
      hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }],
      callback: () => plugin.openSidebarPresetPicker(),
    });
    plugin.addCommand({
      id: "sidebar:new",
      name: "New Sidebar Preset…",
      callback: () => plugin.openNewSidebarPresetModal(),
    });
    plugin.addCommand({
      id: "sidebar:next",
      name: "Next Sidebar",
      hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }],
      callback: () => void plugin.cycleSidebar(1).catch((err) => console.error("omux: failed to cycle sidebar", err)),
    });
    plugin.addCommand({
      id: "sidebar:previous",
      name: "Previous Sidebar",
      hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }],
      callback: () => void plugin.cycleSidebar(-1).catch((err) => console.error("omux: failed to cycle sidebar", err)),
    });
    plugin.addCommand({
      id: "pane:open-picker",
      name: "Open Pane…",
      callback: () => plugin.openAddPaneFlow(),
    });
  }
}
