// Fast unit check with a mocked "obsidian" module: verifies command registration and pure helpers.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";

const opened = [];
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

const obsidianMock = { Modal, FuzzySuggestModal, Plugin, PluginSettingTab, Setting, Scope, Notice, Menu, setIcon, setTooltip };
const requireFromHere = createRequire(import.meta.url);
const code = fs.readFileSync(new URL("../main.js", import.meta.url), "utf8");
const module = { exports: {} };
const localRequire = (request) => (request === "obsidian" ? obsidianMock : requireFromHere(request));
new Function("require", "module", "exports", code)(localRequire, module, module.exports);
const mod = module.exports;
const PluginClass = mod.default ?? mod;

// Pure helpers
assert.equal(mod.uniqueName(["default"], "default"), "default 2");
assert.equal(mod.uniqueName(["default", "default 2"], "default"), "default 3");
assert.equal(mod.nextSessionName([], "session"), "session 1");
assert.deepEqual(mod.cleanSidebarPreset({ left: ["search", "search", 1], right: ["outline"] }).left, {
  type: "split",
  direction: "horizontal",
  children: [{
    type: "tabs",
    children: [
      { type: "leaf", viewType: "search" },
      { type: "leaf", viewType: "search" },
    ],
  }],
});

// Legacy flat presets migrate; structural splits/tabs/currentTab/order/count persist.
const legacy = mod.cleanSidebarPreset({ left: ["search", 1], right: ["outline"] });
assert.deepEqual(legacy.right, {
  type: "split",
  direction: "horizontal",
  children: [{ type: "tabs", children: [{ type: "leaf", viewType: "outline" }] }],
});
const complex = mod.cleanSidebarPreset({
  left: {
    type: "split",
    direction: "horizontal",
    width: 300,
    children: [
      {
        type: "tabs",
        currentTab: 1,
        children: [
          { type: "leaf", state: { type: "file-explorer", state: {} } },
          { type: "leaf", state: { type: "search", state: {} } },
        ],
      },
      {
        type: "tabs",
        children: [
          { type: "leaf", state: { type: "outline", state: {} } },
          { type: "leaf", state: { type: "outline", state: {} } },
        ],
      },
    ],
  },
  right: null,
});
assert.equal(complex.left.children.length, 2);
assert.equal(complex.left.children[0].currentTab, 1);
assert.deepEqual(mod.collectSidebarViewTypes(complex.left), ["file-explorer", "search", "outline", "outline"]);
const built = mod.buildSidebarLayout(complex.left, { search: { query: "x" } }, { width: 333 });
assert.equal(built.type, "split");
assert.equal(built.width, 333);
assert.equal(built.children.length, 2);
assert.equal(built.children[0].currentTab, 1);
assert.equal(built.children[0].children[1].state.state.query, "x");
const appended = mod.appendSidebarPane(complex.left, "graph");
assert.deepEqual(mod.collectSidebarViewTypes(appended), ["file-explorer", "search", "outline", "outline", "graph"]);
assert.equal(appended.children[1].currentTab, 2);

const layout = {
  main: {
    type: "split",
    children: [{
      type: "tabs",
      children: [
        { type: "leaf", state: { type: "markdown", state: { file: "folder/Alpha.md" }, title: "Alpha" } },
        { type: "leaf", state: { type: "markdown", state: { file: "Beta.md" } } },
        { type: "leaf", state: { type: "graph", state: {} } },
      ],
    }],
  },
  left: { id: "left-session" },
  right: { id: "right-session" },
};
const tabs = mod.collectSessionTabs(layout);
assert.deepEqual(tabs, [
  { title: "Alpha", type: "markdown" },
  { title: "Beta", type: "markdown" },
  { title: "graph", type: "graph" },
]);
const merged = mod.mergeSidebars(
  { ...layout, left: { id: "old-left" }, right: { id: "old-right" } },
  { left: { id: "current-left" }, right: { id: "current-right" }, "left-ribbon": { hiddenItems: {} } },
);
assert.equal(merged.left.id, "current-left");
assert.equal(merged.right.id, "current-right");
assert.equal(merged.main.children[0].children.length, 3);
assert.equal(layout.left.id, "left-session", "mergeSidebars must not mutate target");

const stackedTabs = mod.collectSessionTabs({
  main: {
    type: "split",
    children: [{
      type: "tabs",
      stacked: true,
      children: [{ type: "leaf", state: { type: "markdown", state: { file: "Stacked.md" } } }],
    }],
  },
});
assert.equal(stackedTabs[0].stacked, true, "stacked tab annotation metadata");
const moved = mod.moveLeafBetweenLayouts(
  { main: { type: "split", direction: "vertical", children: [{ type: "tabs", children: [{ id: "a", type: "leaf", state: { type: "markdown", state: { file: "Move.md" } } }, { id: "b", type: "leaf", state: { type: "markdown", state: { file: "Keep.md" } } }] }] }, active: "a" },
  { main: { type: "split", direction: "vertical", children: [{ type: "tabs", children: [{ id: "c", type: "leaf", state: { type: "markdown", state: { file: "Target.md" } } }] }] }, active: "c" },
  "a",
);
assert.ok(moved, "moveLeafBetweenLayouts returns result");
assert.deepEqual(mod.collectSessionTabs(moved.source).map((t) => t.title), ["Keep"]);
assert.deepEqual(mod.collectSessionTabs(moved.target).map((t) => t.title), ["Target", "Move"]);

// Plugin command registration
const app = {
  workspace: {
    on: () => ({}),
    onLayoutReady: () => {},
  },
};
const plugin = new PluginClass(app, { id: "omux" });
plugin.onload();
const ids = plugin.commands.map((c) => c.id);
for (const id of [
  "session:open-picker",
  "session:next",
  "session:previous",
  "session:new",
  "session:rename",
  "session:close",
  "session:move-tab",
  "sidebar:open-preset-picker",
  "sidebar:next",
  "sidebar:previous",
  "sidebar:open-pane-picker",
]) {
  assert.ok(ids.includes(id), `command ${id} registered`);
}
console.log(`PASS mock unit: ${ids.length} commands registered, helpers verified`);
