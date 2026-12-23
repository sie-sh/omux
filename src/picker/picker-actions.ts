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
  const tabOnly = { ...none, sort: true, swap, delete: true };
  const addPane = { ...none, swap, newPane: true };
  switch (mode) {
    case "actions": return none;
    case "panes": return item.kind === "availablePane" ? addPane : none;
    case "tabs": return item.kind === "tab" ? tabOnly : none;
    case "workspace":
      return item.kind === "workspace" ? all : item.kind === "tab" ? tabOnly : none;
    case "spaces":
      return item.kind === "workspace" ? all : none;
    case "sidebar":
    case "presets":
      return item.kind === "preset" ? all : none;
    case "base":
      if (item.kind === "workspace" || item.kind === "preset") return all;
      if (item.kind === "tab") return tabOnly;
      return item.kind === "availablePane" ? addPane : none;
    default:
      return none;
  }
}

export function isPickerActionAvailable(action: PickerAction, available: PickerAvailableActions): boolean {
  return action === "swapNext" || action === "swapPrevious" ? available.swap : available[action];
}
