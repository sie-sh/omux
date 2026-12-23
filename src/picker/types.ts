import type { FuzzyMatch } from "obsidian";
import type { ActionGroup } from "../core/actions";
import type { PaneOption } from "../base/tree";

export type PickerModeKey =
  | "actions"
  | "workspace"
  | "spaces"
  | "tabs"
  | "sidebar"
  | "presets"
  | "panes";

export type PickerCurrentMode = "base" | PickerModeKey;

export type PickerSortMode = "tree" | "recent" | "alphabetical";

export interface UnifiedPickerOptions {
  initialModes?: PickerModeKey[];
  moveTab?: boolean;
}

export type ItemKind =
  | "workspace"
  | "tab"
  | "preset"
  | "pane"
  | "availablePane"
  | "action"
  | "newWorkspace"
  | "newPreset"
  | "createWorkspace"
  | "createPreset";

export interface PickItem {
  kind: ItemKind;
  label: string;
  workspaceName?: string;
  tabIndex?: number;
  tabId?: string;
  presetName?: string;
  viewType?: string;
  pane?: PaneOption;
  icon?: string;
  actionId?: string;
  group?: ActionGroup;
  groupHeading?: string;
  active?: boolean;
  indent?: number;
  queryName?: string;
}

export interface ChooserLike<T> {
  selectedItem: number;
  values?: FuzzyMatch<T>[] | null;
  setSelectedItem?(index: number, evt: unknown): void;
}

export interface PickerHint {
  command: string;
  purpose: string;
}

export interface PickerAvailableActions {
  sort: boolean;
  swap: boolean;
  rename: boolean;
  delete: boolean;
  newPane: boolean;
}

export interface PickerInternals {
  updateSuggestions?: () => void;
  chooser?: ChooserLike<PickItem>;
}
