import { mock } from "bun:test";
import { describe, expect, test } from "bun:test";
import type { WorkspaceLeaf } from "obsidian";
import type { OmuxData } from "../../src/base/data";
import type { WorkspaceItem } from "../../src/base/data";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import { collectWorkspaceTabEntries, emptyWorkspaceItem } from "../../src/core/workspaces";
import { DocumentStore } from "../../src/app/document-store";
import { OperationCoordinator } from "../../src/app/operation-coordinator";
import { WorkspaceRuntime } from "../../src/runtime/workspace-runtime";
import type { ObsidianHost } from "../../src/host/obsidian-host";
import { FakeHost } from "../support/fakes";

mock.module("obsidian", () => ({
  Notice: class { constructor(_message?: string) {} },
  Platform: { isMobile: false },
}));

const { WorkspaceController } = await import("../../src/app/workspace-controller");

function itemWithTabs(ids: string[]): WorkspaceItem {
  const item = emptyWorkspaceItem();
  item.surfaces.main.root = {
    type: "split",
    id: "root",
    direction: "vertical",
    children: [{
      type: "tabs",
      id: "tabs",
      children: ids.map((id) => ({
        type: "leaf",
        id,
        viewType: "markdown",
        viewState: { type: "markdown", state: {} },
      })),
      currentTab: 0,
    }],
  };
  item.surfaces.main.activeLeafId = ids[0];
  return item;
}

function fakeLeaf(id: string): WorkspaceLeaf {
  return { id } as unknown as WorkspaceLeaf;
}

function setup(options: { sourceTabs: string[]; targetTabs: string[]; closeEmpty?: boolean }) {
  const source = itemWithTabs(options.sourceTabs);
  const target = itemWithTabs(options.targetTabs);
  const data: OmuxData = {
    version: OMUX_DATA_VERSION,
    settings: { ...defaultOmuxSettings(), closeEmptyWorkspaces: options.closeEmpty ?? true },
    workspaces: {
      active: "source",
      recent: ["source", "target"],
      items: { source, target },
    },
  };
  const store = new DocumentStore(data);
  const host = new FakeHost();
  host.workspace = source;
  const runtime = new WorkspaceRuntime(host as unknown as ObsidianHost);
  const leaves = new Map<string, WorkspaceLeaf>();
  for (const id of options.sourceTabs) {
    const leaf = fakeLeaf(id);
    leaves.set(id, leaf);
    runtime.bindings.set(id, leaf);
  }
  const targetLeaves = new Map<string, WorkspaceLeaf>();
  for (const id of options.targetTabs) targetLeaves.set(id, fakeLeaf(id));
  host.focusedMainLeaf = leaves.get(options.sourceTabs[0] ?? "") ?? null;
  host.recentMainLeaf = leaves.get(options.sourceTabs[0] ?? "") ?? null;
  const controller = new WorkspaceController(
    runtime,
    store,
    new OperationCoordinator(store, { save: async () => undefined }),
    () => undefined,
  );
  return { controller, store, host, runtime, leaves, targetLeaves };
}

function tabIds(item: WorkspaceItem | undefined): string[] {
  if (!item) return [];
  return collectWorkspaceTabEntries(item.surfaces.main.root)
    .map((entry) => entry.id)
    .filter((id): id is string => typeof id === "string");
}

describe("WorkspaceController focused tab moves", () => {
  test("foreground move uses focused tab, appends to target end, and opens/focuses target", async () => {
    const { controller, store, host, leaves } = setup({ sourceTabs: ["a", "b"], targetTabs: ["c"] });
    host.focusedMainLeaf = leaves.get("b") ?? null;
    host.recentMainLeaf = leaves.get("a") ?? null;
    host.capturedPaneStates.set("b", { ephemeral: null, scrolls: [] });

    expect(await controller.moveCurrentTab("target")).toBe(true);
    expect(store.get().workspaces?.active).toBe("target");
    expect(tabIds(store.get().workspaces?.items.target)).toEqual(["c", "b"]);
    expect(store.get().workspaces?.items.target?.surfaces.main.activeLeafId).toBe("b");
    expect(tabIds(store.get().workspaces?.items.source)).toEqual(["a"]);
    expect(host.calls.filter((call) => call.method === "applyWorkspace").at(-1)?.details?.activeLeafId).toBe("b");
  });

  test("background move keeps source active, updates target saved state, and caches moved pane", async () => {
    const { controller, store, host, leaves, runtime } = setup({ sourceTabs: ["a", "b"], targetTabs: ["c"] });
    host.focusedMainLeaf = leaves.get("a") ?? null;
    host.capturedPaneStates.set("a", { ephemeral: null, scrolls: [] });

    expect(await controller.moveCurrentTab("target", true)).toBe(true);
    expect(store.get().workspaces?.active).toBe("source");
    expect(tabIds(store.get().workspaces?.items.source)).toEqual(["b"]);
    expect(tabIds(store.get().workspaces?.items.target)).toEqual(["c", "a"]);
    expect(store.get().workspaces?.items.target?.surfaces.main.activeLeafId).toBe("a");
    expect(host.calls.filter((call) => call.method === "applyWorkspace").at(-1)?.details?.activeLeafId).toBe("b");
    expect(runtime.cache.get("target")?.has("a")).toBe(true);
  });

  test("background empty source follows close-empty foreground fallback or remains active empty", async () => {
    const closing = setup({ sourceTabs: ["a"], targetTabs: ["c"], closeEmpty: true });
    expect(await closing.controller.moveCurrentTab("target", true)).toBe(true);
    expect(closing.store.get().workspaces?.active).toBe("target");
    expect(closing.store.get().workspaces?.items.source).toBeUndefined();
    expect(tabIds(closing.store.get().workspaces?.items.target)).toEqual(["c", "a"]);
    expect(closing.store.get().workspaces?.items.target?.surfaces.main.activeLeafId).toBe("a");

    const kept = setup({ sourceTabs: ["a"], targetTabs: ["c"], closeEmpty: false });
    expect(await kept.controller.moveCurrentTab("target", true)).toBe(true);
    expect(kept.store.get().workspaces?.active).toBe("source");
    expect(kept.store.get().workspaces?.items.source).toBeDefined();
    expect(tabIds(kept.store.get().workspaces?.items.source)).toEqual([]);
    expect(tabIds(kept.store.get().workspaces?.items.target)).toEqual(["c", "a"]);
  });

  test("foreground move keeps emptied source open when close-empty is off", async () => {
    const { controller, store } = setup({ sourceTabs: ["a"], targetTabs: ["c"], closeEmpty: false });
    expect(await controller.moveCurrentTab("target")).toBe(true);
    expect(store.get().workspaces?.active).toBe("target");
    expect(store.get().workspaces?.items.source).toBeDefined();
    expect(tabIds(store.get().workspaces?.items.source)).toEqual([]);
    expect(tabIds(store.get().workspaces?.items.target)).toEqual(["c", "a"]);
  });

  test("falls back to most recent main leaf when focus is outside the main area", async () => {
    const { controller, store, host, leaves } = setup({ sourceTabs: ["a", "b"], targetTabs: ["c"] });
    host.focusedMainLeaf = null;
    host.recentMainLeaf = leaves.get("b") ?? null;
    expect(await controller.moveCurrentTab("target")).toBe(true);
    expect(tabIds(store.get().workspaces?.items.source)).toEqual(["a"]);
    expect(tabIds(store.get().workspaces?.items.target)).toEqual(["c", "b"]);
  });
});
