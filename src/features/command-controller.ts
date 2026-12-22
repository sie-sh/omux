import { Platform, type Command } from "obsidian";
import { ACTIONS, commandIdForAction } from "../core/actions";
import { executeAction } from "./action-runner";
import type { ActionContext } from "./action-context";

export interface CommandControllerHost {
  addCommand(command: Command): Command;
  removeCommand(commandId: string): void;
  isActionEnabled(id: string): boolean;
  context(): ActionContext;
  reportError(message: string, error: unknown, id: string): void;
}

export class CommandController {
  private registered = new Set<string>();

  constructor(private host: CommandControllerHost) {}

  sync(): void {
    for (const action of ACTIONS) {
      if (!action.command) continue;
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.host.isActionEnabled(action.id);
      const registered = this.registered.has(action.id);
      const commandId = commandIdForAction(action);
      if (enabled && !registered) {
        this.host.addCommand({
          id: commandId,
          name: action.command.name,
          ...(action.command.hotkeys ? { hotkeys: action.command.hotkeys } : {}),
          callback: () => {
            void Promise.resolve(executeAction(action.id, this.host.context())).catch((err) => {
              this.host.reportError(`Failed to run "${action.command?.name ?? action.label}".`, err, action.id);
            });
          },
        });
        this.registered.add(action.id);
      } else if (!enabled && registered) {
        this.host.removeCommand(commandId);
        this.registered.delete(action.id);
      }
    }
  }
}
