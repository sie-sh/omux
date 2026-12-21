import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

// Active leaf resolution skips empty placeholders and rejects a stale preferred id.
const mixedLeaves = mod.migrateWorkspaceTree({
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
const legacyTree = mod.migrateWorkspaceTree(legacyMain);
assert.equal(legacyTree.children[0].children[0].viewType, "markdown");
assert.ok(legacyTree.children[0].children[0].id, "migrated leaf gets a stable id");
assert.deepEqual(mod.collectWorkspaceTabs(legacyTree), [{ title: "Legacy", type: "markdown" }]);

