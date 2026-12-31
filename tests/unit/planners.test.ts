import { describe, expect, test } from "bun:test";
import type { OmuxData, SidebarPreset } from "../../src/base/data";
import { emptyWorkspaceItem } from "../../src/core/workspaces";
import { firstLeafId } from "../../src/core/tree";
import { emptySidebarPreset } from "../../src/core/sidebars";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import {
  nativeWorkspaceItems,
  planCloseTabWorkspace,
  planCreateWorkspace,
  planDeleteWorkspace,
  planInitializeWorkspace,
  planLoadWorkspace,
  planMoveCurrentTabWorkspace,
  planMoveTabWorkspace,
  recentWorkspaceNames,
  removeInactiveWorkspaceDocument,
  renameWorkspaceDocument,
  reorderWorkspaceDocument,
} from "../../src/domain/workspace";
import {
  planAddPane,
  planCreatePreset,
  planDeletePreset,
  planInitializeSidebar,
  planSelectPreset,
  presetNames,
  recentPresetNames,
  removeInactivePresetDocument,
  renamePresetDocument,
  reorderPaneDocument,
  reorderPresetDocument,
} from "../../src/domain/sidebar";
import { runCases } from "../support/cases";

function presetWithLabel(label: string): SidebarPreset {
  const preset = emptySidebarPreset();
  preset.surfaces.left.root.children = [{
    type: "tabs",
    children: [{ type: "leaf", id: "leaf-1", viewType: label, viewState: { type: label, state: {} } }],
  }];
  return preset;
}

function doc(): OmuxData {
  return {
    version: OMUX_DATA_VERSION,
    settings: defaultOmuxSettings(),
    workspaces: {
      active: "one",
      recent: ["one", "two", "three"],
      items: {
        one: emptyWorkspaceItem(),
        two: emptyWorkspaceItem(),
        three: emptyWorkspaceItem(),
      },
    },
    sidebars: {
      active: "alpha",
      recent: ["alpha", "beta", "gamma"],
      presets: {
        alpha: emptySidebarPreset(),
        beta: emptySidebarPreset(),
        gamma: emptySidebarPreset(),
      },
    },
    paneRecency: ["outline", "backlink", "search"],
  };
}

