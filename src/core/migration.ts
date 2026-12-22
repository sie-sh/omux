import type {
  OmuxData,
  OmuxSettings,
  SidebarPreset,
  SidebarsState,
  WorkspaceItem,
  WorkspacesState,
} from "../types";
import { hasOwn } from "./utils";
import { canonicalizeSidebarPreset } from "./sidebars";
import { canonicalizeWorkspaceItem } from "./workspaces";

export const OMUX_DATA_VERSION = 3;

export function defaultOmuxSettings(): OmuxSettings {
  return {
    uniqueSidebarPanes: true,
    saveSidebarWidth: false,
    captureSidebarOpenState: true,
    showNavigationHud: true,
    debugLogging: false,
    pickerSymbols: {},
    commandActions: {},
    ribbonItems: {},
  };
}

function booleanMap(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "boolean") out[key] = value;
  }
  return out;
}

function stringMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function migrateSettings(raw: unknown): OmuxSettings {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const defaults = defaultOmuxSettings();
  const unique =
    typeof src.uniqueSidebarPanes === "boolean"
      ? src.uniqueSidebarPanes
      : typeof src.autoSelectSidebarWithPane === "boolean"
        ? src.autoSelectSidebarWithPane
        : defaults.uniqueSidebarPanes;
  const saveWidth =
    typeof src.saveSidebarWidth === "boolean"
      ? src.saveSidebarWidth
      : typeof src.saveSidebarDimensions === "boolean"
        ? src.saveSidebarDimensions
        : defaults.saveSidebarWidth;
  const out: OmuxSettings = {
    ...defaults,
    uniqueSidebarPanes: unique,
    saveSidebarWidth: saveWidth,
    captureSidebarOpenState:
      typeof src.captureSidebarOpenState === "boolean"
        ? src.captureSidebarOpenState
        : defaults.captureSidebarOpenState,
    showNavigationHud:
      typeof src.showNavigationHud === "boolean"
        ? src.showNavigationHud
        : defaults.showNavigationHud,
    debugLogging: src.debugLogging === true,
    commandActions: booleanMap(src.commandActions),
    ribbonItems: booleanMap(src.ribbonItems),
  };
  if (src.pickerKeybinds && typeof src.pickerKeybinds === "object" && !Array.isArray(src.pickerKeybinds)) {
    out.pickerKeybinds = { ...(src.pickerKeybinds as Record<string, string>) };
  }
  out.pickerSymbols = stringMap(src.pickerSymbols);
  return out;
}

function stringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && !out.includes(item)) out.push(item);
  }
  return out;
}

function migrateWorkspaces(raw: unknown): WorkspacesState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const rawItems = src.items && typeof src.items === "object" && !Array.isArray(src.items)
    ? src.items as Record<string, unknown>
    : {};
  const items: Record<string, WorkspaceItem> = {};
  for (const [name, item] of Object.entries(rawItems)) {
    if (!name) continue;
    items[name] = canonicalizeWorkspaceItem(item);
  }
  const names = Object.keys(items);
  if (names.length === 0) return undefined;
  const active = typeof src.active === "string" && hasOwn(items, src.active)
    ? src.active
    : names[0]!;
  const recent = stringList(src.recent);
  return { active, items, ...(recent ? { recent } : {}) };
}

function migrateSidebars(
  raw: unknown,
  legacyRecency: unknown,
): SidebarsState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const rawPresets = src.presets && typeof src.presets === "object" && !Array.isArray(src.presets)
    ? src.presets as Record<string, unknown>
    : {};
  const presets: Record<string, SidebarPreset> = {};
  for (const [name, preset] of Object.entries(rawPresets)) {
    if (name) presets[name] = canonicalizeSidebarPreset(preset);
  }
  const names = Object.keys(presets);
  const active = typeof src.active === "string" && hasOwn(presets, src.active)
    ? src.active
    : names[0] ?? "";
  const recent = stringList(src.recent) ?? stringList(legacyRecency);
  const mobile = src.mobile ? canonicalizeSidebarPreset(src.mobile) : undefined;
  if (names.length === 0 && !mobile) return undefined;
  return {
    active,
    presets,
    ...(recent ? { recent } : {}),
    ...(mobile ? { mobile } : {}),
  };
}

function migrateToV2(state: Record<string, unknown>): void {
  state.settings = migrateSettings(state.settings);
  const workspaces = migrateWorkspaces(state.workspaces);
  if (workspaces) state.workspaces = workspaces;
  else delete state.workspaces;
  const sidebars = migrateSidebars(state.sidebars, state.sidebarPresetRecency);
  if (sidebars) state.sidebars = sidebars;
  else delete state.sidebars;
  const paneRecency = stringList(state.paneRecency);
  if (paneRecency) state.paneRecency = paneRecency;
  else delete state.paneRecency;
  const sideRecency = Array.isArray(state.sidebarSideRecency)
    ? state.sidebarSideRecency.filter((side): side is "left" | "right" => side === "left" || side === "right")
    : undefined;
  if (sideRecency) state.sidebarSideRecency = sideRecency;
  else delete state.sidebarSideRecency;
  delete state.sidebarPresetRecency;
}

function migrateToV3(state: Record<string, unknown>): void {
  state.settings = migrateSettings(state.settings);
}

const MIGRATIONS: Record<number, (state: Record<string, unknown>) => void> = {
  2: migrateToV2,
  3: migrateToV3,
};

export function migrateOmuxData(raw: unknown): OmuxData {
  if (raw === null || raw === undefined) {
    return { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("omux: plugin data is not an object");
  }
  const src = raw as Record<string, unknown>;
  const storedVersion = typeof src.version === "number" && Number.isFinite(src.version)
    ? Math.max(0, Math.floor(src.version))
    : 0;
  if (storedVersion > OMUX_DATA_VERSION) {
    throw new Error(`omux: unsupported data version ${storedVersion}`);
  }
  const state: Record<string, unknown> = { ...src };
  if (storedVersion < OMUX_DATA_VERSION) {
    if (storedVersion < 2) migrateToV2(state);
    for (let version = storedVersion + 1; version <= OMUX_DATA_VERSION; version += 1) {
      if (version > 2) MIGRATIONS[version]?.(state);
    }
  } else if (!state.settings) {
    state.settings = defaultOmuxSettings();
  }
  state.version = OMUX_DATA_VERSION;
  return state as unknown as OmuxData;
}
