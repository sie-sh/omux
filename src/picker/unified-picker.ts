import { FuzzyMatch, FuzzySuggestModal, Platform, setIcon } from "obsidian";
import type OmuxPlugin from "../main";
import type { PaneOption } from "../base/tree";
import type { SidebarPreset } from "../base/data";
import type { WorkspaceTabEntry } from "../core/workspaces";
import type { PickerKeybindAction, PickerSymbolAction } from "../base/picker-ids";
import { collectSidebarViewTypes, paneIcon, paneLabel } from "../core/sidebars";
import {
  ACTIONS, ACTION_GROUP_HEADINGS, ACTION_GROUP_ORDER,
  actionMenuLabel, actionShownInPicker, commandIdForAction, type ActionGroup,
} from "../core/actions";
import { PICKER_KEYBIND_CONTROLS, resolvePickerKeybind } from "./keybinds";
import { availablePickerActions, isPickerActionAvailable, type PickerAction } from "./picker-actions";
import {
  creationForMode, emptyStateForMode, PICKER_MODE_META, placeholderForMode, symbolTransition,
} from "./picker-modes";
import { basePickerHeading, suggestPickerItems } from "./picker-suggestions";
import type {
  ChooserLike, PickerAvailableActions, PickerCurrentMode, PickerHint, PickerInternals,
  PickerModeKey, PickerSortMode, PickItem, UnifiedPickerOptions,
} from "./types";
import { NameModal } from "../ui/name-modal";
import { debugLog } from "../logging";

export type { PickerModeKey, UnifiedPickerOptions } from "./types";

interface NavRowOptions {
  classes: string[];
  icon: string;
  label: string;
  labelClass?: string;
  paddingLeft?: string;
  active?: boolean;
  close?: { label: string; onClick: () => void };
}

