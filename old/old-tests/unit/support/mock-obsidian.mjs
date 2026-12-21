import { createRequire } from "node:module";
import fs from "node:fs";

export const opened = [];
class Modal {
  constructor(app) {
    this.app = app;
    this.contentEl = { empty() {} };
    this.titleEl = { setText() {} };
  }
  open() { opened.push(this); return this; }
  close() {}
}
class FuzzySuggestModal extends Modal {
  constructor(app) { super(app); this.inputEl = { value: "" }; }
  setPlaceholder() {}
  setInstructions() {}
}
class Plugin {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this.commands = []; this.events = []; }
  addCommand(cmd) { this.commands.push(cmd); return cmd; }
  addSettingTab() {}
  registerEvent(evt) { this.events.push(evt); }
  onload() {}
  loadData() { return Promise.resolve(null); }
  saveData() { return Promise.resolve(); }
}
class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
class Setting { setName() { return this; } setDesc() { return this; } addToggle() { return this; } }
class Scope { register() {} }
class Notice {}
class Menu {
  setUseNativeMenu() {}
  addItem() { return this; }
  showAtMouseEvent() {}
}
function setIcon() {}
function setTooltip() {}

const obsidianMock = {
  Modal,
  FuzzySuggestModal,
  Plugin,
  PluginSettingTab,
  Setting,
  Scope,
  Notice,
  Menu,
  setIcon,
  setTooltip,
  Platform: { isMobile: false, isDesktopApp: true },
};
const requireFromHere = createRequire(import.meta.url);
const code = fs.readFileSync(new URL("../../../main.js", import.meta.url), "utf8");
const module = { exports: {} };
const localRequire = (request) => (request === "obsidian" ? obsidianMock : requireFromHere(request));
new Function("require", "module", "exports", code)(localRequire, module, module.exports);
export const mod = module.exports;
export const PluginClass = mod.default ?? mod;

export function createPlugin() {
  const app = {
    workspace: {
      on: () => ({}),
      onLayoutReady: () => {},
    },
  };
  const plugin = new PluginClass(app, { id: "omux" });
  plugin.onload();
  return plugin;
}
