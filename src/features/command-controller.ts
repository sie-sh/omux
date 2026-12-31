import { Platform, type Command } from "obsidian";
import { ACTIONS, commandIdForAction, type ActionDefinition } from "../core/actions";
import { executeAction } from "./action-runner";
import type { ActionContext } from "./action-context";

export interface CommandControllerHost {
  addCommand(command: Command): Command;
  removeCommand(commandId: string): void;
  isActionEnabled(id: string): boolean;
  commandName(action: ActionDefinition): string;
  context(): ActionContext;
  reportError(message: string, error: unknown, id: string): void;
}

interface RegisteredCommand {
  command: Command;
  prefix: string;
  action: ActionDefinition;
}

export class CommandController {
  private registered = new Map<string, RegisteredCommand>();

  constructor(private host: CommandControllerHost) {}

  sync(): void {
    for (const action of ACTIONS) {
      if (!action.command) continue;
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.host.isActionEnabled(action.id);
      const current = this.registered.get(action.id);
      const commandId = commandIdForAction(action);
      if (enabled && !current) {
        const baseName = this.host.commandName(action);
        const command = this.host.addCommand({
          id: commandId,
          name: baseName,
          ...(action.command.hotkeys ? { hotkeys: action.command.hotkeys } : {}),
          callback: () => {
            void Promise.resolve(executeAction(action.id, this.host.context())).catch((err) => {
              this.host.reportError(`Failed to run "${this.host.commandName(action)}".`, err, action.id);
            });
          },
        });
        const addedName = typeof command?.name === "string" ? command.name : baseName;
        const prefix = addedName.endsWith(baseName) ? addedName.slice(0, addedName.length - baseName.length) : "";
        this.registered.set(action.id, { command, prefix, action });
      } else if (!enabled && current) {
        this.host.removeCommand(commandId);
        this.registered.delete(action.id);
      }
    }
    this.refreshNames();
  }

  /** Updates in-place names for dynamic commands while keeping command IDs and hotkeys stable. */
  refreshNames(): void {
    for (const entry of this.registered.values()) {
      const baseName = this.host.commandName(entry.action);
      const nextName = `${entry.prefix}${baseName}`;
      if (entry.command.name !== nextName) entry.command.name = nextName;
    }
  }
}
