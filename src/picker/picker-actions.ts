import type { PickerKeybindAction } from "../base/picker-ids";
import type {
  PickerAvailableActions,
  PickerCurrentMode,
  PickerSortMode,
  PickItem,
} from "./types";

export type PickerAction = PickerKeybindAction | "newPane";

export function availablePickerActions(
  item: PickItem | undefined,
  mode: PickerCurrentMode,
  sortMode: PickerSortMode,
  moveTab: boolean,
): PickerAvailableActions {
  const none: PickerAvailableActions = { sort: false, swap: false, rename: false, delete: false, newPane: false };
  if (!item || moveTab) return none;
  const swap = sortMode !== "alphabetical";
  const all = { sort: true, swap, rename: true, delete: true, newPane: false };
  switch (mode) {
    case "actions":
      return none;
    case "panes":
      return item.kind === "availablePane" ? { ...none, swap, newPane: true } : none;
    case "tabs":
      return item.kind === "tab" ? { ...none, sort: true, swap, delete: true } : none;
    case "workspace":
    case "spaces":
      if (item.kind === "workspace") return all;
      if (item.kind === "tab" && mode === "workspace") {
        return { ...none, sort: true, swap, delete: true };
      }
      return none;
    case "sidebar":
    case "presets":
      return item.kind === "preset" ? all : none;
    case "base":
      if (item.kind === "workspace" || item.kind === "preset") return all;
      if (item.kind === "tab") return { ...none, sort: true, swap, delete: true };
      if (item.kind === "availablePane") return { ...none, swap, newPane: true };
      return none;
    default:
      return none;
  }
}

export function isPickerActionAvailable(action: PickerAction, available: PickerAvailableActions): boolean {
  return action === "swapNext" || action === "swapPrevious" ? available.swap : available[action];
}
