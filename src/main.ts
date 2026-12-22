import { Notice, Platform, Plugin } from "obsidian";
import type { OmuxData, OmuxSettings } from "./types";
import { nextWorkspaceName } from "./core/utils";
import { migrateOmuxData, OMUX_DATA_VERSION, defaultOmuxSettings } from "./core/migration";
import type { PickerKeybindAction } from "./core/picker-keybinds";
import { normalizePickerSymbol, pickerSymbolDefault, type PickerSymbolAction } from "./core/picker-symbols";
import { WorkspaceManager } from "./features/workspace-manager";
import { SidebarManager } from "./features/sidebar-manager";
import { ObsidianHost } from "./host/obsidian-host";
import { COMMAND_ACTIONS, commandActionToggle, registerCommands } from "./commands";
import { RIBBON_ITEMS } from "./ui/ribbon";
import { OmuxSettingTab } from "./settings";
import { ConfirmModal, NameModal } from "./ui/name-modal";
import { UnifiedPickerModal } from "./ui/unified-picker";
import { StatusBarController } from "./ui/status-bar";
import { NavigationHud } from "./ui/navigation-hud";
import { reportError } from "./errors";
import { debugLog, logger, logError, setDebugLogging } from "./logging";

export default class OmuxPlugin extends Plugin {
  state: OmuxData = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
  initialized = false;
  workspaces!: WorkspaceManager;
  sidebars!: SidebarManager;
  private host!: ObsidianHost;
  private statusBar!: StatusBarController;
  private navigationHud!: NavigationHud;
  private unhookSearch: (() => void) | null = null;
  private unhookSidebarToggle: (() => void) | null = null;
  private unhookSidebarOpenTracing: (() => void) | null = null;
  private dataSaveChain: Promise<void> = Promise.resolve();
  private readyListeners = new Set<() => void>();
  private registeredCommandActionIds = new Set<string>();
  private ribbonEls = new Map<string, HTMLElement>();

  isReady(): boolean {
    return this.initialized;
  }

  onReady(listener: () => void): () => void {
    if (this.initialized) {
      listener();
      return () => {};
    }
    this.readyListeners.add(listener);
    return () => {
      this.readyListeners.delete(listener);
    };
  }

  private markReady(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.navigationHud?.hideLoading();
    for (const listener of [...this.readyListeners]) {
      try {
        listener();
      } catch (err) {
        logError("lifecycle", "ready listener failed", () => ({ error: String(err) }));
      }
    }
    this.readyListeners.clear();
  }

