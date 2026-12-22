import { FuzzyMatch, FuzzySuggestModal, Platform, setIcon } from "obsidian";
import type OmuxPlugin from "../main";
import type { PaneOption, SidebarPreset } from "../types";
import { collectSidebarViewTypes, paneIcon, paneLabel } from "../core/sidebars";
import {
  ACTIONS,
  ACTION_GROUP_HEADINGS,
  ACTION_GROUP_ORDER,
  actionMenuLabel,
  commandIdForAction,
  type ActionGroup,
} from "../core/actions";
import {
  PICKER_KEYBIND_CONTROLS,
  resolvePickerKeybind,
  type PickerKeybindAction,
} from "./keybinds";
import type { PickerSymbolAction } from "./symbols";
import { NameModal } from "../ui/name-modal";
import { debugLog } from "../logging";

export type PickerModeKey =
  | "actions"
  | "workspace"
  | "spaces"
  | "tabs"
  | "sidebar"
  | "presets"
  | "panes";

export interface UnifiedPickerOptions {
  initialModes?: PickerModeKey[];
  moveTab?: boolean;
}

type ItemKind =
  | "workspace"
  | "tab"
  | "preset"
  | "pane"
  | "availablePane"
  | "action"
  | "newWorkspace"
  | "newPreset"
  | "createWorkspace"
  | "createPreset";

interface PickItem {
  kind: ItemKind;
  label: string;
  workspaceName?: string;
  tabIndex?: number;
  tabId?: string;
  presetName?: string;
  viewType?: string;
  pane?: PaneOption;
  icon?: string;
  actionId?: string;
  group?: ActionGroup;
  groupHeading?: string;
  active?: boolean;
  indent?: number;
  queryName?: string;
}

interface ChooserLike<T> {
  selectedItem: number;
  values?: FuzzyMatch<T>[] | null;
  setSelectedItem?(index: number, evt: unknown): void;
}

interface PickerHint {
  command: string;
  purpose: string;
}

interface PickerAvailableActions {
  sort: boolean;
  swap: boolean;
  rename: boolean;
  delete: boolean;
  newPane: boolean;
}

interface PickerInternals {
  updateSuggestions?: () => void;
  chooser?: ChooserLike<PickItem>;
}

const BASE_SYMBOLS: Array<{ action: PickerSymbolAction; label: string }> = [
  { action: "actions", label: "actions" },
  { action: "workspace", label: "workspace" },
  { action: "sidebar", label: "sidebar" },
];

function presetPaneTypes(preset: SidebarPreset | undefined): string[] {
  const out: string[] = [];
  for (const view of [
    ...collectSidebarViewTypes(preset?.surfaces.left.root),
    ...collectSidebarViewTypes(preset?.surfaces.right.root),
  ]) {
    if (!out.includes(view)) out.push(view);
  }
  return out;
}

export class UnifiedPickerModal extends FuzzySuggestModal<PickItem> {
  private modeStack: PickerModeKey[];
  private moveTab: boolean;
  private sortMode: "tree" | "recent" | "alphabetical" = "tree";
  private breadcrumbPathEl: HTMLElement | null = null;
  private symbolsEl: HTMLElement | null = null;
  private inputListener: (() => void) | null = null;
  private keyListener: ((evt: KeyboardEvent) => void) | null = null;
  private pointerListener: (() => void) | null = null;
  private selectionSyncTimer: number | null = null;
  private instructionSignature = "";
  private readyUnsubscribe: (() => void) | null = null;

  constructor(private plugin: OmuxPlugin, options: UnifiedPickerOptions = {}) {
    super(plugin.app);
    this.modeStack = [...(options.initialModes ?? [])];
    this.moveTab = options.moveTab === true;
    this.setPlaceholder("Go anywhere…");
    this.emptyStateText = plugin.isReady() ? "No workspaces" : "Loading...";
    this.registerScopeKeys();
    this.updateInstructions();
  }

  private registerScopeKeys(): void {
    for (const control of PICKER_KEYBIND_CONTROLS) {
      const option = resolvePickerKeybind(control.action, this.plugin.getPickerKeybind(control.action));
      for (const spec of option.specs) {
        this.scope.register(spec.modifiers, spec.key, () => {
          this.runKeybindAction(control.action);
          return false;
        });
      }
    }
  }

  private runKeybindAction(action: PickerKeybindAction): void {
    const available = this.availableActions(this.getSelectedItem(), this.currentMode());
    switch (action) {
      case "sort": {
        if (!available.sort) return;
        const selected = this.getSelectedItem();
        this.sortMode = this.sortMode === "tree"
          ? "alphabetical"
          : this.sortMode === "alphabetical"
            ? "recent"
            : "tree";
        this.updateModeUi();
        this.refreshList(selected ? this.itemKey(selected) : undefined);
        return;
      }
      case "rename":
        if (available.rename) this.renameSelected();
        return;
      case "delete":
        if (available.delete) this.deleteSelected();
        return;
      case "swapNext":
        if (available.swap) this.swapSelected(1);
        return;
      case "swapPrevious":
        if (available.swap) this.swapSelected(-1);
        return;
    }
  }