const SORT_MODES: PickerSortMode[] = ["tree", "alphabetical", "recent"];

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
  private sortMode: PickerSortMode = "tree";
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
          this.runAction(control.action);
          return false;
        });
      }
    }
  }

  private actionAvailable(action: PickerAction, item = this.getSelectedItem()): boolean {
    return isPickerActionAvailable(action, availablePickerActions(item, this.currentMode(), this.sortMode, this.moveTab));
  }

  private runAction(action: PickerAction): void {
    const item = this.getSelectedItem();
    if (!item || !this.actionAvailable(action, item)) return;
    switch (action) {
      case "sort":
        this.sortMode = SORT_MODES[(SORT_MODES.indexOf(this.sortMode) + 1) % SORT_MODES.length]!;
        this.updateModeUi();
        this.refreshList(this.itemKey(item));
        return;
      case "rename": this.renameSelected(item); return;
      case "delete": this.deleteSelected(item); return;
      case "swapNext": this.swapSelected(item, 1); return;
      case "swapPrevious": this.swapSelected(item, -1); return;
      case "newPane": {
        const pane = item.pane;
        if (!pane) return;
        this.close();
        if (!Platform.isMobile) void this.plugin.sidebars.spawnPane(pane.type);
        return;
      }
    }
  }

  /** Builds the breadcrumb/symbol header and wires input, key, pointer, and readiness listeners. */
  onOpen(): void {
    super.onOpen();
    if (!Platform.isMobile) this.plugin.sidebars.refreshPaneVisuals();
    debugLog("picker", "open", () => ({ modes: this.modeStack, moveTab: this.moveTab }));
    const promptEl = (this.inputEl.closest(".prompt") as HTMLElement | null) ?? this.modalEl;
    if (promptEl) {
      const breadcrumb = promptEl.createDiv({ cls: "omux-picker-breadcrumb" });
      this.breadcrumbPathEl = breadcrumb.createSpan({ cls: "omux-picker-breadcrumb-path" });
      this.symbolsEl = breadcrumb.createSpan({ cls: "omux-picker-symbols" });
      promptEl.insertBefore(breadcrumb, promptEl.firstChild);
    }
    this.inputListener = () => { this.handleInput(); this.scheduleInstructionUpdate(); };
    this.keyListener = (evt) => { this.handleKeyDown(evt); this.scheduleInstructionUpdate(); };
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

  private currentMode(): PickerCurrentMode {
    return this.modeStack[this.modeStack.length - 1] ?? "base";
  }

  private symbol(action: PickerSymbolAction): string {
    return this.plugin.getPickerSymbol(action);
  }

  /**
   * Applies leading mode-transition symbols to the input, then refreshes UI and rows.
   * Unmatched symbols stay in the query; desktop-only transitions never run on mobile.
   */
  private handleInput(): void {
    let value = this.inputEl.value;
    let changed = false;
    while (value.length > 0) {
      const next = symbolTransition(this.currentMode(), value[0] ?? "", (action) => this.symbol(action), Platform.isMobile);
      if (!next) break;
      this.modeStack = next;
      value = value.slice(1);
      changed = true;
    }
    if (!changed) return this.updateBreadcrumb();
    this.inputEl.value = value;
    this.updateModeUi();
    this.refreshList();
  }

  private handleKeyDown(evt: KeyboardEvent): void {
    if (evt.key === "Enter" && (evt.ctrlKey || evt.metaKey) && !evt.altKey && !evt.shiftKey) {
      if (this.moveTab) {
        const item = this.getSelectedItem();
        if (item?.kind !== "workspace") return;
        evt.preventDefault();
        evt.stopPropagation();
        this.close();
        this.moveTabTo(item, true);
        return;
      }
      if (!this.actionAvailable("newPane")) return;
      evt.preventDefault();
      evt.stopPropagation();
      this.runAction("newPane");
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

  private setPathLabel(el: HTMLElement, text: string): void {
    el.replaceChildren();
    text.split(" > ").forEach((part, index) => {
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
    const meta = PICKER_MODE_META[this.currentMode()];
    if (this.breadcrumbPathEl) this.setPathLabel(this.breadcrumbPathEl, meta.breadcrumb);
    if (!this.symbolsEl) return;
    this.symbolsEl.replaceChildren();
    for (const entry of meta.symbols) {
      if (entry.desktopOnly && Platform.isMobile) continue;
      const symbolText = this.symbol(entry.action);
      const symbol = document.createElement("span");
      symbol.className = "omux-picker-symbol";
      symbol.title = `${symbolText} ${entry.label}`;
      symbol.textContent = `${symbolText} ${entry.label}`;
      this.symbolsEl.appendChild(symbol);
    }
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

  private primaryHint(item: PickItem | undefined, mode: PickerCurrentMode): PickerHint {
    if (this.moveTab && (mode === "workspace" || mode === "spaces")) return { command: "↵", purpose: "move tab" };
    if (mode === "actions") return { command: "↵", purpose: "run action" };
    if (mode === "panes") return { command: "↵", purpose: "add pane" };
    switch (item?.kind) {
      case "action": return { command: "↵", purpose: "run action" };
      case "availablePane": return { command: "↵", purpose: "add pane" };
      case "pane": return { command: "↵", purpose: "open pane" };
      case "tab": return { command: "↵", purpose: mode === "base" ? "open" : "open tab" };
      case "newWorkspace": case "newPreset": case "createWorkspace": case "createPreset":
        return { command: "↵", purpose: "create" };
      default:
        if (mode === "workspace" || mode === "spaces" || mode === "sidebar" || mode === "presets") {
          return { command: "↵", purpose: "switch or create" };
        }
        return { command: "↵", purpose: "open" };
    }
  }

  /** Builds bottom hints for the selected row and updates only when the hint set changed. */
  private updateInstructions(): void {
    const mode = this.currentMode();
    const item = this.getSelectedItem();
    const available = availablePickerActions(item, mode, this.sortMode, this.moveTab);
    const instructions: PickerHint[] = [this.primaryHint(item, mode)];
    if (this.moveTab && item?.kind === "workspace") instructions.push({ command: "Ctrl+↵", purpose: "move in background" });
    if (available.newPane) instructions.push({ command: "Ctrl+↵", purpose: "new pane" });
    if (available.sort) instructions.push({ command: this.keybindHint("sort"), purpose: `sort: ${this.sortMode}` });
    if (available.swap) instructions.push({ command: this.swapHint(), purpose: "swap" });
    if (available.rename) instructions.push({ command: this.keybindHint("rename"), purpose: "rename" });
    if (available.delete) instructions.push({ command: this.keybindHint("delete"), purpose: item?.kind === "tab" ? "close tab" : "delete" });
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
    const mode = this.currentMode();
    const placeholder = placeholderForMode(mode, this.moveTab);
    this.setPlaceholder(placeholder);
    if (this.inputEl) this.inputEl.placeholder = placeholder;
    this.emptyStateText = this.plugin.isReady() ? emptyStateForMode(mode, this.moveTab) : "Loading...";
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
    const names = this.plugin.workspaces.names;
    const visible = this.moveTab ? names.filter((name) => name !== this.plugin.workspaces.activeName) : names;
    return this.sortNames(visible, this.plugin.workspaces.recentNames);
  }

  private orderedPresetNames(): string[] {
    return this.sortNames(this.plugin.sidebars.presetNames, this.plugin.sidebars.recentPresetNames);
  }

  private tabItem(entry: WorkspaceTabEntry, workspaceName: string, tabIndex: number, indent: number): PickItem {
    const { tab, id } = entry;
    return {
      kind: "tab", label: tab.title,
      icon: tab.icon ?? this.plugin.sidebars.getPaneVisuals()[tab.type]?.icon,
      workspaceName, tabIndex, tabId: id, indent,
    };
  }

  private addWorkspaceBlock(items: PickItem[], name: string, includeTabs: boolean): void {
    items.push({ kind: "workspace", label: name, workspaceName: name, active: name === this.plugin.workspaces.activeName });
    if (!includeTabs) return;
    this.plugin.workspaces.getTabEntries(name).forEach((entry, tabIndex) => {
      items.push(this.tabItem(entry, name, tabIndex, 1));
    });
  }

  private addPresetBlock(items: PickItem[], name: string, includePanes: boolean, visuals: Record<string, PaneOption>): void {
    items.push({ kind: "preset", label: name, presetName: name, active: name === this.plugin.sidebars.activePresetName });
    if (!includePanes) return;
    const preset = this.plugin.sidebars.getPreset(name);
    for (const viewType of presetPaneTypes(preset)) {
      const visual = visuals[viewType];
      items.push({
        kind: "pane", label: visual?.label ?? paneLabel(viewType),
        icon: visual?.icon ?? paneIcon(viewType), presetName: name, viewType, indent: 1,
      });
    }
  }

  private actionItems(): PickItem[] {
    const app = this.plugin.app as unknown as { commands?: { commands?: Record<string, { id: string }> } };
    const available = app.commands?.commands ?? {};
    return ACTION_GROUP_ORDER.flatMap((group) =>
      ACTIONS.filter((action) => action.group === group && actionShownInPicker(action) && available[`omux:${commandIdForAction(action)}`])
        .map((action) => ({
          kind: "action" as const, label: action.pickerLabel ?? actionMenuLabel(action),
          actionId: `omux:${commandIdForAction(action)}`, group: action.group, indent: 1,
        })),
    );
  }

  private baseActionItems(): PickItem[] {
    return this.actionItems().map((item) => ({ ...item, indent: 0 }));
  }

  private availablePaneItems(): PickItem[] {
    return this.plugin.sidebars
      .getOrderedAvailablePanes(this.sortMode === "alphabetical" ? "alphabetical" : "recent")
      .map((pane) => ({ kind: "availablePane", label: pane.label, pane }));
  }

  private commandGroupHeading(group: ActionGroup | undefined): string {
    return group ? `Commands > ${ACTION_GROUP_HEADINGS[group]}` : "Commands";
  }

  private tabItems(): PickItem[] {
    const out: PickItem[] = [];
    for (const name of this.orderedWorkspaceNames()) {
      const items = this.plugin.workspaces.getTabEntries(name).map((entry, tabIndex) =>
        this.tabItem(entry, name, tabIndex, 0));
      if (this.sortMode === "alphabetical") items.sort((a, b) => a.label.localeCompare(b.label));
      out.push(...items);
    }
    return out;
  }

  private headingFor(mode: PickerCurrentMode, item: PickItem, searching = false): string | undefined {
    if (mode === "actions") return item.group ? this.commandGroupHeading(item.group) : undefined;
    if (mode === "tabs") return item.workspaceName;
    return mode === "base" ? basePickerHeading(item, searching) : undefined;
  }

  /**
   * Builds mode rows in canonical display order.
   * Mobile omits desktop-only groups; moveTab hides the active workspace target list entry.
   */
  private buildItems(): PickItem[] {
    const items: PickItem[] = [];
    const mode = this.currentMode();
    if (mode === "actions") return this.actionItems();
    if (mode === "panes") return Platform.isMobile ? items : this.availablePaneItems();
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
    if (mode === "tabs") return this.tabItems();
    if (mode === "workspace" || mode === "spaces") {
      const includeTabs = mode === "workspace" && !this.moveTab;
      for (const name of this.orderedWorkspaceNames()) this.addWorkspaceBlock(items, name, includeTabs);
      if (!this.moveTab) items.push({ kind: "newWorkspace", label: "New space" });
      return items;
    }
    if (Platform.isMobile) return items;
    const visuals = this.plugin.sidebars.getPaneVisuals();
    for (const name of this.orderedPresetNames()) this.addPresetBlock(items, name, mode === "sidebar", visuals);
    items.push({ kind: "newPreset", label: "New preset" });
    return items;
  }

  getItems(): PickItem[] {
    return this.buildItems();
  }

  getItemText(item: PickItem): string {
    if (item.kind === "availablePane" && item.pane) return `${item.pane.label} ${item.pane.type}`;
    return item.kind === "tab" && this.currentMode() === "tabs" && item.workspaceName
      ? `${item.label} ${item.workspaceName}`
      : item.label;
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

  /**
   * Returns fuzzy matches in canonical picker order with one group heading per section.
   * Creation rows are appended for typed names in creatable modes unless an exact row exists.
   */
  getSuggestions(query: string): FuzzyMatch<PickItem>[] {
    if (!this.plugin.isReady()) return [];
    const mode = this.currentMode();
    const all = this.buildItems();
    if (mode === "actions" || mode === "tabs" || mode === "base") {
      const searching = query.trim().length > 0;
      return suggestPickerItems(
        all, query, () => super.getSuggestions(query),
        (item) => this.itemKey(item), (item) => this.headingFor(mode, item, searching),
      );
    }
    const matches = super.getSuggestions(query);
    const typed = query.trim();
    const createKind = creationForMode(mode, typed, this.moveTab, Platform.isMobile);
    if (!createKind) return matches;
    const exact = all.some((item) =>
      (item.kind === "workspace" && (item.workspaceName ?? item.label) === typed) ||
      (item.kind === "preset" && (item.presetName ?? item.label) === typed));
    if (exact) return matches;
    const create: PickItem = createKind === "workspace"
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

  private renderCreateRow(el: HTMLElement, label: string): void {
    el.addClass("omux-create-row");
    el.createSpan({ cls: "omux-create-label", text: label });
  }

  /** Renders the shared icon/label/badge/close structure for nav-style picker rows. */
  private renderNavRow(el: HTMLElement, options: NavRowOptions): void {
    for (const cls of options.classes) el.addClass(cls);
    if (options.paddingLeft) el.style.paddingLeft = options.paddingLeft;
    const icon = el.createSpan({ cls: "omux-go-icon" }); setIcon(icon, options.icon);
    el.createSpan(options.labelClass ? { cls: options.labelClass, text: options.label } : { text: options.label });
    if (options.active) el.createSpan({ cls: "flair mod-pop omux-go-active", text: "active" });
    if (options.close) this.appendCloseButton(el, options.close.label, options.close.onClick);
  }

  /** Renders workspace/preset rows: compact base row or detailed container row in submodes. */
  private renderContainerRow(el: HTMLElement, item: PickItem): void {
    const isWorkspace = item.kind === "workspace";
    const name = isWorkspace ? item.workspaceName ?? item.label : item.presetName ?? item.label;
    const close = this.moveTab ? undefined : { label: `Delete ${name}`, onClick: () => void this.deleteItem(item) };
    const mode = this.currentMode();
    if (mode === "base") {
      this.renderNavRow(el, {
        classes: ["omux-go-row"], paddingLeft: "8px",
        icon: isWorkspace ? "lucide-layers" : "lucide-panel-right",
        label: name, labelClass: "omux-go-label", active: item.active, close,
      });
      return;
    }
    el.addClass(isWorkspace ? "omux-workspace-row" : "omux-preset-row");
    const main = el.createDiv({ cls: "omux-workspace-main" });
    const title = main.createDiv({ cls: "omux-workspace-title" });
    title.createSpan({ text: name });
    if (item.active) title.createSpan({ cls: "flair mod-pop", text: "active" });
    if (isWorkspace && mode !== "workspace") {
      for (const tab of this.plugin.workspaces.getTabs(name)) {
        main.createDiv({ cls: "omux-workspace-tab", text: tab.title });
      }
    } else if (!isWorkspace && mode !== "sidebar") {
      const preset = this.plugin.sidebars.getPreset(name);
      const left = collectSidebarViewTypes(preset?.surfaces.left.root).map(paneLabel).join(", ");
      const right = collectSidebarViewTypes(preset?.surfaces.right.root).map(paneLabel).join(", ");
      if (left) main.createDiv({ cls: "omux-workspace-tab", text: `Left: ${left}` });
      if (right) main.createDiv({ cls: "omux-workspace-tab", text: `Right: ${right}` });
    }
    if (close) this.appendCloseButton(el, close.label, close.onClick);
  }

  /** Inserts the optional section heading once, then renders the row body by kind. */
  renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
    const item = match.item;
    this.insertGroupHeading(el, item.groupHeading);
    switch (item.kind) {
      case "createWorkspace": case "createPreset": this.renderCreateRow(el, item.label); return;
      case "newWorkspace": case "newPreset": this.renderCreateRow(el, `${item.label}…`); return;
      case "availablePane":
        if (item.pane) {
          this.renderNavRow(el, { classes: ["omux-pane-row"], icon: item.pane.icon ?? "lucide-square-dashed", label: item.pane.label });
        }
        return;
      case "action":
        el.addClass("omux-action-row");
        el.style.paddingLeft = `${8 + (item.indent ?? 0) * 18}px`;
        this.setPathLabel(el.createSpan(), item.label);
        return;
      case "workspace": case "preset": this.renderContainerRow(el, item); return;
      case "tab":
        this.renderNavRow(el, {
          classes: ["omux-go-row", "omux-go-tab"], paddingLeft: `${8 + (item.indent ?? 1) * 18}px`,
          icon: item.icon ?? "lucide-file", label: item.label, labelClass: "omux-go-label",
          close: { label: `Close tab ${item.label}`, onClick: () => this.closeTabItem(item) },
        });
        return;
      case "pane":
        this.renderNavRow(el, {
          classes: ["omux-go-row", "omux-go-sidebar-pane"], paddingLeft: `${8 + (item.indent ?? 1) * 18}px`,
          icon: item.icon ?? "lucide-square-dashed", label: item.label, labelClass: "omux-go-label",
        });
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
    return values[Math.max(0, Math.min(values.length - 1, chooser?.selectedItem ?? 0))]?.item;
  }

  /** Re-runs suggestions, optionally restoring selection to the row matching `selectKey`. */
  private refreshList(selectKey?: string): void {
    const internals = this as unknown as PickerInternals;
    if (typeof internals.updateSuggestions === "function") internals.updateSuggestions.call(this);
    const chooser = selectKey ? this.getChooser() : undefined;
    const values = chooser?.values;
    if (selectKey && chooser && Array.isArray(values)) {
      const index = values.findIndex((value) => this.itemKey(value.item) === selectKey);
      if (index >= 0) {
        if (typeof chooser.setSelectedItem === "function") chooser.setSelectedItem(index, null);
        else chooser.selectedItem = index;
      }
    }
    this.scheduleInstructionUpdate();
  }

  /** Swaps the selected row with its same-kind neighbor and refreshes after the async reorder. */
  private swapSelected(item: PickItem, delta: number): void {
    if (item.kind !== "tab" && item.kind !== "availablePane" && item.kind !== "workspace" && item.kind !== "preset") {
      return;
    }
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
    if (item.kind === "tab") {
      if (!item.tabId || !item.workspaceName || !neighbor.workspaceName) return;
      void this.plugin.workspaces
        .moveTabAcrossWorkspaces(item.workspaceName, item.tabId, neighbor.workspaceName, neighbor.tabId ?? null, delta < 0 ? "before" : "after")
        .then((moved) => { if (moved) this.refreshList(`tab:${item.tabId}`); });
      return;
    }
    if (item.kind === "availablePane") {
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

  private renameSelected(item: PickItem): void {
    if (item.kind !== "workspace" && item.kind !== "preset") return;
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

  private deleteSelected(item: PickItem): void {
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

  private moveTabTo(item: PickItem, background: boolean): void {
    const name = item.workspaceName ?? item.label;
    void this.plugin.workspaces.moveCurrentTab(name, background);
  }

  /** Dispatches the chosen row after closing the modal; every side effect runs post-close. */
  onChooseItem(item: PickItem): void {
    this.close();
    switch (item.kind) {
      case "workspace": {
        const name = item.workspaceName ?? item.label;
        if (this.moveTab) this.moveTabTo(item, false);
        else if (name !== this.plugin.workspaces.activeName) void this.plugin.workspaces.load(name);
        return;
      }
      case "tab":
        void this.plugin.workspaces.openTab(item.workspaceName ?? "", item.tabIndex ?? 0, item.tabId);
        return;
      case "preset": {
        if (Platform.isMobile) return;
        const name = item.presetName ?? item.label;
        if (name !== this.plugin.sidebars.activePresetName) void this.plugin.sidebars.select(name);
        return;
      }
      case "pane":
        if (!Platform.isMobile) void this.plugin.sidebars.openPaneInPreset(item.presetName ?? "", item.viewType ?? "");
        return;
      case "availablePane": {
        const pane = item.pane;
        if (!pane) return;
        void this.plugin.sidebars.pickOrFocusPane(pane.type).then((handled) => {
          if (!handled) new SidePickerModal(this.plugin, pane).open();
        });
        return;
      }
      case "action":
        if (item.actionId) {
          const app = this.plugin.app as unknown as { commands?: { executeCommandById?(id: string): unknown } };
          void app.commands?.executeCommandById?.(item.actionId);
        }
        return;
      case "newWorkspace": this.plugin.newSpace(); return;
      case "newPreset":
        if (!Platform.isMobile) this.plugin.openNewPresetModal();
        return;
      case "createWorkspace":
        if (item.queryName) void this.plugin.workspaces.create(item.queryName);
        return;
      case "createPreset":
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
    this.setInstructions([{ command: "↵", purpose: "add to sidebar" }, { command: "esc", purpose: "cancel" }]);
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
