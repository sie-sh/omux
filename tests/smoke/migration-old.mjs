import assert from "node:assert/strict";
import fs from "node:fs";
import { migrateOmuxData, OMUX_DATA_VERSION } from "../../src/core/migration.ts";
import { collectLeaves } from "../../src/core/tree.ts";

const oldDataPath = process.env.OMUX_OLD_DATA ||
  "/home/sisi/o/sisi2/.obsidian/plugins/omux/backups/data.json.backup-20261221-014056";
const oldWorkspacePath = process.env.OMUX_OLD_WORKSPACES || "/home/sisi/o/sisi2/.obsidian/workspaces.json";

const raw = JSON.parse(fs.readFileSync(oldDataPath, "utf8"));
const native = JSON.parse(fs.readFileSync(oldWorkspacePath, "utf8"));
const migrated = migrateOmuxData(raw);

assert.equal(migrated.version, OMUX_DATA_VERSION);
assert.equal(migrated.workspaces?.active, raw.workspaces.active);
assert.deepEqual(Object.keys(migrated.workspaces?.items ?? {}).sort(), Object.keys(raw.workspaces.items).sort());
assert.deepEqual(Object.keys(migrated.workspaces?.items ?? {}).sort(), Object.keys(native.workspaces ?? {}).sort());
assert.equal(migrated.sidebars?.active, raw.sidebars.active);
assert.deepEqual(Object.keys(migrated.sidebars?.presets ?? {}).sort(), Object.keys(raw.sidebars.presets).sort());
assert.equal(migrated.settings?.uniqueSidebarPanes, raw.settings.uniqueSidebarPanes);
assert.equal(migrated.settings?.saveSidebarWidth, raw.settings.saveSidebarDimensions);
assert.equal(migrated.settings?.captureSidebarOpenState, raw.settings.captureSidebarOpenState);
assert.equal(migrated.settings?.debugLogging, raw.settings.debugLogging);
assert.deepEqual(migrated.settings?.pickerKeybinds, raw.settings.pickerKeybinds);
assert.equal(migrated.sidebars?.recent?.length, raw.sidebarPresetRecency?.length);

let workspaceLeaves = 0;
for (const [name, item] of Object.entries(migrated.workspaces?.items ?? {})) {
  const root = item.surfaces.main.root;
  assert.equal(root.type, "split", `workspace ${name} root`);
  workspaceLeaves += collectLeaves(root).length;
}
let presetLeaves = 0;
for (const [name, preset] of Object.entries(migrated.sidebars?.presets ?? {})) {
  for (const side of ["left", "right"]) {
    const root = preset.surfaces[side].root;
    assert.equal(root.type, "split", `preset ${name} ${side} root`);
    presetLeaves += collectLeaves(root).length;
  }
}

console.log(JSON.stringify({
  version: migrated.version,
  workspaces: Object.keys(migrated.workspaces?.items ?? {}),
  activeWorkspace: migrated.workspaces?.active,
  workspaceLeaves,
  sidebars: Object.keys(migrated.sidebars?.presets ?? {}),
  activeSidebar: migrated.sidebars?.active,
  presetLeaves,
  settings: migrated.settings,
}, null, 2));
console.log("OLD DATA MIGRATION OK");