  onload(): void {
    const adapter = (this.app.vault as unknown as { adapter?: unknown }).adapter;
    logger.configure({
      adapter: adapter as never,
      dir: this.manifest.dir ?? ".obsidian/plugins/omux",
      metadata: {
        plugin: this.manifest.id,
        version: this.manifest.version,
        platform: Platform.isMobile ? "mobile" : "desktop",
      },
    });
    debugLog("lifecycle", "onload", () => ({ platform: Platform.isMobile ? "mobile" : "desktop" }));
    this.navigationHud = new NavigationHud(this.app);
    this.host = new ObsidianHost(this.app);
    const host = this.host;
    this.unhookSidebarOpenTracing = host.hookSidebarOpenTracing();
    this.workspaces = new WorkspaceManager(host, () => this.state, () => this.persistData(), () => this.updateStatusBar());
    this.sidebars = new SidebarManager(host, () => this.state, () => this.persistData(), () => this.updateStatusBar());
    this.statusBar = new StatusBarController(this, {
      openWorkspacePicker: () => this.openWorkspacePicker(),
      newWorkspace: () => this.newWorkspace(),
      selectWorkspace: (name) => void this.workspaces.load(name),
      renameWorkspace: (name) => this.openRenameWorkspaceModal(name),
      deleteWorkspace: (name) => void this.workspaces.delete(name),
      workspaceNames: () => this.workspaces.names,
      activeWorkspaceName: () => this.workspaces.activeName,
      openSidebarPresetPicker: () => this.openSidebarPresetPicker(),
      newSidebarPreset: () => this.openNewSidebarPresetModal(),
      selectSidebarPreset: (name) => void this.sidebars.select(name),
      renameSidebarPreset: (name) => this.openRenameSidebarPresetModal(name),
      deleteSidebarPreset: (name) => void this.sidebars.delete(name),
      sidebarPresetNames: () => this.sidebars.presetNames,
      activeSidebarPresetName: () => this.sidebars.activePresetName,
    });
    registerCommands(this);
    this.setupRibbonItems();
    this.addSettingTab(new OmuxSettingTab(this.app, this));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.handleLayoutChange()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.handleLayoutChange()));
    this.app.workspace.onLayoutReady(() => {
      void this.initialize().catch((err) => {
        logError("lifecycle", "initialize failed", () => ({ error: String(err) }));
        this.markReady();
      });
      this.unhookSidebarToggle = host.hookSidebarToggle(() => {
        if (this.initialized) this.sidebars.onLayoutChange();
      });
      if (!Platform.isMobile) this.unhookSearch = host.hookGlobalSearch((proceed) => this.routeSearchOpen(proceed));
    });
  }

  onunload(): void {
    debugLog("lifecycle", "onunload");
    this.unhookSearch?.();
    this.unhookSearch = null;
    this.unhookSidebarToggle?.();
    this.unhookSidebarToggle = null;
    this.unhookSidebarOpenTracing?.();
    this.unhookSidebarOpenTracing = null;
    this.workspaces?.onUnload();
    this.sidebars?.onUnload();
    this.statusBar?.remove();
    this.navigationHud?.destroy();
    for (const el of this.ribbonEls.values()) el.remove();
    this.ribbonEls.clear();
    setDebugLogging(false);
  }

  private routeSearchOpen(proceed: () => unknown): unknown {
    if (!this.initialized) return proceed();
    const active = this.sidebars.activePresetName;
    if (this.sidebars.presetHasType(this.sidebars.getPreset(active), "search")) {
      this.host.cancelFocusGuard();
      return proceed();
    }
    const target = this.sidebars.findPresetWithPane("search", active);
    if (!target) return proceed();
    return (async () => {
      await this.sidebars.select(target, { captureCurrent: false });
      this.host.cancelFocusGuard();
      return proceed();
    })();
  }

  private async backupDataFile(): Promise<void> {
    // Obsidian's public Vault typing omits the adapter used for data.json backups.
    const vault = this.app.vault as unknown as {
      adapter?: {
        read?(path: string): Promise<string>;
        write?(path: string, data: string): Promise<void>;
        exists?(path: string): Promise<boolean>;
      };
    };
    const adapter = vault.adapter;
    if (!adapter?.read || !adapter.write) return;
    const dir = this.manifest.dir ?? ".obsidian/plugins/omux";
    const path = `${dir}/data.json`;
    let raw: string;
    try {
      raw = await adapter.read(path);
    } catch {
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let backup = `${path}.backup-${stamp}`;
    if (typeof adapter.exists === "function") {
      let index = 1;
      while (await adapter.exists(backup)) {
        backup = `${path}.backup-${stamp}-${index}`;
        index += 1;
      }
    }
    await adapter.write(backup, raw);
  }

  private async backupCorruptData(): Promise<void> {
    try {
      await this.backupDataFile();
    } catch (err) {
      logError("lifecycle", "backup corrupt data failed", () => ({ error: String(err) }));
      reportError("Could not back up corrupted Omux data.", "lifecycle", "backup failed", { error: String(err) });
    }
  }

  private async dataFileExists(): Promise<boolean> {
    const adapter = (this.app.vault as unknown as {
      adapter?: { exists?(path: string): Promise<boolean> };
    }).adapter;
    if (typeof adapter?.exists !== "function") return false;
    const dir = this.manifest.dir ?? ".obsidian/plugins/omux";
    try {
      return await adapter.exists(`${dir}/data.json`);
    } catch {
      return false;
    }
  }

  private async initialize(): Promise<void> {
    const hadDataFile = await this.dataFileExists();
    let loaded: unknown = null;
    let corrupt = false;
    try {
      loaded = await this.loadData();
    } catch (err) {
      corrupt = true;
      logError("lifecycle", "loadData failed", () => ({ error: String(err) }));
    }
    if (!corrupt && loaded === null && hadDataFile) {
      corrupt = true;
      logError("lifecycle", "data file exists but could not be parsed");
    }
    let migrated: OmuxData;
    if (corrupt) {
      await this.backupCorruptData();
      reportError("Omux data was corrupted; backed it up and regenerated from the current layout.", "lifecycle", "corrupt data");
      migrated = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
    } else {
      try {
        migrated = migrateOmuxData(loaded);
      } catch (err) {
        await this.backupCorruptData();
        reportError("Omux data was corrupted; backed it up and regenerated from the current layout.", "lifecycle", "corrupt data", { error: String(err) });
        migrated = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
      }
    }
    const storedVersion = loaded && typeof loaded === "object" && !Array.isArray(loaded) && "version" in loaded && typeof (loaded as { version?: unknown }).version === "number"
      ? (loaded as { version: number }).version
      : 0;
    this.state = migrated;
    setDebugLogging(this.state.settings?.debugLogging === true);
    this.syncCommandActions();
    this.syncRibbonItems();
    if (!corrupt && storedVersion !== OMUX_DATA_VERSION) {
      try {
        await this.persistData();
      } catch (err) {
        reportError("Failed to save migrated Omux data.", "lifecycle", "migration save failed", { error: String(err) });
      }
    }
    try {
      await this.workspaces.initialize();
    } catch (err) {
      reportError("Failed to initialize workspaces.", "lifecycle", "workspace initialize failed", { error: String(err) });
    }
    try {
      await this.sidebars.initialize();
    } catch (err) {
      reportError("Failed to initialize sidebar presets.", "lifecycle", "sidebar initialize failed", { error: String(err) });
    }
    this.markReady();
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
    this.workspaces.onLayoutChange();
    this.sidebars.onLayoutChange();
  }

  private async persistData(): Promise<void> {
    const attempt = this.dataSaveChain.then(() => this.saveData(this.state));
    this.dataSaveChain = attempt.catch((err) => {
      logError("persist", "save failed", () => ({ error: String(err) }));
    });
    await attempt;
  }

  private updateStatusBar(): void {
    this.statusBar?.update(this.workspaces.activeName, this.sidebars.activePresetName);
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

  openTabPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "tabPicker"] }).open();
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

  getDebugLoggingEnabled(): boolean {
    return this.state.settings?.debugLogging === true;
  }

  async setDebugLoggingEnabled(value: boolean): Promise<void> {
    const previous = this.state.settings;
    this.state.settings = { ...(this.state.settings ?? {}), debugLogging: value };
    setDebugLogging(value);
    try {
      await this.persistData();
    } catch (err) {
      if (previous) this.state.settings = previous;
      else delete this.state.settings;
      setDebugLogging(this.getDebugLoggingEnabled());
      reportError("Failed to save debug logging setting.", "settings", "debug persist failed", { error: String(err) });
    }
  }

  getNavigationHudEnabled(): boolean {
    return this.state.settings?.showNavigationHud !== false;
  }

  async setNavigationHudEnabled(value: boolean): Promise<void> {
    await this.updateSetting({ showNavigationHud: value });
  }

  getCommandActionEnabled(id: string): boolean {
    const toggle = commandActionToggle(id);
    const action = COMMAND_ACTIONS.find((item) => item.id === id);
    const key = toggle?.id ?? id;
    const defaultEnabled = toggle?.defaultEnabled ?? action?.defaultEnabled ?? false;
    return this.state.settings?.commandActions?.[key] ?? defaultEnabled;
  }

  async setCommandActionEnabled(id: string, enabled: boolean): Promise<void> {
    const toggle = commandActionToggle(id);
    const key = toggle?.id ?? id;
    const commandActions = { ...(this.state.settings?.commandActions ?? {}), [key]: enabled };
    await this.updateSetting({ commandActions });
    this.syncCommandActions();
  }

  syncCommandActions(): void {
    for (const action of COMMAND_ACTIONS) {
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.getCommandActionEnabled(action.id);
      const registered = this.registeredCommandActionIds.has(action.id);
      if (enabled && !registered) {
        this.addCommand({
          id: action.id,
          name: action.name,
          ...(action.hotkeys ? { hotkeys: action.hotkeys } : {}),
          callback: () => {
            void Promise.resolve(action.run(this)).catch((err) => {
              reportError(`Failed to run "${action.name}".`, "command", "command action failed", { id: action.id, error: String(err) });
            });
          },
        });
        this.registeredCommandActionIds.add(action.id);
      } else if (!enabled && registered) {
        this.removeCommand(action.id);
        this.registeredCommandActionIds.delete(action.id);
      }
    }
  }

  getRibbonItemEnabled(id: string): boolean {
    const item = RIBBON_ITEMS.find((candidate) => candidate.id === id);
    return this.state.settings?.ribbonItems?.[id] ?? item?.defaultEnabled ?? false;
  }

  async setRibbonItemEnabled(id: string, enabled: boolean): Promise<void> {
    const ribbonItems = { ...(this.state.settings?.ribbonItems ?? {}), [id]: enabled };
    await this.updateSetting({ ribbonItems });
    this.syncRibbonItems();
  }

  private setupRibbonItems(): void {
    for (const item of RIBBON_ITEMS) {
      const el = this.addRibbonIcon(item.icon, item.title, () => item.open(this));
      this.ribbonEls.set(item.id, el);
    }
    this.syncRibbonItems();
  }

  syncRibbonItems(): void {
    for (const item of RIBBON_ITEMS) {
      const el = this.ribbonEls.get(item.id);
      if (!el) continue;
      const enabled = !(item.desktopOnly && Platform.isMobile) && this.getRibbonItemEnabled(item.id);
      el.style.display = enabled ? "" : "none";
    }
  }

  getPickerKeybind(action: PickerKeybindAction): string | undefined {
    return this.state.settings?.pickerKeybinds?.[action];
  }

  getPickerSymbol(action: PickerSymbolAction): string {
    return normalizePickerSymbol(this.state.settings?.pickerSymbols?.[action], pickerSymbolDefault(action));
  }

  async setPickerSymbol(action: PickerSymbolAction, value: string): Promise<void> {
    const pickerSymbols = {
      ...(this.state.settings?.pickerSymbols ?? {}),
      [action]: normalizePickerSymbol(value, pickerSymbolDefault(action)),
    };
    await this.updateSetting({ pickerSymbols });
  }

  async setPickerKeybind(action: PickerKeybindAction, optionId: string): Promise<void> {
    const pickerKeybinds = { ...(this.state.settings?.pickerKeybinds ?? {}), [action]: optionId };
    await this.updateSetting({ pickerKeybinds });
  }

  private async updateSetting(patch: Partial<OmuxSettings>): Promise<void> {
    const previous = this.state.settings;
    this.state.settings = { ...(this.state.settings ?? {}), ...patch };
    try {
      await this.persistData();
    } catch (err) {
      if (previous) this.state.settings = previous;
      else delete this.state.settings;
      reportError("Failed to save Omux setting.", "settings", "setting persist failed", { error: String(err) });
    }
  }

  resetPluginState(): void {
    new ConfirmModal(this.app, {
      title: "Reset Omux state",
      message:
        "This backs up the current Omux data, resets workspaces, sidebar presets, and settings to defaults, and rebuilds them from the current Obsidian layout.",
      confirmLabel: "Reset plugin state",
      onConfirm: () => void this.performResetPluginState(),
    }).open();
  }

  private async performResetPluginState(): Promise<void> {
    try {
      await this.backupDataFile();
    } catch (err) {
      logError("lifecycle", "reset backup failed", () => ({ error: String(err) }));
      reportError("Could not back up Omux data; reset cancelled.", "lifecycle", "reset backup failed", { error: String(err) });
      return;
    }
    const previous = this.state;
    this.state = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
    setDebugLogging(false);
    try {
      await this.persistData();
    } catch (err) {
      this.state = previous;
      setDebugLogging(this.getDebugLoggingEnabled());
      reportError("Failed to save reset Omux data.", "lifecycle", "reset save failed", { error: String(err) });
      return;
    }
    try {
      await this.workspaces.initialize();
    } catch (err) {
      reportError("Failed to initialize workspaces after reset.", "lifecycle", "reset workspace initialize failed", { error: String(err) });
    }
    try {
      await this.sidebars.initialize();
    } catch (err) {
      reportError("Failed to initialize sidebar presets after reset.", "lifecycle", "reset sidebar initialize failed", { error: String(err) });
    }
    this.syncCommandActions();
    this.syncRibbonItems();
    this.updateStatusBar();
    new Notice("Omux state was reset from the current layout.");
  }

  getErrorBundle(): string {
    return logger.buildErrorBundle();
  }

  async exportErrorBundle(): Promise<void> {
    const bundle = this.getErrorBundle();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(bundle);
    } catch (err) {
      logError("settings", "copy error bundle failed", () => ({ error: String(err) }));
    }
    try {
      const blob = new Blob([bundle], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `omux-error-bundle-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      logError("settings", "download error bundle failed", () => ({ error: String(err) }));
    }
  }

  async moveWorkspace(position: "next" | "last"): Promise<void> {
    const moved = await this.workspaces.moveActive(position);
    if (!moved || !this.getNavigationHudEnabled()) return;
    this.navigationHud.showReorder({
      kind: "workspace",
      current: this.workspaces.activeName,
      names: this.workspaces.names,
    });
  }

  async moveSidebar(position: "next" | "last"): Promise<void> {
    const moved = await this.sidebars.moveActive(position);
    if (!moved || !this.getNavigationHudEnabled()) return;
    this.navigationHud.showReorder({
      kind: "sidebar",
      current: this.sidebars.activePresetName,
      names: this.sidebars.presetNames,
    });
  }

  async cycleWorkspace(delta: number): Promise<void> {
    if (!this.initialized) {
      if (this.getNavigationHudEnabled()) this.navigationHud.showLoading("workspace");
      return;
    }
    await this.workspaces.cycle(
      delta,
      (info) => {
        if (this.getNavigationHudEnabled()) {
          this.navigationHud.show({ kind: "workspace", current: info.target, exited: info.exited, names: this.workspaces.names });
        }
      },
      () => this.navigationHud.hide(),
    );
  }

  async cycleSidebar(delta: number): Promise<void> {
    if (Platform.isMobile) return;
    if (!this.initialized) {
      if (this.getNavigationHudEnabled()) this.navigationHud.showLoading("sidebar");
      return;
    }
    await this.sidebars.cycle(
      delta,
      (info) => {
        if (this.getNavigationHudEnabled()) {
          this.navigationHud.show({ kind: "sidebar", current: info.target, exited: info.exited, names: this.sidebars.presetNames });
        }
      },
      () => this.navigationHud.hide(),
    );
  }
}
