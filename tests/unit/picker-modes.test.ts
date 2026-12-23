import { describe, expect, test } from "bun:test";
import {
  PICKER_MODE_META,
  creationForMode,
  emptyStateForMode,
  placeholderForMode,
  symbolTransition,
} from "../../src/picker/picker-modes";
import { suggestPickerItems } from "../../src/picker/picker-suggestions";
import type { PickerCurrentMode, PickItem } from "../../src/picker/types";

describe("picker mode metadata", () => {
  test("defines breadcrumb, placeholder, empty text, and symbol hints for every mode", () => {
    const expected: Record<PickerCurrentMode, [string, string, string, string[]]> = {
      base: ["omux", "Go anywhere…", "No spaces", ["actions actions", "workspace workspace", "sidebar sidebar"]],
      actions: ["omux > actions", "Actions…", "No actions", []],
      workspace: ["omux > workspace", "Workspace… (type a new name to create)", "No saved spaces", ["entities spaces", "items tabs"]],
      spaces: ["omux > workspace > spaces", "Spaces… (type a new name to create)", "No saved spaces", ["entities spaces", "items tabs"]],
      tabs: ["omux > workspace > tabs", "Pick a tab…", "No open tabs", []],
      sidebar: ["omux > sidebar", "Sidebar…", "No sidebar presets", ["entities presets", "items panes"]],
      presets: ["omux > sidebar > presets", "Presets… (type a new name to create)", "No sidebar presets", ["entities presets", "items panes"]],
      panes: ["omux > sidebar > panes", "Pick a pane to add…", "No available panes", []],
    };
    for (const mode of Object.keys(expected) as PickerCurrentMode[]) {
      const meta = PICKER_MODE_META[mode];
      expect([meta.breadcrumb, meta.placeholder, meta.empty, meta.symbols.map((entry) => `${entry.action} ${entry.label}`)])
        .toEqual(expected[mode]);
    }
  });

  test("applies moveTab placeholder and empty-state overrides", () => {
    expect(placeholderForMode("workspace", true)).toBe("Move current tab to space…");
    expect(placeholderForMode("spaces", true)).toBe("Move current tab to space…");
    expect(placeholderForMode("workspace", false)).toBe("Workspace… (type a new name to create)");
    expect(emptyStateForMode("spaces", true)).toBe("No other spaces");
    expect(emptyStateForMode("workspace", true)).toBe("No saved spaces");
  });

  test("gates typed creation by mode, kind, moveTab, and mobile desktop-only modes", () => {
    expect(creationForMode("workspace", "Work", false, false)).toBe("workspace");
    expect(creationForMode("spaces", "Work", false, true)).toBe("workspace");
    expect(creationForMode("sidebar", "Read", false, false)).toBe("preset");
    expect(creationForMode("presets", "Read", false, true)).toBeNull();
    expect(creationForMode("sidebar", "Read", false, true)).toBeNull();
    expect(creationForMode("workspace", "", false, false)).toBeNull();
    expect(creationForMode("workspace", "Work", true, false)).toBeNull();
    expect(creationForMode("tabs", "Note", false, false)).toBeNull();
    expect(creationForMode("base", "Work", false, false)).toBeNull();
  });
});

describe("picker symbol transitions", () => {
  const symbols: Record<string, string> = {
    actions: ">", workspace: "@", sidebar: "!", entities: "#", items: "$",
  };
  const symbolFor = (action: string) => symbols[action] ?? "";

  test("maps base and nested mode symbols to explicit mode paths", () => {
    expect(symbolTransition("base", ">", symbolFor, false)).toEqual(["actions"]);
    expect(symbolTransition("base", "@", symbolFor, false)).toEqual(["workspace"]);
    expect(symbolTransition("base", "!", symbolFor, false)).toEqual(["sidebar"]);
    expect(symbolTransition("workspace", "#", symbolFor, false)).toEqual(["workspace", "spaces"]);
    expect(symbolTransition("spaces", "$", symbolFor, false)).toEqual(["workspace", "tabs"]);
    expect(symbolTransition("sidebar", "#", symbolFor, false)).toEqual(["sidebar", "presets"]);
    expect(symbolTransition("presets", "$", symbolFor, false)).toEqual(["sidebar", "panes"]);
    expect(symbolTransition("base", "?", symbolFor, false)).toBeNull();
  });

  test("blocks desktop-only symbols on mobile while keeping workspace symbols", () => {
    expect(symbolTransition("base", "!", symbolFor, true)).toBeNull();
    expect(symbolTransition("base", "@", symbolFor, true)).toEqual(["workspace"]);
    expect(symbolTransition("sidebar", "#", symbolFor, true)).toBeNull();
    expect(symbolTransition("presets", "$", symbolFor, true)).toBeNull();
  });
});

describe("picker suggestion preparation", () => {
  const all: PickItem[] = [
    { kind: "workspace", label: "First", workspaceName: "First" },
    { kind: "action", label: "Second", group: "picker" },
  ];

  test("uses canonical order and calls fuzzy matching only for non-empty queries", () => {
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
  });
});
