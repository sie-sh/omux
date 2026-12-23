import { describe, expect, test } from "bun:test";
import type { OmuxData, SidebarPreset } from "../../src/base/data";
import { emptyWorkspaceItem } from "../../src/core/workspaces";
import { emptySidebarPreset } from "../../src/core/sidebars";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import {
  recentWorkspaceNames,
  removeInactiveWorkspaceDocument,
  renameWorkspaceDocument,
  reorderWorkspaceDocument,
} from "../../src/domain/workspace";
import {
  planAddPane,
  planCreatePreset,
  planDeletePreset,
  planSelectPreset,
  presetNames,
  recentPresetNames,
  removeInactivePresetDocument,
  renamePresetDocument,
  reorderPaneDocument,
  reorderPresetDocument,
} from "../../src/domain/sidebar";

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

describe("workspace document planners", () => {
  test("rename returns a new document and leaves the input untouched", () => {
    const before = doc();
    const after = renameWorkspaceDocument(before, "one", "renamed")!;
    expect(after).not.toBe(before);
    expect(before.workspaces?.items.one).toBeDefined();
    expect(before.workspaces?.active).toBe("one");
    expect(after.workspaces?.items.renamed).toBeDefined();
    expect(after.workspaces?.items.one).toBeUndefined();
    expect(after.workspaces?.active).toBe("renamed");
    expect(after.workspaces?.recent).toEqual(["renamed", "two", "three"]);
  });

  test("reorder swaps records and recency", () => {
    const before = doc();
    const after = reorderWorkspaceDocument(before, "one", "two")!;
    expect(before.workspaces?.recent).toEqual(["one", "two", "three"]);
    expect(after.workspaces?.recent).toEqual(["two", "one", "three"]);
    expect(Object.keys(after.workspaces!.items).slice(0, 2)).toEqual(["two", "one"]);
  });

  test("only inactive workspaces can be removed", () => {
    const before = doc();
    expect(removeInactiveWorkspaceDocument(before, "one")).toBeNull();
    const after = removeInactiveWorkspaceDocument(before, "two")!;
    expect(after.workspaces?.items.two).toBeUndefined();
    expect(after.workspaces?.recent).toEqual(["one", "three"]);
    expect(recentWorkspaceNames(before)).toEqual(["one", "two", "three"]);
  });
});

describe("sidebar document planners", () => {
  test("preset rename and recency are pure", () => {
    const before = doc();
    const after = renamePresetDocument(before, "alpha", "delta")!;
    expect(before.sidebars?.presets.alpha).toBeDefined();
    expect(after.sidebars?.presets.delta).toBeDefined();
    expect(after.sidebars?.active).toBe("delta");
    expect(after.sidebars?.recent).toEqual(["delta", "beta", "gamma"]);
    expect(recentPresetNames(after)).toEqual(["delta", "beta", "gamma"]);
    expect(presetNames(after)).toEqual(["delta", "beta", "gamma"]);
  });

  test("preset reorder and inactive removal", () => {
    const before = doc();
    const reordered = reorderPresetDocument(before, "alpha", "beta")!;
    expect(reordered.sidebars?.recent).toEqual(["beta", "alpha", "gamma"]);
    expect(removeInactivePresetDocument(before, "alpha")).toBeNull();
    const removed = removeInactivePresetDocument(before, "beta")!;
    expect(removed.sidebars?.presets.beta).toBeUndefined();
    expect(removed.sidebars?.recent).toEqual(["alpha", "gamma"]);
  });

  test("live preset plans return next document and live target", () => {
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
  });

  test("pane order planner swaps known panes only", () => {
    const before = doc();
    const after = reorderPaneDocument(before, ["outline", "backlink", "search"], "outline", "search")!;
    expect(before.paneRecency).toEqual(["outline", "backlink", "search"]);
    expect(after.paneRecency).toEqual(["search", "backlink", "outline"]);
    expect(reorderPaneDocument(before, ["outline"], "outline", "missing")).toBeNull();
  });
});
