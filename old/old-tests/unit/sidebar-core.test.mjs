import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

// Sidebar presets: legacy flat trees migrate to versioned side trees.
const rawLegacy = { left: ["search", "search", 1], right: ["outline"] };
assert.equal(mod.needsSidebarPresetMigration(rawLegacy), true);
const normalizedLegacy = mod.migrateSidebarPreset(rawLegacy);
assert.equal(mod.needsSidebarPresetMigration(normalizedLegacy), false);
assert.equal(normalizedLegacy.version, 1);
assert.deepEqual(normalizedLegacy.left.tree, {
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
assert.deepEqual(normalizedLegacy.right.tree, {
  type: "split",
  direction: "horizontal",
  children: [{ type: "tabs", children: [{ type: "leaf", viewType: "outline" }] }],
});
assert.equal(normalizedLegacy.left.open, undefined);

const complex = mod.migrateSidebarPreset({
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
assert.equal(complex.left.width, 300);
assert.equal(complex.left.tree.children.length, 1);
assert.equal(complex.left.tree.children[0].currentTab, 1);
assert.deepEqual(mod.collectSidebarViewTypes(complex.left.tree), ["file-explorer", "search"]);
const appended = mod.appendSidebarPane(complex.left.tree, "graph");
assert.deepEqual(mod.collectSidebarViewTypes(appended), ["file-explorer", "search", "graph"]);
assert.equal(appended.children[0].currentTab, 2);

// Explicit comparison policy: dimensions/open are exact, optional, or ignored.
{
  const presetA = mod.migrateSidebarPreset({
    left: {
      tree: {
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
      open: false,
      width: 303,
    },
    right: { tree: null },
  });
  const presetB = mod.deepClone(presetA);
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), true);
  presetB.left.tree.children[0].currentTab = 0;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), false);
  presetB.left.tree.children[0].currentTab = 1;
  presetB.left.tree.children[0].children.reverse();
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), false);
  presetB.left.tree.children[0].children.reverse();
  presetB.left.tree.dimension = 250.004;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), true);
  presetB.left.tree.dimension = 251;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), false);
  presetB.left.tree.dimension = undefined;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), false);
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_OPTIONAL), true);
  presetB.left.tree.dimension = 250;
  presetB.left.open = true;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_OPTIONAL), false);
  presetB.left.open = undefined;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_OPTIONAL), true);
  presetB.left.open = false;
  presetB.left.width = 250;
  assert.equal(mod.compareSidebarPresets(presetA, presetB, mod.SIDEBAR_COMPARE_FULL), false);
  const stripped = mod.applySidebarCapturePolicy(presetA, { dimensions: false, openState: false });
  assert.equal(stripped.left.width, undefined);
  assert.equal(stripped.left.open, undefined);
  assert.equal(stripped.left.tree.dimension, undefined);
  assert.equal(stripped.left.tree.children[0].dimension, undefined);
  assert.deepEqual(mod.selectedSidebarLeaves(presetA.left.tree).map((leaf) => leaf.viewType), ["outline"]);
}

const dimensionPreset = mod.migrateSidebarPreset({
  left: {
    type: "split",
    dimension: 250,
    children: [{ type: "tabs", dimension: 120, stacked: true, children: [{ type: "leaf", viewType: "search" }] }],
  },
  right: null,
});
assert.equal(dimensionPreset.left.tree.dimension, 250);
assert.equal(dimensionPreset.left.tree.children[0].dimension, 120);
assert.equal(dimensionPreset.left.tree.children[0].stacked, true);

// Top-level tabs/leaf presets canonicalize to a horizontal root split; side width stays on the side.
const topTabs = mod.migrateSidebarPreset({
  left: null,
  right: {
    type: "tabs",
    currentTab: 1,
    children: [{ type: "leaf", viewType: "outline" }, { type: "leaf", viewType: "search" }],
  },
});
assert.equal(topTabs.right.tree.type, "split");
assert.equal(topTabs.right.tree.direction, "horizontal");
assert.equal(topTabs.right.tree.children.length, 1);
assert.equal(topTabs.right.tree.children[0].type, "tabs");
assert.equal(topTabs.right.tree.children[0].currentTab, 1);
const topLeaf = mod.migrateSidebarPreset({ left: { type: "leaf", viewType: "outline" }, right: null });
assert.equal(topLeaf.left.tree.type, "split");
assert.deepEqual(mod.collectSidebarViewTypes(topLeaf.left.tree), ["outline"]);
const verticalRoot = mod.migrateSidebarPreset({
  left: {
    type: "split",
    direction: "vertical",
    children: [{ type: "tabs", children: [{ type: "leaf", viewType: "outline" }] }],
  },
  right: null,
});
assert.equal(verticalRoot.left.tree.direction, "horizontal");
const widthPreset = mod.migrateSidebarPreset({
  left: null,
  right: {
    type: "split",
    direction: "horizontal",
    width: 303,
    children: [{ type: "tabs", children: [{ type: "leaf", viewType: "outline" }] }],
  },
});
assert.equal(widthPreset.right.width, 303);
assert.equal("width" in widthPreset.right.tree, false);
const openPreset = mod.migrateSidebarPreset({
  left: { tree: { type: "tabs", children: [{ type: "leaf", viewType: "outline" }] }, open: false },
  right: { tree: null, open: true },
});
assert.equal(openPreset.left.open, false);
assert.equal(openPreset.right.open, true);
const legacyOpenPreset = mod.migrateSidebarPreset({ left: null, right: null, leftOpen: false, rightOpen: true });
assert.equal(legacyOpenPreset.left.open, false);
assert.equal(legacyOpenPreset.right.open, true);
const nestedSingle = mod.migrateSidebarPreset({
  left: {
    type: "split",
    direction: "horizontal",
    children: [{
      type: "split",
      direction: "vertical",
      children: [{ type: "tabs", children: [{ type: "leaf", viewType: "search" }] }],
    }],
  },
  right: null,
});
assert.equal(nestedSingle.left.tree.children[0].type, "tabs", "single-child nested splits canonicalize away");

// Pure apply planner: occurrence matching, open actions, and focus intent.
{
  const plannedPreset = mod.migrateSidebarPreset({
    left: { tree: { type: "tabs", children: [{ type: "leaf", viewType: "outline" }, { type: "leaf", viewType: "search" }] }, open: false },
    right: { tree: null, open: true },
  });
  const plan = mod.planSidebarApply({
    desired: plannedPreset,
    liveOpen: { left: true, right: false },
    liveViewTypes: { left: ["search", "outline"], right: [] },
    activeSide: "left",
    activeIsMain: false,
  });
  assert.deepEqual(plan.matches.left, [1, 0]);
  assert.deepEqual(plan.openActions, [
    { side: "left", action: "collapse" },
    { side: "right", action: "expand" },
  ]);
  assert.equal(plan.focus, "focus-main");
  const mainPlan = mod.planSidebarApply({
    desired: plannedPreset,
    liveOpen: { left: false, right: true },
    liveViewTypes: { left: [], right: [] },
    activeSide: null,
    activeIsMain: true,
  });
  assert.equal(mainPlan.focus, "preserve-main");
}

