import { describe, expect, test } from "bun:test";
import {
  availablePickerActions,
  isPickerActionAvailable,
} from "../../src/picker/picker-actions";
import { basePickerHeading, orderPickerMatches } from "../../src/picker/picker-suggestions";
import {
  PICKER_MODE_META,
  creationForMode,
  emptyStateForMode,
  placeholderForMode,
  symbolTransition,
} from "../../src/picker/picker-modes";
import { suggestPickerItems } from "../../src/picker/picker-suggestions";
import {
  customKeybindId,
  keybindHint,
  keybindLabel,
  makeKeybindSpec,
  parseCustomKeybind,
  pickerKeybindChoice,
  resolvePickerKeybind,
} from "../../src/picker/keybinds";
import { defaultOmuxSettings, normalizeSettings } from "../../src/settings/model";
import type { PickerCurrentMode, PickItem } from "../../src/picker/types";
import { runCases } from "../support/cases";

describe("picker and settings contracts", () => {
  test("picker action availability and ordering follow mode and sort state", async () => {
    const availablePane = { kind: "availablePane", label: "Outline" } as PickItem;
    const workspace = { kind: "workspace", label: "Space" } as PickItem;
    const tab = { kind: "tab", label: "Note" } as PickItem;
    await runCases([
      ["allows raw pane add and swap actions in base and panes modes", () => {
        const base = availablePickerActions(availablePane, "base", "tree", false);
        expect(base).toEqual({ sort: false, swap: true, rename: false, delete: false, newPane: true });
        expect(availablePickerActions(availablePane, "panes", "tree", false)).toEqual(base);
        expect(isPickerActionAvailable("newPane", base)).toBe(true);
        expect(isPickerActionAvailable("swapNext", base)).toBe(true);
      }],
      ["disables swap while alphabetically sorted and all actions while moving a tab", () => {
        expect(availablePickerActions(workspace, "base", "alphabetical", false).swap).toBe(false);
        expect(availablePickerActions(tab, "workspace", "tree", true)).toEqual({
          sort: false,
          swap: false,
          rename: false,
          delete: false,
          newPane: false,
        });
      }],
      ["restores canonical order and groups contiguous matches under first heading", () => {
        const first: PickItem = { kind: "action", label: "First", group: "general" };
        const space: PickItem = { kind: "workspace", label: "Space" };
        const second: PickItem = { kind: "action", label: "Second", group: "workspace" };
        const all = [first, space, second];
        const matches = [
          { item: second, match: { score: 0, matches: [] } },
          { item: first, match: { score: 0, matches: [] } },
          { item: space, match: { score: 0, matches: [] } },
        ];
        expect(basePickerHeading({ kind: "workspace", label: "Alpha", workspaceName: "Alpha" }, false)).toBe("Workspaces");
        expect(basePickerHeading({ kind: "tab", label: "Note", workspaceName: "Alpha" }, true)).toBe("Space > Alpha");
        expect(basePickerHeading({ kind: "preset", label: "Calm", presetName: "Calm" }, false)).toBe("Sidebars");
        expect(basePickerHeading({ kind: "pane", label: "Outline", presetName: "Calm" }, true)).toBe("Preset > Calm");
        expect(basePickerHeading({ kind: "action", label: "Open", group: "workspace" }, true)).toBe("Commands > Workspaces");
        expect(basePickerHeading({ kind: "availablePane", label: "Outline" }, true)).toBe("Panes");
        const ordered = orderPickerMatches(
          matches,
          all,
          (item) => `${item.kind}:${item.label}`,
          (item) => item.group,
        );
        expect(ordered.map((entry) => [entry.item.label, entry.item.groupHeading])).toEqual([
          ["First", "general"],
          ["Space", undefined],
          ["Second", "workspace"],
        ]);
      }],
    ]);
  });

  test("picker mode metadata, symbols, and keybinds stay canonical", async () => {
    const symbols: Record<string, string> = {
      actions: ">", workspace: "@", sidebar: "!", entities: "#", items: "$",
    };
    const symbolFor = (action: string) => symbols[action] ?? "";
    await runCases([
      ["defines breadcrumb, placeholder, empty text, and symbol hints for every mode", () => {
        const expected: Record<PickerCurrentMode, [string, string, string, string[]]> = {
          base: ["omux", "Go anywhere…", "No spaces", ["actions actions", "workspace workspaces", "sidebar sidebars"]],
          actions: ["omux > actions", "Actions…", "No actions", []],
          workspace: ["omux > workspaces", "Workspace… (type a new name to create)", "No saved spaces", ["entities spaces", "items tabs"]],
          spaces: ["omux > workspaces > spaces", "Spaces… (type a new name to create)", "No saved spaces", ["entities spaces", "items tabs"]],
          tabs: ["omux > workspaces > tabs", "Pick a tab…", "No open tabs", []],
          sidebar: ["omux > sidebars", "Sidebar…", "No sidebar presets", ["entities presets", "items panes"]],
          presets: ["omux > sidebars > presets", "Presets… (type a new name to create)", "No sidebar presets", ["entities presets", "items panes"]],
          panes: ["omux > sidebars > panes", "Pick a pane to add…", "No available panes", []],
        };
        for (const mode of Object.keys(expected) as PickerCurrentMode[]) {
          const meta = PICKER_MODE_META[mode];
          expect([meta.breadcrumb, meta.placeholder, meta.empty, meta.symbols.map((entry) => `${entry.action} ${entry.label}`)])
            .toEqual(expected[mode]);
        }
      }],
      ["applies moveTab placeholder and empty-state overrides", () => {
        expect(placeholderForMode("workspace", true)).toBe("Move current tab to space…");
        expect(placeholderForMode("spaces", true)).toBe("Move current tab to space…");
        expect(placeholderForMode("workspace", false)).toBe("Workspace… (type a new name to create)");
        expect(emptyStateForMode("spaces", true)).toBe("No other spaces");
        expect(emptyStateForMode("workspace", true)).toBe("No saved spaces");
      }],
      ["gates typed creation by mode, kind, moveTab, and mobile", () => {
        expect(creationForMode("workspace", "Work", false, false)).toBe("workspace");
        expect(creationForMode("spaces", "Work", false, true)).toBe("workspace");
        expect(creationForMode("sidebar", "Read", false, false)).toBe("preset");
        expect(creationForMode("presets", "Read", false, true)).toBeNull();
        expect(creationForMode("sidebar", "Read", false, true)).toBeNull();
        expect(creationForMode("workspace", "", false, false)).toBeNull();
        expect(creationForMode("workspace", "Work", true, false)).toBeNull();
        expect(creationForMode("tabs", "Note", false, false)).toBeNull();
        expect(creationForMode("base", "Work", false, false)).toBeNull();
      }],
      ["maps base and nested mode symbols to explicit paths", () => {
        expect(symbolTransition("base", ">", symbolFor, false)).toEqual(["actions"]);
        expect(symbolTransition("base", "@", symbolFor, false)).toEqual(["workspace"]);
        expect(symbolTransition("base", "!", symbolFor, false)).toEqual(["sidebar"]);
        expect(symbolTransition("workspace", "#", symbolFor, false)).toEqual(["workspace", "spaces"]);
        expect(symbolTransition("spaces", "$", symbolFor, false)).toEqual(["workspace", "tabs"]);
        expect(symbolTransition("sidebar", "#", symbolFor, false)).toEqual(["sidebar", "presets"]);
        expect(symbolTransition("presets", "$", symbolFor, false)).toEqual(["sidebar", "panes"]);
        expect(symbolTransition("base", "?", symbolFor, false)).toBeNull();
      }],
      ["blocks desktop-only symbols on mobile while keeping workspace symbols", () => {
        expect(symbolTransition("base", "!", symbolFor, true)).toBeNull();
        expect(symbolTransition("base", "@", symbolFor, true)).toEqual(["workspace"]);
        expect(symbolTransition("sidebar", "#", symbolFor, true)).toBeNull();
        expect(symbolTransition("presets", "$", symbolFor, true)).toBeNull();
      }],
      ["uses canonical order and fuzzes only non-empty queries", () => {
        const all: PickItem[] = [
          { kind: "workspace", label: "First", workspaceName: "First" },
          { kind: "action", label: "Second", group: "picker" },
        ];
        let emptyCalls = 0;
        const empty = suggestPickerItems(
          all,
          "   ",
          () => { emptyCalls += 1; return []; },
          (item) => `${item.kind}:${item.label}`,
          (item) => item.kind === "workspace" ? "Workspaces" : undefined,
        );
        expect(emptyCalls).toBe(0);
        expect(empty.map((entry) => [entry.item.label, entry.item.groupHeading])).toEqual([["First", "Workspaces"], ["Second", undefined]]);
        let fuzzyCalls = 0;
        const fuzzy = suggestPickerItems(
          all,
          "Second",
          () => {
            fuzzyCalls += 1;
            return [
              { item: all[1]!, match: { score: 0, matches: [] } },
              { item: all[0]!, match: { score: 0, matches: [] } },
            ];
          },
          (item) => `${item.kind}:${item.label}`,
          (item) => item.kind === "workspace" ? "Workspaces" : "Commands",
        );
        expect(fuzzyCalls).toBe(1);
        expect(fuzzy.map((entry) => [entry.item.label, entry.item.groupHeading])).toEqual([["First", "Workspaces"], ["Second", "Commands"]]);
      }],
      ["resolves default, ctrl, and custom keybinds", () => {
        expect(resolvePickerKeybind("sort", "default").label).toBe("Alt+E");
        expect(resolvePickerKeybind("sort", "ctrl").label).toBe("Ctrl+E");
        expect(resolvePickerKeybind("swapPrevious", "default").label).toBe("Alt+↑");
        expect(resolvePickerKeybind("swapPrevious", "ctrl").label).toBe("Ctrl+↑");
        expect(pickerKeybindChoice("sort", "alt-e")).toBe("default");
        expect(pickerKeybindChoice("sort", "ctrl-e")).toBe("custom");
        expect(pickerKeybindChoice("sort", "custom:...")).toBe("custom");
      }],
      ["round-trips custom keybinds with labels and hints", () => {
        const spec = makeKeybindSpec(["Ctrl", "Shift"], "E");
        const id = customKeybindId(spec);
        expect(parseCustomKeybind(id)).toEqual(spec);
        expect(keybindLabel(spec)).toBe("Ctrl+Shift+E");
        expect(keybindHint(spec)).toBe("ctrl shift e");
        expect(resolvePickerKeybind("sort", id)).toMatchObject({ label: "Ctrl+Shift+E", hint: "ctrl shift e" });
        expect(parseCustomKeybind("custom:not-json")).toBeNull();
        expect(parseCustomKeybind("alt-e")).toBeNull();
      }],
    ]);
  });

  test("settings normalization fills defaults, maps legacy keys, and filters known keys", async () => {
    await runCases([
      ["fills defaults and maps legacy keys", () => {
        const settings = normalizeSettings({
          autoSelectSidebarWithPane: false,
          saveSidebarDimensions: true,
          captureSidebarOpenState: false,
          debugLogging: true,
        });
        expect(settings).toEqual({
          ...defaultOmuxSettings(),
          uniqueSidebarPanes: false,
          saveSidebarWidth: true,
          captureSidebarOpenState: false,
          debugLogging: true,
        });
      }],
      ["keeps known toggle/symbol keys and groups move actions", () => {
        const settings = normalizeSettings({
          pickerSymbols: { workspace: "^", unknown: "x", actions: "" },
          commandActions: { "space:swap-next": true, "space:next": false, unknown: true },
          ribbonItems: { all: false, workspace: true, unknown: true },
        });
        expect(settings.pickerSymbols).toEqual({ workspace: "^", actions: ">" });
        expect(settings.commandActions).toEqual({ "space:swap": true, "space:navigate": false });
        expect(settings.ribbonItems).toEqual({ all: false, workspace: true });
        expect(normalizeSettings({ pickerKeybinds: { swapPrevious: "ctrl-up", swapNext: "alt-down" } }).pickerKeybinds)
          .toEqual({ swapPrevious: "ctrl-up", swapNext: "alt-down" });
        expect(normalizeSettings({ ribbonItems: { panes: true, "space:new": true }, pickerSymbols: { entities: "#", items: "$" } }))
          .toMatchObject({ ribbonItems: { panes: true, "space:new": true }, pickerSymbols: { entities: "#", items: "$" } });
        expect(normalizeSettings({ commandActions: { all: false, workspace: false } }).commandActions)
          .toEqual({ all: false, workspace: false });
        expect(normalizeSettings({
          pickerKeybinds: { moveUp: "ctrl-up" },
          commandActions: { "workspace:move-next": true },
          ribbonItems: { individual: true },
          pickerSymbols: { workspacesOnly: "#" },
        })).toMatchObject({ commandActions: {}, ribbonItems: {}, pickerSymbols: {} });
      }],
    ]);
  });
});
