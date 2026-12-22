import { Platform, type Command } from "obsidian";
import { COMMAND_ACTIONS } from "../core/command-actions";
import type { ActionContext } from "./action-context";

export interface CommandControllerHost {
  addCommand(command: Command): Command;
  removeCommand(commandId: string): void;
  isActionEnabled(id: string): boolean;
  context(): ActionContext;
  reportError(message: string, error: unknown, id: string): void;
}

const HANDLERS: Record<string, (context: ActionContext) => void | Promise<void>> = {
  "workspace:open-picker": (context) => context.openWorkspacePicker(),
  "tab:open-picker": (context) => context.openTabPicker(),
  "workspace:next": (context) => context.cycleWorkspace(1),
  "workspace:previous": (context) => context.cycleWorkspace(-1),
  "workspace:swap-next": (context) => context.swapWorkspace("next"),
  "workspace:swap-previous": (context) => context.swapWorkspace("previous"),
  "workspace:recent": (context) => context.workspaces.loadMostRecent(),
  "workspace:new": (context) => context.newWorkspace(),
  "workspace:rename": (context) => context.openRenameWorkspaceModal(),
  "workspace:close": (context) => context.workspaces.closeCurrent(),
  "workspace:move-tab": (context) => context.moveCurrentTabToWorkspace(),
  "sidebar:open-preset-picker": (context) => context.openSidebarPresetPicker(),
  "sidebar:new": (context) => context.openNewSidebarPresetModal(),
  "sidebar:next": (context) => context.cycleSidebar(1),
  "sidebar:previous": (context) => context.cycleSidebar(-1),
  "sidebar:swap-next": (context) => context.swapSidebar("next"),
  "sidebar:swap-previous": (context) => context.swapSidebar("previous"),
  "pane:open-picker": (context) => context.openAddPaneFlow(),
  "go-anywhere:open-picker": (context) => context.openGoAnywherePicker(),
  commands: (context) => context.openCommandsPicker(),
};

export class CommandController {
  private registered = new Set<string>();

  constructor(private host: CommandControllerHost) {}

  sync(): void {
    for (const action of COMMAND_ACTIONS) {
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.host.isActionEnabled(action.id);
      const registered = this.registered.has(action.id);
      if (enabled && !registered) {
        const handler = HANDLERS[action.id];
        if (!handler) {
          this.host.reportError(`No handler for command action "${action.id}".`, new Error("missing handler"), action.id);
          continue;
        }
        this.host.addCommand({
          id: action.id,
          name: action.name,
          ...(action.hotkeys ? { hotkeys: action.hotkeys } : {}),
          callback: () => {
            void Promise.resolve(handler(this.host.context())).catch((err) => {
              this.host.reportError(`Failed to run "${action.name}".`, err, action.id);
            });
          },
        });
        this.registered.add(action.id);
      } else if (!enabled && registered) {
        this.host.removeCommand(action.id);
        this.registered.delete(action.id);
      }
    }
  }
}
