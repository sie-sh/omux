import { describe, expect, test } from "bun:test";
import type { SidebarPreset } from "../../src/base/data";
import { emptySidebarPreset } from "../../src/core/sidebars";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import { DocumentStore } from "../../src/app/document-store";
import { OperationCoordinator } from "../../src/app/operation-coordinator";
import { SidebarRuntime } from "../../src/runtime/sidebar-runtime";
import type { ObsidianHost } from "../../src/host/obsidian-host";
import { FakeHost } from "../support/fakes";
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
    const host = new FakeHost();
    host.sidebar = presetWithLabel("live-view");
    host.failNext("applySidebarPreset", "mount failed");
    const coordinator = new OperationCoordinator(store, { save: async () => undefined });
    const controller = new SidebarController(
      new SidebarRuntime(host as unknown as ObsidianHost),
      store,
      coordinator,
      () => undefined,
    );
    await controller.initialize({ deferCommit: true });
    expect(host.callCount("applySidebarPreset")).toBe(2);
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
    let dataSaves = 0;
    const host = new FakeHost();
    host.sidebar = saved;
    const coordinator = new OperationCoordinator(store, { save: async () => { dataSaves += 1; } });
    const controller = new SidebarController(
      new SidebarRuntime(host as unknown as ObsidianHost),
      store,
      coordinator,
      () => undefined,
    );
    await controller.initialize({ deferCommit: true });
    host.sidebar = presetWithLabel("changed-view");
    await (controller as unknown as { saveCurrentLayout(): Promise<void> }).saveCurrentLayout();
    expect(dataSaves).toBe(1);
    expect(host.nativeLayoutSaves).toBe(1);
    expect(JSON.stringify(store.get().sidebars?.presets.saved)).toContain("changed-view");
  });
});
