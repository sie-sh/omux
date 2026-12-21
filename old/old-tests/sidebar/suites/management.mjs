import { canonicalizePreset, samePresetModel, domIssues } from "../support/model.mjs";
export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  // Full sidebar CRUD, pane picking, and native edit autosave.
  const system = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const main = ws.getLeavesOfType("markdown").find((l) => l.getRoot() === ws.rootSplit);
    const focusMain = () => { if (main) ws.setActiveLeaf(main, { focus: true }); };
    const out = {};
    focusMain();
    await p.sidebars.select("file");
    const created = await p.sidebars.create("crud-blank");
    const blank = { created, active: p.sidebars.activePresetName, preset: p.sidebars.getPreset("crud-blank"), live: window.__sidebarSnap().liveCapture };
    await p.sidebars.addPane("right", "graph");
    await new Promise((r) => setTimeout(r, 80));
    const afterAdd = window.__sidebarSnap();
    out.add = { live: afterAdd.liveCapture, sides: p.sidebars.getOrderedSides(), focusMain: ws.activeLeaf?.getRoot?.() === ws.rootSplit };
    const renamed = await p.sidebars.renamePreset("crud-blank", "crud-renamed");
    const namesAfterRename = p.sidebars.presetNames;
    const beforeReorder = p.sidebars.presetNames.slice();
    await p.sidebars.reorderPreset("crud-renamed", "file");
    const namesAfterReorder = p.sidebars.presetNames.slice();
    const deletedOther = await p.sidebars.delete("data");
    const deletedActive = await p.sidebars.delete("crud-renamed");
    await new Promise((r) => setTimeout(r, 80));
    const afterDelete = window.__sidebarSnap();
    out.crud = { created, blank, renamed, namesAfterRename, beforeReorder, namesAfterReorder, deletedOther, deletedActive, afterDelete: { active: afterDelete.active, model: afterDelete.liveCapture, preset: afterDelete.preset, leftDom: afterDelete.leftDom, rightDom: afterDelete.rightDom } };

    // Unique Sidebar Panes and note-focus preservation.
    p.state.sidebars.presets["unique-a"] = window.__toPreset({ left: null, right: { type: "split", direction: "horizontal", children: [
      { type: "tabs", children: [{ type: "leaf", viewType: "graph" }] },
      { type: "tabs", children: [{ type: "leaf", viewType: "outline" }] },
    ] } });
    p.state.sidebars.presets["unique-b"] = window.__toPreset({ left: null, right: { type: "split", direction: "horizontal", children: [
      { type: "tabs", children: [{ type: "leaf", viewType: "file-properties" }] },
    ] } });
    focusMain();
    await p.sidebars.select("unique-a");
    focusMain();
    const graphBefore = ws.getLeavesOfType("graph").filter((l) => l.getRoot() === ws.rightSplit).length;
    const pickedExisting = await p.sidebars.pickOrFocusPane("graph");
    const graphAfter = ws.getLeavesOfType("graph").filter((l) => l.getRoot() === ws.rightSplit).length;
    const afterPickExisting = { pickedExisting, graphBefore, graphAfter, preset: p.sidebars.activePresetName, focusMain: ws.activeLeaf?.getRoot?.() === ws.rootSplit };
    const pickedOther = await p.sidebars.pickOrFocusPane("test-b");
    const afterPickOther = { pickedOther, preset: p.sidebars.activePresetName, hasTestB: p.sidebars.presetHasType(p.sidebars.getPreset(p.sidebars.activePresetName), "test-b"), focusMain: ws.activeLeaf?.getRoot?.() === ws.rootSplit };
    await p.sidebars.setUniqueSidebarPanes(false);
    const pickedOff = await p.sidebars.pickOrFocusPane("backlink");
    await p.sidebars.setUniqueSidebarPanes(true);
    out.unique = { afterPickExisting, afterPickOther, pickedOff, focusMain: ws.activeLeaf?.getRoot?.() === ws.rootSplit };

    // Native sidebar edit autosaves into the active preset.
    await p.sidebars.select("complex");
    await new Promise((r) => setTimeout(r, 60));
    const beforeNative = p.sidebars.getPresetViews("complex").right.slice();
    const searchLeaf = ws.getLeavesOfType("search").find((l) => l.getRoot() === ws.rightSplit);
    if (searchLeaf) searchLeaf.detach();
    await new Promise((r) => setTimeout(r, 450));
    const afterNative = p.sidebars.getPresetViews("complex").right.slice();
    out.native = { beforeNative, afterNative, detached: !!searchLeaf };
    return out;
  `);
  const crudOk = system.crud.created
    && system.crud.blank.active === "crud-blank"
    && system.crud.blank.preset?.left?.tree === null
    && system.crud.blank.preset?.right?.tree === null
    && system.crud.blank.live?.left === null
    && system.crud.blank.live?.right === null
    && system.crud.renamed
    && system.crud.namesAfterRename.includes("crud-renamed")
    && JSON.stringify(system.crud.beforeReorder) !== JSON.stringify(system.crud.namesAfterReorder)
    && system.crud.deletedOther
    && system.crud.deletedActive
    && system.crud.afterDelete.active !== "crud-renamed"
    && domIssues(system.crud.afterDelete).length === 0
    && samePresetModel(canonicalizePreset(system.crud.afterDelete.model), canonicalizePreset(system.crud.afterDelete.preset), true);
  if (crudOk) pass("Sidebar preset create (blank), add pane, rename, reorder, and delete persist and stay in sync");
  else fail("Sidebar preset CRUD failed", JSON.stringify({ blank: system.crud.blank, renamed: system.crud.renamed, before: system.crud.beforeReorder, after: system.crud.namesAfterReorder, deletedOther: system.crud.deletedOther, deletedActive: system.crud.deletedActive, active: system.crud.afterDelete.active }));
  const addOk = system.add.sides[0] === "right"
    && system.add.focusMain
    && JSON.stringify(system.add.live?.right ?? []).includes("graph");
  if (addOk) pass("Adding a sidebar pane updates live layout, side recency, and preserves note focus");
  else fail("Adding a sidebar pane failed", JSON.stringify(system.add));

  const uniqueOk = system.unique.afterPickExisting.pickedExisting
    && system.unique.afterPickExisting.graphAfter === system.unique.afterPickExisting.graphBefore
    && system.unique.afterPickExisting.preset === "unique-a"
    && system.unique.afterPickExisting.focusMain
    && system.unique.afterPickOther.pickedOther
    && system.unique.afterPickOther.hasTestB
    && system.unique.afterPickOther.focusMain
    && system.unique.pickedOff === false
    && system.unique.focusMain;
  if (uniqueOk) pass("Unique Sidebar Panes reveals/switches without duplicates and preserves note focus");
  else fail("Unique Sidebar Panes behavior mismatch", JSON.stringify(system.unique));

  const nativeOk = system.native.detached
    && system.native.beforeNative.filter((t) => t === "search").length === system.native.afterNative.filter((t) => t === "search").length + 1;
  if (nativeOk) pass("Native sidebar edits autosave into the active preset");
  else fail("Native sidebar edit autosave failed", JSON.stringify(system.native));

}
