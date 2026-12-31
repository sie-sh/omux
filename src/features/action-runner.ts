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
  "space:new": (context) => context.newSpace(),
  "space:rename": (context) => context.renameSpace(),
  "space:close": (context) => context.closeSpace(),
  "space:next": (context) => context.nextSpace(),
  "space:previous": (context) => context.previousSpace(),
  "space:swap-next": (context) => context.swapSpace("next"),
  "space:swap-previous": (context) => context.swapSpace("previous"),
  "space:recent": (context) => context.recentSpace(),
  "preset:new": (context) => context.newPreset(),
  "preset:rename": (context) => context.renamePreset(),
  "preset:close": (context) => context.closePreset(),
  "preset:next": (context) => context.nextPreset(),
  "preset:previous": (context) => context.previousPreset(),
  "preset:swap-next": (context) => context.swapPreset("next"),
  "preset:swap-previous": (context) => context.swapPreset("previous"),
  "preset:recent": (context) => context.recentPreset(),
  "space:move-tab": (context) => context.moveCurrentTabToSpace(),
};

export function executeAction(actionId: string, context: ActionContext): void | Promise<void> {
  const action = actionById(actionId);
  if (!action) throw new Error(`Unknown action: ${actionId}`);
  const handler = HANDLERS[actionId];
  if (handler) return handler(context);
  const goto = /^space:goto-([1-9])$/.exec(actionId);
  if (goto) return context.gotoSpace(Number(goto[1]));
  throw new Error(`No handler for action: ${actionId}`);
}

