import { FuzzyMatch, FuzzySuggestModal, setIcon } from "obsidian";
import type OmuxPlugin from "../main";
import type { PaneOption, SidebarPreset } from "../types";
import { collectSidebarViewTypes, paneLabel } from "../core/sidebars";
import {
  PICKER_KEYBIND_CONTROLS,
  resolvePickerKeybind,
  type PickerKeybindAction,
} from "../core/picker-keybinds";
import { NameModal } from "./name-modal";

export type PickerModeKey =
  | "actions"
  | "workspace"
  | "workspaceOnly"
  | "sidebar"
  | "sidebarOnly"
  | "workspacePreset"
  | "panePicker";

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
  actionId?: string;
  active?: boolean;
  indent?: number;
  queryName?: string;
}

const BASE_PICKER_SYMBOLS: Array<{ symbol: string; label: string }> = [
  { symbol: ">", label: "actions" },
  { symbol: "@", label: "workspace" },
  { symbol: "!", label: "sidebar" },
  { symbol: "#", label: "both" },
];

const SIDEBAR_PICKER_SYMBOLS: Array<{ symbol: string; label: string }> = [
  { symbol: "$", label: "individual" },
];

interface ChooserLike<T> {
  selectedItem: number;
  values?: FuzzyMatch<T>[] | null;
  setSelectedItem?(index: number, evt: unknown): void;
}

interface PickerInternals {
  updateSuggestions?: () => void;
  chooser?: ChooserLike<PickItem>;
  modalEl?: HTMLElement;
}

