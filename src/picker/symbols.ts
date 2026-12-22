export type PickerSymbolAction =
  | "actions"
  | "workspace"
  | "sidebar"
  | "workspacesOnly"
  | "individual";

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
    action: "workspacesOnly",
    name: "Workspaces only symbol",
    description: "Symbol typed inside workspace mode for workspaces only.",
    defaultSymbol: "#",
  },
  {
    action: "individual",
    name: "Individual symbol",
    description: "Symbol typed inside workspace or sidebar mode for individual tabs or panes.",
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
