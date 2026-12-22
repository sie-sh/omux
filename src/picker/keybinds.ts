export type PickerKeybindAction = "sort" | "rename" | "delete" | "swapNext" | "swapPrevious";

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

export function keybindLabel(spec: PickerKeybindSpec): string {
  const key = spec.key === "ArrowUp" ? "↑"
    : spec.key === "ArrowDown" ? "↓"
      : spec.key === "ArrowLeft" ? "←"
        : spec.key === "ArrowRight" ? "→"
          : spec.key === "Backspace" ? "Backspace"
            : spec.key === "Delete" ? "Delete"
              : spec.key === "Enter" ? "Enter"
                : spec.key === "Space" ? "Space"
                  : spec.key.length === 1 ? spec.key.toUpperCase() : spec.key;
  return [...spec.modifiers, key].join("+");
}

export function keybindHint(spec: Pick<PickerKeybindSpec, "modifiers" | "key">): string {
  const key = spec.key === "ArrowUp" ? "↑"
    : spec.key === "ArrowDown" ? "↓"
      : spec.key === "ArrowLeft" ? "←"
        : spec.key === "ArrowRight" ? "→"
          : spec.key === "Backspace" ? "⌫"
            : spec.key === "Delete" ? "del"
              : spec.key === "Enter" ? "↵"
                : spec.key === "Space" ? "space"
                  : spec.key.toLowerCase();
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
    if (!parsed.modifiers.every((modifier) => typeof modifier === "string" && allowed.includes(modifier as PickerKeybindModifier))) {
      return null;
    }
    return makeKeybindSpec(parsed.modifiers as PickerKeybindModifier[], parsed.key);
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

export const PICKER_KEYBIND_CONTROLS: PickerKeybindControl[] = [
  {
    action: "sort",
    name: "Sort",
    description: "Cycle tree, alphabetical, and recent sorting in the picker.",
    defaultOptionId: "alt-e",
    ctrlOptionId: "ctrl-e",
    options: [
      { id: "alt-e", label: "Alt+E", hint: "alt e", specs: [{ modifiers: ["Alt"], key: "E", hint: "alt e" }] },
      { id: "ctrl-e", label: "Ctrl+E", hint: "ctrl e", specs: [{ modifiers: ["Ctrl"], key: "E", hint: "ctrl e" }] },
      { id: "alt-s", label: "Alt+S", hint: "alt s", specs: [{ modifiers: ["Alt"], key: "S", hint: "alt s" }] },
    ],
  },
  {
    action: "rename",
    name: "Rename",
    description: "Rename the selected workspace or sidebar preset.",
    defaultOptionId: "ctrl-r",
    ctrlOptionId: "ctrl-r",
    options: [
      { id: "ctrl-r", label: "Ctrl+R", hint: "ctrl r", specs: [{ modifiers: ["Ctrl"], key: "R", hint: "ctrl r" }] },
      { id: "f2", label: "F2", hint: "f2", specs: [{ modifiers: [], key: "F2", hint: "f2" }] },
      { id: "alt-r", label: "Alt+R", hint: "alt r", specs: [{ modifiers: ["Alt"], key: "R", hint: "alt r" }] },
    ],
  },
  {
    action: "delete",
    name: "Delete",
    description: "Close the selected tab or delete the selected workspace/sidebar preset.",
    defaultOptionId: "ctrl-backspace",
    ctrlOptionId: "ctrl-backspace",
    options: [
      {
        id: "both",
        label: "Ctrl+Backspace + Alt+X",
        hint: "ctrl ⌫ / alt x",
        specs: [
          { modifiers: ["Ctrl"], key: "Backspace", hint: "ctrl ⌫" },
          { modifiers: ["Alt"], key: "X", hint: "alt x" },
        ],
      },
      { id: "ctrl-backspace", label: "Ctrl+Backspace", hint: "ctrl ⌫", specs: [{ modifiers: ["Ctrl"], key: "Backspace", hint: "ctrl ⌫" }] },
      { id: "alt-x", label: "Alt+X", hint: "alt x", specs: [{ modifiers: ["Alt"], key: "X", hint: "alt x" }] },
      { id: "shift-delete", label: "Shift+Delete", hint: "shift del", specs: [{ modifiers: ["Shift"], key: "Delete", hint: "shift del" }] },
    ],
  },
  {
    action: "swapNext",
    name: "Swap Next",
    description: "Swap the selected item with the next one (tabs move across workspaces).",
    defaultOptionId: "alt-down",
    ctrlOptionId: "ctrl-down",
    options: [
      { id: "alt-down", label: "Alt+↓", hint: "alt ↓", specs: [{ modifiers: ["Alt"], key: "ArrowDown", hint: "alt ↓" }] },
      { id: "ctrl-down", label: "Ctrl+↓", hint: "ctrl ↓", specs: [{ modifiers: ["Ctrl"], key: "ArrowDown", hint: "ctrl ↓" }] },
      { id: "ctrl-shift-down", label: "Ctrl+Shift+↓", hint: "ctrl shift ↓", specs: [{ modifiers: ["Ctrl", "Shift"], key: "ArrowDown", hint: "ctrl shift ↓" }] },
    ],
  },
  {
    action: "swapPrevious",
    name: "Swap Previous",
    description: "Swap the selected item with the previous one (tabs move across workspaces).",
    defaultOptionId: "alt-up",
    ctrlOptionId: "ctrl-up",
    options: [
      { id: "alt-up", label: "Alt+↑", hint: "alt ↑", specs: [{ modifiers: ["Alt"], key: "ArrowUp", hint: "alt ↑" }] },
      { id: "ctrl-up", label: "Ctrl+↑", hint: "ctrl ↑", specs: [{ modifiers: ["Ctrl"], key: "ArrowUp", hint: "ctrl ↑" }] },
      { id: "ctrl-shift-up", label: "Ctrl+Shift+↑", hint: "ctrl shift ↑", specs: [{ modifiers: ["Ctrl", "Shift"], key: "ArrowUp", hint: "ctrl shift ↑" }] },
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
  const optionId = storedOptionId === "default"
    ? control.defaultOptionId
    : storedOptionId === "ctrl"
      ? control.ctrlOptionId
      : storedOptionId;
  return control.options.find((option) => option.id === optionId) ??
    control.options.find((option) => option.id === control.defaultOptionId) ??
    control.options[0]!;
}
