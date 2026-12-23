import { describe, expect, test } from "bun:test";
import type { SidebarPreset } from "../../src/base/data";
import { emptySidebarPreset } from "../../src/core/sidebars";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import { DocumentStore } from "../../src/app/document-store";
import { OperationCoordinator } from "../../src/app/operation-coordinator";
import { SidebarRuntime } from "../../src/runtime/sidebar-runtime";
import { mock } from "bun:test";

mock.module("obsidian", () => ({
  Notice: class { constructor(_message?: string) {} },
  Platform: { isMobile: false },
}));

// Dynamic import is required to install the Obsidian runtime mock before the controller module loads.
const { SidebarController } = await import("../../src/app/sidebar-controller");

function presetWithLabel(label: string): SidebarPreset {
  const preset = emptySidebarPreset();
  preset.surfaces.left.root.children = [{
    type: "tabs",
    children: [{
      type: "leaf",
      id: "leaf-1",
      viewType: label,
      viewState: { type: label, state: {} },
    }],
  }];
  return preset;
}

describe("SidebarController regressions", () => {
  test("failed startup apply preserves the saved preset", async () => {
    const saved = presetWithLabel("saved-view");
    const savedJson = JSON.stringify(saved);
    const store = new DocumentStore({
      version: OMUX_DATA_VERSION,
      settings: defaultOmuxSettings(),
      sidebars: { active: "saved", presets: { saved }, recent: ["saved"] },
    });
    const binds = { left: new Map(), right: new Map() };
    let applies = 0;
    const host = {
      getSidebarBindingsEmpty: () => binds,
      mergePaneVisuals: () => undefined,
      scanPaneVisuals: () => undefined,
      getPaneVisuals: () => ({}),
      captureSidebarPreset: () => ({ preset: presetWithLabel("live-view"), bindings: binds }),
      applySidebarPreset: async () => {
        applies += 1;
        if (applies === 1) throw new Error("mount failed");
        return { bindings: binds, failedViewTypes: [] };
      },
      getMostRecentMainLeaf: () => null,
      cancelFocusGuard: () => undefined,
    } as never;
    const coordinator = new OperationCoordinator(store, { save: async () => undefined });
    const controller = new SidebarController(new SidebarRuntime(host), store, coordinator, () => undefined);
    await controller.initialize({ deferCommit: true });
    expect(applies).toBe(2);
    expect(store.get().sidebars?.active).toBe("saved");
    expect(JSON.stringify(store.get().sidebars?.presets.saved)).toBe(savedJson);
  });

  test("sidebar autosave writes the native layout after document save", async () => {
    const saved = presetWithLabel("saved-view");
    const store = new DocumentStore({
      version: OMUX_DATA_VERSION,
      settings: defaultOmuxSettings(),
      sidebars: { active: "saved", presets: { saved }, recent: ["saved"] },
    });
    const binds = { left: new Map(), right: new Map() };
    let live = saved;
    let nativeSaves = 0;
    let dataSaves = 0;
    const host = {
      getSidebarBindingsEmpty: () => binds,
      mergePaneVisuals: () => undefined,
      scanPaneVisuals: () => undefined,
      getPaneVisuals: () => ({}),
      captureSidebarPreset: () => ({ preset: live, bindings: binds }),
      applySidebarPreset: async () => ({ bindings: binds, failedViewTypes: [] }),
      saveNativeLayout: async () => { nativeSaves += 1; },
      getMostRecentMainLeaf: () => null,
      cancelFocusGuard: () => undefined,
    } as never;
    const coordinator = new OperationCoordinator(store, { save: async () => { dataSaves += 1; } });
    const controller = new SidebarController(new SidebarRuntime(host), store, coordinator, () => undefined);
    await controller.initialize({ deferCommit: true });
    live = presetWithLabel("changed-view");
    await (controller as unknown as { saveCurrentLayout(): Promise<void> }).saveCurrentLayout();
    expect(dataSaves).toBe(1);
    expect(nativeSaves).toBe(1);
    expect(JSON.stringify(store.get().sidebars?.presets.saved)).toContain("changed-view");
  });
});
