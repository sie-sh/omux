import { App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import type OmuxPlugin from "./main";
import { createSettingsSchema, type SettingsSchema } from "./ui/settings-schema";

export class OmuxSettingTab extends PluginSettingTab {
  plugin: OmuxPlugin;
  private schema: SettingsSchema;

  constructor(app: App, plugin: OmuxPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.schema = createSettingsSchema(plugin);
  }

  getControlValue(key: string): unknown {
    return this.schema.controls.get(key)?.get();
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    await this.schema.controls.get(key)?.set(value);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return this.schema.definitions;
  }
}
