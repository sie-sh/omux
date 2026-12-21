import { Platform, Plugin } from "obsidian";
import type { OmuxData } from "./types";
import { nextWorkspaceName } from "./utils";
import { WorkspaceManager } from "./workspaces/workspace-manager";
import { SidebarManager } from "./sidebars/sidebar-manager";
import { registerCommands } from "./commands";
import { OmuxSettingTab } from "./settings";
import { NameModal } from "./ui/name-modal";
import { UnifiedPickerModal } from "./ui/unified-picker";
import { StatusBarController } from "./ui/status-bar";
import { NavigationHud } from "./ui/navigation-hud";
import { ObsidianHost } from "./host/obsidian-host";
import { resolvePickerKeybind, type PickerKeybindAction } from "./core/picker-keybinds";

export default class OmuxPlugin extends Plugin {
  state: OmuxData = {};
  initialized = false;
  workspaces!: WorkspaceManager;
  sidebars!: SidebarManager;
  private statusBar!: StatusBarController;
  private navigationHud!: NavigationHud;
  private unhookSearch: (() => void) | null = null;
  private dataSaveChain: Promise<void> = Promise.resolve();

  onload(): void {
    this.navigationHud = new NavigationHud(this.app);
    const host = new ObsidianHost(this.app);
    this.workspaces = new WorkspaceManager(
      host,
      () => this.state,
      () => this.persistData(),
      () => this.updateStatusBar(),
    );
    this.sidebars = new SidebarManager(
      host,
      () => this.state,
      () => this.persistData(),
      () => this.updateStatusBar(),
    );
    this.statusBar = new StatusBarController(this, {
      openWorkspacePicker: () => this.openWorkspacePicker(),
      newWorkspace: () => this.newWorkspace(),
      selectWorkspace: (name) => this.workspaces.load(name).catch((err) => console.error("omux: failed to switch workspace", err)),
      renameWorkspace: (name) => this.openRenameWorkspaceModal(name),
      deleteWorkspace: (name) => this.workspaces.delete(name).catch((err) => console.error("omux: failed to delete workspace", err)),
      workspaceNames: () => this.workspaces.names,
      activeWorkspaceName: () => this.workspaces.activeName,
      openSidebarPresetPicker: () => this.openSidebarPresetPicker(),
      newSidebarPreset: () => this.openNewSidebarPresetModal(),
      selectSidebarPreset: (name) => this.sidebars.select(name).catch((err) => console.error("omux: failed to switch sidebar preset", err)),
      renameSidebarPreset: (name) => this.openRenameSidebarPresetModal(name),
      deleteSidebarPreset: (name) => this.sidebars.delete(name).catch((err) => console.error("omux: failed to delete sidebar preset", err)),
      sidebarPresetNames: () => this.sidebars.presetNames,
      activeSidebarPresetName: () => this.sidebars.activePresetName,
    });
    registerCommands(this);
    this.addSettingTab(new OmuxSettingTab(this.app, this));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.handleLayoutChange()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.handleLayoutChange()));
    this.app.workspace.onLayoutReady(() => {
      void this.initialize();
      if (!Platform.isMobile) {
        this.unhookSearch = host.hookGlobalSearch((proceed) => this.routeSearchOpen(proceed));
      }
    });
  }

  onunload(): void {
    this.unhookSearch?.();
    this.unhookSearch = null;
    this.workspaces.onUnload();
    this.sidebars.onUnload();
    this.statusBar.remove();
    this.navigationHud.destroy();
  }

  private routeSearchOpen(proceed: () => unknown): unknown {
    if (!this.initialized) return proceed();
    const active = this.sidebars.activePresetName;
    if (this.sidebars.presetHasType(this.sidebars.getPreset(active), "search")) {
      return proceed();
    }
    const target = this.sidebars.findPresetWithPane("search", active);
    if (!target) return proceed();
    return (async () => {
      const switched = await this.sidebars
        .select(target, { captureCurrent: false })
        .catch((err) => {
          console.error("omux: failed to switch to search preset", err);
          return false;
        });
      if (!switched) console.error(`omux: could not open search preset "${target}"`);
      return proceed();
    })();
  }

  private async initialize(): Promise<void> {
    let loaded: OmuxData | null = null;
    try {
      loaded = (await this.loadData()) as OmuxData | null;
    } catch (err) {
      console.error("omux: failed to read plugin data; leaving stored data untouched", err);
      return;
    }
    this.state = loaded && typeof loaded === "object" && !Array.isArray(loaded) ? loaded : {};
    try {
      await this.workspaces.initialize();
    } catch (err) {
      console.error("omux: failed to initialize workspaces", err);
    }
    try {
      await this.sidebars.initialize();
    } catch (err) {
      console.error("omux: failed to initialize sidebar presets", err);
    }
    this.initialized = true;
    this.statusBar.setup();
    this.updateStatusBar();
  }

  private handleLayoutChange(): void {
    if (!this.initialized) return;
    this.workspaces.onLayoutChange();
    this.sidebars.onLayoutChange();
  }

  private async persistData(): Promise<void> {
    const attempt = this.dataSaveChain.then(() => this.saveData(this.state));
    this.dataSaveChain = attempt.catch((err) => {
      console.error("omux: failed to save plugin data", err);
    });
    await attempt;
  }

  private updateStatusBar(): void {
    this.statusBar.update(this.workspaces.activeName, this.sidebars.activePresetName);
  }

  openWorkspacePicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "workspaceOnly"] }).open();
  }

  newWorkspace(): void {
    void this.workspaces.create(nextWorkspaceName(this.workspaces.names));
  }

  moveCurrentTabToWorkspace(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "workspaceOnly"], moveTab: true }).open();
  }

  openRenameWorkspaceModal(targetName?: string): void {
    const current = targetName ?? this.workspaces.activeName;
    if (!current) return;
    new NameModal(this.app, {
      title: "Rename workspace",
      placeholder: "Workspace name",
      initial: current,
      submitLabel: "Rename",
      onSubmit: async (name) => this.workspaces.rename(name, current),
    }).open();
  }

  openRenameSidebarPresetModal(name: string): void {
    if (!name) return;
    new NameModal(this.app, {
      title: "Rename sidebar preset",
      placeholder: "Sidebar preset name",
      initial: name,
      submitLabel: "Rename",
      onSubmit: async (newName) => this.sidebars.renamePreset(name, newName),
    }).open();
  }

  openSidebarPresetPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["sidebarOnly"] }).open();
  }

  openNewSidebarPresetModal(): void {
    new NameModal(this.app, {
      title: "New sidebar preset",
      placeholder: "Preset name",
      initial: this.sidebars.suggestPresetName(),
      onSubmit: async (name) => this.sidebars.create(name),
    }).open();
  }

  openAddPaneFlow(): void {
    new UnifiedPickerModal(this, { initialModes: ["sidebar", "panePicker"] }).open();
  }

  openGoAnywherePicker(): void {
    new UnifiedPickerModal(this).open();
  }

  openCommandsPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["actions"] }).open();
  }

  getNavigationHudEnabled(): boolean {
    return this.state.settings?.showNavigationHud !== false;
  }

  async setNavigationHudEnabled(value: boolean): Promise<void> {
    this.state.settings = { ...(this.state.settings ?? {}), showNavigationHud: value };
    if (!value) this.navigationHud.hide();
    await this.persistData();
  }

  getPickerKeybind(action: PickerKeybindAction): string {
    return resolvePickerKeybind(action, this.state.settings?.pickerKeybinds?.[action]).id;
  }

  async setPickerKeybind(action: PickerKeybindAction, optionId: string): Promise<void> {
    const resolved = resolvePickerKeybind(action, optionId);
    this.state.settings = {
      ...(this.state.settings ?? {}),
      pickerKeybinds: {
        ...(this.state.settings?.pickerKeybinds ?? {}),
        [action]: resolved.id,
      },
    };
    await this.persistData();
  }

  async cycleWorkspace(delta: number): Promise<void> {
    await this.workspaces.cycle(
      delta,
      (info) => this.showNavigationHud("workspace", info.target, info.exited),
      () => this.navigationHud.hide(),
    );
  }

  async cycleSidebar(delta: number): Promise<void> {
    await this.sidebars.cycle(
      delta,
      (info) => this.showNavigationHud("sidebar", info.target, info.exited),
      () => this.navigationHud.hide(),
    );
  }

  private showNavigationHud(kind: "workspace" | "sidebar", current: string, exited: string): void {
    if (!this.getNavigationHudEnabled()) return;
    const names = kind === "workspace" ? this.workspaces.names : this.sidebars.presetNames;
    this.navigationHud.show({ kind, current, exited, names });
  }
}

export { CycleQueue } from "./core/cycle-queue";
export { PICKER_KEYBIND_CONTROLS, resolvePickerKeybind } from "./core/picker-keybinds";
export { cleanSidebarPreset, appendSidebarPane, collectSidebarViewTypes, getAvailablePanes, sameSidebarPreset, selectedSidebarLeaves } from "./core/sidebars";
export { normalizeWorkspaceTree, serializeWorkspaceTree, collectWorkspaceTabs, collectWorkspaceTabEntries, emptyWorkspaceTree, moveLeafBetweenTrees, resolveActiveLeafId } from "./core/workspaces";
export { deepClone, swapRecordKeys, uniqueName, nextWorkspaceName } from "./utils";