  onOpen(): void {
    super.onOpen();
    if (!Platform.isMobile) this.plugin.sidebars.refreshPaneVisuals();
    debugLog("picker", "open", () => ({ modes: this.modeStack, moveTab: this.moveTab }));
    const promptEl = (this.inputEl.closest(".prompt") as HTMLElement | null) ?? this.modalEl;
    if (promptEl) {
      const breadcrumb = document.createElement("div");
      breadcrumb.className = "omux-picker-breadcrumb";
      const path = document.createElement("span");
      path.className = "omux-picker-breadcrumb-path";
      const symbols = document.createElement("span");
      symbols.className = "omux-picker-symbols";
      breadcrumb.appendChild(path);
      breadcrumb.appendChild(symbols);
      promptEl.insertBefore(breadcrumb, promptEl.firstChild);
      this.breadcrumbPathEl = path;
      this.symbolsEl = symbols;
    }
    this.inputListener = () => {
      this.handleInput();
      this.scheduleInstructionUpdate();
    };
    this.keyListener = (evt) => {
      this.handleKeyDown(evt);
      this.scheduleInstructionUpdate();
    };
    this.pointerListener = () => this.scheduleInstructionUpdate();
    this.inputEl.addEventListener("input", this.inputListener);
    this.inputEl.addEventListener("keydown", this.keyListener, true);
    this.modalEl.addEventListener("mousemove", this.pointerListener, true);
    this.updateModeUi();
    this.scheduleInstructionUpdate();
    if (!this.plugin.isReady()) {
      this.readyUnsubscribe = this.plugin.onReady(() => {
        this.readyUnsubscribe = null;
        if (!Platform.isMobile) this.plugin.sidebars.refreshPaneVisuals();
        this.updateModeUi();
        this.refreshList();
      });
    }
  }

  onClose(): void {
    this.readyUnsubscribe?.();
    this.readyUnsubscribe = null;
    if (this.inputEl && this.inputListener) this.inputEl.removeEventListener("input", this.inputListener);
    if (this.inputEl && this.keyListener) this.inputEl.removeEventListener("keydown", this.keyListener, true);
    if (this.pointerListener) this.modalEl.removeEventListener("mousemove", this.pointerListener, true);
    if (this.selectionSyncTimer !== null) {
      window.clearTimeout(this.selectionSyncTimer);
      this.selectionSyncTimer = null;
    }
    this.inputListener = null;
    this.keyListener = null;
    this.pointerListener = null;
    this.instructionSignature = "";
    this.breadcrumbPathEl?.parentElement?.remove();
    this.breadcrumbPathEl = null;
    this.symbolsEl = null;
    super.onClose();
  }

  private currentMode(): "base" | PickerModeKey {
    return this.modeStack[this.modeStack.length - 1] ?? "base";
  }

  private symbol(action: PickerSymbolAction): string {
    return this.plugin.getPickerSymbol(action);
  }

  private triggerTransition(ch: string): PickerModeKey[] | null {
    const mode = this.currentMode();
    if (mode === "base") {
      if (ch === this.symbol("actions")) return ["actions"];
      if (ch === this.symbol("workspace")) return ["workspace"];
      if (ch === this.symbol("sidebar") && !Platform.isMobile) return ["sidebar"];
      return null;
    }
    if ((mode === "workspace" || mode === "spaces") && ch === this.symbol("entities")) {
      return ["workspace", "spaces"];
    }
    if ((mode === "workspace" || mode === "spaces") && ch === this.symbol("items")) {
      return ["workspace", "tabs"];
    }
    if (!Platform.isMobile && (mode === "sidebar" || mode === "presets") && ch === this.symbol("entities")) {
      return ["sidebar", "presets"];
    }
    if (!Platform.isMobile && (mode === "sidebar" || mode === "presets") && ch === this.symbol("items")) {
      return ["sidebar", "panes"];
    }
    return null;
  }

  private handleInput(): void {
    let value = this.inputEl.value;
    let changed = false;
    while (value.length > 0) {
      const next = this.triggerTransition(value[0] ?? "");
      if (!next) break;
      this.modeStack = next;
      value = value.slice(1);
      changed = true;
    }
    if (changed) {
      this.inputEl.value = value;
      this.updateModeUi();
      this.refreshList();
    } else {
      this.updateBreadcrumb();
    }
  }

