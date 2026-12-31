import type { PickerSymbolAction } from "../base/picker-ids";
import type { PickerCurrentMode, PickerModeKey } from "./types";

export interface PickerModeSymbol {
  action: PickerSymbolAction;
  label: string;
  desktopOnly?: boolean;
}

export interface PickerModeMeta {
  breadcrumb: string;
  placeholder: string;
  empty: string;
  create?: "workspace" | "preset";
  desktopOnly?: boolean;
  symbols: PickerModeSymbol[];
}

export type PickerCreationKind = NonNullable<PickerModeMeta["create"]>;

const BASE_SYMBOLS: PickerModeSymbol[] = [
  { action: "actions", label: "actions" }, { action: "workspace", label: "workspaces" },
  { action: "sidebar", label: "sidebars", desktopOnly: true },
];
const WORKSPACE_SYMBOLS: PickerModeSymbol[] = [
  { action: "entities", label: "spaces" }, { action: "items", label: "tabs" },
];
const SIDEBAR_SYMBOLS: PickerModeSymbol[] = [
  { action: "entities", label: "presets" }, { action: "items", label: "panes" },
];

/** Single source of truth for per-mode breadcrumb, hint text, empty text, creation, and symbols. */
export const PICKER_MODE_META: Record<PickerCurrentMode, PickerModeMeta> = {
  base: { breadcrumb: "omux", placeholder: "Go anywhere…", empty: "No spaces", symbols: BASE_SYMBOLS },
  actions: { breadcrumb: "omux > actions", placeholder: "Actions…", empty: "No actions", symbols: [] },
  workspace: {
    breadcrumb: "omux > workspaces", placeholder: "Workspace… (type a new name to create)",
    empty: "No saved spaces", create: "workspace", symbols: WORKSPACE_SYMBOLS,
  },
  spaces: {
    breadcrumb: "omux > workspaces > spaces", placeholder: "Spaces… (type a new name to create)",
    empty: "No saved spaces", create: "workspace", symbols: WORKSPACE_SYMBOLS,
  },
  tabs: { breadcrumb: "omux > workspaces > tabs", placeholder: "Pick a tab…", empty: "No open tabs", symbols: [] },
  sidebar: {
    breadcrumb: "omux > sidebars", placeholder: "Sidebar…", empty: "No sidebar presets",
    create: "preset", desktopOnly: true, symbols: SIDEBAR_SYMBOLS,
  },
  presets: {
    breadcrumb: "omux > sidebars > presets", placeholder: "Presets… (type a new name to create)",
    empty: "No sidebar presets", create: "preset", desktopOnly: true, symbols: SIDEBAR_SYMBOLS,
  },
  panes: {
    breadcrumb: "omux > sidebars > panes", placeholder: "Pick a pane to add…",
    empty: "No available panes", desktopOnly: true, symbols: [],
  },
};

/** Placeholder is mode metadata, except workspace/spaces switch to the move-tab wording. */
export function placeholderForMode(mode: PickerCurrentMode, moveTab: boolean): string {
  if (moveTab && (mode === "workspace" || mode === "spaces")) return "Move focused tab to space…";
  return PICKER_MODE_META[mode].placeholder;
}

/** Empty-state text is mode metadata; moving a tab into spaces reports no other target spaces. */
export function emptyStateForMode(mode: PickerCurrentMode, moveTab: boolean): string {
  if (mode === "spaces" && moveTab) return "No other spaces";
  return PICKER_MODE_META[mode].empty;
}

/** Returns the creation row kind allowed for a typed query, or null when creation is unavailable. */
export function creationForMode(
  mode: PickerCurrentMode,
  typed: string,
  moveTab: boolean,
  mobile: boolean,
): PickerCreationKind | null {
  const meta = PICKER_MODE_META[mode];
  if (!typed || moveTab || !meta.create || (meta.desktopOnly && mobile)) return null;
  return meta.create;
}

const SYMBOL_TRANSITIONS: Array<{
  from: PickerCurrentMode[];
  symbol: PickerSymbolAction;
  to: PickerModeKey[];
  desktopOnly?: boolean;
}> = [
  { from: ["base"], symbol: "actions", to: ["actions"] },
  { from: ["base"], symbol: "workspace", to: ["workspace"] },
  { from: ["base"], symbol: "sidebar", to: ["sidebar"], desktopOnly: true },
  { from: ["workspace", "spaces"], symbol: "entities", to: ["workspace", "spaces"] },
  { from: ["workspace", "spaces"], symbol: "items", to: ["workspace", "tabs"] },
  { from: ["sidebar", "presets"], symbol: "entities", to: ["sidebar", "presets"], desktopOnly: true },
  { from: ["sidebar", "presets"], symbol: "items", to: ["sidebar", "panes"], desktopOnly: true },
];

/**
 * Resolves a typed transition symbol against the current mode table.
 * Returns a fresh mode path so callers can assign it directly; desktop-only rows never match on mobile.
 */
export function symbolTransition(
  mode: PickerCurrentMode,
  ch: string,
  symbolFor: (action: PickerSymbolAction) => string,
  mobile: boolean,
): PickerModeKey[] | null {
  const row = SYMBOL_TRANSITIONS.find((candidate) =>
    candidate.from.includes(mode) &&
    !(candidate.desktopOnly && mobile) &&
    symbolFor(candidate.symbol) === ch);
  return row ? [...row.to] : null;
}
