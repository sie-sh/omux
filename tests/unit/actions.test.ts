import { describe, expect, test } from "bun:test";
import {
  ACTIONS,
  ACTION_TOGGLES,
  actionById,
  actionCommandName,
  actionMenuLabel,
  actionShownInPicker,
  actionToggle,
} from "../../src/core/actions";
import { executeAction } from "../../src/features/action-runner";
import type { ActionContext } from "../../src/features/action-context";
import { normalizeSettings } from "../../src/settings/model";

describe("space action definitions", () => {
  test("registers nine hidden goto commands behind one default-off toggle", () => {
    const goto = ACTIONS.filter((action) => /^space:goto-[1-9]$/.test(action.id));
    expect(goto.map((action) => action.id)).toEqual(
      Array.from({ length: 9 }, (_, index) => `space:goto-${index + 1}`),
    );
    for (const action of goto) {
      expect(action.command?.defaultEnabled).toBe(false);
      expect(action.hiddenInPicker).toBe(true);
      expect(actionShownInPicker(action)).toBe(false);
      expect(action.group).toBe("workspace");
    }
    const toggle = actionToggle("space:goto");
    expect(toggle).toMatchObject({
      id: "space:goto",
      name: "Go to Space 1–9",
      group: "workspace",
      defaultEnabled: false,
      actionIds: goto.map((action) => action.id),
    });
    expect(actionToggle("space:goto-4")?.id).toBe("space:goto");
    expect(ACTION_TOGGLES.filter((entry) => entry.id === "space:goto")).toHaveLength(1);
  });

  test("resolves dynamic goto names and keeps other commands stable", () => {
    const first = actionById("space:goto-1")!;
    expect(actionCommandName(first, ["Daily notes", "Work"])).toBe("Workspaces > Go to Space 1 - Daily notes");
    expect(actionCommandName(first, [])).toBe("Workspaces > Go to Space 1");
    expect(actionCommandName(actionById("space:goto-3")!, ["Daily notes"])).toBe("Workspaces > Go to Space 3");
    expect(actionCommandName(actionById("space:move-tab")!)).toBe("Workspaces > Tab > Move Tab to Space…");

    const move = actionById("space:move-tab")!;
    expect(move.command?.defaultEnabled).toBe(true);
    expect(move.description).toBe("Move the focused tab to another space.");
    expect(actionMenuLabel(move)).toBe("Tab > Move Tab to Space…");
    expect(actionShownInPicker(move)).toBe(true);
    expect(normalizeSettings({ commandActions: { "space:goto-1": true, "space:goto": false } }).commandActions)
      .toEqual({ "space:goto": false });
  });

  test("dispatches each goto action to its one-based slot", () => {
    const calls: number[] = [];
    const context = {
      gotoSpace(slot: number) {
        calls.push(slot);
      },
    } as unknown as ActionContext;
    for (let slot = 1; slot <= 9; slot += 1) {
      executeAction(`space:goto-${slot}`, context);
    }
    expect(calls).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(() => executeAction("space:goto-10", context)).toThrow("Unknown action");
  });
});
