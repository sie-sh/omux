export type PickerKeybindAction = "sort" | "rename" | "delete" | "moveUp" | "moveDown";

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
}

export const PICKER_KEYBIND_CONTROLS: PickerKeybindControl[] = [
  {
    action: "sort",
    name: "Sort",
    description: "Toggle recent/alphabetical sorting in the picker.",
    defaultOptionId: "alt-e",
    options: [
      {
        id: "alt-e",
        label: "Alt+E",
        hint: "alt e",
        specs: [{ modifiers: ["Alt"], key: "E", hint: "alt e" }],
      },
      {
        id: "ctrl-e",
        label: "Ctrl+E",
        hint: "ctrl e",
        specs: [{ modifiers: ["Ctrl"], key: "E", hint: "ctrl e" }],
      },
      {
        id: "alt-s",
        label: "Alt+S",
        hint: "alt s",
        specs: [{ modifiers: ["Alt"], key: "S", hint: "alt s" }],
      },
    ],
  },
  {
    action: "rename",
    name: "Rename",
    description: "Rename the selected workspace or sidebar preset.",
    defaultOptionId: "ctrl-r",
    options: [
      {
        id: "ctrl-r",
        label: "Ctrl+R",
        hint: "ctrl r",
        specs: [{ modifiers: ["Ctrl"], key: "R", hint: "ctrl r" }],
      },
      {
        id: "f2",
        label: "F2",
        hint: "f2",
        specs: [{ modifiers: [], key: "F2", hint: "f2" }],
      },
      {
        id: "alt-r",
        label: "Alt+R",
        hint: "alt r",
        specs: [{ modifiers: ["Alt"], key: "R", hint: "alt r" }],
      },
    ],
  },
  {
    action: "delete",
    name: "Delete",
    description: "Close the selected tab or delete the selected workspace/sidebar preset.",
    defaultOptionId: "ctrl-backspace",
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
      {
        id: "ctrl-backspace",
        label: "Ctrl+Backspace",
        hint: "ctrl ⌫",
        specs: [{ modifiers: ["Ctrl"], key: "Backspace", hint: "ctrl ⌫" }],
      },
      {
        id: "alt-x",
        label: "Alt+X",
        hint: "alt x",
        specs: [{ modifiers: ["Alt"], key: "X", hint: "alt x" }],
      },
      {
        id: "shift-delete",
        label: "Shift+Delete",
        hint: "shift del",
        specs: [{ modifiers: ["Shift"], key: "Delete", hint: "shift del" }],
      },
    ],
  },
  {
    action: "moveUp",
    name: "Move Up",
    description: "Move the selected item up (tabs move across workspaces).",
    defaultOptionId: "alt-up",
    options: [
      {
        id: "alt-up",
        label: "Alt+↑",
        hint: "alt ↑",
        specs: [{ modifiers: ["Alt"], key: "ArrowUp", hint: "alt ↑" }],
      },
      {
        id: "ctrl-up",
        label: "Ctrl+↑",
        hint: "ctrl ↑",
        specs: [{ modifiers: ["Ctrl"], key: "ArrowUp", hint: "ctrl ↑" }],
      },
      {
        id: "ctrl-shift-up",
        label: "Ctrl+Shift+↑",
        hint: "ctrl shift ↑",
        specs: [{ modifiers: ["Ctrl", "Shift"], key: "ArrowUp", hint: "ctrl shift ↑" }],
      },
    ],
  },
  {
    action: "moveDown",
    name: "Move Down",
    description: "Move the selected item down (tabs move across workspaces).",
    defaultOptionId: "alt-down",
    options: [
      {
        id: "alt-down",
        label: "Alt+↓",
        hint: "alt ↓",
        specs: [{ modifiers: ["Alt"], key: "ArrowDown", hint: "alt ↓" }],
      },
      {
        id: "ctrl-down",
        label: "Ctrl+↓",
        hint: "ctrl ↓",
        specs: [{ modifiers: ["Ctrl"], key: "ArrowDown", hint: "ctrl ↓" }],
      },
      {
        id: "ctrl-shift-down",
        label: "Ctrl+Shift+↓",
        hint: "ctrl shift ↓",
        specs: [{ modifiers: ["Ctrl", "Shift"], key: "ArrowDown", hint: "ctrl shift ↓" }],
      },
    ],
  },
];

export function resolvePickerKeybind(
  action: PickerKeybindAction,
  storedOptionId?: string,
): PickerKeybindOption {
  const control = PICKER_KEYBIND_CONTROLS.find((item) => item.action === action);
  if (!control) throw new Error(`Unknown picker keybind action: ${action}`);
  return (
    control.options.find((option) => option.id === storedOptionId) ??
    control.options.find((option) => option.id === control.defaultOptionId) ??
    control.options[0]!
  );
}