  private handleKeyDown(evt: KeyboardEvent): void {
    if (evt.key === "Enter" && (evt.ctrlKey || evt.metaKey) && !evt.altKey && !evt.shiftKey) {
      const item = this.getSelectedItem();
      const mode = this.currentMode();
      if (item?.kind === "availablePane" && item.pane && (mode === "panes" || mode === "base")) {
        evt.preventDefault();
        evt.stopPropagation();
        this.close();
        if (!Platform.isMobile) void this.plugin.sidebars.spawnPane(item.pane.type);
      }
      return;
    }
    if (evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return;
    if (evt.key !== "Backspace" || this.inputEl.value !== "" || this.modeStack.length === 0) return;
    evt.preventDefault();
    evt.stopPropagation();
    this.modeStack = [];
    this.updateModeUi();
    this.refreshList();
  }

  private breadcrumbPath(): string {
    const mode = this.currentMode();
    if (mode === "base") return "omux";
    if (mode === "actions") return "omux > actions";
    if (mode === "workspace") return "omux > workspace";
    if (mode === "spaces") return "omux > workspace > spaces";
    if (mode === "tabs") return "omux > workspace > tabs";
    if (mode === "sidebar") return "omux > sidebar";
    if (mode === "presets") return "omux > sidebar > presets";
    return "omux > sidebar > panes";
  }

  private setPathLabel(el: HTMLElement, text: string): void {
    const parts = text.split(" > ");
    el.replaceChildren();
    parts.forEach((part, index) => {
      if (index > 0) {
        const separators = document.createElement("span");
        separators.className = "omux-picker-path-sep";
        separators.textContent = " > ";
        el.appendChild(separators);
      }
      const label = document.createElement("span");
      label.className = "omux-picker-path-part";
      label.textContent = part;
      el.appendChild(label);
    });
  }

  private updateBreadcrumb(): void {
    if (this.breadcrumbPathEl) this.setPathLabel(this.breadcrumbPathEl, this.breadcrumbPath());
    if (!this.symbolsEl) return;
    this.symbolsEl.replaceChildren();
    const mode = this.currentMode();
    const entries: Array<{ action: PickerSymbolAction; label: string }> = mode === "base"
      ? BASE_SYMBOLS.filter((entry) => !Platform.isMobile || entry.action !== "sidebar")
      : mode === "workspace" || mode === "spaces"
        ? [
          { action: "entities", label: "spaces" },
          { action: "items", label: "tabs" },
        ]
        : mode === "sidebar" || mode === "presets"
          ? [
            { action: "entities", label: "presets" },
            { action: "items", label: "panes" },
          ]
          : [];
    for (const entry of entries) {
      const symbolText = this.symbol(entry.action);
      const symbol = document.createElement("span");
      symbol.className = "omux-picker-symbol";
      symbol.title = `${symbolText} ${entry.label}`;
      symbol.textContent = `${symbolText} ${entry.label}`;
      this.symbolsEl.appendChild(symbol);
    }
  }

  private placeholderForMode(): string {
    const mode = this.currentMode();
    if (this.moveTab && (mode === "workspace" || mode === "spaces")) return "Move current tab to space…";
    switch (mode) {
      case "actions": return "Actions…";
      case "workspace": return "Workspace… (type a new name to create)";
      case "spaces": return "Spaces… (type a new name to create)";
      case "tabs": return "Pick a tab…";
      case "sidebar": return "Sidebar…";
      case "presets": return "Presets… (type a new name to create)";
      case "panes": return "Pick a pane to add…";
      default: return "Go anywhere…";
    }
  }

  private emptyStateForMode(): string {
    if (!this.plugin.isReady()) return "Loading...";
    const mode = this.currentMode();
    if (mode === "spaces" && this.moveTab) return "No other spaces";
    if (mode === "actions") return "No actions";
    if (mode === "workspace" || mode === "spaces") return "No saved spaces";
    if (mode === "tabs") return "No open tabs";
    if (mode === "sidebar" || mode === "presets") return "No sidebar presets";
    if (mode === "panes") return "No available panes";
    return "No spaces";
  }

  private keybindHint(action: PickerKeybindAction): string {
    return resolvePickerKeybind(action, this.plugin.getPickerKeybind(action)).hint;
  }

  private swapHint(): string {
    const up = this.keybindHint("swapPrevious");
    const down = this.keybindHint("swapNext");
    if (up.endsWith("↑") && down.endsWith("↓") && up.slice(0, -1) === down.slice(0, -1)) {
      return `${up.slice(0, -1)}↑↓`;
    }
    return `${up} / ${down}`;
  }

  private availableActions(item: PickItem | undefined, mode: "base" | PickerModeKey): PickerAvailableActions {
    const none: PickerAvailableActions = { sort: false, swap: false, rename: false, delete: false, newPane: false };
    if (!item || this.moveTab) return none;
    const swap = this.sortMode !== "alphabetical";
    const all = { sort: true, swap, rename: true, delete: true, newPane: false };
    switch (mode) {
      case "actions":
        return none;
      case "panes":
        return item.kind === "availablePane" ? { ...none, swap, newPane: true } : none;
      case "tabs":
        return item.kind === "tab" ? { ...none, sort: true, swap, delete: true } : none;
      case "workspace":
      case "spaces":
        if (item.kind === "workspace") return all;
        if (item.kind === "tab" && mode === "workspace") {
          return { ...none, sort: true, swap, delete: true };
        }
        return none;
      case "sidebar":
      case "presets":
        return item.kind === "preset" ? all : none;
      case "base":
        if (item.kind === "workspace" || item.kind === "preset") return all;
        if (item.kind === "tab") return { ...none, sort: true, swap, delete: true };
        if (item.kind === "availablePane") return { ...none, swap, newPane: true };
        return none;
      default:
        return none;
    }
  }

  private primaryHint(item: PickItem | undefined, mode: "base" | PickerModeKey): PickerHint {
    if (this.moveTab && (mode === "workspace" || mode === "spaces")) {
      return { command: "↵", purpose: "move tab" };
    }
    if (mode === "actions") return { command: "↵", purpose: "run action" };
    if (mode === "panes") return { command: "↵", purpose: "add pane" };
    switch (item?.kind) {
      case "action":
        return { command: "↵", purpose: "run action" };
      case "availablePane":
        return { command: "↵", purpose: "add pane" };
      case "pane":
        return { command: "↵", purpose: "open pane" };
      case "tab":
        return { command: "↵", purpose: mode === "base" ? "open" : "open tab" };
      case "newWorkspace":
      case "newPreset":
      case "createWorkspace":
      case "createPreset":
        return { command: "↵", purpose: "create" };
      default:
        if (mode === "workspace" || mode === "spaces" || mode === "sidebar" || mode === "presets") {
          return { command: "↵", purpose: "switch or create" };
        }
        return { command: "↵", purpose: "open" };
    }
  }

  private updateInstructions(): void {
    const mode = this.currentMode();
    const item = this.getSelectedItem();
    const available = this.availableActions(item, mode);
    const instructions: PickerHint[] = [this.primaryHint(item, mode)];
    if (available.newPane) instructions.push({ command: "Ctrl+↵", purpose: "new pane" });
    if (available.sort) instructions.push({ command: this.keybindHint("sort"), purpose: `sort: ${this.sortMode}` });
    if (available.swap) instructions.push({ command: this.swapHint(), purpose: "swap" });
    if (available.rename) instructions.push({ command: this.keybindHint("rename"), purpose: "rename" });
    if (available.delete) {
      instructions.push({
        command: this.keybindHint("delete"),
        purpose: item?.kind === "tab" ? "close tab" : "delete",
      });
    }
    instructions.push({ command: "esc", purpose: "cancel" });
    const signature = instructions.map((hint) => `${hint.command}\u0000${hint.purpose}`).join("\u0001");
    if (signature === this.instructionSignature) return;
    this.instructionSignature = signature;
    this.setInstructions(instructions);
  }

  private scheduleInstructionUpdate(): void {
    if (this.selectionSyncTimer !== null) return;
    this.selectionSyncTimer = window.setTimeout(() => {
      this.selectionSyncTimer = null;
      this.updateInstructions();
    }, 0);
  }

  private updateModeUi(): void {
    const placeholder = this.placeholderForMode();
    this.setPlaceholder(placeholder);
    if (this.inputEl) this.inputEl.placeholder = placeholder;
    this.emptyStateText = this.emptyStateForMode();
    this.updateInstructions();
    this.updateBreadcrumb();
  }

  private sortNames(names: string[], recent: string[]): string[] {
    if (this.sortMode === "tree") return [...names];
    if (this.sortMode === "alphabetical") return [...names].sort((a, b) => a.localeCompare(b));
    const order = new Map<string, number>();
    recent.forEach((name, index) => {
      if (!order.has(name)) order.set(name, index);
    });
    return [...names].sort((a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER));
  }

  private orderedWorkspaceNames(): string[] {
    let names = this.plugin.workspaces.names;
    if (this.moveTab) names = names.filter((name) => name !== this.plugin.workspaces.activeName);
    return this.sortNames(names, this.plugin.workspaces.recentNames);
  }

  private orderedPresetNames(): string[] {
    return this.sortNames(this.plugin.sidebars.presetNames, this.plugin.sidebars.recentPresetNames);
  }

  private addWorkspaceBlock(items: PickItem[], name: string, includeTabs: boolean): void {
    if (!this.orderedWorkspaceNames().includes(name)) return;
    items.push({ kind: "workspace", label: name, workspaceName: name, active: name === this.plugin.workspaces.activeName });
    if (!includeTabs) return;
    this.plugin.workspaces.getTabEntries(name).forEach((entry, tabIndex) => {
      items.push({
        kind: "tab",
        label: entry.tab.title,
        icon: entry.tab.icon ?? this.plugin.sidebars.getPaneVisuals()[entry.tab.type]?.icon,
        workspaceName: name,
        tabIndex,
        tabId: entry.id,
        indent: 1,
      });
    });
  }

  private addPresetBlock(
    items: PickItem[],
    name: string,
    includePanes: boolean,
    visuals: Record<string, PaneOption>,
  ): void {
    items.push({ kind: "preset", label: name, presetName: name, active: name === this.plugin.sidebars.activePresetName });
    if (!includePanes) return;
    const preset = this.plugin.sidebars.getPreset(name);
    for (const viewType of presetPaneTypes(preset)) {
      const visual = visuals[viewType];
      items.push({
        kind: "pane",
        label: visual?.label ?? paneLabel(viewType),
        icon: visual?.icon ?? paneIcon(viewType),
        presetName: name,
        viewType,
        indent: 1,
      });
    }
  }

  private actionItems(): PickItem[] {
    const app = this.plugin.app as unknown as {
      commands?: { commands?: Record<string, { id: string; name?: string }> };
    };
    const available = app.commands?.commands ?? {};
    const out: PickItem[] = [];
    for (const group of ACTION_GROUP_ORDER) {
      const actions = ACTIONS.filter(
        (action) => action.group === group && action.command && available[`omux:${commandIdForAction(action)}`],
      );
      for (const action of actions) {
        out.push({
          kind: "action",
          label: actionMenuLabel(action),
          actionId: `omux:${commandIdForAction(action)}`,
          group: action.group,
          indent: 1,
        });
      }
    }
    return out;
  }

  private baseActionItems(): PickItem[] {
    return this.actionItems().map((item) => ({ ...item, indent: 0 }));
  }

  private availablePaneItems(): PickItem[] {
    return this.plugin.sidebars.getOrderedAvailablePanes(
      this.sortMode === "alphabetical" ? "alphabetical" : "recent",
    ).map((pane) => ({
      kind: "availablePane", label: pane.label, pane,
    }));
  }

  private commandGroupHeading(group: ActionGroup | undefined): string {
    return group ? `Commands > ${ACTION_GROUP_HEADINGS[group]}` : "Commands";
  }

  private actionSuggestions(query: string): FuzzyMatch<PickItem>[] {
    const all = this.actionItems();
    const matches = query.trim().length === 0
      ? all.map((item) => ({ item, match: { score: 0, matches: [] } }))
      : super.getSuggestions(query);
    const order = new Map(all.map((item, index) => [this.itemKey(item), index]));
    matches.sort((a, b) =>
      (order.get(this.itemKey(a.item)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(this.itemKey(b.item)) ?? Number.MAX_SAFE_INTEGER));
    let lastGroup: ActionGroup | undefined;
    return matches.map((match) => {
      const group = match.item.group;
      if (!group || group === lastGroup) return match;
      lastGroup = group;
      return {
        ...match,
        item: { ...match.item, groupHeading: this.commandGroupHeading(group) },
      };
    });
  }

  private tabItems(): PickItem[] {
    const out: PickItem[] = [];
    for (const name of this.orderedWorkspaceNames()) {
      const items = this.plugin.workspaces.getTabEntries(name).map((entry, tabIndex) => ({
        kind: "tab" as const,
        label: entry.tab.title,
        icon: entry.tab.icon ?? this.plugin.sidebars.getPaneVisuals()[entry.tab.type]?.icon,
        workspaceName: name,
        tabIndex,
        tabId: entry.id,
        indent: 0,
      }));
      if (this.sortMode === "alphabetical") items.sort((a, b) => a.label.localeCompare(b.label));
      out.push(...items);
    }
    return out;
  }

  private baseSuggestions(query: string): FuzzyMatch<PickItem>[] {
    const all = this.buildItems();
    const matches = query.trim().length === 0
      ? all.map((item) => ({ item, match: { score: 0, matches: [] } }))
      : super.getSuggestions(query);
    const order = new Map(all.map((item, index) => [this.itemKey(item), index]));
    matches.sort((a, b) =>
      (order.get(this.itemKey(a.item)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(this.itemKey(b.item)) ?? Number.MAX_SAFE_INTEGER));
    let lastSection: string | undefined;
    return matches.map((match) => {
      const kind = match.item.kind;
      const section = kind === "workspace" || kind === "tab"
        ? "Workspaces"
        : kind === "preset" || kind === "pane"
          ? "Sidebar"
          : kind === "action"
            ? this.commandGroupHeading(match.item.group)
            : kind === "availablePane"
              ? "Panes"
              : undefined;
      if (!section || section === lastSection) return match;
      lastSection = section;
      return { ...match, item: { ...match.item, groupHeading: section } };
    });
  }

  private tabSuggestions(query: string): FuzzyMatch<PickItem>[] {
    const all = this.tabItems();
    const matches = query.trim().length === 0
      ? all.map((item) => ({ item, match: { score: 0, matches: [] } }))
      : super.getSuggestions(query);
    const order = new Map(all.map((item, index) => [this.itemKey(item), index]));
    matches.sort((a, b) =>
      (order.get(this.itemKey(a.item)) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(this.itemKey(b.item)) ?? Number.MAX_SAFE_INTEGER));
    let lastWorkspace: string | undefined;
    return matches.map((match) => {
      const workspace = match.item.workspaceName;
      if (!workspace || workspace === lastWorkspace) return match;
      lastWorkspace = workspace;
      return { ...match, item: { ...match.item, groupHeading: workspace } };
    });
  }

  private buildItems(): PickItem[] {
    const items: PickItem[] = [];
    const mode = this.currentMode();
    if (mode === "actions") {
      return this.actionItems();
    }
    if (mode === "panes") {
      if (Platform.isMobile) return items;
      return this.availablePaneItems();
    }
    if (mode === "base") {
      const visuals = this.plugin.sidebars.getPaneVisuals();
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, true);
      if (!Platform.isMobile) {
        for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, true, visuals);
      }
      items.push(...this.baseActionItems());
      if (!Platform.isMobile) items.push(...this.availablePaneItems());
      return items;
    }
    if (mode === "workspace" || mode === "spaces") {
      const includeTabs = mode === "workspace" && !this.moveTab;
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, includeTabs);
      if (!this.moveTab) items.push({ kind: "newWorkspace", label: "New space" });
      return items;
    }
    if (mode === "tabs") {
      return this.tabItems();
    }
    if (mode === "sidebar" || mode === "presets") {
      if (Platform.isMobile) return items;
      const visuals = this.plugin.sidebars.getPaneVisuals();
      for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, mode === "sidebar", visuals);
      items.push({ kind: "newPreset", label: "New preset" });
    }
    return items;
  }

  getItems(): PickItem[] {
    return this.buildItems();
  }

  getItemText(item: PickItem): string {
    if (item.kind === "availablePane" && item.pane) return `${item.pane.label} ${item.pane.type}`;
    if (item.kind === "tab" && this.currentMode() === "tabs" && item.workspaceName) {
      return `${item.label} ${item.workspaceName}`;
    }
    return item.label;
  }

  private itemKey(item: PickItem): string {
    switch (item.kind) {
      case "workspace": case "newWorkspace": case "createWorkspace":
        return `${item.kind}:${item.workspaceName ?? item.label}`;
      case "tab": return `tab:${item.tabId ?? `${item.workspaceName ?? ""}:${item.tabIndex ?? -1}`}`;
      case "preset": case "newPreset": case "createPreset":
        return `${item.kind}:${item.presetName ?? item.label}`;
      case "pane": return `pane:${item.presetName ?? ""}:${item.viewType ?? ""}`;
      case "availablePane": return `availablePane:${item.pane?.type ?? item.label}`;
      case "action": return `action:${item.actionId ?? item.label}`;
    }
  }

  private canCreateInMode(typed: string): boolean {
    const mode = this.currentMode();
    if (!typed || this.moveTab) return false;
    if (Platform.isMobile && (mode === "sidebar" || mode === "presets")) return false;
    return mode === "workspace" || mode === "spaces" || mode === "sidebar" || mode === "presets";
  }

  getSuggestions(query: string): FuzzyMatch<PickItem>[] {
    if (!this.plugin.isReady()) return [];
    if (this.currentMode() === "actions") return this.actionSuggestions(query);
    if (this.currentMode() === "tabs") return this.tabSuggestions(query);
    if (this.currentMode() === "base") return this.baseSuggestions(query);
    const typed = query.trim();
    const matches = super.getSuggestions(query);
    if (!typed || !this.canCreateInMode(typed)) return matches;
    const exact = this.getItems().some((item) =>
      (item.kind === "workspace" && (item.workspaceName ?? item.label) === typed) ||
      (item.kind === "preset" && (item.presetName ?? item.label) === typed),
    );
    if (exact) return matches;
    const create: PickItem = (this.currentMode() === "workspace" || this.currentMode() === "spaces")
      ? { kind: "createWorkspace", label: `Create space "${typed}"`, queryName: typed }
      : { kind: "createPreset", label: `Create preset "${typed}"`, queryName: typed };
    const match: FuzzyMatch<PickItem> = { item: create, match: { score: 0, matches: [] } };
    return matches.length === 0 ? [match] : [...matches, match];
  }

  private insertGroupHeading(el: HTMLElement, heading: string | undefined): void {
    if (!heading || !el.parentElement) return;
    const node = document.createElement("div");
    node.className = "omux-action-group-row";
    this.setPathLabel(node, heading);
    el.parentElement.insertBefore(node, el);
  }

  private appendCloseButton(el: HTMLElement, label: string, onClick: () => void): void {
    const button = el.createEl("button", { cls: "omux-workspace-close clickable-icon", attr: { "aria-label": label } });
    setIcon(button, "lucide-x");
    button.addEventListener("mousedown", (evt) => evt.preventDefault());
    button.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      onClick();
    });
  }

  renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
    const item = match.item;
    const mode = this.currentMode();
    if (item.kind === "createWorkspace" || item.kind === "createPreset") {
      el.addClass("omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: item.label });
      return;
    }
    if (item.kind === "newWorkspace" || item.kind === "newPreset") {
      el.addClass("omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: `${item.label}…` });
      return;
    }
    if (item.kind === "availablePane" && item.pane) {
      this.insertGroupHeading(el, item.groupHeading);
      el.addClass("omux-pane-row");
      const icon = el.createSpan({ cls: "omux-go-icon" });
      setIcon(icon, item.pane.icon ?? "lucide-square-dashed");
      el.createSpan({ text: item.pane.label });
      return;
    }
    if (item.kind === "action") {
      this.insertGroupHeading(el, item.groupHeading);
      el.addClass("omux-action-row");
      el.style.paddingLeft = `${8 + (item.indent ?? 0) * 18}px`;
      const label = el.createSpan();
      this.setPathLabel(label, item.label);
      return;
    }
    if (item.kind === "workspace" || item.kind === "preset") {
      const isWorkspace = item.kind === "workspace";
      const name = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
      if (mode === "base") {
        this.insertGroupHeading(el, item.groupHeading);
        el.addClass("omux-go-row");
        el.style.paddingLeft = "8px";
        const icon = el.createSpan({ cls: "omux-go-icon" });
        setIcon(icon, isWorkspace ? "lucide-layers" : "lucide-panel-right");
        el.createSpan({ cls: "omux-go-label", text: name });
        if (item.active) el.createSpan({ cls: "flair mod-pop omux-go-active", text: "active" });
        if (!this.moveTab) this.appendCloseButton(el, `Delete ${name}`, () => void this.deleteItem(item));
        return;
      }
      el.addClass(isWorkspace ? "omux-workspace-row" : "omux-preset-row");
      const main = el.createDiv({ cls: "omux-workspace-main" });
      const title = main.createDiv({ cls: "omux-workspace-title" });
      title.createSpan({ text: name });
      if (item.active) title.createSpan({ cls: "flair mod-pop", text: "active" });
      if (isWorkspace) {
        if (mode !== "workspace") {
          for (const tab of this.plugin.workspaces.getTabs(name)) {
            main.createDiv({ cls: "omux-workspace-tab", text: tab.title });
          }
        }
      } else if (mode !== "sidebar") {
        const preset = this.plugin.sidebars.getPreset(name);
        const left = collectSidebarViewTypes(preset?.surfaces.left.root).map(paneLabel).join(", ");
        const right = collectSidebarViewTypes(preset?.surfaces.right.root).map(paneLabel).join(", ");
        if (left) main.createDiv({ cls: "omux-workspace-tab", text: `Left: ${left}` });
        if (right) main.createDiv({ cls: "omux-workspace-tab", text: `Right: ${right}` });
      }
      if (!this.moveTab) this.appendCloseButton(el, `Delete ${name}`, () => void this.deleteItem(item));
      return;
    }
    if (item.kind === "tab") {
      this.insertGroupHeading(el, item.groupHeading);
      el.addClass("omux-go-row", "omux-go-tab");
      el.style.paddingLeft = `${8 + (item.indent ?? 1) * 18}px`;
      const icon = el.createSpan({ cls: "omux-go-icon" });
      setIcon(icon, item.icon ?? "lucide-file");
      el.createSpan({ cls: "omux-go-label", text: item.label });
      this.appendCloseButton(el, `Close tab ${item.label}`, () => this.closeTabItem(item));
      return;
    }
    if (item.kind === "pane") {
      this.insertGroupHeading(el, item.groupHeading);
      el.addClass("omux-go-row", "omux-go-sidebar-pane");
      el.style.paddingLeft = `${8 + (item.indent ?? 1) * 18}px`;
      const icon = el.createSpan({ cls: "omux-go-icon" });
      setIcon(icon, item.icon ?? "lucide-square-dashed");
      el.createSpan({ cls: "omux-go-label", text: item.label });
    }
  }

  private getChooser(): ChooserLike<PickItem> | undefined {
    return (this as unknown as PickerInternals).chooser;
  }

  private getSelectedItem(): PickItem | undefined {
    const chooser = this.getChooser();
    const values = chooser?.values;
    if (!Array.isArray(values) || values.length === 0) return undefined;
    const index = Math.max(0, Math.min(values.length - 1, chooser?.selectedItem ?? 0));
    return values[index]?.item;
  }

  private refreshList(selectKey?: string): void {
    const internals = this as unknown as PickerInternals;
    if (typeof internals.updateSuggestions === "function") internals.updateSuggestions.call(this);
    if (!selectKey) {
      this.scheduleInstructionUpdate();
      return;
    }
    const chooser = this.getChooser();
    const values = chooser?.values;
    if (!chooser || !Array.isArray(values)) {
      this.scheduleInstructionUpdate();
      return;
    }
    const index = values.findIndex((value) => this.itemKey(value.item) === selectKey);
    if (index < 0) {
      this.scheduleInstructionUpdate();
      return;
    }
    if (typeof chooser.setSelectedItem === "function") chooser.setSelectedItem(index, null);
    else chooser.selectedItem = index;
    this.scheduleInstructionUpdate();
  }

  private swapSelected(delta: number): void {
    const item = this.getSelectedItem();
    if (!item || this.sortMode === "alphabetical") return;
    if (item.kind === "tab") {
      if (!item.tabId || !item.workspaceName || this.moveTab) return;
      const full = this.buildItems();
      const index = full.findIndex((candidate) => this.itemKey(candidate) === this.itemKey(item));
      let neighbor: PickItem | undefined;
      for (let i = index + delta; i >= 0 && i < full.length; i += delta) {
        if (full[i]?.kind === "tab") {
          neighbor = full[i];
          break;
        }
      }
      if (!neighbor?.workspaceName) return;
      void this.plugin.workspaces
        .moveTabAcrossWorkspaces(item.workspaceName, item.tabId, neighbor.workspaceName, neighbor.tabId ?? null, delta < 0 ? "before" : "after")
        .then((moved) => { if (moved) this.refreshList(`tab:${item.tabId}`); });
      return;
    }
    const mode = this.currentMode();
    const isPane = item.kind === "availablePane" && (mode === "panes" || mode === "base");
    if (item.kind !== "workspace" && item.kind !== "preset" && !isPane) return;
    if (this.moveTab) return;
    const full = this.buildItems();
    const index = full.findIndex((candidate) => this.itemKey(candidate) === this.itemKey(item));
    let neighbor: PickItem | undefined;
    for (let i = index + delta; i >= 0 && i < full.length; i += delta) {
      if (full[i]?.kind === item.kind) {
        neighbor = full[i];
        break;
      }
    }
    if (!neighbor) return;
    if (isPane) {
      const paneType = item.pane?.type;
      const neighborType = neighbor.pane?.type;
      if (paneType && neighborType) void this.plugin.sidebars.reorderPane(paneType, neighborType).then(() => this.refreshList(this.itemKey(item)));
      return;
    }
    const name = item.kind === "workspace" ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const neighborName = neighbor.kind === "workspace" ? neighbor.workspaceName ?? neighbor.label : neighbor.presetName ?? neighbor.label;
    const promise = item.kind === "workspace"
      ? this.plugin.workspaces.reorder(name, neighborName)
      : this.plugin.sidebars.reorderPreset(name, neighborName);
    void Promise.resolve(promise).then(() => this.refreshList(this.itemKey(item)));
  }

  private renameSelected(): void {
    const item = this.getSelectedItem();
    if (!item || this.moveTab || (item.kind !== "workspace" && item.kind !== "preset")) return;
    const isWorkspace = item.kind === "workspace";
    const oldName = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const noun = isWorkspace ? "space" : "sidebar preset";
    new NameModal(this.plugin.app, {
      title: `Rename ${noun}`,
      placeholder: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} name`,
      initial: oldName,
      submitLabel: "Rename",
      onSubmit: async (name) => {
        const result = isWorkspace
          ? await this.plugin.workspaces.rename(name, oldName)
          : await this.plugin.sidebars.renamePreset(oldName, name);
        if (result === false) return false;
        this.refreshList(`${isWorkspace ? "workspace" : "preset"}:${name}`);
        return true;
      },
    }).open();
  }

  private deleteSelected(): void {
    const item = this.getSelectedItem();
    if (!item || this.moveTab) return;
    if (item.kind === "tab") this.closeTabItem(item);
    else if (item.kind === "workspace" || item.kind === "preset") void this.deleteItem(item);
  }

  private closeTabItem(item: PickItem): void {
    if (item.kind !== "tab" || !item.workspaceName || !item.tabId || this.moveTab) return;
    void this.plugin.workspaces.closeTab(item.workspaceName, item.tabId).then((closed) => {
      if (closed) this.refreshList();
    });
  }

  private async deleteItem(item: PickItem): Promise<void> {
    if ((item.kind !== "workspace" && item.kind !== "preset") || this.moveTab) return;
    const isWorkspace = item.kind === "workspace";
    const name = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const result = isWorkspace
      ? await this.plugin.workspaces.delete(name)
      : await this.plugin.sidebars.delete(name);
    if (result === false) return;
    if (isWorkspace ? this.plugin.workspaces.names.length === 0 : this.plugin.sidebars.presetNames.length === 0) {
      this.close();
      return;
    }
    this.refreshList();
  }

  onChooseItem(item: PickItem): void {
    switch (item.kind) {
      case "workspace": {
        const name = item.workspaceName ?? item.label;
        this.close();
        if (this.moveTab) void this.plugin.workspaces.moveCurrentTab(name);
        else if (name !== this.plugin.workspaces.activeName) void this.plugin.workspaces.load(name);
        return;
      }
      case "tab":
        this.close();
        void this.plugin.workspaces.openTab(item.workspaceName ?? "", item.tabIndex ?? 0, item.tabId);
        return;
      case "preset": {
        this.close();
        if (Platform.isMobile) return;
        const name = item.presetName ?? item.label;
        if (name !== this.plugin.sidebars.activePresetName) void this.plugin.sidebars.select(name);
        return;
      }
      case "pane":
        this.close();
        if (!Platform.isMobile) void this.plugin.sidebars.openPaneInPreset(item.presetName ?? "", item.viewType ?? "");
        return;
      case "availablePane": {
        this.close();
        const pane = item.pane;
        if (!pane) return;
        void this.plugin.sidebars.pickOrFocusPane(pane.type).then((handled) => {
          if (!handled) new SidePickerModal(this.plugin, pane).open();
        });
        return;
      }
      case "action":
        this.close();
        if (item.actionId) {
          const app = this.plugin.app as unknown as { commands?: { executeCommandById?(id: string): unknown } };
          void app.commands?.executeCommandById?.(item.actionId);
        }
        return;
      case "newWorkspace":
        this.close();
        this.plugin.newSpace();
        return;
      case "newPreset":
        this.close();
        if (!Platform.isMobile) this.plugin.openNewPresetModal();
        return;
      case "createWorkspace":
        this.close();
        if (item.queryName) void this.plugin.workspaces.create(item.queryName);
        return;
      case "createPreset":
        this.close();
        if (item.queryName && !Platform.isMobile) void this.plugin.sidebars.create(item.queryName);
        return;
    }
  }
}

export class SidePickerModal extends FuzzySuggestModal<"left" | "right"> {
  constructor(private plugin: OmuxPlugin, private pane: PaneOption) {
    super(plugin.app);
    this.setPlaceholder(`Add "${pane.label}" to which sidebar?`);
    this.emptyStateText = "No sidebars";
    this.setInstructions([
      { command: "↵", purpose: "add to sidebar" },
      { command: "esc", purpose: "cancel" },
    ]);
  }

  getItems(): Array<"left" | "right"> {
    return this.plugin.sidebars.getOrderedSides();
  }

  getItemText(item: "left" | "right"): string {
    return item === "left" ? "Left sidebar" : "Right sidebar";
  }

  renderSuggestion(item: FuzzyMatch<"left" | "right">, el: HTMLElement): void {
    el.createSpan({ text: item.item === "left" ? "Left sidebar" : "Right sidebar" });
  }

  onChooseItem(item: "left" | "right"): void {
    this.close();
    if (!Platform.isMobile) void this.plugin.sidebars.addPane(item, this.pane.type);
  }
}
