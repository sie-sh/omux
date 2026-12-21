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

const obsidianMock = { Modal, FuzzySuggestModal, Plugin, PluginSettingTab, Setting, Scope, Notice, Menu, setIcon, setTooltip, Platform: { isMobile: false, isDesktopApp: true } };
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
assert.equal(mod.nextWorkspaceName([], "workspace"), "workspace 1");
const swapped = mod.swapRecordKeys({ a: 1, b: 2, c: 3 }, "a", "c");
assert.deepEqual(Object.keys(swapped), ["c", "b", "a"]);
assert.deepEqual(Object.values(swapped), [1, 2, 3]);
assert.deepEqual(Object.keys(mod.swapRecordKeys({ a: 1, b: 2 }, "a", "missing")), ["a", "b"]);

// Sidebar presets: legacy arrays and raw layout trees migrate to the unified tree model.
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
const complex = mod.cleanSidebarPreset({
  left: {
    type: "split",
    direction: "horizontal",
    width: 300,
    children: [{
      type: "tabs",
      currentTab: 1,
      children: [
        { type: "leaf", state: { type: "file-explorer", state: {} } },
        { type: "leaf", state: { type: "search", state: {} } },
      ],
    }],
  },
  right: null,
});
assert.equal(complex.left.children.length, 1);
assert.equal(complex.left.children[0].currentTab, 1);
assert.deepEqual(mod.collectSidebarViewTypes(complex.left), ["file-explorer", "search"]);
const appended = mod.appendSidebarPane(complex.left, "graph");
assert.deepEqual(mod.collectSidebarViewTypes(appended), ["file-explorer", "search", "graph"]);
assert.equal(appended.children[0].currentTab, 2);


// Sidebar tree equality includes structure, currentTab, stacked, and dimensions.
{
  const presetA = mod.cleanSidebarPreset({
    left: {
      type: "split",
      dimension: 250,
      children: [{
        type: "tabs",
        dimension: 120,
        stacked: true,
        currentTab: 1,
        children: [{ type: "leaf", viewType: "search" }, { type: "leaf", viewType: "outline" }],
      }],
    },
    right: null,
  });
  const presetB = mod.deepClone(presetA);
  assert.equal(mod.sameSidebarPreset(presetA, presetB), true);
  presetB.left.children[0].currentTab = 0;
  assert.equal(mod.sameSidebarPreset(presetA, presetB), false);
  presetB.left.children[0].currentTab = 1;
  presetB.left.children[0].children.reverse();
  assert.equal(mod.sameSidebarPreset(presetA, presetB), false);
  presetB.left.children[0].children.reverse();
  presetB.left.dimension = 250.004;
  assert.equal(mod.sameSidebarPreset(presetA, presetB), true);
  presetB.left.dimension = 251;
  assert.equal(mod.sameSidebarPreset(presetA, presetB), false);
  assert.deepEqual(mod.selectedSidebarLeaves(presetA.left).map((leaf) => leaf.viewType), ["outline"]);
}

// Workspace trees migrate raw Obsidian layouts and serialize back without losing metadata.
const rawMain = {
  id: "root",
  type: "split",
  direction: "vertical",
  children: [{
    id: "tabs-1",
    type: "tabs",
    currentTab: 1,
    stacked: true,
    children: [
      { id: "leaf-alpha", type: "leaf", state: { type: "markdown", state: { file: "folder/Alpha.md" }, title: "Alpha" } },
      { id: "leaf-beta", type: "leaf", state: { type: "markdown", state: { file: "Beta.md" } } },
      { id: "leaf-graph", type: "leaf", state: { type: "graph", state: {} } },
    ],
  }],
};
const tree = mod.normalizeWorkspaceTree(rawMain);
assert.equal(tree.type, "split");
assert.equal(tree.children[0].type, "tabs");
assert.equal(tree.children[0].currentTab, 1);
assert.equal(tree.children[0].stacked, true);
assert.deepEqual(mod.collectWorkspaceTabs(tree), [
  { title: "Alpha", type: "markdown", stacked: true },
  { title: "Beta", type: "markdown", stacked: true },
  { title: "graph", type: "graph", stacked: true },
]);
const stableAgain = mod.normalizeWorkspaceTree(JSON.parse(JSON.stringify(tree)));
assert.equal(stableAgain.children[0].children[0].id, "leaf-alpha", "stable leaf ids survive reload");
assert.deepEqual(mod.collectWorkspaceTabs(mod.normalizeWorkspaceTree(mod.serializeWorkspaceTree(tree))), mod.collectWorkspaceTabs(tree));

