import type { OmuxSettings } from "../base/data";
import type { PickerKeybindAction, PickerSymbolAction } from "../base/picker-ids";
import { ACTION_TOGGLES, RIBBON_ACTION_IDS, actionToggle } from "../core/actions";
import { PICKER_KEYBIND_CONTROLS } from "../picker/keybinds";
import {
  PICKER_SYMBOL_CONTROLS,
  normalizePickerSymbol,
  pickerSymbolDefault,
} from "../picker/symbols";

export function defaultOmuxSettings(): OmuxSettings {
  return {
    uniqueSidebarPanes: true,
    saveSidebarWidth: false,
    captureSidebarOpenState: true,
    closeEmptyWorkspaces: true,
    showNavigationHud: true,
    minimalStatusBar: false,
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

function normalizeCommandActions(raw: unknown): Record<string, boolean> {
  const input = booleanMap(raw);
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(input)) {
    const toggle = actionToggle(key);
    if (toggle) out[toggle.id] = value;
  }
  const known = new Set(ACTION_TOGGLES.map((toggle) => toggle.id));
  for (const key of Object.keys(out)) {
    if (!known.has(key)) delete out[key];
  }
  return out;
}

function normalizeRibbonItems(raw: unknown): Record<string, boolean> {
  const input = booleanMap(raw);
  const out: Record<string, boolean> = {};
  const known = new Set(RIBBON_ACTION_IDS);
  for (const [key, value] of Object.entries(input)) {
    if (known.has(key)) out[key] = value;
  }
  return out;
}

function normalizePickerKeybinds(raw: unknown): Partial<Record<PickerKeybindAction, string>> | undefined {
  const input = stringMap(raw);
  const out: Partial<Record<PickerKeybindAction, string>> = {};
  const known = new Set(PICKER_KEYBIND_CONTROLS.map((control) => control.action));
  let any = false;
  for (const [key, value] of Object.entries(input)) {
    if (known.has(key as PickerKeybindAction)) {
      out[key as PickerKeybindAction] = value;
      any = true;
    }
  }
  return any ? out : undefined;
}

function normalizePickerSymbols(raw: unknown): Partial<Record<PickerSymbolAction, string>> {
  const input = stringMap(raw);
  const out: Partial<Record<PickerSymbolAction, string>> = {};
  const known = new Set(PICKER_SYMBOL_CONTROLS.map((control) => control.action));
  for (const [key, value] of Object.entries(input)) {
    if (known.has(key as PickerSymbolAction)) {
      const action = key as PickerSymbolAction;
      out[action] = normalizePickerSymbol(value, pickerSymbolDefault(action));
    }
  }
  return out;
}

export function normalizeSettings(raw: unknown): OmuxSettings {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const defaults = defaultOmuxSettings();
  const unique = typeof src.uniqueSidebarPanes === "boolean"
    ? src.uniqueSidebarPanes
    : typeof src.autoSelectSidebarWithPane === "boolean"
      ? src.autoSelectSidebarWithPane
      : defaults.uniqueSidebarPanes;
  const saveWidth = typeof src.saveSidebarWidth === "boolean"
    ? src.saveSidebarWidth
    : typeof src.saveSidebarDimensions === "boolean"
      ? src.saveSidebarDimensions
      : defaults.saveSidebarWidth;
  const out: OmuxSettings = {
    ...defaults,
    uniqueSidebarPanes: unique,
    saveSidebarWidth: saveWidth,
    captureSidebarOpenState: typeof src.captureSidebarOpenState === "boolean"
      ? src.captureSidebarOpenState
      : defaults.captureSidebarOpenState,
    closeEmptyWorkspaces: typeof src.closeEmptyWorkspaces === "boolean"
      ? src.closeEmptyWorkspaces
      : defaults.closeEmptyWorkspaces,
    showNavigationHud: typeof src.showNavigationHud === "boolean"
      ? src.showNavigationHud
      : defaults.showNavigationHud,
    minimalStatusBar: src.minimalStatusBar === true,
    debugLogging: src.debugLogging === true,
    pickerSymbols: normalizePickerSymbols(src.pickerSymbols),
    commandActions: normalizeCommandActions(src.commandActions),
    ribbonItems: normalizeRibbonItems(src.ribbonItems),
  };
  const pickerKeybinds = normalizePickerKeybinds(src.pickerKeybinds);
  if (pickerKeybinds) out.pickerKeybinds = pickerKeybinds;
  return out;
}
