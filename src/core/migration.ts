import type {
  OmuxData,
  OmuxSettings,
  SidebarPreset,
  SidebarsState,
  WorkspaceItem,
  WorkspacesState,
} from "../base/data";
import { hasOwn, isUnsafeRecordKey } from "./utils";
import { canonicalizeSidebarPreset } from "./sidebars";
import { canonicalizeWorkspaceItem } from "./workspaces";
import { defaultOmuxSettings, normalizeSettings } from "../settings/model";

export { defaultOmuxSettings };
export const OMUX_DATA_VERSION = 4;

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
    if (isUnsafeRecordKey(name)) throw new Error("omux: unsafe workspace key");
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
    if (!name) continue;
    if (isUnsafeRecordKey(name)) throw new Error("omux: unsafe sidebar preset key");
    presets[name] = canonicalizeSidebarPreset(preset);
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
  state.settings = normalizeSettings(state.settings);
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
  state.settings = normalizeSettings(state.settings);
}

function migrateToV4(state: Record<string, unknown>): void {
  state.settings = normalizeSettings(state.settings);
}

const MIGRATIONS: Record<number, (state: Record<string, unknown>) => void> = {
  2: migrateToV2,
  3: migrateToV3,
  4: migrateToV4,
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
  state.settings = normalizeSettings(state.settings);
  state.version = OMUX_DATA_VERSION;
  return state as unknown as OmuxData;
}
