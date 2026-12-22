import { actionById } from "../core/actions";
import type { ActionContext } from "./action-context";

type ActionHandler = (context: ActionContext) => void | Promise<void>;

const HANDLERS: Record<string, ActionHandler> = {
  all: (context) => context.openPickerAction("all"),
  actions: (context) => context.openPickerAction("actions"),
  workspace: (context) => context.openPickerAction("workspace"),
  spaces: (context) => context.openPickerAction("spaces"),
  tabs: (context) => context.openPickerAction("tabs"),
  sidebar: (context) => context.openPickerAction("sidebar"),
  presets: (context) => context.openPickerAction("presets"),
  panes: (context) => context.openPickerAction("panes"),
  "workspace:new": (context) => context.newSpace(),
  "workspace:rename": (context) => context.renameSpace(),
  "workspace:close": (context) => context.closeSpace(),
  "workspace:next": (context) => context.nextSpace(),
  "workspace:previous": (context) => context.previousSpace(),
  "workspace:swap-next": (context) => context.swapSpace("next"),
  "workspace:swap-previous": (context) => context.swapSpace("previous"),
  "workspace:recent": (context) => context.recentSpace(),
  "sidebar:new": (context) => context.newPreset(),
  "sidebar:rename": (context) => context.renamePreset(),
  "sidebar:close": (context) => context.closePreset(),
  "sidebar:next": (context) => context.nextPreset(),
  "sidebar:previous": (context) => context.previousPreset(),
  "sidebar:swap-next": (context) => context.swapPreset("next"),
  "sidebar:swap-previous": (context) => context.swapPreset("previous"),
  "sidebar:recent": (context) => context.recentPreset(),
  "workspace:move-tab": (context) => context.moveCurrentTabToSpace(),
};

export function executeAction(actionId: string, context: ActionContext): void | Promise<void> {
  const action = actionById(actionId);
  if (!action) throw new Error(`Unknown action: ${actionId}`);
  const handler = HANDLERS[actionId];
  if (!handler) throw new Error(`No handler for action: ${actionId}`);
  return handler(context);
}

