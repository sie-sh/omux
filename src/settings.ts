import {
  App,
  Platform,
  PluginSettingTab,
  Setting,
  type ButtonComponent,
  type DropdownComponent,
  type SettingDefinitionItem,
  type SettingGroupItem,
} from "obsidian";
import type OmuxPlugin from "./main";
import { COMMAND_ACTION_TOGGLES } from "./commands";
import { PICKER_SYMBOL_CONTROLS, type PickerSymbolAction } from "./core/picker-symbols";
import { RIBBON_ITEMS } from "./ui/ribbon";
import {
  PICKER_KEYBIND_CONTROLS,
  customKeybindId,
  keybindLabel,
  makeKeybindSpec,
  parseCustomKeybind,
  pickerKeybindChoice,
  resolvePickerKeybind,
  type PickerKeybindAction,
  type PickerKeybindChoice,
  type PickerKeybindControl,
  type PickerKeybindModifier,
  type PickerKeybindSpec,
} from "./core/picker-keybinds";

function eventKeyName(key: string): string | null {
  if (key === " " || key === "Spacebar") return "Space";
  if (key === "Escape") return null;
  if (key.length === 1) return key.toUpperCase();
  if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta") return null;
  return key;
}

const PICKER_KEYBIND_PREFIX = "pickerKeybind.";
const COMMAND_ACTION_PREFIX = "commandAction.";
const RIBBON_ITEM_PREFIX = "ribbonItem.";
const PICKER_SYMBOL_PREFIX = "pickerSymbol.";

function pickerKeybindAction(key: string): PickerKeybindAction | null {
  if (!key.startsWith(PICKER_KEYBIND_PREFIX)) return null;
  return key.slice(PICKER_KEYBIND_PREFIX.length) as PickerKeybindAction;
}

