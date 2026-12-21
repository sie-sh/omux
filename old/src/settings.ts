import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type OmuxPlugin from "./main";
import { PICKER_KEYBIND_CONTROLS, resolvePickerKeybind } from "./core/picker-keybinds";

type SettingsRoute = "root" | "pickerKeybinds";

export class OmuxSettingTab extends PluginSettingTab {
  plugin: OmuxPlugin;
  private route: SettingsRoute = "root";

  constructor(app: App, plugin: OmuxPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    this.route = "root";
    this.render();
  }

  private render(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.scrollTop = 0;
    if (this.route === "pickerKeybinds") {
      this.renderPickerKeybinds();
      return;
    }
    this.renderRoot();
  }

  private section(title: string): HTMLElement {
    const section = this.containerEl.createDiv({ cls: "omux-settings-section" });
    section.createDiv({ cls: "omux-settings-section-title", text: title });
    return section.createDiv({ cls: "omux-settings-card" });
  }

  private routeRow(
    card: HTMLElement,
    route: SettingsRoute,
    name: string,
    description: string,
  ): void {
    const row = card.createEl("button", {
      cls: "omux-settings-route",
      attr: { type: "button" },
    });
    row.dataset.omuxRoute = route;
    const body = row.createDiv({ cls: "omux-settings-route-body" });
    body.createDiv({ cls: "omux-settings-route-name", text: name });
    body.createDiv({ cls: "omux-settings-route-desc", text: description });
    row.createSpan({ cls: "omux-settings-route-arrow", text: "›" });
    row.addEventListener("click", () => {
      this.route = route;
      this.render();
    });
  }

  private renderRoot(): void {
    if (!Platform.isMobile) {
      const sidebar = this.section("Sidebar");
      new Setting(sidebar)
        .setName("Unique Sidebar Panes")
        .setDesc("Picks the sidebar preset with the desired pane when picked.")
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.sidebars.getUniqueSidebarPanes())
            .onChange(async (value) => {
              await this.plugin.sidebars.setUniqueSidebarPanes(value);
            }),
        );

      new Setting(sidebar)
        .setName("Save Sidebar Dimensions")
        .setDesc("Capture and restore sidebar widths and split dimensions in presets.")
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.sidebars.getSaveSidebarDimensions())
            .onChange(async (value) => {
              await this.plugin.sidebars.setSaveSidebarDimensions(value);
            }),
        );

      new Setting(sidebar)
        .setName("Capture Open Sidebars")
        .setDesc("Store and restore which sidebars are open in each preset.")
        .addToggle((toggle) =>
          toggle
            .setValue(this.plugin.sidebars.getCaptureSidebarOpenState())
            .onChange(async (value) => {
              await this.plugin.sidebars.setCaptureSidebarOpenState(value);
            }),
        );
    }

    const general = this.section("General");
    new Setting(general)
      .setName("Navigation HUD")
      .setDesc("Show the navigation HUD when cycling workspaces or sidebar presets.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.getNavigationHudEnabled())
          .onChange(async (value) => {
            await this.plugin.setNavigationHudEnabled(value);
          }),
      );

    const keybinds = this.section("Keybinds");
    this.routeRow(
      keybinds,
      "pickerKeybinds",
      "Picker keybinds",
      "Sort, rename, delete, and reorder bindings for the picker.",
    );

    const advanced = this.section("Advanced");
    new Setting(advanced)
      .setName("Debug Logging")
      .setDesc("Write verbose Omux debug events to the developer console.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.getDebugLoggingEnabled())
          .onChange(async (value) => {
            await this.plugin.setDebugLoggingEnabled(value);
          }),
      );
  }

  private renderPickerKeybinds(): void {
    const header = this.containerEl.createDiv({ cls: "omux-settings-route-header" });
    const back = header.createEl("button", {
      cls: "omux-settings-back",
      text: "← Back",
      attr: { type: "button" },
    });
    back.addEventListener("click", () => {
      this.route = "root";
      this.render();
    });
    header.createDiv({ cls: "omux-settings-route-title", text: "Picker keybinds" });

    const card = this.section("Bindings");
    for (const control of PICKER_KEYBIND_CONTROLS) {
      const current = resolvePickerKeybind(
        control.action,
        this.plugin.getPickerKeybind(control.action),
      ).id;
      new Setting(card)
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
