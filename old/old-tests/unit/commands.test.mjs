import assert from "node:assert/strict";
import { createPlugin } from "./support/mock-obsidian.mjs";

const plugin = createPlugin();
assert.equal(plugin.sidebars.getSaveSidebarDimensions(), false, "sidebar dimensions are off by default");
assert.equal(plugin.sidebars.getCaptureSidebarOpenState(), true, "sidebar open state is captured by default");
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
