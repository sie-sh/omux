import { describe, expect, test } from "bun:test";
import {
  availablePickerActions,
  isPickerActionAvailable,
} from "../../src/picker/picker-actions";
import { orderPickerMatches } from "../../src/picker/picker-suggestions";
import type { PickItem } from "../../src/picker/types";

describe("picker actions", () => {
  const availablePane = { kind: "availablePane", label: "Outline" } as PickItem;
  const workspace = { kind: "workspace", label: "Space" } as PickItem;
  const tab = { kind: "tab", label: "Note" } as PickItem;

  test("allows raw pane add and swap actions in base and panes modes", () => {
    const base = availablePickerActions(availablePane, "base", "tree", false);
    expect(base).toEqual({ sort: false, swap: true, rename: false, delete: false, newPane: true });
    expect(availablePickerActions(availablePane, "panes", "tree", false)).toEqual(base);
    expect(isPickerActionAvailable("newPane", base)).toBe(true);
    expect(isPickerActionAvailable("swapNext", base)).toBe(true);
  });

  test("disables swap while alphabetically sorted and all actions while moving a tab", () => {
    expect(availablePickerActions(workspace, "base", "alphabetical", false).swap).toBe(false);
    expect(availablePickerActions(tab, "workspace", "tree", true)).toEqual({
      sort: false,
      swap: false,
      rename: false,
      delete: false,
      newPane: false,
    });
  });
});

describe("picker suggestion ordering", () => {
  test("restores canonical order and groups contiguous matches under the first heading", () => {
    const all = [
      { kind: "action", label: "First", group: "general" },
      { kind: "workspace", label: "Space" },
      { kind: "action", label: "Second", group: "workspace" },
    ] as PickItem[];
    const matches = [
      { item: all[2], match: { score: 0, matches: [] } },
      { item: all[0], match: { score: 0, matches: [] } },
      { item: all[1], match: { score: 0, matches: [] } },
    ];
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
  });
});
