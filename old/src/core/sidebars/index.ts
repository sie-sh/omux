export { SIDEBAR_PRESET_VERSION } from "./schema";
export type { SidebarPreset, SidebarSide, SidebarSideId } from "./schema";
export {
  blankSidebarPreset,
  migrateSidebarPreset,
  migrateSidebarTree,
  needsSidebarPresetMigration,
  sidebarRootForPreset,
} from "./migrate";
export {
  SIDEBAR_COMPARE_FULL,
  SIDEBAR_COMPARE_OPTIONAL,
  compareSidebarPresets,
  sidebarComparePolicy,
} from "./compare";
export type { SidebarComparePolicy, SidebarFieldMode } from "./compare";
export { applySidebarCapturePolicy } from "./capture-policy";
export type { SidebarCapturePolicy } from "./capture-policy";
export {
  appendSidebarPane,
  collectSidebarViewTypes,
  isSidebarSideEmpty,
  presetHasSidebarPane,
  selectedSidebarLeaves,
  sidebarSideRoot,
  sidebarTreeContainsType,
} from "./tree";
export {
  matchSidebarLeaves,
  planSidebarApply,
} from "./plan";
export type {
  SidebarApplyOptions,
  SidebarApplyPlan,
  SidebarApplyPlanInput,
  SidebarFocusAction,
  SidebarFocusIntent,
  SidebarOpenAction,
} from "./plan";
export {
  FILE_BOUND_PANE_TYPES,
  getAvailablePanes,
  paneLabel,
} from "./pane-catalog";
