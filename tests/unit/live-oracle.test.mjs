import { describe, expect, test } from "bun:test";
import { assertLiveSnapshot } from "../support/live-oracle.mjs";

function consistentSnapshot() {
  const leaf = {
    kind: "leaf",
    viewType: "markdown",
    file: "A.md",
    active: true,
    selected: true,
    pinned: false,
    deferred: false,
    headerToken: 1,
    containerToken: 2,
    headerActive: true,
    headerModActive: true,
    containerModActive: true,
    containerVisible: true,
    containerConnected: true,
    headerConnected: true,
    scroll: [],
    history: null,
  };
  const mainTree = {
    kind: "split",
    direction: "vertical",
    children: [{ kind: "tabs", currentTab: 0, stacked: false, children: [leaf] }],
  };
  const emptySide = { kind: "split", direction: "horizontal", children: [] };
  const settings = { saveSidebarWidth: false, captureSidebarOpenState: true };
  const activeWorkspaceItem = {
    surfaces: {
      main: {
        root: {
          type: "split",
          direction: "vertical",
          children: [{
            type: "tabs",
            currentTab: 0,
            children: [{
              type: "leaf",
              id: "l1",
              viewType: "markdown",
              viewState: { type: "markdown", state: { file: "A.md" } },
            }],
          }],
        },
        activeLeafId: "l1",
      },
    },
  };
  const activePresetData = {
    surfaces: {
      left: { root: { type: "split", direction: "horizontal", children: [] } },
      right: { root: { type: "split", direction: "horizontal", children: [] } },
    },
  };
  return {
    plugin: {
      initialized: true,
      activeWorkspace: "ws",
      workspaceNames: ["ws"],
      activePreset: "p",
      presetNames: ["p"],
      stateVersion: 4,
      stateWorkspaceActive: "ws",
      stateWorkspaceNames: ["ws"],
      stateSidebarActive: "p",
      stateSidebarNames: ["p"],
      settings,
    },
    persisted: {
      ok: true,
      version: 4,
      settings,
      workspaceNames: ["ws"],
      activeWorkspace: "ws",
      activeWorkspaceItem,
      sidebarNames: ["p"],
      activePreset: "p",
      activePresetData,
    },
    native: { ok: true, active: "ws", names: ["ws"], hasActiveItem: true },
    live: { main: mainTree, left: emptySide, right: emptySide },
    dom: {
      main: { present: true, headers: [{ token: 1 }], leaves: [{ token: 2 }] },
      left: { present: true, headers: [], leaves: [] },
      right: { present: true, headers: [], leaves: [] },
    },
    roots: {
      main: { present: true },
      left: { present: true, collapsed: false, size: 0, rectWidth: 0 },
      right: { present: true, collapsed: false, size: 0, rectWidth: 0 },
    },
    active: { viewType: "markdown", file: "A.md", inMain: true, inSidebar: false },
    focus: { tag: "DIV", isBody: false, inMain: true, inActiveLeaf: true, inSidebar: false, inLiveLeaf: true },
    errors: [],
  };
}

function mutated(mutator) {
  const snapshot = consistentSnapshot();
  mutator(snapshot);
  return snapshot;
}

describe("live consistency oracle assertions", () => {
  test("accepts a consistent snapshot", () => {
    expect(assertLiveSnapshot(consistentSnapshot())).toBeTruthy();
  });

  test("rejects deliberate model, DOM, persistence, and focus mismatches", () => {
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.plugin.activeWorkspace = "other";
    }))).toThrow(/plugin\.activeWorkspace/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.persisted.activeWorkspace = "stale";
    }))).toThrow(/persisted\.activeWorkspace/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.native.active = "other";
    }))).toThrow(/native\.active/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.live.main.children[0].children[0].viewType = "outline";
    }))).toThrow(/workspace\.live\.children\[0\]\.children\[0\]: expected viewType markdown/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.live.main.children[0].children[0].headerActive = false;
    }))).toThrow(/headerActive: expected true/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.dom.main.leaves[0].token = 99;
    }))).toThrow(/main\.dom\.leaves/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.focus.inMain = false;
      s.focus.inActiveLeaf = false;
    }))).toThrow(/focus\.main/);
    expect(() => assertLiveSnapshot(mutated((s) => {
      s.errors = [{ scope: "test", event: "injected", message: null }];
    }))).toThrow(/errors: expected at most 0/);
  });
});
