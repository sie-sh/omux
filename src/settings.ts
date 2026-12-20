import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type OmuxPlugin from "./main";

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
  }
}
