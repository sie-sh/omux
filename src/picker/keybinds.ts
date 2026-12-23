import type { PickerKeybindAction } from "../base/picker-ids";

export type PickerKeybindModifier = "Alt" | "Ctrl" | "Shift" | "Meta";

export interface PickerKeybindSpec {
  modifiers: PickerKeybindModifier[];
  key: string;
  hint: string;
}

export interface PickerKeybindOption {
  id: string;
  label: string;
  specs: PickerKeybindSpec[];
  hint: string;
}

export interface PickerKeybindControl {
  action: PickerKeybindAction;
  name: string;
  description: string;
  options: PickerKeybindOption[];
  defaultOptionId: string;
  ctrlOptionId: string;
}

export type PickerKeybindChoice = "default" | "custom";

const CUSTOM_PREFIX = "custom:";

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  Backspace: "Backspace", Delete: "Delete", Enter: "Enter", Space: "Space",
};
const KEY_HINTS: Record<string, string> = {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  Backspace: "⌫", Delete: "del", Enter: "↵", Space: "space",
};

export function keybindLabel(spec: PickerKeybindSpec): string {
  const key = KEY_LABELS[spec.key] ?? (spec.key.length === 1 ? spec.key.toUpperCase() : spec.key);
  return [...spec.modifiers, key].join("+");
}

export function keybindHint(spec: Pick<PickerKeybindSpec, "modifiers" | "key">): string {
  const key = KEY_HINTS[spec.key] ?? spec.key.toLowerCase();
  return [...spec.modifiers.map((modifier) => modifier.toLowerCase()), key].join(" ");
}

export function makeKeybindSpec(modifiers: PickerKeybindModifier[], key: string): PickerKeybindSpec {
  const spec = { modifiers: [...modifiers], key };
  return { ...spec, hint: keybindHint(spec) };
}

export function customKeybindId(spec: PickerKeybindSpec): string {
  return `${CUSTOM_PREFIX}${JSON.stringify({ modifiers: spec.modifiers, key: spec.key })}`;
}

export function parseCustomKeybind(id: string | undefined): PickerKeybindSpec | null {
  if (!id?.startsWith(CUSTOM_PREFIX)) return null;
  try {
    const parsed = JSON.parse(id.slice(CUSTOM_PREFIX.length)) as { modifiers?: unknown; key?: unknown };
    if (!Array.isArray(parsed.modifiers) || typeof parsed.key !== "string" || parsed.key.length === 0) return null;
    const allowed: PickerKeybindModifier[] = ["Alt", "Ctrl", "Shift", "Meta"];
    const valid = parsed.modifiers.every((modifier) => typeof modifier === "string" && allowed.includes(modifier as PickerKeybindModifier));
    return valid ? makeKeybindSpec(parsed.modifiers as PickerKeybindModifier[], parsed.key) : null;
  } catch {
    return null;
  }
}

export function pickerKeybindChoice(action: PickerKeybindAction, storedOptionId?: string): PickerKeybindChoice {
  const control = PICKER_KEYBIND_CONTROLS.find((item) => item.action === action);
  if (!control || !storedOptionId || storedOptionId === "default") return "default";
  if (storedOptionId === "ctrl" || storedOptionId === control.ctrlOptionId) return "custom";
  if (storedOptionId.startsWith(CUSTOM_PREFIX)) return "custom";
  if (storedOptionId === control.defaultOptionId) return "default";
  return "custom";
}

function keybindOption(
  id: string,
  ...specs: Array<[PickerKeybindModifier[], string]>
): PickerKeybindOption {
  const built = specs.map(([modifiers, key]) => makeKeybindSpec(modifiers, key));
  return {
    id,
    label: built.map(keybindLabel).join(" + "),
    hint: built.map((spec) => spec.hint).join(" / "),
    specs: built,
  };
}

export const PICKER_KEYBIND_CONTROLS: PickerKeybindControl[] = [
  {
    action: "sort", name: "Sort", description: "Cycle tree, alphabetical, and recent sorting in the picker.",
    defaultOptionId: "alt-e", ctrlOptionId: "ctrl-e",
    options: [
      keybindOption("alt-e", [["Alt"], "E"]),
      keybindOption("ctrl-e", [["Ctrl"], "E"]),
      keybindOption("alt-s", [["Alt"], "S"]),
    ],
  },
  {
    action: "rename", name: "Rename", description: "Rename the selected workspace or sidebar preset.",
    defaultOptionId: "ctrl-r", ctrlOptionId: "ctrl-r",
    options: [
      keybindOption("ctrl-r", [["Ctrl"], "R"]),
      keybindOption("f2", [[], "F2"]),
      keybindOption("alt-r", [["Alt"], "R"]),
    ],
  },
  {
    action: "delete", name: "Delete",
    description: "Close the selected tab or delete the selected workspace/sidebar preset.",
    defaultOptionId: "ctrl-backspace", ctrlOptionId: "ctrl-backspace",
    options: [
      keybindOption("both", [["Ctrl"], "Backspace"], [["Alt"], "X"]),
      keybindOption("ctrl-backspace", [["Ctrl"], "Backspace"]),
      keybindOption("alt-x", [["Alt"], "X"]),
      keybindOption("shift-delete", [["Shift"], "Delete"]),
    ],
  },
  {
    action: "swapNext", name: "Swap Next",
    description: "Swap the selected item with the next one (tabs move across workspaces).",
    defaultOptionId: "alt-down", ctrlOptionId: "ctrl-down",
    options: [
      keybindOption("alt-down", [["Alt"], "ArrowDown"]),
      keybindOption("ctrl-down", [["Ctrl"], "ArrowDown"]),
      keybindOption("ctrl-shift-down", [["Ctrl", "Shift"], "ArrowDown"]),
    ],
  },
  {
    action: "swapPrevious", name: "Swap Previous",
    description: "Swap the selected item with the previous one (tabs move across workspaces).",
    defaultOptionId: "alt-up", ctrlOptionId: "ctrl-up",
    options: [
      keybindOption("alt-up", [["Alt"], "ArrowUp"]),
      keybindOption("ctrl-up", [["Ctrl"], "ArrowUp"]),
      keybindOption("ctrl-shift-up", [["Ctrl", "Shift"], "ArrowUp"]),
    ],
  },
];

export function resolvePickerKeybind(
  action: PickerKeybindAction,
  storedOptionId?: string,
): PickerKeybindOption {
  const control = PICKER_KEYBIND_CONTROLS.find((item) => item.action === action);
  if (!control) throw new Error(`Unknown picker keybind action: ${action}`);
  const custom = parseCustomKeybind(storedOptionId);
  if (custom && storedOptionId) {
    return {
      id: storedOptionId,
      label: keybindLabel(custom),
      hint: custom.hint,
      specs: [custom],
    };
  }
  const optionId = storedOptionId === "default" ? control.defaultOptionId
    : storedOptionId === "ctrl" ? control.ctrlOptionId : storedOptionId;
  return control.options.find((option) => option.id === optionId) ??
    control.options.find((option) => option.id === control.defaultOptionId) ??
    control.options[0]!;
}
