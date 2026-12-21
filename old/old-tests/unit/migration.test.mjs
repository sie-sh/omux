import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

const migrated = mod.migrateOmuxData({
  settings: { autoSelectSidebarWithPane: false },
  workspaces: {
    version: 2,
    active: "legacy",
    items: {
      legacy: {
        tree: {
          type: "tabs",
          children: [{ type: "leaf", state: { type: "markdown" } }],
        },
      },
    },
  },
  sidebars: {
    active: "old",
    presets: {
      old: { left: ["search"], right: null, leftOpen: false },
    },
  },
  sidebarPresetRecency: ["old", 5, "old"],
  paneRecency: ["outline", 4],
});

assert.equal(migrated.version, mod.OMUX_DATA_VERSION);
assert.equal(migrated.settings.uniqueSidebarPanes, false);
assert.equal("autoSelectSidebarWithPane" in migrated.settings, false);
assert.equal(migrated.workspaces.active, "legacy");
assert.equal(migrated.workspaces.items.legacy.main.type, "split");
assert.equal(migrated.workspaces.items.legacy.main.children[0].children[0].viewType, "markdown");
assert.equal(migrated.sidebars.active, "old");
assert.equal(migrated.sidebars.presets.old.version, 1);
assert.equal(migrated.sidebars.presets.old.left.open, false);
assert.equal(migrated.sidebars.presets.old.left.tree.type, "split");
assert.deepEqual(migrated.sidebarPresetRecency, ["old"]);
assert.deepEqual(migrated.paneRecency, ["outline"]);

const current = mod.migrateOmuxData({
  version: mod.OMUX_DATA_VERSION,
  settings: { uniqueSidebarPanes: true },
});
assert.equal(current.version, mod.OMUX_DATA_VERSION);
assert.equal(current.settings.uniqueSidebarPanes, true);