function commandActions(plugin: OmuxPlugin): PickItem[] {
  const app = plugin.app as unknown as {
    commands?: { commands?: Record<string, { id: string; name?: string }> };
  };
  const commands = app.commands?.commands ?? {};
  return Object.values(commands)
    .filter((command) => typeof command.id === "string" && command.id.startsWith("omux:"))
    .map((command) => ({
      kind: "action" as const,
      label: (command.name ?? command.id).replace(/^Omux:\s*/i, ""),
      actionId: command.id,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export class UnifiedPickerModal extends FuzzySuggestModal<PickItem> {
  private plugin: OmuxPlugin;
  private modeStack: PickerModeKey[];
  private moveTab: boolean;
  private sortMode: "recent" | "alphabetical" = "recent";
  private breadcrumbEl: HTMLElement | null = null;
  private breadcrumbPathEl: HTMLElement | null = null;
  private symbolsEl: HTMLElement | null = null;
  private inputListener: (() => void) | null = null;
  private keyListener: ((evt: KeyboardEvent) => void) | null = null;

  constructor(plugin: OmuxPlugin, options: UnifiedPickerOptions = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.modeStack = [...(options.initialModes ?? [])];
    this.moveTab = options.moveTab === true;
    this.setPlaceholder("Go anywhere…");
    this.emptyStateText = "No workspaces";
    this.registerScopeKeys();
    this.updateInstructions();
  }

  private registerScopeKeys(): void {
    for (const control of PICKER_KEYBIND_CONTROLS) {
      const option = resolvePickerKeybind(
        control.action,
        this.plugin.getPickerKeybind(control.action),
      );
      for (const spec of option.specs) {
        this.scope.register(spec.modifiers, spec.key, () => {
          this.runKeybindAction(control.action);
          return false;
        });
      }
    }
  }

  private runKeybindAction(action: PickerKeybindAction): void {
    switch (action) {
      case "sort": {
        const selected = this.getSelectedItem();
        this.sortMode = this.sortMode === "recent" ? "alphabetical" : "recent";
        this.updateModeUi();
        this.refreshList(selected ? this.itemKey(selected) : undefined);
        return;
      }
      case "rename":
        this.renameSelected();
        return;
      case "delete":
        this.deleteSelected();
        return;
      case "moveUp":
        this.moveSelected(-1);
        return;
      case "moveDown":
        this.moveSelected(1);
        return;
    }
  }

  onOpen(): void {
    super.onOpen();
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
      this.breadcrumbEl = breadcrumb;
      this.breadcrumbPathEl = path;
      this.symbolsEl = symbols;
    }
    this.inputListener = () => this.handleInput();
    this.keyListener = (evt) => this.handleKeyDown(evt);
    this.inputEl.addEventListener("input", this.inputListener);
    this.inputEl.addEventListener("keydown", this.keyListener, true);
    this.updateModeUi();
  }

  onClose(): void {
    if (this.inputEl && this.inputListener) this.inputEl.removeEventListener("input", this.inputListener);
    if (this.inputEl && this.keyListener) this.inputEl.removeEventListener("keydown", this.keyListener, true);
    this.inputListener = null;
    this.keyListener = null;
    this.breadcrumbEl?.remove();
    this.breadcrumbEl = null;
    this.breadcrumbPathEl = null;
    this.symbolsEl = null;
    super.onClose();
  }

  private currentMode(): "base" | PickerModeKey {
    return this.modeStack[this.modeStack.length - 1] ?? "base";
  }

  private triggerTransition(ch: string): PickerModeKey[] | null {
    const mode = this.currentMode();
    if (mode === "base") {
      if (ch === ">") return ["actions"];
      if (ch === "@") return ["workspace"];
      if (ch === "!") return ["sidebar"];
      if (ch === "#") return ["workspacePreset"];
      return null;
    }
    if ((mode === "sidebar" || mode === "sidebarOnly") && ch === "$") {
      return ["sidebar", "panePicker"];
    }
    return null;
  }

  private handleInput(): void {
    let value = this.inputEl.value;
    let changed = false;
    if (value) {
      while (value.length > 0) {
        const next = this.triggerTransition(value[0] ?? "");
        if (!next) break;
        this.modeStack = next;
        value = value.slice(1);
        changed = true;
      }
    }
    if (changed) {
      this.inputEl.value = value;
      this.updateModeUi();
      this.refreshList();
    } else {
      this.updateBreadcrumb();
    }
    this.focusFirstMatchingItem();
  }

  private focusFirstMatchingItem(): void {
    if (!this.inputEl.value.trim()) return;
    const chooser = this.getChooser();
    const values = chooser?.values;
    if (!chooser || !Array.isArray(values) || values.length === 0) return;
    const hasRealMatch = (value: FuzzyMatch<PickItem>): boolean =>
      Array.isArray(value.match?.matches) && value.match.matches.length > 0;
    let index = values.findIndex(
      (value) =>
        hasRealMatch(value) &&
        (value.item.kind === "tab" ||
          value.item.kind === "pane" ||
          value.item.kind === "availablePane"),
    );
    if (index < 0) index = values.findIndex(hasRealMatch);
    if (index < 0 || index === chooser.selectedItem) return;
    if (typeof chooser.setSelectedItem === "function") chooser.setSelectedItem(index, null);
    else chooser.selectedItem = index;
  }

  private handleKeyDown(evt: KeyboardEvent): void {
    if (evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return;
    if (evt.key !== "Backspace") return;
    if (this.inputEl.value !== "" || this.modeStack.length === 0) return;
    evt.preventDefault();
    evt.stopPropagation();
    this.modeStack.pop();
    this.updateModeUi();
    this.refreshList();
  }

  private breadcrumbPath(): string {
    const mode = this.currentMode();
    if (mode === "base") return "base - go anywhere";
    switch (mode) {
      case "actions":
        return "base - > omux actions";
      case "workspace":
      case "workspaceOnly":
        return "base - @ workspace";
      case "sidebar":
      case "sidebarOnly":
        return "base - ! sidebar";
      case "workspacePreset":
        return "base - # workspace / preset";
      case "panePicker":
        return "base - ! sidebar - $ individual";
    }
  }

  private updateBreadcrumb(): void {
    if (this.breadcrumbPathEl) this.breadcrumbPathEl.textContent = this.breadcrumbPath();
    if (this.symbolsEl) {
      this.symbolsEl.replaceChildren();
      const mode = this.currentMode();
      const entries =
        mode === "base"
          ? BASE_PICKER_SYMBOLS
          : mode === "sidebar" || mode === "sidebarOnly"
            ? SIDEBAR_PICKER_SYMBOLS
            : [];
      for (const entry of entries) {
        const symbol = document.createElement("span");
        symbol.className = "omux-picker-symbol";
        symbol.title = `${entry.symbol} ${entry.label}`;
        symbol.setAttribute("aria-label", `${entry.symbol} ${entry.label}`);
        const glyph = document.createElement("span");
        glyph.className = "omux-picker-symbol-char";
        glyph.textContent = entry.symbol;
        const label = document.createElement("span");
        label.className = "omux-picker-symbol-label";
        label.textContent = entry.label;
        symbol.appendChild(glyph);
        symbol.appendChild(label);
        this.symbolsEl.appendChild(symbol);
      }
    }
  }

  private placeholderForMode(): string {
    const mode = this.currentMode();
    if (this.moveTab && (mode === "workspace" || mode === "workspaceOnly")) return "Move current tab to workspace…";
    switch (mode) {
      case "actions":
        return "Omux actions…";
      case "workspace":
        return "Workspace anywhere… (type a new name to create)";
      case "workspaceOnly":
        return "Switch workspace… (type a new name to create)";
      case "sidebar":
        return "Sidebar anywhere…";
      case "sidebarOnly":
        return "Select sidebar preset… (type a new name to create)";
      case "workspacePreset":
        return "Workspace or sidebar preset…";
      case "panePicker":
        return "Pick a sidebar pane to add…";
      default:
        return "Go anywhere…";
    }
  }

  private emptyStateForMode(): string {
    const mode = this.currentMode();
    if (mode === "workspaceOnly" && this.moveTab) return "No other workspaces";
    switch (mode) {
      case "actions":
        return "No Omux actions";
      case "workspace":
      case "workspaceOnly":
        return "No saved workspaces";
      case "sidebar":
      case "sidebarOnly":
        return "No sidebar presets";
      case "workspacePreset":
        return "No workspaces or sidebar presets";
      case "panePicker":
        return "No available panes";
      default:
        return "No workspaces";
    }
  }

  private keybindHint(action: PickerKeybindAction): string {
    return resolvePickerKeybind(action, this.plugin.getPickerKeybind(action)).hint;
  }

  private moveHint(): string {
    const up = this.keybindHint("moveUp");
    const down = this.keybindHint("moveDown");
    if (up.endsWith("↑") && down.endsWith("↓") && up.slice(0, -1) === down.slice(0, -1)) {
      return `${up.slice(0, -1)}↑↓`;
    }
    return `${up} / ${down}`;
  }

  private updateInstructions(): void {
    const mode = this.currentMode();
    const sortHint = this.keybindHint("sort");
    const moveHint = this.moveHint();
    const renameHint = this.keybindHint("rename");
    const deleteHint = this.keybindHint("delete");
    if (mode === "base") {
      this.setInstructions([
        { command: "↵", purpose: "open" },
        { command: sortHint, purpose: `sort: ${this.sortMode}` },
        { command: moveHint, purpose: "reorder" },
        { command: renameHint, purpose: "rename" },
        { command: deleteHint, purpose: "delete" },
        { command: "esc", purpose: "cancel" },
      ]);
      return;
    }
    if (mode === "panePicker") {
      this.setInstructions([
        { command: "↵", purpose: "add pane" },
        { command: sortHint, purpose: `sort: ${this.sortMode}` },
        { command: moveHint, purpose: "reorder" },
        { command: "esc", purpose: "cancel" },
      ]);
      return;
    }
    const management =
      !this.moveTab &&
      (mode === "workspace" ||
        mode === "workspaceOnly" ||
        mode === "sidebar" ||
        mode === "sidebarOnly" ||
        mode === "workspacePreset");
    if (management) {
      const isWorkspace = mode === "workspace" || mode === "workspaceOnly";
      const kind = isWorkspace ? "workspace" : "sidebar preset";
      const openPurpose = mode === "workspaceOnly" || mode === "sidebarOnly"
        ? "switch or create"
        : mode === "workspacePreset"
          ? "open"
          : isWorkspace
            ? "switch or create"
            : "select or create";
      this.setInstructions([
        { command: "↵", purpose: openPurpose },
        { command: sortHint, purpose: `sort: ${this.sortMode}` },
        { command: moveHint, purpose: "reorder" },
        { command: renameHint, purpose: "rename" },
        { command: deleteHint, purpose: `delete ${kind}` },
        { command: "esc", purpose: "cancel" },
      ]);
      return;
    }
    const purpose = mode === "actions" ? "run action" : "open";
    this.setInstructions([
      { command: "↵", purpose },
      { command: "esc", purpose: "cancel" },
    ]);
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
    if (this.sortMode === "alphabetical") return [...names].sort((a, b) => a.localeCompare(b));
    const order = new Map<string, number>();
    recent.forEach((name, index) => {
      if (!order.has(name)) order.set(name, index);
    });
    return [...names].sort((a, b) => {
      const first = order.get(a) ?? Number.MAX_SAFE_INTEGER;
      const second = order.get(b) ?? Number.MAX_SAFE_INTEGER;
      return first - second;
    });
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
    const ordered = [...this.orderedWorkspaceNames()];
    if (!ordered.includes(name)) return;
    items.push({
      kind: "workspace",
      label: name,
      workspaceName: name,
      active: name === this.plugin.workspaces.activeName,
    });
    if (!includeTabs) return;
    const entries = this.plugin.workspaces.getTabEntries(name);
    entries.forEach((entry, tabIndex) => {
      items.push({
        kind: "tab",
        label: entry.tab.title,
        workspaceName: name,
        tabIndex,
        tabId: entry.id,
        indent: 1,
      });
    });
  }

  private presetPaneTypes(preset: SidebarPreset | undefined): string[] {
    const views: string[] = [];
    for (const view of [...collectSidebarViewTypes(preset?.left), ...collectSidebarViewTypes(preset?.right)]) {
      if (!views.includes(view)) views.push(view);
    }
    return views;
  }

  private addPresetBlock(items: PickItem[], name: string, includePanes: boolean): void {
    items.push({
      kind: "preset",
      label: name,
      presetName: name,
      active: name === this.plugin.sidebars.activePresetName,
    });
    if (!includePanes) return;
    const preset = this.plugin.sidebars.getPreset(name);
    for (const viewType of this.presetPaneTypes(preset)) {
      items.push({
        kind: "pane",
        label: paneLabel(viewType),
        presetName: name,
        viewType,
        indent: 1,
      });
    }
  }

  private buildItems(): PickItem[] {
    const items: PickItem[] = [];
    const mode = this.currentMode();
    if (mode === "actions") {
      return commandActions(this.plugin);
    }
    if (mode === "panePicker") {
      return this.plugin.sidebars.getOrderedAvailablePanes(this.sortMode).map((pane) => ({
        kind: "availablePane",
        label: pane.label,
        pane,
      }));
    }
    if (mode === "base") {
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, true);
      for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, true);
      return items;
    }
    if (mode === "workspace" || mode === "workspaceOnly") {
      const includeTabs = mode === "workspace" && !this.moveTab;
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, includeTabs);
      if (!this.moveTab) items.push({ kind: "newWorkspace", label: "New workspace" });
      return items;
    }
    if (mode === "sidebar" || mode === "sidebarOnly") {
      const includePanes = mode === "sidebar";
      for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, includePanes);
      items.push({ kind: "newPreset", label: "New sidebar preset" });
      return items;
    }
    if (mode === "workspacePreset") {
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, false);
      for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, false);
      return items;
    }
    return items;
  }

  getItems(): PickItem[] {
    return this.buildItems();
  }

  getItemText(item: PickItem): string {
    if (item.kind === "availablePane" && item.pane) return `${item.pane.label} ${item.pane.type}`;
    if (item.kind === "newWorkspace") return "New workspace";
    if (item.kind === "newPreset") return "New sidebar preset";
    if (item.kind === "createWorkspace" || item.kind === "createPreset") return item.queryName ?? item.label;
    return item.label;
  }

  private itemKey(item: PickItem): string {
    switch (item.kind) {
      case "workspace":
      case "newWorkspace":
      case "createWorkspace":
        return `${item.kind}:${item.workspaceName ?? item.label}`;
      case "tab":
        return `tab:${item.tabId ?? `${item.workspaceName ?? ""}:${item.tabIndex ?? -1}`}`;
      case "preset":
      case "newPreset":
      case "createPreset":
        return `${item.kind}:${item.presetName ?? item.label}`;
      case "pane":
        return `pane:${item.presetName ?? ""}:${item.viewType ?? ""}`;
      case "availablePane":
        return `availablePane:${item.pane?.type ?? item.label}`;
      case "action":
        return `action:${item.actionId ?? item.label}`;
    }
  }

  private canCreateInMode(typed: string): boolean {
    const mode = this.currentMode();
    if (!typed) return false;
    if (this.moveTab) return false;
    return mode === "workspace" || mode === "workspaceOnly" || mode === "sidebar" || mode === "sidebarOnly";
  }

  private makeCreateItem(typed: string): PickItem {
    const mode = this.currentMode();
    if (mode === "workspace" || mode === "workspaceOnly") {
      return { kind: "createWorkspace", label: `Create workspace "${typed}"`, queryName: typed };
    }
    return { kind: "createPreset", label: `Create sidebar preset "${typed}"`, queryName: typed };
  }

  private usesGroupExpansion(): boolean {
    return this.currentMode() === "base" || this.currentMode() === "workspace" || this.currentMode() === "sidebar";
  }

  getSuggestions(query: string): FuzzyMatch<PickItem>[] {
    const typed = query.trim();
    const matches = super.getSuggestions(query);
    if (!typed) return matches;
    if (matches.length === 0 && this.canCreateInMode(typed)) {
      return [{ item: this.makeCreateItem(typed), match: { score: 0, matches: [] } }];
    }
    if (!this.usesGroupExpansion()) return matches;
    const items = this.getItems();
    const byKey = new Map<string, FuzzyMatch<PickItem>>();
    for (const match of matches) byKey.set(this.itemKey(match.item), match);
    const workspaceGroups = new Set<string>();
    const presetGroups = new Set<string>();
    for (const match of matches) {
      const item = match.item;
      if (item.kind === "workspace") workspaceGroups.add(item.workspaceName ?? item.label);
      if (item.kind === "preset") presetGroups.add(item.presetName ?? item.label);
    }
    for (const item of items) {
      const key = this.itemKey(item);
      if (byKey.has(key)) continue;
      if (item.kind === "tab" && item.workspaceName && workspaceGroups.has(item.workspaceName)) {
        byKey.set(key, { item, match: { score: 0, matches: [] } });
      } else if (item.kind === "workspace" && item.workspaceName && matches.some((m) => m.item.kind === "tab" && m.item.workspaceName === item.workspaceName)) {
        byKey.set(key, { item, match: { score: 0, matches: [] } });
      } else if (item.kind === "pane" && item.presetName && presetGroups.has(item.presetName)) {
        byKey.set(key, { item, match: { score: 0, matches: [] } });
      } else if (item.kind === "preset" && item.presetName && matches.some((m) => m.item.kind === "pane" && m.item.presetName === item.presetName)) {
        byKey.set(key, { item, match: { score: 0, matches: [] } });
      }
    }
    return items.map((item) => byKey.get(this.itemKey(item))).filter((match): match is FuzzyMatch<PickItem> => !!match);
  }

  private workspaceDetails(container: HTMLElement, name: string): void {
    const tabs = this.plugin.workspaces.getTabs(name);
    const list = container.createDiv({ cls: "omux-workspace-tabs" });
    if (tabs.length === 0) {
      list.createDiv({ cls: "omux-workspace-tab", text: "No open tabs" });
      return;
    }
    for (const tab of tabs) {
      const row = list.createDiv({ cls: "omux-workspace-tab" });
      row.createSpan({ text: tab.title });
    }
  }

  private presetDetails(container: HTMLElement, name: string): void {
    const preset = this.plugin.sidebars.getPreset(name);
    const summarize = (views: string[]): string => views.map(paneLabel).join(", ");
    const left = collectSidebarViewTypes(preset?.left);
    const right = collectSidebarViewTypes(preset?.right);
    const list = container.createDiv({ cls: "omux-workspace-tabs" });
    if (left.length > 0) list.createDiv({ cls: "omux-workspace-tab", text: `Left: ${summarize(left)}` });
    if (right.length > 0) list.createDiv({ cls: "omux-workspace-tab", text: `Right: ${summarize(right)}` });
    if (left.length === 0 && right.length === 0) list.createDiv({ cls: "omux-workspace-tab", text: "empty" });
  }

  private hasStackedTabs(name: string): boolean {
    return this.plugin.workspaces.getTabs(name).some((tab) => tab.stacked === true);
  }

  private appendCloseButton(el: HTMLElement, label: string, onClick: () => void): void {
    const closeBtn = el.createEl("button", {
      cls: "omux-workspace-close clickable-icon",
      attr: { "aria-label": label },
    });
    setIcon(closeBtn, "lucide-x");
    closeBtn.addEventListener("mousedown", (evt) => evt.preventDefault());
    closeBtn.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      onClick();
    });
  }

  private renderManagementRow(item: PickItem, el: HTMLElement, rowClass: string, noun: string, name: string, active: boolean): void {
    el.addClass(rowClass);
    const main = el.createDiv({ cls: "omux-workspace-main" });
    const title = main.createDiv({ cls: "omux-workspace-title" });
    title.createSpan({ text: name });
    if (item.kind === "workspace" && this.hasStackedTabs(name)) {
      title.createSpan({ cls: "omux-workspace-stacked", text: "stacked" });
    }
    if (active) title.createSpan({ cls: "flair mod-pop", text: "active" });
    if (item.kind === "workspace") this.workspaceDetails(main, name);
    else this.presetDetails(main, name);
    this.appendCloseButton(el, `Delete ${noun} ${name}`, () => void this.deleteItem(item));
  }

  renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
    const item = match.item;
    const mode = this.currentMode();
    if (item.kind === "createWorkspace" || item.kind === "createPreset") {
      el.addClass("omux-create-row");
      el.createSpan({
        cls: "omux-create-label",
        text: item.kind === "createWorkspace"
          ? `Create workspace "${item.queryName ?? ""}"`
          : `Create sidebar preset "${item.queryName ?? ""}"`,
      });
      return;
    }
    if (item.kind === "newWorkspace" || item.kind === "newPreset") {
      el.addClass("omux-create-row");
      el.createSpan({ cls: "omux-create-label", text: `${item.label}…` });
      return;
    }
    if (item.kind === "availablePane" && item.pane) {
      const row = el.createDiv({ cls: "omux-pane-row" });
      if (item.pane.icon) {
        const icon = row.createSpan({ cls: "omux-pane-icon" });
        setIcon(icon, item.pane.icon);
      }
      row.createSpan({ text: item.pane.label });
      return;
    }
    if (item.kind === "action") {
      const row = el.createDiv({ cls: "omux-action-row" });
      const icon = row.createSpan({ cls: "omux-pane-icon" });
      setIcon(icon, "lucide-command");
      row.createSpan({ text: item.label });
      return;
    }
    if (item.kind === "workspace") {
      if (mode === "base") {
        el.addClass("omux-go-row", "omux-go-workspace");
        el.style.paddingLeft = "8px";
        const icon = el.createSpan({ cls: "omux-go-icon" });
        setIcon(icon, "lucide-layers");
        el.createSpan({ cls: "omux-go-label", text: item.label });
        if (this.hasStackedTabs(item.label)) el.createSpan({ cls: "omux-go-stacked", text: "stacked" });
        if (item.active) el.createSpan({ cls: "flair mod-pop omux-go-active", text: "active" });
        this.appendCloseButton(el, `Delete workspace ${item.label}`, () => void this.deleteItem(item));
        return;
      }
      this.renderManagementRow(item, el, "omux-workspace-row", "workspace", item.label, item.active === true);
      return;
    }
    if (item.kind === "preset") {
      if (mode === "base") {
        el.addClass("omux-go-row", "omux-go-sidebar-preset");
        el.style.paddingLeft = "8px";
        const icon = el.createSpan({ cls: "omux-go-icon" });
        setIcon(icon, "lucide-panel-right");
        el.createSpan({ cls: "omux-go-label", text: item.label });
        if (item.active) el.createSpan({ cls: "flair mod-pop omux-go-active", text: "active" });
        this.appendCloseButton(el, `Delete sidebar preset ${item.label}`, () => void this.deleteItem(item));
        return;
      }
      this.renderManagementRow(item, el, "omux-preset-row", "sidebar preset", item.label, item.active === true);
      return;
    }
    if (item.kind === "tab") {
      el.addClass("omux-go-row", "omux-go-tab");
      el.style.paddingLeft = `${8 + (item.indent ?? 1) * 18}px`;
      const icon = el.createSpan({ cls: "omux-go-icon" });
      setIcon(icon, "lucide-file");
      el.createSpan({ cls: "omux-go-label", text: item.label });
      this.appendCloseButton(el, `Close tab ${item.label}`, () => this.closeTabItem(item));
      return;
    }
    if (item.kind === "pane") {
      el.addClass("omux-go-row", "omux-go-sidebar-pane");
      el.style.paddingLeft = `${8 + (item.indent ?? 1) * 18}px`;
      const icon = el.createSpan({ cls: "omux-go-icon" });
      setIcon(icon, "lucide-square-dashed");
      el.createSpan({ cls: "omux-go-label", text: item.presetName ? `${item.label} · ${item.presetName}` : item.label });
      return;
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
    if (!selectKey) return;
    const chooser = this.getChooser();
    const values = chooser?.values;
    if (!chooser || !Array.isArray(values)) return;
    const index = values.findIndex((value) => this.itemKey(value.item) === selectKey);
    if (index < 0) return;
    if (typeof chooser.setSelectedItem === "function") chooser.setSelectedItem(index, null);
    else chooser.selectedItem = index;
  }

  private isManagementItem(item: PickItem): boolean {
    return item.kind === "workspace" || item.kind === "preset";
  }

  private moveSelected(delta: number): void {
    const item = this.getSelectedItem();
    const chooser = this.getChooser();
    if (!item || !chooser) return;
    const values = chooser.values ?? [];
    const selectedIndex = chooser.selectedItem;
    if (item.kind === "tab") {
      if (!item.tabId || !item.workspaceName) return;
      let tabNeighbor: PickItem | undefined;
      if (delta < 0) {
        for (let i = selectedIndex - 1; i >= 0; i -= 1) {
          const candidate = values[i]?.item;
          if (candidate?.kind === "tab") {
            tabNeighbor = candidate;
            break;
          }
        }
      } else {
        for (let i = selectedIndex + 1; i < values.length; i += 1) {
          const candidate = values[i]?.item;
          if (candidate?.kind === "tab") {
            tabNeighbor = candidate;
            break;
          }
        }
      }
      if (!tabNeighbor || !tabNeighbor.workspaceName) return;
      const source = item.workspaceName;
      const target = tabNeighbor.workspaceName;
      const tabId = item.tabId;
      const targetTabId = tabNeighbor.tabId ?? null;
      const position = delta < 0 ? "before" : "after";
      void Promise.resolve(
        this.plugin.workspaces.moveTabAcrossWorkspaces(source, tabId, target, targetTabId, position),
      ).then((moved) => {
        if (moved) this.refreshList(`tab:${tabId}`);
      });
      return;
    }
    const isPane = item.kind === "availablePane" && this.currentMode() === "panePicker";
    if ((!this.isManagementItem(item) && !isPane) || this.moveTab) return;
    let neighbor: PickItem | undefined;
    if (delta < 0) {
      for (let i = selectedIndex - 1; i >= 0; i -= 1) {
        const candidate = values[i]?.item;
        if (candidate?.kind === item.kind) {
          neighbor = candidate;
          break;
        }
      }
    } else {
      for (let i = selectedIndex + 1; i < values.length; i += 1) {
        const candidate = values[i]?.item;
        if (candidate?.kind === item.kind) {
          neighbor = candidate;
          break;
        }
      }
    }
    if (!neighbor) return;
    const key = this.itemKey(item);
    if (isPane) {
      const paneType = item.pane?.type;
      const neighborType = neighbor.pane?.type;
      if (!paneType || !neighborType) return;
      void Promise.resolve(this.plugin.sidebars.reorderPane(paneType, neighborType)).then(() => this.refreshList(key));
      return;
    }
    const name = item.kind === "workspace" ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const neighborName = neighbor.kind === "workspace" ? neighbor.workspaceName ?? neighbor.label : neighbor.presetName ?? neighbor.label;
    const promise = item.kind === "workspace"
      ? this.plugin.workspaces.reorder(name, neighborName)
      : this.plugin.sidebars.reorderPreset(name, neighborName);
    void Promise.resolve(promise).then(() => this.refreshList(key));
  }

  private renameSelected(): void {
    const item = this.getSelectedItem();
    if (!item || !this.isManagementItem(item) || this.moveTab) return;
    const isWorkspace = item.kind === "workspace";
    const oldName = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const noun = isWorkspace ? "workspace" : "sidebar preset";
    const capitalized = noun.charAt(0).toUpperCase() + noun.slice(1);
    new NameModal(this.plugin.app, {
      title: `Rename ${noun}`,
      placeholder: `${capitalized} name`,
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
    if (item.kind === "tab") {
      this.closeTabItem(item);
      return;
    }
    if (this.isManagementItem(item)) void this.deleteItem(item);
  }

  private closeTabItem(item: PickItem): void {
    if (item.kind !== "tab" || !item.workspaceName || !item.tabId || this.moveTab) return;
    const workspaceName = item.workspaceName;
    const tabId = item.tabId;
    void Promise.resolve(this.plugin.workspaces.closeTab(workspaceName, tabId)).then((closed) => {
      if (closed) this.refreshList();
    });
  }

  private listNamesForItem(item: PickItem): string[] {
    return item.kind === "workspace" ? this.plugin.workspaces.names : this.plugin.sidebars.presetNames;
  }

  private async deleteItem(item: PickItem): Promise<void> {
    if (!this.isManagementItem(item) || this.moveTab) return;
    const isWorkspace = item.kind === "workspace";
    const name = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const result = isWorkspace
      ? await this.plugin.workspaces.delete(name).then(() => undefined)
      : await this.plugin.sidebars.delete(name);
    if (result === false) return;
    if (this.listNamesForItem(item).length === 0) {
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
        void this.plugin.workspaces.openTab(item.workspaceName ?? "", item.tabIndex ?? 0);
        return;
      case "preset": {
        this.close();
        const name = item.presetName ?? item.label;
        if (name !== this.plugin.sidebars.activePresetName) void this.plugin.sidebars.select(name);
        return;
      }
      case "pane":
        this.close();
        void this.plugin.sidebars.openPaneInPreset(item.presetName ?? "", item.viewType ?? "");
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
          const app = this.plugin.app as unknown as {
            commands?: { executeCommandById?(id: string): unknown };
          };
          void app.commands?.executeCommandById?.(item.actionId);
        }
        return;
      case "newWorkspace":
        this.close();
        this.plugin.newWorkspace();
        return;
      case "newPreset":
        this.close();
        this.plugin.openNewSidebarPresetModal();
        return;
      case "createWorkspace":
        this.close();
        if (item.queryName) void this.plugin.workspaces.create(item.queryName);
        return;
      case "createPreset":
        this.close();
        if (item.queryName) void this.plugin.sidebars.create(item.queryName);
        return;
    }
  }
}

export class SidePickerModal extends FuzzySuggestModal<"left" | "right"> {
  private plugin: OmuxPlugin;
  private pane: PaneOption;

  constructor(plugin: OmuxPlugin, pane: PaneOption) {
    super(plugin.app);
    this.plugin = plugin;
    this.pane = pane;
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
    const side = item.item;
    const row = el.createDiv({ cls: "omux-side-row" });
    const icon = row.createSpan({ cls: "omux-pane-icon" });
    setIcon(icon, side === "left" ? "panel-left" : "panel-right");
    row.createSpan({ text: side === "left" ? "Left sidebar" : "Right sidebar" });
  }

  onChooseItem(item: "left" | "right"): void {
    this.close();
    void this.plugin.sidebars.addPane(item, this.pane.type);
  }
}
