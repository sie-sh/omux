import { describe, expect, test } from "bun:test";
import { canonicalizeRoot, collectLeaves, serializeWorkspaceTree } from "../../src/core/tree";
import {
  appendSidebarPane,
  applySidebarCapturePolicy,
  emptySidebarPreset,
  mergePaneVisuals,
  paneIcon,
  presetHasSidebarPane,
} from "../../src/core/sidebars";
import {
  collectWorkspaceTabs,
  emptyWorkspaceItem,
  moveLeafBetweenTrees,
  removeTabFromTree,
  resolveActiveLeafId,
} from "../../src/core/workspaces";
import { captureLeafHistory, restoreLeafHistory } from "../../src/host/pane-state";
import { swapRecordKeys } from "../../src/core/utils";
import { migrateOmuxData } from "../../src/core/migration";
import type { OmuxData } from "../../src/base/data";
import { runCases } from "../support/cases";

function protoSafe(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

describe("model contracts", () => {
  test("canonicalization and sidebar model preserve structural and capture invariants", async () => {
    await runCases([
      ["normalizes legacy arrays and wraps leaves", () => {
        const root = canonicalizeRoot(["search", "outline"], { sidebar: true });
        expect(root.type).toBe("split");
        expect(root.direction).toBe("horizontal");
        expect(root.children[0]?.type).toBe("tabs");
        const leaves = collectLeaves(root);
        expect(leaves.map((leaf) => leaf.viewType)).toEqual(["search", "outline"]);
        expect(leaves.every((leaf) => leaf.id.length > 0)).toBe(true);
        expect(leaves.every((leaf) => leaf.viewState === undefined)).toBe(true);
      }],
      ["preserves serialized leaf icons outside view state", () => {
        const root = canonicalizeRoot({
          type: "split",
          direction: "vertical",
          children: [{
            type: "tabs",
            children: [{
              type: "leaf",
              id: "base-leaf",
              state: {
                type: "bases",
                state: { file: "demo.base" },
                icon: "lucide-layout-list",
                title: "demo",
              },
            }],
          }],
        }, { rootDirection: "vertical" });
        const leaf = collectLeaves(root)[0];
        expect(leaf?.icon).toBe("lucide-layout-list");
        expect(leaf?.viewState).toEqual({ type: "bases", state: { file: "demo.base" } });
        const roundTrip = canonicalizeRoot(root, { rootDirection: "vertical" });
        expect(collectLeaves(roundTrip)[0]?.icon).toBe("lucide-layout-list");
      }],
      ["clamps currentTab and strips invalid values", () => {
        const root = canonicalizeRoot({
          type: "split",
          direction: "vertical",
          children: [{
            type: "tabs",
            currentTab: 99,
            children: [{
              type: "leaf",
              id: "a",
              viewType: "markdown",
              viewState: { type: "markdown", state: { file: "a.md" } },
            }],
          }],
        });
        expect(root.children[0]?.type).toBe("tabs");
        if (root.children[0]?.type !== "tabs") throw new Error("expected tabs");
        expect(root.children[0].currentTab ?? 0).toBe(0);
        expect(collectLeaves(root)[0]?.viewState).toEqual({ type: "markdown", state: { file: "a.md" } });
      }],
      ["drops persisted tab-group dimensions but keeps split dimensions", () => {
        const root = canonicalizeRoot({
          type: "split",
          direction: "vertical",
          dimension: 0.25,
          children: [{
            type: "tabs",
            dimension: 0.75,
            children: [{ type: "leaf", id: "a", viewType: "markdown", viewState: { type: "markdown", state: {} } }],
          }],
        }, { rootDirection: "vertical" });
        expect(root.dimension).toBe(0.25);
        expect("dimension" in root.children[0]!).toBe(false);
        const serialized = serializeWorkspaceTree(root) as { dimension?: number; children?: Array<Record<string, unknown>> };
        expect(serialized.dimension).toBe(0.25);
        expect(serialized.children?.[0]?.dimension).toBeUndefined();
      }],
      ["append pane creates ids and capture policy strips optional fields", () => {
        const preset = emptySidebarPreset();
        const side = appendSidebarPane(preset.surfaces.right, "outline");
        expect(collectLeaves(side.root)).toHaveLength(1);
        expect(collectLeaves(side.root)[0]?.id.length).toBeGreaterThan(0);
        const withOptionals = {
          surfaces: {
            left: { ...side, open: true, width: 300 },
            right: preset.surfaces.right,
          },
        };
        expect(presetHasSidebarPane(withOptionals, "outline")).toBe(true);
        const stripped = applySidebarCapturePolicy(withOptionals, {
          saveSidebarWidth: false,
          captureSidebarOpenState: false,
        });
        expect(stripped.surfaces.left.open).toBeUndefined();
        expect(stripped.surfaces.left.width).toBeUndefined();
        const kept = applySidebarCapturePolicy(withOptionals, {
          saveSidebarWidth: true,
          captureSidebarOpenState: true,
        });
        expect(kept.surfaces.left.open).toBe(true);
        expect(kept.surfaces.left.width).toBe(300);
      }],
      ["adds new panes to the top tabs split", () => {
        const root = canonicalizeRoot({
          type: "split",
          direction: "horizontal",
          children: [
            { type: "tabs", children: [{ type: "leaf", viewType: "file-explorer" }], currentTab: 0 },
            { type: "tabs", children: [{ type: "leaf", viewType: "outline" }], currentTab: 0 },
          ],
        }, { sidebar: true });
        const next = appendSidebarPane({ root }, "search");
        expect(next.root.children).toHaveLength(2);
        const top = next.root.children[0];
        const bottom = next.root.children[1];
        expect(top?.type).toBe("tabs");
        expect(bottom?.type).toBe("tabs");
        if (top?.type !== "tabs" || bottom?.type !== "tabs") throw new Error("expected tabs");
        expect(top.children.map((leaf) => leaf.viewType)).toEqual(["file-explorer", "search"]);
        expect(top.currentTab).toBe(1);
        expect(bottom.children.map((leaf) => leaf.viewType)).toEqual(["outline"]);
      }],
      ["maps recent, calendar, and sync panes to fallback icons", () => {
        expect(paneIcon("recent-files")).toBe("lucide-clock");
        expect(paneIcon("calendar")).toBe("lucide-calendar-check");
        expect(paneIcon("sync")).toBe("lucide-refresh-ccw");
      }],
      ["accumulates observed pane visuals and skips unchanged scans", () => {
        const observed = { "recent-files": { type: "recent-files", label: "Recent files", icon: "clock" } };
        const first = mergePaneVisuals(undefined, observed);
        expect(first.changed).toBe(true);
        expect(first.visuals["recent-files"]).toEqual({ label: "Recent files", icon: "clock" });
        expect(mergePaneVisuals(first.visuals, observed).changed).toBe(false);
        const updated = mergePaneVisuals(first.visuals, {
          "recent-files": { type: "recent-files", label: "Recent Files", icon: "lucide-clock" },
        });
        expect(updated.changed).toBe(true);
        expect(updated.visuals["recent-files"]).toEqual({ label: "Recent Files", icon: "lucide-clock" });
      }],
    ]);
  });

  test("history, tree operations, and record safety preserve identity and prototype invariants", async () => {
    await runCases([
      ["captures and restores native history", () => {
        const history = {
          backHistory: [{ title: "A", state: { type: "markdown", state: { file: "a.md" } }, eState: { cursor: { line: 1 } } }],
          forwardHistory: [{ title: "B", state: { type: "markdown", state: { file: "b.md" } }, eState: null }],
        };
        const captured = captureLeafHistory({ history } as never);
        expect(captured).toEqual(history);
        let restored: unknown;
        restoreLeafHistory({ history: { deserialize: (state: unknown) => { restored = state; } } } as never, captured);
        expect(restored).toEqual(history);
      }],
      ["moves a tab between trees and resolves active leaves", () => {
        const item = emptyWorkspaceItem();
        const root = item.surfaces.main.root;
        const first = collectLeaves(root)[0]!;
        const target = emptyWorkspaceItem().surfaces.main.root;
        const moved = moveLeafBetweenTrees(root, target, first.id);
        expect(moved).not.toBeNull();
        expect(collectLeaves(moved!.target)).toHaveLength(1);
        expect(collectWorkspaceTabs(moved!.source)).toHaveLength(0);
        expect(resolveActiveLeafId(moved!.target)).toBe(moved!.movedLeafId);
      }],
      ["removing the last tab leaves an empty workspace tree", () => {
        const item = emptyWorkspaceItem();
        const leaf = collectLeaves(item.surfaces.main.root)[0]!;
        const result = removeTabFromTree(item.surfaces.main.root, leaf.id);
        expect(result.removed?.id).toBe(leaf.id);
        expect(collectWorkspaceTabs(result.tree)).toHaveLength(0);
      }],
      ["swaps key positions while preserving each value", () => {
        const record = { a: { id: "A" }, b: { id: "B" }, c: { id: "C" } };
        const reordered = swapRecordKeys(record, "a", "b");
        expect(Object.keys(reordered)).toEqual(["b", "a", "c"]);
        expect(reordered.b).toEqual({ id: "B" });
        expect(reordered.a).toEqual({ id: "A" });
        expect(reordered.c).toEqual({ id: "C" });
      }],
      ["swapRecordKeys keeps own __proto__ keys without changing prototypes", () => {
        const record = JSON.parse('{"__proto__":{"id":"P"},"a":{"id":"A"},"c":{"id":"C"}}') as Record<string, { id: string }>;
        let result: Record<string, { id: string }> | null = null;
        let thrown: unknown = null;
        try {
          result = swapRecordKeys(record, "__proto__", "a");
        } catch (err) {
          thrown = err;
        }
        if (thrown !== null) {
          expect(thrown).toBeInstanceOf(Error);
          return;
        }
        expect(result).not.toBeNull();
        expect(protoSafe(result!)).toBe(true);
        expect(Object.keys(result!)).toEqual(["a", "__proto__", "c"]);
        expect(Object.prototype.hasOwnProperty.call(result, "__proto__")).toBe(true);
        expect(result!["__proto__"]).toEqual({ id: "P" });
        expect(result!.a).toEqual({ id: "A" });
        const serialized = JSON.parse(JSON.stringify(result!)) as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(serialized, "__proto__")).toBe(true);
        expect(serialized["__proto__"]).toEqual({ id: "P" });
        expect(serialized.a).toEqual({ id: "A" });
        expect(serialized.c).toEqual({ id: "C" });
      }],
      ["migrateOmuxData rejects or preserves own __proto__ workspace and preset keys", () => {
        const raw = JSON.parse(`{
          "version": 1,
          "workspaces": {
            "active": "__proto__",
            "items": {
              "__proto__": { "surfaces": { "main": { "root": { "type": "split", "direction": "vertical", "children": [{ "type": "tabs", "currentTab": 0, "children": [{ "type": "leaf", "id": "leaf-proto", "viewType": "markdown", "viewState": { "type": "markdown", "state": { "file": "A.md" } } }] }] } } } },
              "normal": { "surfaces": { "main": { "root": { "type": "split", "direction": "vertical", "children": [{ "type": "tabs", "children": [{ "type": "leaf", "viewType": "markdown", "viewState": { "type": "markdown", "state": { "file": "B.md" } } }] }] } } } }
            }
          },
          "sidebars": {
            "active": "__proto__",
            "presets": {
              "__proto__": { "surfaces": { "left": { "root": { "type": "split", "direction": "horizontal", "children": [{ "type": "tabs", "children": [{ "type": "leaf", "id": "side-proto", "viewType": "outline" }] }] } }, "right": { "root": { "type": "split", "direction": "horizontal", "children": [] } } } },
              "normal": { "surfaces": { "left": { "root": { "type": "split", "direction": "horizontal", "children": [] } }, "right": { "root": { "type": "split", "direction": "horizontal", "children": [] } } } }
            }
          }
        }`) as unknown;
        let migrated: OmuxData | null = null;
        let thrown: unknown = null;
        try {
          migrated = migrateOmuxData(raw);
        } catch (err) {
          thrown = err;
        }
        if (thrown !== null) {
          expect(thrown).toBeInstanceOf(Error);
          return;
        }
        const workspaces = migrated!.workspaces!;
        expect(protoSafe(workspaces.items)).toBe(true);
        expect(Object.keys(workspaces.items)).toContain("__proto__");
        expect(Object.prototype.hasOwnProperty.call(workspaces.items, "__proto__")).toBe(true);
        expect(workspaces.active).toBe("__proto__");
        expect(workspaces.items["__proto__"]).toBeDefined();
        const savedWorkspaces = JSON.parse(JSON.stringify(migrated!)) as {
          workspaces: { active: string; items: Record<string, unknown> };
        };
        expect(Object.prototype.hasOwnProperty.call(savedWorkspaces.workspaces.items, "__proto__")).toBe(true);
        expect(savedWorkspaces.workspaces.active).toBe("__proto__");
        const sidebars = migrated!.sidebars!;
        expect(protoSafe(sidebars.presets)).toBe(true);
        expect(Object.keys(sidebars.presets)).toContain("__proto__");
        expect(Object.prototype.hasOwnProperty.call(sidebars.presets, "__proto__")).toBe(true);
        expect(sidebars.active).toBe("__proto__");
        expect(sidebars.presets["__proto__"]).toBeDefined();
        const savedSidebars = JSON.parse(JSON.stringify(migrated!)) as {
          sidebars: { active: string; presets: Record<string, unknown> };
        };
        expect(Object.prototype.hasOwnProperty.call(savedSidebars.sidebars.presets, "__proto__")).toBe(true);
        expect(savedSidebars.sidebars.active).toBe("__proto__");
      }],
    ]);
  });
});
