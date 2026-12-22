export type PickerSymbolAction = "actions" | "workspace" | "sidebar" | "entities" | "items";

export interface PickerSymbolControl {
  action: PickerSymbolAction;
  name: string;
  description: string;
  defaultSymbol: string;
}

export const PICKER_SYMBOL_CONTROLS: PickerSymbolControl[] = [
  {
    action: "actions",
    name: "Actions symbol",
    description: "Symbol typed in the picker to open actions mode.",
    defaultSymbol: ">",
  },
  {
    action: "workspace",
    name: "Workspace symbol",
    description: "Symbol typed in the picker to open workspace mode.",
    defaultSymbol: "@",
  },
  {
    action: "sidebar",
    name: "Sidebar symbol",
    description: "Symbol typed in the picker to open sidebar mode.",
    defaultSymbol: "!",
  },
  {
    action: "entities",
    name: "Spaces / presets symbol",
    description: "Symbol typed inside workspace or sidebar mode for spaces or presets.",
    defaultSymbol: "#",
  },
  {
    action: "items",
    name: "Tabs / panes symbol",
    description: "Symbol typed inside workspace or sidebar mode for tabs or panes.",
    defaultSymbol: "$",
  },
];

export function pickerSymbolDefault(action: PickerSymbolAction): string {
  return PICKER_SYMBOL_CONTROLS.find((control) => control.action === action)?.defaultSymbol ?? ">";
}

export function normalizePickerSymbol(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return Array.from(trimmed)[0] ?? fallback;
}