describe("document planner contracts", () => {
  test("workspace planners remain pure and produce valid live targets", async () => {
    await runCases([
      ["rename returns a new document and leaves input untouched", () => {
        const before = doc();
        const after = renameWorkspaceDocument(before, "one", "renamed")!;
        expect(after).not.toBe(before);
        expect(before.workspaces?.items.one).toBeDefined();
        expect(before.workspaces?.active).toBe("one");
        expect(after.workspaces?.items.renamed).toBeDefined();
        expect(after.workspaces?.items.one).toBeUndefined();
        expect(after.workspaces?.active).toBe("renamed");
        expect(after.workspaces?.recent).toEqual(["renamed", "two", "three"]);
      }],
      ["reorder swaps records and recency", () => {
        const before = doc();
        const after = reorderWorkspaceDocument(before, "one", "two")!;
        expect(before.workspaces?.recent).toEqual(["one", "two", "three"]);
        expect(after.workspaces?.recent).toEqual(["two", "one", "three"]);
        expect(Object.keys(after.workspaces!.items).slice(0, 2)).toEqual(["two", "one"]);
      }],
      ["live plans return next document and active target", () => {
        const before = doc();
        const livePrev = { name: "one", item: emptyWorkspaceItem() };
        const loaded = planLoadWorkspace(before, "two", livePrev)!;
        expect(before.workspaces?.active).toBe("one");
        expect(loaded.document.workspaces?.active).toBe("two");
        expect(loaded.live?.activeName).toBe("two");

        const created = planCreateWorkspace(before, "four", livePrev)!;
        expect(created.document.workspaces?.items.four).toBeDefined();
        expect(created.live?.activeName).toBe("four");

        const deleted = planDeleteWorkspace(before, "one", livePrev)!;
        expect(deleted.document.workspaces?.items.one).toBeUndefined();
        expect(deleted.live?.activeName).toBe("two");
      }],
      ["only inactive workspaces can be removed", () => {
        const before = doc();
        expect(removeInactiveWorkspaceDocument(before, "one")).toBeNull();
        const after = removeInactiveWorkspaceDocument(before, "two")!;
        expect(after.workspaces?.items.two).toBeUndefined();
        expect(after.workspaces?.recent).toEqual(["one", "three"]);
        expect(recentWorkspaceNames(before)).toEqual(["one", "two", "three"]);
      }],
      ["initialization seeds from native or live fallback", () => {
        const empty: OmuxData = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
        const item = emptyWorkspaceItem();
        const native = nativeWorkspaceItems({ main: { main: item.surfaces.main.root } });
        const seeded = planInitializeWorkspace(empty, native, "main")!;
        expect(seeded.document.workspaces?.items.main).toBeDefined();
        expect(seeded.live?.activeName).toBe("main");
        expect(empty.workspaces).toBeUndefined();

        const fallback = planInitializeWorkspace(empty, {}, undefined, item)!;
        expect(fallback.document.workspaces?.active).toBe("default");
        expect(fallback.document.workspaces?.items.default).toBe(item);
      }],
      ["cross-workspace move cleans source and targets live workspace", () => {
        const before = doc();
        const item = before.workspaces!.items.one!;
        const leafId = firstLeafId(item.surfaces.main.root)!;
        const plan = planMoveTabWorkspace(before, "one", leafId, "two", null, "after", true)!;
        expect(plan.movedLeafId).toBe(leafId);
        expect(plan.sourceEmpty).toBe(true);
        expect(plan.document.workspaces?.items.one).toBeUndefined();
        expect(plan.live?.activeName).toBe("two");
      }],
      ["current-tab move switches active workspace when source empties", () => {
        const before = doc();
        const item = before.workspaces!.items.one!;
        const leafId = firstLeafId(item.surfaces.main.root)!;
        const plan = planMoveCurrentTabWorkspace(before, "two", leafId, true, { name: "one", item })!;
        expect(before.workspaces?.active).toBe("one");
        expect(plan.document.workspaces?.active).toBe("two");
        expect(plan.live?.activeName).toBe("two");
        expect(plan.movedLeafId).toBeDefined();
      }],
      ["current-tab move always opens target when source remains non-empty", () => {
        const before = doc();
        const source = before.workspaces!.items.one!;
        source.surfaces.main.root = {
          type: "split",
          id: "root",
          direction: "vertical",
          children: [{
            type: "tabs",
            id: "tabs",
            children: [
              { type: "leaf", id: "tab-a", viewType: "markdown", viewState: { type: "markdown", state: {} } },
              { type: "leaf", id: "tab-b", viewType: "markdown", viewState: { type: "markdown", state: {} } },
            ],
            currentTab: 0,
          }],
        };
        const target = before.workspaces!.items.two!;
        target.surfaces.main.root = {
          type: "split",
          id: "root",
          direction: "vertical",
          children: [{
            type: "tabs",
            id: "tabs",
            children: [{ type: "leaf", id: "tab-c", viewType: "markdown", viewState: { type: "markdown", state: {} } }],
            currentTab: 0,
          }],
        };
        const plan = planMoveCurrentTabWorkspace(before, "two", "tab-a", true, { name: "one", item: source })!;
        expect(plan.document.workspaces?.active).toBe("two");
        expect(plan.live?.activeName).toBe("two");
        expect(plan.sourceEmpty).toBe(false);
        expect(plan.document.workspaces?.items.two?.surfaces.main.activeLeafId).toBe("tab-a");
        expect(plan.document.workspaces?.items.one?.surfaces.main.root).toBeDefined();
      }],
      ["background current-tab move keeps source active unless close-empty deletes it", () => {
        const before = doc();
        const source = before.workspaces!.items.one!;
        source.surfaces.main.root = {
          type: "split",
          id: "root",
          direction: "vertical",
          children: [{
            type: "tabs",
            id: "tabs",
            children: [
              { type: "leaf", id: "tab-a", viewType: "markdown", viewState: { type: "markdown", state: {} } },
              { type: "leaf", id: "tab-b", viewType: "markdown", viewState: { type: "markdown", state: {} } },
            ],
            currentTab: 0,
          }],
        };
        const background = planMoveCurrentTabWorkspace(before, "two", "tab-a", true, { name: "one", item: source }, true)!;
        expect(background.document.workspaces?.active).toBe("one");
        expect(background.live?.activeName).toBe("one");
        expect(background.closedSource).toBe(false);
        expect(background.document.workspaces?.items.one?.surfaces.main.activeLeafId).toBe("tab-b");
        expect(background.document.workspaces?.items.two?.surfaces.main.activeLeafId).toBe("tab-a");

        const emptySource = doc();
        const oneItem = emptySource.workspaces!.items.one!;
        const singleLeaf = firstLeafId(oneItem.surfaces.main.root)!;
        const fallback = planMoveCurrentTabWorkspace(emptySource, "two", singleLeaf, true, { name: "one", item: oneItem }, true)!;
        expect(fallback.document.workspaces?.items.one).toBeUndefined();
        expect(fallback.document.workspaces?.active).toBe("two");
        expect(fallback.live?.activeName).toBe("two");

        const kept = planMoveCurrentTabWorkspace(emptySource, "two", singleLeaf, false, { name: "one", item: oneItem }, true)!;
        expect(kept.document.workspaces?.items.one).toBeDefined();
        expect(kept.document.workspaces?.active).toBe("one");
        expect(kept.live?.activeName).toBe("one");
      }],
      ["close-tab handles unknown leaf and closing empty active workspace", () => {
        const before = doc();
        expect(planCloseTabWorkspace(before, "one", "missing", true)).toBeNull();
        const leafId = firstLeafId(before.workspaces!.items.one!.surfaces.main.root)!;
        const closed = planCloseTabWorkspace(before, "one", leafId, true);
        expect(closed?.live?.activeName).toBe("two");
      }],
    ]);
  });

  test("sidebar planners remain pure and produce valid live targets", async () => {
    await runCases([
      ["seeds missing presets and targets existing active preset", () => {
        const empty: OmuxData = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
        const captured = presetWithLabel("captured");
        const seeded = planInitializeSidebar(empty, false, captured);
        expect(seeded.document.sidebars?.active).toBe("default");
        expect(seeded.livePreset).toBe("default");
        expect(seeded.apply).toBeNull();

        const existing = doc();
        const target = planInitializeSidebar(existing, false, captured);
        expect(target.apply?.name).toBe("alpha");
        expect(target.livePreset).toBeNull();
        expect(target.document).toBe(existing);
      }],
      ["preset rename and recency are pure", () => {
        const before = doc();
        const after = renamePresetDocument(before, "alpha", "delta")!;
        expect(before.sidebars?.presets.alpha).toBeDefined();
        expect(after.sidebars?.presets.delta).toBeDefined();
        expect(after.sidebars?.active).toBe("delta");
        expect(after.sidebars?.recent).toEqual(["delta", "beta", "gamma"]);
        expect(recentPresetNames(after)).toEqual(["delta", "beta", "gamma"]);
        expect(presetNames(after)).toEqual(["delta", "beta", "gamma"]);
      }],
      ["preset reorder and inactive removal", () => {
        const before = doc();
        const reordered = reorderPresetDocument(before, "alpha", "beta")!;
        expect(reordered.sidebars?.recent).toEqual(["beta", "alpha", "gamma"]);
        expect(removeInactivePresetDocument(before, "alpha")).toBeNull();
        const removed = removeInactivePresetDocument(before, "beta")!;
        expect(removed.sidebars?.presets.beta).toBeUndefined();
        expect(removed.sidebars?.recent).toEqual(["alpha", "gamma"]);
      }],
      ["live preset plans return next document and live target", () => {
        const before = doc();
        const livePrev = presetWithLabel("live-prev");
        const selected = planSelectPreset(before, "beta", livePrev, true)!;
        expect(before.sidebars?.active).toBe("alpha");
        expect(selected.document.sidebars?.active).toBe("beta");
        expect(selected.document.sidebars?.presets.alpha).toEqual(livePrev);
        expect(selected.live?.activeName).toBe("beta");
        expect(selected.live?.preset).toBe(selected.document.sidebars?.presets.beta);

        const created = planCreatePreset(before, "delta", livePrev, true)!;
        expect(created.document.sidebars?.presets.delta).toBeDefined();
        expect(created.live?.activeName).toBe("delta");

        const deleted = planDeletePreset(before, "alpha")!;
        expect(deleted.document.sidebars?.presets.alpha).toBeUndefined();
        expect(deleted.live?.activeName).toBe("beta");
        expect(planDeletePreset(before, "beta")?.live).toBeNull();

        const added = planAddPane(before, "left", "outline", ["right", "left"], ["backlink", "outline"])!;
        expect(added.live?.activeName).toBe("alpha");
        expect(added.live?.revealPane).toBe("outline");
        expect(added.document.sidebarSideRecency?.[0]).toBe("left");
      }],
      ["pane order planner swaps known panes only", () => {
        const before = doc();
        const after = reorderPaneDocument(before, ["outline", "backlink", "search"], "outline", "search")!;
        expect(before.paneRecency).toEqual(["outline", "backlink", "search"]);
        expect(after.paneRecency).toEqual(["search", "backlink", "outline"]);
        expect(reorderPaneDocument(before, ["outline"], "outline", "missing")).toBeNull();
      }],
    ]);
  });
});
