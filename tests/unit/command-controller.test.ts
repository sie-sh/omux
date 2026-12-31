import { mock } from "bun:test";
import { describe, expect, test } from "bun:test";
import type { Command } from "obsidian";
import type { ActionDefinition } from "../../src/core/actions";
import { actionCommandName, actionToggle } from "../../src/core/actions";

mock.module("obsidian", () => ({
  Platform: { isMobile: false },
}));

const { CommandController } = await import("../../src/features/command-controller");

function createSubject(names: string[]) {
  const commands = new Map<string, Command>();
  const settings: Record<string, boolean> = {};
  const workspaceNames = [...names];
  const host = {
    addCommand(command: Command): Command {
      const stored = { ...command, id: `omux:${command.id}`, name: `Omux: ${command.name}` };
      commands.set(stored.id, stored);
      return stored;
    },
    removeCommand(id: string): void {
      commands.delete(`omux:${id}`);
    },
    isActionEnabled(id: string): boolean {
      const toggle = actionToggle(id);
      return settings[toggle?.id ?? id] ?? toggle?.defaultEnabled ?? false;
    },
    commandName(action: ActionDefinition): string {
      return actionCommandName(action, workspaceNames);
    },
    context() {
      return {} as never;
    },
    reportError() {},
  };
  return { controller: new CommandController(host), commands, settings, workspaceNames };
}

describe("CommandController dynamic names", () => {
  test("goto commands stay default-off, register all nine when enabled, and rename in place", () => {
    const { controller, commands, settings, workspaceNames } = createSubject(["Daily notes", "Work"]);
    controller.sync();
    expect(commands.has("omux:space:goto-1")).toBe(false);
    expect(commands.get("omux:space:move-tab")?.name).toBe("Omux: Workspaces > Tab > Move Tab to Space…");

    settings["space:goto"] = true;
    controller.sync();
    const ids = Array.from({ length: 9 }, (_, index) => `omux:space:goto-${index + 1}`);
    for (const id of ids) expect(commands.has(id)).toBe(true);
    expect(commands.get("omux:space:goto-1")?.name).toBe("Omux: Workspaces > Go to Space 1 - Daily notes");
    expect(commands.get("omux:space:goto-2")?.name).toBe("Omux: Workspaces > Go to Space 2 - Work");
    expect(commands.get("omux:space:goto-3")?.name).toBe("Omux: Workspaces > Go to Space 3");

    workspaceNames[0] = "Journal";
    controller.refreshNames();
    expect(commands.get("omux:space:goto-1")?.name).toBe("Omux: Workspaces > Go to Space 1 - Journal");
    expect(commands.get("omux:space:goto-3")?.name).toBe("Omux: Workspaces > Go to Space 3");
    expect(Array.from(commands.keys()).filter((id) => id.startsWith("omux:space:goto-")).sort()).toEqual([...ids].sort());

    workspaceNames.length = 1;
    controller.refreshNames();
    expect(commands.get("omux:space:goto-2")?.name).toBe("Omux: Workspaces > Go to Space 2");
    expect(commands.size).toBeGreaterThanOrEqual(9);

    settings["space:goto"] = false;
    controller.sync();
    for (const id of ids) expect(commands.has(id)).toBe(false);
  });
});
