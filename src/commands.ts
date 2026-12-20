import type OmuxPlugin from "./main";

export function registerCommands(plugin: OmuxPlugin): void {
  plugin.addCommand({
    id: "session:open-picker",
    name: "Open session picker",
    hotkeys: [{ modifiers: ["Alt"], key: "Y" }],
    callback: () => plugin.openSessionPicker(),
  });
  plugin.addCommand({
    id: "session:next",
    name: "Next session",
    hotkeys: [{ modifiers: ["Alt"], key: "P" }],
    callback: () => void plugin.sessions.cycle(1),
  });
  plugin.addCommand({
    id: "session:previous",
    name: "Previous session",
    hotkeys: [{ modifiers: ["Alt"], key: "U" }],
    callback: () => void plugin.sessions.cycle(-1),
  });
  plugin.addCommand({
    id: "session:new",
    name: "New session",
    callback: () => plugin.newSession(),
  });
  plugin.addCommand({
    id: "session:rename",
    name: "Rename session",
    hotkeys: [{ modifiers: ["Alt", "Shift"], key: "N" }],
    callback: () => plugin.openRenameSessionModal(),
  });
  plugin.addCommand({
    id: "session:close",
    name: "Close current session",
    callback: () => void plugin.sessions.closeCurrent(),
  });
  plugin.addCommand({
    id: "session:move-tab",
    name: "Move current tab to session",
    callback: () => plugin.moveCurrentTabToSession(),
  });
  plugin.addCommand({
    id: "sidebar:open-preset-picker",
    name: "Open sidebar preset picker",
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "Y" }],
    callback: () => plugin.openSidebarPresetPicker(),
  });
  plugin.addCommand({
    id: "sidebar:next",
    name: "Next sidebar preset",
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "P" }],
    callback: () => void plugin.sidebars.cycle(1),
  });
  plugin.addCommand({
    id: "sidebar:previous",
    name: "Previous sidebar preset",
    hotkeys: [{ modifiers: ["Alt", "Ctrl"], key: "U" }],
    callback: () => void plugin.sidebars.cycle(-1),
  });
  plugin.addCommand({
    id: "sidebar:open-pane-picker",
    name: "Open sidebar pane picker",
    callback: () => plugin.openAddPaneFlow(),
  });
}