function pickerSymbolAction(key: string): PickerSymbolAction | null {
  if (!key.startsWith(PICKER_SYMBOL_PREFIX)) return null;
  return key.slice(PICKER_SYMBOL_PREFIX.length) as PickerSymbolAction;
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
      return pickerKeybindChoice(action, this.plugin.getPickerKeybind(action));
    }
    const symbolAction = pickerSymbolAction(key);
    if (symbolAction) {
      return this.plugin.getPickerSymbol(symbolAction);
    }
    if (key.startsWith(COMMAND_ACTION_PREFIX)) {
      return this.plugin.getCommandActionEnabled(key.slice(COMMAND_ACTION_PREFIX.length));
    }
    if (key.startsWith(RIBBON_ITEM_PREFIX)) {
      return this.plugin.getRibbonItemEnabled(key.slice(RIBBON_ITEM_PREFIX.length));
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
    const symbolAction = pickerSymbolAction(key);
    if (symbolAction) {
      await this.plugin.setPickerSymbol(symbolAction, String(value));
      return;
    }
    if (key.startsWith(COMMAND_ACTION_PREFIX)) {
      await this.plugin.setCommandActionEnabled(key.slice(COMMAND_ACTION_PREFIX.length), value === true);
      return;
    }
    if (key.startsWith(RIBBON_ITEM_PREFIX)) {
      await this.plugin.setRibbonItemEnabled(key.slice(RIBBON_ITEM_PREFIX.length), value === true);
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

  private renderPickerKeybind(setting: Setting, control: PickerKeybindControl): void {
    const stored = this.plugin.getPickerKeybind(control.action);
    let choice = pickerKeybindChoice(control.action, stored);
    let customSpec: PickerKeybindSpec =
      parseCustomKeybind(stored) ??
      resolvePickerKeybind(control.action, stored).specs[0] ??
      makeKeybindSpec([], "E");
    let listening = false;
    let keyButton: ButtonComponent | null = null;
    let keyDownListener: ((evt: KeyboardEvent) => void) | null = null;

    const stopListening = () => {
      if (!listening) return;
      listening = false;
      if (keyDownListener) document.removeEventListener("keydown", keyDownListener, true);
      keyDownListener = null;
      keyButton?.buttonEl.classList.remove("is-listening");
      keyButton?.setButtonText(keybindLabel(customSpec));
    };

    const startListening = () => {
      if (!keyButton) return;
      if (listening) {
        stopListening();
        return;
      }
      listening = true;
      keyButton.buttonEl.classList.add("is-listening");
      keyButton.setButtonText("Press keys…");
      keyDownListener = (evt: KeyboardEvent) => {
        if (!listening) return;
        if (evt.key === "Escape") {
          evt.preventDefault();
          evt.stopPropagation();
          stopListening();
          return;
        }
        const key = eventKeyName(evt.key);
        if (!key) return;
        evt.preventDefault();
        evt.stopPropagation();
        const modifiers: PickerKeybindModifier[] = [];
        if (evt.ctrlKey) modifiers.push("Ctrl");
        if (evt.altKey) modifiers.push("Alt");
        if (evt.shiftKey) modifiers.push("Shift");
        if (evt.metaKey) modifiers.push("Meta");
        stopListening();
        customSpec = makeKeybindSpec(modifiers, key);
        keyButton?.setButtonText(keybindLabel(customSpec));
        void this.plugin.setPickerKeybind(control.action, customKeybindId(customSpec));
      };
      document.addEventListener("keydown", keyDownListener, true);
    };

    setting.addButton((button) => {
      keyButton = button;
      button.setButtonText(keybindLabel(customSpec));
      button.buttonEl.classList.add("omux-keybind-picker");
      button.buttonEl.style.display = choice === "custom" ? "" : "none";
      button.buttonEl.addEventListener("blur", stopListening);
      button.onClick(startListening);
    });

    setting.addDropdown((dropdown: DropdownComponent) => {
      dropdown.addOptions({ default: "Default", ctrl: "Ctrl", custom: "Custom >" });
      dropdown.setValue(choice);
      dropdown.onChange(async (value) => {
        choice = value as PickerKeybindChoice;
        if (keyButton) keyButton.buttonEl.style.display = choice === "custom" ? "" : "none";
        stopListening();
        if (choice === "custom") {
          await this.plugin.setPickerKeybind(control.action, customKeybindId(customSpec));
        } else {
          await this.plugin.setPickerKeybind(control.action, choice);
        }
      });
    });
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const keybindItems: SettingGroupItem[] = PICKER_KEYBIND_CONTROLS.map((control) => ({
      name: control.name,
      desc: control.description,
      render: (setting) => this.renderPickerKeybind(setting, control),
    }));
    const commandItems: SettingGroupItem[] = COMMAND_ACTION_TOGGLES
      .filter((toggle) => !(toggle.desktopOnly && Platform.isMobile))
      .map((toggle) => ({
        name: toggle.name,
        desc: toggle.description,
        control: { type: "toggle" as const, key: `${COMMAND_ACTION_PREFIX}${toggle.id}` },
      }));
    const ribbonItems: SettingGroupItem[] = RIBBON_ITEMS
      .filter((item) => !(item.desktopOnly && Platform.isMobile))
      .map((item) => ({
        name: item.name,
        desc: item.description,
        control: { type: "toggle" as const, key: `${RIBBON_ITEM_PREFIX}${item.id}` },
      }));
    const symbolItems: SettingGroupItem[] = PICKER_SYMBOL_CONTROLS.map((control) => ({
      name: control.name,
      desc: control.description,
      control: {
        type: "text" as const,
        key: `${PICKER_SYMBOL_PREFIX}${control.action}`,
        placeholder: control.defaultSymbol,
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
            name: "Capture Open Sidebars",
            desc: "Store and restore which sidebars are open in each preset.",
            control: { type: "toggle", key: "captureSidebarOpenState" },
          },
          {
            name: "Save Sidebar Width",
            desc: "Capture and restore the side dock width in presets. Pane split dimensions are always captured.",
            control: { type: "toggle", key: "saveSidebarWidth" },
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
        type: "group",
        heading: "Customization",
        items: [
          {
            type: "page",
            name: "Picker keybinds",
            desc: "Sort, rename, delete, and reorder bindings for the picker.",
            items: keybindItems,
          },
          {
            type: "page",
            name: "Picker symbols",
            desc: "Customize the symbols that open picker modes.",
            items: symbolItems,
          },
          {
            type: "page",
            name: "Command actions",
            desc: "Enable or disable Omux command actions.",
            items: commandItems,
          },
          {
            type: "page",
            name: "Ribbon items",
            desc: "Choose which picker actions appear in the Obsidian ribbon.",
            items: ribbonItems,
          },
        ],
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
