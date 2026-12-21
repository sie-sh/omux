import type {
  OmuxData,
  OmuxSettings,
  OwnedWorkspace,
  OwnedWorkspacesState,
} from "../types";
import { hasOwn } from "../utils";
import { debugLog } from "../debug";
import { migrateSidebarPreset } from "./sidebars/migrate";
import type { SidebarPreset } from "./sidebars/schema";
import { migrateWorkspaceTree, resolveActiveLeafId } from "./workspaces";

export const OMUX_DATA_VERSION = 1;

function migrateSettings(raw: unknown): OmuxSettings {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const { autoSelectSidebarWithPane, ...rest } = src;
  return {
    ...rest,
    uniqueSidebarPanes:
      typeof rest.uniqueSidebarPanes === "boolean"
        ? rest.uniqueSidebarPanes
        : typeof autoSelectSidebarWithPane === "boolean"
          ? autoSelectSidebarWithPane
          : true,
    saveSidebarDimensions:
      typeof rest.saveSidebarDimensions === "boolean"
        ? rest.saveSidebarDimensions
        : false,
    captureSidebarOpenState:
      typeof rest.captureSidebarOpenState === "boolean"
        ? rest.captureSidebarOpenState
        : true,
    debugLogging: rest.debugLogging === true,
  } as OmuxSettings;
}

function stringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && !out.includes(item)) out.push(item);
  }
  return out;
}

function migrateSidebars(raw: unknown): OmuxData["sidebars"] | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const rawPresets = src.presets && typeof src.presets === "object" && !Array.isArray(src.presets)
    ? src.presets as Record<string, unknown>
    : {};
  const presets: Record<string, SidebarPreset> = {};
  for (const [name, preset] of Object.entries(rawPresets)) {
    if (name) presets[name] = migrateSidebarPreset(preset);
  }
  const active =
    typeof src.active === "string" && hasOwn(presets, src.active)
      ? src.active
      : Object.keys(presets)[0] ?? "";
  const mobile = src.mobile ? migrateSidebarPreset(src.mobile) : undefined;
  return {
    active,
    presets,
    ...(mobile ? { mobile } : {}),
  };
}

function migrateWorkspaces(raw: unknown): OwnedWorkspacesState | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const rawItems = src.items && typeof src.items === "object" && !Array.isArray(src.items)
    ? src.items as Record<string, unknown>
    : {};
  const items: Record<string, OwnedWorkspace> = {};
  for (const [name, rawOwned] of Object.entries(rawItems)) {
    if (!rawOwned || typeof rawOwned !== "object" || Array.isArray(rawOwned)) continue;
    const owned = rawOwned as Record<string, unknown>;
    const tree = migrateWorkspaceTree(owned.main ?? owned.tree);
    const activeLeafId = resolveActiveLeafId(
      tree,
      typeof owned.activeLeafId === "string" ? owned.activeLeafId : undefined,
    );
    items[name] = { main: tree, ...(activeLeafId ? { activeLeafId } : {}) };
  }
  const names = Object.keys(items);
  if (names.length === 0) return undefined;
  const active =
    typeof src.active === "string" && hasOwn(items, src.active)
      ? src.active
      : names[0] ?? "default";
  const recent = stringList(src.recent);
  return {
    active,
    items,
    ...(recent ? { recent } : {}),
  };
}

function migrateToV1(state: Record<string, unknown>): void {
  state.settings = migrateSettings(state.settings);
  const sidebars = migrateSidebars(state.sidebars);
  if (sidebars) state.sidebars = sidebars;
  else delete state.sidebars;
  const workspaces = migrateWorkspaces(state.workspaces);
  if (workspaces) state.workspaces = workspaces;
  else delete state.workspaces;
  const paneRecency = stringList(state.paneRecency);
  if (paneRecency) state.paneRecency = paneRecency;
  else delete state.paneRecency;
  const presetRecency = stringList(state.sidebarPresetRecency);
  if (presetRecency) state.sidebarPresetRecency = presetRecency;
  else delete state.sidebarPresetRecency;
  const sideRecency = Array.isArray(state.sidebarSideRecency)
    ? state.sidebarSideRecency.filter((side): side is "left" | "right" => side === "left" || side === "right")
    : undefined;
  if (sideRecency) state.sidebarSideRecency = sideRecency;
  else delete state.sidebarSideRecency;
}

const DATA_MIGRATIONS: Record<number, (state: Record<string, unknown>) => void> = {
  1: migrateToV1,
};

export function migrateOmuxData(raw: unknown): OmuxData {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const sourceVersion =
    typeof src.version === "number" && Number.isFinite(src.version)
      ? Math.max(0, Math.floor(src.version))
      : 0;
  const state: Record<string, unknown> = { ...src };
  debugLog("migration", "start", () => ({
    sourceVersion,
    targetVersion: OMUX_DATA_VERSION,
    keys: Object.keys(src),
  }));
  for (let version = sourceVersion + 1; version <= OMUX_DATA_VERSION; version++) {
    debugLog("migration", "apply step", () => ({ version }));
    DATA_MIGRATIONS[version]?.(state);
  }
  state.version = OMUX_DATA_VERSION;
  debugLog("migration", "complete", () => ({
    version: state.version,
    workspaces: state.workspaces && typeof state.workspaces === "object" && "items" in state.workspaces && state.workspaces.items && typeof state.workspaces.items === "object"
      ? Object.keys(state.workspaces.items).length
      : 0,
    sidebars: state.sidebars && typeof state.sidebars === "object" && "presets" in state.sidebars && state.sidebars.presets && typeof state.sidebars.presets === "object"
      ? Object.keys(state.sidebars.presets).length
      : 0,
  }));
  return state as unknown as OmuxData;
}
