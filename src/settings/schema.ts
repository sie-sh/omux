import { Platform, type Setting, type SettingDefinitionItem, type SettingGroupItem } from "obsidian";
import type OmuxPlugin from "../main";
import {
  ACTION_GROUP_HEADINGS,
  ACTION_GROUP_ORDER,
  ACTION_TOGGLES,
  RIBBON_ACTIONS,
  type ActionGroup,
} from "../core/actions";
import { PICKER_KEYBIND_CONTROLS, pickerKeybindChoice } from "../picker/keybinds";
import { PICKER_SYMBOL_CONTROLS } from "../picker/symbols";
import { renderPickerKeybindSetting } from "../picker/keybind-setting";

export interface SettingsControlAccessor {
  get(): unknown;
  set(value: unknown): Promise<void>;
}

export interface SettingsSchema {
  definitions: SettingDefinitionItem[];
  controls: Map<string, SettingsControlAccessor>;
}

export function createSettingsSchema(plugin: OmuxPlugin): SettingsSchema {
  const controls = new Map<string, SettingsControlAccessor>();

  const toggle = (
    key: string,
    name: string,
    desc: string,
    get: () => boolean,
    set: (value: boolean) => Promise<void> | void,
  ): SettingGroupItem => {
    controls.set(key, {
      get,
      set: async (value) => {
        await set(value === true);
      },
    });
    return { name, desc, control: { type: "toggle" as const, key } };
  };

  const behaviorItems: SettingGroupItem[] = [
    toggle(
      "closeEmptyWorkspaces",
      "Close workspace when all tabs are closed",
      "Close a workspace automatically once its last tab is closed.",
      () => plugin.getCloseEmptyWorkspacesEnabled(),
      (value) => plugin.setCloseEmptyWorkspacesEnabled(value),
    ),
  ];
  if (!Platform.isMobile) behaviorItems.push(
    toggle(
      "uniqueSidebarPanes",
      "Unique Sidebar Panes",
      "Picks the sidebar preset with the desired pane when picked.",
      () => plugin.sidebars.getUniqueSidebarPanes(),
      (value) => plugin.sidebars.setUniqueSidebarPanes(value),
    ),
    toggle(
      "captureSidebarOpenState",
      "Capture Open Sidebars",
      "Store and restore which sidebars are open in each preset.",
      () => plugin.sidebars.getCaptureSidebarOpenState(),
      (value) => plugin.sidebars.setCaptureSidebarOpenState(value),
    ),
    toggle(
      "saveSidebarWidth",
      "Save Sidebar Width",
      "Capture and restore the side dock width in presets. Pane split dimensions are always captured.",
      () => plugin.sidebars.getSaveSidebarWidth(),
      (value) => plugin.sidebars.setSaveSidebarWidth(value),
    ),
  );

  const appearanceItems: SettingGroupItem[] = [
    toggle(
      "showNavigationHud",
      "Navigation HUD",
      "Show the navigation HUD when cycling workspaces or sidebar presets.",
      () => plugin.getNavigationHudEnabled(),
      (value) => plugin.setNavigationHudEnabled(value),
    ),
  ];
  if (!Platform.isMobile) {
    appearanceItems.push(
      toggle(
        "minimalStatusBar",
        "Minimal status bar",
        "Show one compact status item with no icons: space · preset. Names truncate after 12 characters; clicking opens the picker.",
        () => plugin.getMinimalStatusBarEnabled(),
        (value) => plugin.setMinimalStatusBarEnabled(value),
      ),
    );
  }

  const keybindItems: SettingDefinitionItem[] = PICKER_KEYBIND_CONTROLS.map((control) => {
    const key = `pickerKeybind.${control.action}`;
    controls.set(key, {
      get: () => pickerKeybindChoice(control.action, plugin.getPickerKeybind(control.action)),
      set: (value) => plugin.setPickerKeybind(control.action, String(value)),
    });
    return {
      name: control.name,
      desc: control.description,
      render: (setting: Setting) => renderPickerKeybindSetting(setting, control, plugin),
    };
  });

  const symbolItems: SettingDefinitionItem[] = PICKER_SYMBOL_CONTROLS.map((control) => {
    const key = `pickerSymbol.${control.action}`;
    controls.set(key, {
      get: () => plugin.getPickerSymbol(control.action),
      set: (value) => plugin.setPickerSymbol(control.action, String(value)),
    });
    return {
      name: control.name,
      desc: control.description,
      control: {
        type: "text" as const,
        key,
        placeholder: control.defaultSymbol,
      },
    };
  });

  const commandItemsByGroup = (group: ActionGroup): SettingGroupItem[] =>
    ACTION_TOGGLES
      .filter((entry) => entry.group === group && !(entry.desktopOnly && Platform.isMobile))
      .map((entry) => {
        const key = `commandAction.${entry.id}`;
        controls.set(key, {
          get: () => plugin.getCommandActionEnabled(entry.id),
          set: (value) => plugin.setCommandActionEnabled(entry.id, value === true),
        });
        return {
          name: entry.name,
          desc: entry.description,
          control: { type: "toggle" as const, key },
        };
      });

  const commandGroups: SettingDefinitionItem[] = [];
  for (const group of ACTION_GROUP_ORDER) {
    const items = commandItemsByGroup(group);
    if (items.length > 0) {
      commandGroups.push({ type: "group", heading: ACTION_GROUP_HEADINGS[group], items });
    }
  }

  const ribbonItemsByGroup = (group: ActionGroup): SettingGroupItem[] =>
    RIBBON_ACTIONS
      .filter((action) => action.group === group && !(action.desktopOnly && Platform.isMobile))
      .map((action) => {
        const key = `ribbonItem.${action.id}`;
        controls.set(key, {
          get: () => plugin.getRibbonItemEnabled(action.id),
          set: (value) => plugin.setRibbonItemEnabled(action.id, value === true),
        });
        return {
          name: action.label,
          desc: action.description,
          control: { type: "toggle" as const, key },
        };
      });

  const ribbonGroups: SettingDefinitionItem[] = [];
  for (const group of ACTION_GROUP_ORDER) {
    const items = ribbonItemsByGroup(group);
    if (items.length > 0) {
      ribbonGroups.push({ type: "group", heading: ACTION_GROUP_HEADINGS[group], items });
    }
  }

  const advancedItems: SettingGroupItem[] = [
    toggle(
      "debugLogging",
      "Debug Logging",
      "Store verbose Omux events in this session's log file.",
      () => plugin.getDebugLoggingEnabled(),
      (value) => plugin.setDebugLoggingEnabled(value),
    ),
    {
      name: "Error bundle",
      desc: "Copy and download this session's error bundle for bug reports.",
      render: (setting: Setting) => {
        setting.addButton((button) =>
          button.setButtonText("Export error bundle").onClick(async () => {
            await plugin.exportErrorBundle();
          }),
        );
      },
    },
    {
      name: "Reset plugin state",
      desc: "Back up current data, reset Omux to fresh defaults, and rebuild workspaces and sidebar presets from the current Obsidian layout.",
      render: (setting: Setting) => {
        setting.addButton((button) =>
          button
            .setButtonText("Reset plugin state")
            .setDestructive()
            .onClick(() => plugin.resetPluginState()),
        );
      },
    },
  ];

  return {
    controls,
    definitions: [
      {
        type: "group",
        heading: "Behavior",
        items: behaviorItems,
      },
      {
        type: "group",
        heading: "Appearance",
        items: appearanceItems,
      },
      {
        type: "group",
        heading: "Customization",
        items: [
          {
            type: "page",
            name: "Ribbon items",
            desc: "Choose which actions appear in the Obsidian ribbon.",
            items: ribbonGroups,
          },
          {
            type: "page",
            name: "Command actions",
            desc: "Enable or disable Omux command actions.",
            items: commandGroups,
          },
          {
            type: "page",
            name: "Picker keybinds",
            desc: "Sort, rename, delete, and swap bindings for the picker.",
            items: keybindItems,
          },
          {
            type: "page",
            name: "Picker symbols",
            desc: "Customize the symbols that open picker modes.",
            items: symbolItems,
          },
        ],
      },
      {
        type: "group",
        heading: "Advanced",
        items: advancedItems,
      },
    ],
  };
}
