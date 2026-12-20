import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type OmuxPlugin from "./main";
import { PICKER_KEYBIND_CONTROLS, resolvePickerKeybind } from "./core/picker-keybinds";

export class OmuxSettingTab extends PluginSettingTab {
  plugin: OmuxPlugin;

  constructor(app: App, plugin: OmuxPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    if (!Platform.isMobile) {
      new Setting(containerEl)
        .setName("Unique Sidebar Panes")
        .setDesc("Picks the sidebar preset with the desired pane when picked.")
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.sidebars.getUniqueSidebarPanes())
            .onChange(async (value) => {
              await this.plugin.sidebars.setUniqueSidebarPanes(value);
            }),
        );
    }

    new Setting(containerEl)
      .setName("Navigation HUD")
      .setDesc("Show the navigation HUD when cycling workspaces or sidebar presets.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.getNavigationHudEnabled())
          .onChange(async (value) => {
            await this.plugin.setNavigationHudEnabled(value);
          }),
      );

    const keybindSubmenu = containerEl.createEl("details", { cls: "omux-settings-submenu" });
    keybindSubmenu.createEl("summary", { text: "Picker keybinds" });
    const keybindContent = keybindSubmenu.createDiv({ cls: "omux-settings-submenu-content" });
    for (const control of PICKER_KEYBIND_CONTROLS) {
      const current = resolvePickerKeybind(
        control.action,
        this.plugin.getPickerKeybind(control.action),
      ).id;
      new Setting(keybindContent)
        .setName(control.name)
        .setDesc(control.description)
        .addDropdown((dropdown) => {
          for (const option of control.options) dropdown.addOption(option.id, option.label);
          dropdown.setValue(current).onChange(async (value) => {
            await this.plugin.setPickerKeybind(control.action, value);
          });
        });
    }
  }
}
