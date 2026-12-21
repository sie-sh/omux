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
import { migrateOmuxData, OMUX_DATA_VERSION } from "./core/migration";
import { debugLog, setDebugLogging } from "./debug";

export default class OmuxPlugin extends Plugin {
  state: OmuxData = { version: OMUX_DATA_VERSION };
  initialized = false;
  workspaces!: WorkspaceManager;
  sidebars!: SidebarManager;
  private statusBar!: StatusBarController;
  private navigationHud!: NavigationHud;
  private host!: ObsidianHost;
  private unhookSearch: (() => void) | null = null;
  private unhookSidebarToggle: (() => void) | null = null;
  private dataSaveChain: Promise<void> = Promise.resolve();

  onload(): void {
    debugLog("lifecycle", "onload", () => ({ platform: Platform.isMobile ? "mobile" : "desktop" }));
    this.navigationHud = new NavigationHud(this.app);
    this.host = new ObsidianHost(this.app);
    const host = this.host;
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
      debugLog("lifecycle", "layout-ready");
      void this.initialize();
      this.unhookSidebarToggle = host.hookSidebarToggle(() => {
        if (this.initialized) this.sidebars.onLayoutChange();
      });
      if (!Platform.isMobile) {
        this.unhookSearch = host.hookGlobalSearch((proceed) => this.routeSearchOpen(proceed));
      }
    });
  }

  onunload(): void {
    debugLog("lifecycle", "onunload", () => ({
      activeWorkspace: this.workspaces.activeName,
      activeSidebar: this.sidebars.activePresetName,
    }));
    this.unhookSearch?.();
    this.unhookSearch = null;
    this.unhookSidebarToggle?.();
    this.unhookSidebarToggle = null;
    this.workspaces.onUnload();
    this.sidebars.onUnload();
    this.statusBar.remove();
    this.navigationHud.destroy();
    setDebugLogging(false);
  }

  private routeSearchOpen(proceed: () => unknown): unknown {
    debugLog("search", "open intercepted", () => ({ initialized: this.initialized }));
    if (!this.initialized) return proceed();
    const active = this.sidebars.activePresetName;
    if (this.sidebars.presetHasType(this.sidebars.getPreset(active), "search")) {
      debugLog("search", "active preset already has search", () => ({ active }));
      this.host.cancelFocusGuard();
      return proceed();
    }
    const target = this.sidebars.findPresetWithPane("search", active);
    debugLog("search", "route decision", () => ({ active, target: target ?? null }));
    if (!target) return proceed();
    return (async () => {
      const switched = await this.sidebars
        .select(target, { captureCurrent: false })
        .catch((err) => {
          console.error("omux: failed to switch to search preset", err);
          return false;
        });
      if (!switched) console.error(`omux: could not open search preset "${target}"`);
      debugLog("search", "switch complete", () => ({ target, switched }));
      this.host.cancelFocusGuard();
      return proceed();
    })();
  }

  private async initialize(): Promise<void> {
    let loaded: unknown = null;
    try {
      loaded = await this.loadData();
    } catch (err) {
      console.error("omux: failed to read plugin data; leaving stored data untouched", err);
      return;
    }
    const rawSettings =
      loaded && typeof loaded === "object" && !Array.isArray(loaded) && "settings" in loaded
        ? loaded.settings
        : undefined;
    const rawDebug =
      !!rawSettings && typeof rawSettings === "object" && "debugLogging" in rawSettings &&
      rawSettings.debugLogging === true;
    setDebugLogging(rawDebug);
    debugLog("lifecycle", "initialize start", () => ({ loaded: loaded !== null, rawDebug }));
    const rawVersion =
      loaded && typeof loaded === "object" && !Array.isArray(loaded) &&
      "version" in loaded && typeof loaded.version === "number"
        ? loaded.version
        : 0;
    this.state = migrateOmuxData(loaded);
    setDebugLogging(this.state.settings?.debugLogging === true);
    if (rawVersion !== OMUX_DATA_VERSION) {
      try {
        await this.persistData();
      } catch (err) {
        console.error("omux: failed to save migrated plugin data", err);
      }
    }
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
    debugLog("lifecycle", "initialize complete", () => ({
      version: this.state.version,
      activeWorkspace: this.workspaces.activeName,
      activeSidebar: this.sidebars.activePresetName,
    }));
  }

  private handleLayoutChange(): void {
    if (!this.initialized) return;
    debugLog("layout", "workspace layout event", () => ({
      activeWorkspace: this.workspaces.activeName,
      activeSidebar: this.sidebars.activePresetName,
    }));
    this.workspaces.onLayoutChange();
    this.sidebars.onLayoutChange();
  }

  private async persistData(): Promise<void> {
    debugLog("persist", "save queued", () => ({
      version: this.state.version,
      workspaces: this.workspaces ? this.workspaces.names.length : 0,
      sidebars: this.sidebars ? this.sidebars.presetNames.length : 0,
    }));
    const attempt = this.dataSaveChain.then(() => this.saveData(this.state));
    this.dataSaveChain = attempt.catch((err) => {
      console.error("omux: failed to save plugin data", err);
      debugLog("persist", "save failed", () => ({ error: String(err) }));
    });
    await attempt;
    debugLog("persist", "save complete");
  }

  private updateStatusBar(): void {
    debugLog("status-bar", "update", () => ({
      workspace: this.workspaces.activeName,
      sidebar: this.sidebars.activePresetName,
    }));
    this.statusBar.update(this.workspaces.activeName, this.sidebars.activePresetName);
  }

  openWorkspacePicker(): void {
    debugLog("picker", "open workspace picker");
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
    debugLog("picker", "open sidebar preset picker");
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
    debugLog("picker", "open go-anywhere picker");
    new UnifiedPickerModal(this).open();
  }

  openCommandsPicker(): void {
    debugLog("picker", "open commands picker");
    new UnifiedPickerModal(this, { initialModes: ["actions"] }).open();
  }

  getDebugLoggingEnabled(): boolean {
    return this.state.settings?.debugLogging === true;
  }

  async setDebugLoggingEnabled(value: boolean): Promise<void> {
    this.state.settings = { ...(this.state.settings ?? {}), debugLogging: value };
    setDebugLogging(value);
    debugLog("settings", "debug logging changed", () => ({ value }));
    await this.persistData();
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
    debugLog("hud", "show", () => ({ kind, current, exited }));
    if (!this.getNavigationHudEnabled()) return;
    const names = kind === "workspace" ? this.workspaces.names : this.sidebars.presetNames;
    this.navigationHud.show({ kind, current, exited, names });
  }
}

export { CycleQueue } from "./core/cycle-queue";
export { PICKER_KEYBIND_CONTROLS, resolvePickerKeybind } from "./core/picker-keybinds";
export {
  appendSidebarPane,
  applySidebarCapturePolicy,
  collectSidebarViewTypes,
  compareSidebarPresets,
  getAvailablePanes,
  migrateSidebarPreset,
  needsSidebarPresetMigration,
  planSidebarApply,
  selectedSidebarLeaves,
  SIDEBAR_COMPARE_OPTIONAL,
  SIDEBAR_COMPARE_FULL,
  sidebarComparePolicy,
} from "./core/sidebars";
export { migrateOmuxData, OMUX_DATA_VERSION } from "./core/migration";
export { debugLog, isDebugLoggingEnabled, setDebugLogging } from "./debug";
export { migrateWorkspaceTree, serializeWorkspaceTree, collectWorkspaceTabs, collectWorkspaceTabEntries, emptyWorkspaceTree, moveLeafBetweenTrees, resolveActiveLeafId } from "./core/workspaces";
export { deepClone, swapRecordKeys, uniqueName, nextWorkspaceName } from "./utils";
