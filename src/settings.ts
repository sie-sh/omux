import {
  App,
  Platform,
  PluginSettingTab,
  type SettingDefinitionItem,
  type SettingGroupItem,
} from "obsidian";
import type OmuxPlugin from "./main";
import {
  PICKER_KEYBIND_CONTROLS,
  resolvePickerKeybind,
  type PickerKeybindAction,
} from "./core/picker-keybinds";

const PICKER_KEYBIND_PREFIX = "pickerKeybind.";

function pickerKeybindAction(key: string): PickerKeybindAction | null {
  if (!key.startsWith(PICKER_KEYBIND_PREFIX)) return null;
  return key.slice(PICKER_KEYBIND_PREFIX.length) as PickerKeybindAction;
}

export class OmuxSettingTab extends PluginSettingTab {
  plugin: OmuxPlugin;

  constructor(app: App, plugin: OmuxPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getControlValue(key: string): unknown {
    const action = pickerKeybindAction(key);
    if (action) {
      return resolvePickerKeybind(action, this.plugin.getPickerKeybind(action)).id;
    }
    switch (key) {
      case "uniqueSidebarPanes":
        return this.plugin.sidebars.getUniqueSidebarPanes();
      case "saveSidebarWidth":
        return this.plugin.sidebars.getSaveSidebarWidth();
      case "captureSidebarOpenState":
        return this.plugin.sidebars.getCaptureSidebarOpenState();
      case "showNavigationHud":
        return this.plugin.getNavigationHudEnabled();
      case "debugLogging":
        return this.plugin.getDebugLoggingEnabled();
      default:
        return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const action = pickerKeybindAction(key);
    if (action) {
      await this.plugin.setPickerKeybind(action, String(value));
      return;
    }
    switch (key) {
      case "uniqueSidebarPanes":
        await this.plugin.sidebars.setUniqueSidebarPanes(value === true);
        return;
      case "saveSidebarWidth":
        await this.plugin.sidebars.setSaveSidebarWidth(value === true);
        return;
      case "captureSidebarOpenState":
        await this.plugin.sidebars.setCaptureSidebarOpenState(value === true);
        return;
      case "showNavigationHud":
        await this.plugin.setNavigationHudEnabled(value === true);
        return;
      case "debugLogging":
        await this.plugin.setDebugLoggingEnabled(value === true);
        return;
    }
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const keybindItems: SettingGroupItem[] = PICKER_KEYBIND_CONTROLS.map((control) => ({
      name: control.name,
      desc: control.description,
      control: {
        type: "dropdown" as const,
        key: `${PICKER_KEYBIND_PREFIX}${control.action}`,
        options: Object.fromEntries(control.options.map((option) => [option.id, option.label])),
      },
    }));

    return [
      {
        type: "group",
        heading: "Sidebar",
        visible: !Platform.isMobile,
        items: [
          {
            name: "Unique Sidebar Panes",
            desc: "Picks the sidebar preset with the desired pane when picked.",
            control: { type: "toggle", key: "uniqueSidebarPanes" },
          },
          {
            name: "Save Sidebar Width",
            desc: "Capture and restore the side dock width in presets. Pane split dimensions are always captured.",
            control: { type: "toggle", key: "saveSidebarWidth" },
          },
          {
            name: "Capture Open Sidebars",
            desc: "Store and restore which sidebars are open in each preset.",
            control: { type: "toggle", key: "captureSidebarOpenState" },
          },
        ],
      },
      {
        type: "group",
        heading: "General",
        items: [
          {
            name: "Navigation HUD",
            desc: "Show the navigation HUD when cycling workspaces or sidebar presets.",
            control: { type: "toggle", key: "showNavigationHud" },
          },
        ],
      },
      {
        type: "page",
        name: "Keybinds",
        desc: "Sort, rename, delete, and reorder bindings for the picker.",
        items: keybindItems,
      },
      {
        type: "group",
        heading: "Advanced",
        items: [
          {
            name: "Debug Logging",
            desc: "Store verbose Omux events in this session's log file.",
            control: { type: "toggle", key: "debugLogging" },
          },
          {
            name: "Error bundle",
            desc: "Copy and download this session's error bundle for bug reports.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Export error bundle").onClick(async () => {
                  await this.plugin.exportErrorBundle();
                }),
              );
            },
          },
          {
            name: "Reset plugin state",
            desc: "Back up current data, reset Omux to fresh defaults, and rebuild workspaces and sidebar presets from the current Obsidian layout.",
            render: (setting) => {
              setting.addButton((button) =>
                button
                  .setButtonText("Reset plugin state")
                  .setDestructive()
                  .onClick(() => this.plugin.resetPluginState()),
              );
            },
          },
        ],
      },
    ];
  }
}