const empty = mod.emptyWorkspaceTree();
assert.deepEqual(mod.collectWorkspaceTabs(empty), []);
const moved = mod.moveLeafBetweenTrees(tree, empty, "leaf-beta");
assert.ok(moved, "moveLeafBetweenTrees returns result");
assert.deepEqual(mod.collectWorkspaceTabs(moved.source).map((t) => t.title), ["Alpha", "graph"]);
assert.deepEqual(mod.collectWorkspaceTabs(moved.target).map((t) => t.title), ["Beta"]);
assert.equal(moved.target.children[0].children[0].id, moved.movedLeafId, "moved leaf keeps its stable id");
assert.equal(moved.movedLeafId, "leaf-beta");

// Split nodes wrap direct leaf children as tabs instead of dropping them.
const directSplit = mod.normalizeWorkspaceTree({
  type: "split",
  children: [
    { type: "leaf", id: "direct-a", state: { type: "markdown", state: { file: "Direct.md" } } },
    { type: "leaf", id: "direct-b", state: { type: "graph", state: {} } },
  ],
});
assert.deepEqual(directSplit.children.map((child) => child.type), ["tabs", "tabs"]);
assert.deepEqual(mod.collectWorkspaceTabs(directSplit).map((tab) => tab.title), ["Direct", "graph"]);
const normalizedSplit = mod.normalizeWorkspaceTree({
  type: "split",
  children: [{ type: "leaf", id: "nl", viewType: "outline" }],
});
assert.equal(normalizedSplit.children[0].type, "tabs");
assert.deepEqual(mod.collectSidebarViewTypes(normalizedSplit), ["outline"]);
const cleanedSplit = mod.cleanSidebarPreset({
  left: { type: "split", children: [{ type: "leaf", viewType: "search" }] },
  right: null,
});
assert.equal(cleanedSplit.left.children[0].type, "tabs");
assert.equal(cleanedSplit.left.children[0].children[0].viewType, "search");
const dimensionPreset = mod.cleanSidebarPreset({
  left: {
    type: "split",
    dimension: 250,
    children: [{ type: "tabs", dimension: 120, stacked: true, children: [{ type: "leaf", viewType: "search" }] }],
  },
  right: null,
});
assert.equal(dimensionPreset.left.dimension, 250);
assert.equal(dimensionPreset.left.children[0].dimension, 120);
assert.equal(dimensionPreset.left.children[0].stacked, true);

// Active leaf resolution skips empty placeholders and rejects a stale preferred id.
const mixedLeaves = mod.normalizeWorkspaceTree({
  type: "split",
  children: [{
    type: "tabs",
    children: [
      { type: "leaf", id: "empty-leaf", viewType: "empty" },
      { type: "leaf", id: "note-leaf", viewType: "markdown" },
    ],
  }],
});
assert.equal(mod.resolveActiveLeafId(mixedLeaves), "note-leaf");
assert.equal(mod.resolveActiveLeafId(mixedLeaves, "empty-leaf"), "note-leaf");
assert.equal(mod.resolveActiveLeafId(mixedLeaves, "missing-leaf"), "note-leaf");
assert.equal(mod.resolveActiveLeafId(mixedLeaves, "note-leaf"), "note-leaf");
const legacyMain = {
  type: "split",
  children: [{
    type: "tabs",
    children: [{ type: "leaf", state: { type: "markdown", state: { file: "Legacy.md" } } }],
  }],
};
const legacyTree = mod.normalizeWorkspaceTree(legacyMain);
assert.equal(legacyTree.children[0].children[0].viewType, "markdown");
assert.ok(legacyTree.children[0].children[0].id, "migrated leaf gets a stable id");
assert.deepEqual(mod.collectWorkspaceTabs(legacyTree), [{ title: "Legacy", type: "markdown" }]);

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
  "workspace:open-picker",
  "workspace:next",
  "workspace:previous",
  "workspace:recent",
  "workspace:new",
  "workspace:rename",
  "workspace:close",
  "workspace:move-tab",
  "sidebar:open-preset-picker",
  "sidebar:new",
  "sidebar:next",
  "sidebar:previous",
  "pane:open-picker",
  "go-anywhere:open-picker",
  "commands",
]) {
  assert.ok(ids.includes(id), `command ${id} registered`);
}
const namesById = Object.fromEntries(plugin.commands.map((c) => [c.id, c.name]));
assert.equal(namesById["workspace:open-picker"], "Open Workspace…");
assert.equal(namesById["workspace:next"], "Next Workspace");
assert.equal(namesById["workspace:previous"], "Previous Workspace");
assert.equal(namesById["workspace:recent"], "Recent Workspace");
assert.equal(namesById["workspace:new"], "New Workspace");
assert.equal(namesById["workspace:rename"], "Rename Workspace");
assert.equal(namesById["workspace:close"], "Close Workspace");
assert.equal(namesById["workspace:move-tab"], "Move Tab to Workspace…");
assert.equal(namesById["go-anywhere:open-picker"], "Open…");
assert.equal(namesById["sidebar:open-preset-picker"], "Open Sidebar…");
assert.equal(namesById["sidebar:new"], "New Sidebar Preset…");
assert.equal(namesById["commands"], "Commands…");
assert.equal(namesById["sidebar:next"], "Next Sidebar");
assert.equal(namesById["sidebar:previous"], "Previous Sidebar");
assert.equal(namesById["pane:open-picker"], "Open Pane…");
// Picker keybind options resolve defaults and validate fallbacks.
const deleteBind = mod.resolvePickerKeybind("delete", "");
assert.equal(deleteBind.id, "ctrl-backspace");
assert.deepEqual(
  deleteBind.specs.map((spec) => `${spec.modifiers.join("+")}:${spec.key}`),
  ["Ctrl:Backspace"],
);
assert.equal(mod.resolvePickerKeybind("delete", "missing").id, "ctrl-backspace");
assert.equal(mod.resolvePickerKeybind("delete", "alt-x").hint, "alt x");

// CycleQueue serializes rapid Next hits and reports planned targets in order.
{
  const order = [];
  const planned = [];
  let active = "a";
  let busy = false;
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b", "c"],
    getActive: () => active,
    run: async (name) => {
      busy = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      active = name;
      busy = false;
      order.push(name);
    },
    isBusy: () => busy,
  });
  await Promise.all([
    queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
    queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
  ]);
  assert.deepEqual(order, ["b", "c"]);
  assert.deepEqual(planned, ["a>b", "b>c"]);
  assert.equal(active, "c");
}
// CycleQueue stops processing queued steps when a run fails and reports failure.
{
  const order = [];
  const failures = [];
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b", "c"],
    getActive: () => "a",
    run: async (name) => {
      order.push(name);
      return false;
    },
  });
  await Promise.all([
    queue.cycle(1, undefined, (info) => failures.push(info)),
    queue.cycle(1, undefined, (info) => failures.push(info)),
  ]);
  assert.deepEqual(order, ["b"], "failed cycle run stops queued steps");
  assert.deepEqual(failures, [{ target: "b", active: "a" }], "failed cycle reports actual active state");
}
// CycleQueue catches thrown run errors and reports failure.
{
  const failures = [];
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b"],
    getActive: () => "a",
    run: async () => {
      throw new Error("apply failed");
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    await queue.cycle(1, undefined, (info) => failures.push(info));
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(failures, [{ target: "b", active: "a" }], "thrown cycle error reports failure");
}
// deepClone(undefined) stays undefined instead of throwing.
assert.equal(mod.deepClone(undefined), undefined);
console.log(`PASS mock unit: ${ids.length} commands registered, helpers verified`);
