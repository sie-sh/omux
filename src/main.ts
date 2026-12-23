import { Notice, Platform, Plugin } from "obsidian";
import type { OmuxData, OmuxSettings } from "./base/data";
import type { PickerKeybindAction, PickerSymbolAction } from "./base/picker-ids";
import { nextWorkspaceName } from "./core/utils";
import { migrateOmuxData, OMUX_DATA_VERSION, defaultOmuxSettings } from "./core/migration";
import { normalizePickerSymbol, pickerSymbolDefault } from "./picker/symbols";
import { WorkspaceManager } from "./features/workspace-manager";
import { SidebarManager } from "./features/sidebar-manager";
import { ObsidianHost } from "./host/obsidian-host";
import { actionById, actionToggle, type PickerActionId } from "./core/actions";
import { CommandController } from "./features/command-controller";
import { RibbonController } from "./features/ribbon-controller";
import { OmuxSettingTab } from "./settings";
import { ConfirmModal, NameModal } from "./ui/name-modal";
import { UnifiedPickerModal } from "./picker/unified-picker";
import { StatusBarController } from "./ui/status-bar";
import { NavigationHud } from "./ui/navigation-hud";
import { reportError } from "./errors";
import { debugLog, logger, logError, setDebugLogging } from "./logging";
import { OperationLane } from "./state/operation-lane";

type StartupLoadResult =
  | { ok: true; loaded: unknown }
  | { ok: false; error: unknown };

interface RibbonItemState {
  id: string;
  title: string;
  hidden: boolean;
}

interface LeftRibbonState {
  items: RibbonItemState[];
  onChange(save: boolean): void;
}

function isRibbonItemState(value: unknown): value is RibbonItemState {
  return !!value && typeof value === "object" &&
    "id" in value && typeof value.id === "string" &&
    "title" in value && typeof value.title === "string" &&
    "hidden" in value && typeof value.hidden === "boolean";
}

function isLeftRibbonState(value: unknown): value is LeftRibbonState {
  return !!value && typeof value === "object" &&
    "items" in value && Array.isArray(value.items) && value.items.every(isRibbonItemState) &&
    "onChange" in value && typeof value.onChange === "function";
}

export default class OmuxPlugin extends Plugin {
  state: OmuxData = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
  initialized = false;
  private prefetchedDataLoad: Promise<StartupLoadResult> | null = null;
  workspaces!: WorkspaceManager;
  sidebars!: SidebarManager;
  private host!: ObsidianHost;
  private statusBar!: StatusBarController;
  private navigationHud!: NavigationHud;
  private unhookSearch: (() => void) | null = null;
  private unhookSidebarToggle: (() => void) | null = null;
  private unhookSidebarOpenTracing: (() => void) | null = null;
  private dataLane = new OperationLane();
  private readyListeners = new Set<() => void>();
  private commandController!: CommandController;
  private ribbonController!: RibbonController;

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
    this.startDataPrefetch();
    debugLog("lifecycle", "onload", () => ({ platform: Platform.isMobile ? "mobile" : "desktop" }));
    this.navigationHud = new NavigationHud(this.app);
    this.host = new ObsidianHost(this.app);
    const host = this.host;
    this.unhookSidebarOpenTracing = host.hookSidebarOpenTracing();
    this.workspaces = new WorkspaceManager(
      host,
      () => this.state,
      () => this.persistData(),
      () => this.updateStatusBar(),
      (name) => this.statusBar?.setPlanned("workspace", name),
    );
    this.sidebars = new SidebarManager(
      host,
      () => this.state,
      () => this.persistData(),
      () => this.updateStatusBar(),
      () => this.initialized,
      (name) => this.statusBar?.setPlanned("sidebar", name),
    );
    this.statusBar = new StatusBarController(this, {
      openAllPicker: () => this.openAllPicker(),
      openWorkspacePicker: () => this.openWorkspacePicker(),
      newWorkspace: () => this.newSpace(),
      selectWorkspace: (name) => void this.workspaces.load(name),
      renameWorkspace: (name) => this.openRenameSpaceModal(name),
      deleteWorkspace: (name) => void this.workspaces.delete(name),
      workspaceNames: () => this.workspaces.names,
      activeWorkspaceName: () => this.workspaces.activeName,
      openSidebarPresetPicker: () => this.openSidebarPicker(),
      newSidebarPreset: () => this.openNewPresetModal(),
      selectSidebarPreset: (name) => void this.sidebars.select(name),
      renameSidebarPreset: (name) => this.openRenamePresetModal(name),
      deleteSidebarPreset: (name) => void this.sidebars.delete(name),
      sidebarPresetNames: () => this.sidebars.presetNames,
      activeSidebarPresetName: () => this.sidebars.activePresetName,
    });
    this.commandController = new CommandController({
      addCommand: (command) => this.addCommand(command),
      removeCommand: (id) => this.removeCommand(id),
      isActionEnabled: (id) => this.getCommandActionEnabled(id),
      context: () => this,
      reportError: (message, err, id) => reportError(message, "command", "command action failed", { id, error: String(err) }),
    });
    this.ribbonController = new RibbonController({
      addRibbonIcon: (icon, title, callback) => this.addRibbonIcon(icon, title, callback),
      setRibbonItemsHidden: (entries) => this.setRibbonItemsHidden(entries),
      isActionEnabled: (id) => this.getRibbonItemEnabled(id),
      context: () => this,
      reportError: (message, err, id) => reportError(message, "ribbon", "ribbon action failed", { id, error: String(err) }),
    });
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
    this.ribbonController?.destroy();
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

  private startDataPrefetch(): void {
    if (this.prefetchedDataLoad) return;
    try {
      this.prefetchedDataLoad = this.loadData().then(
        (loaded): StartupLoadResult => ({ ok: true, loaded }),
        (error): StartupLoadResult => ({ ok: false, error }),
      );
    } catch (error) {
      this.prefetchedDataLoad = Promise.resolve({ ok: false, error });
    }
  }

  private async initialize(): Promise<void> {
    if (!this.prefetchedDataLoad) this.startDataPrefetch();
    const loadResult = await this.prefetchedDataLoad!;
    this.prefetchedDataLoad = null;
    let loaded: unknown = null;
    let corrupt = false;
    if (!loadResult.ok) {
      corrupt = true;
      logError("lifecycle", "loadData failed", () => ({ error: String(loadResult.error) }));
    } else {
      loaded = loadResult.loaded;
      if ((loaded === null || loaded === undefined) && await this.dataFileExists()) {
        corrupt = true;
        logError("lifecycle", "data file exists but could not be parsed");
      }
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
    this.state = migrated;
    setDebugLogging(this.state.settings?.debugLogging === true);
    const timings: Record<string, number> | null = logger.isDebugEnabled() ? {} : null;
    const stamp = (): number => (timings ? performance.now() : 0);
    const elapsed = (since: number): number => Math.round((performance.now() - since) * 100) / 100;
    const phasesStart = stamp();
    const prepareStart = phasesStart;
    this.commandController?.sync();
    this.ribbonController?.setup();
    if (timings) timings.prepareMs = elapsed(prepareStart);
    const workspaceStart = stamp();
    try {
      await this.workspaces.initialize({ deferCommit: true });
    } catch (err) {
      reportError("Failed to initialize workspaces.", "lifecycle", "workspace initialize failed", { error: String(err) });
    }
    if (timings) timings.workspaceMs = elapsed(workspaceStart);
    const sidebarStart = stamp();
    try {
      await this.sidebars.initialize({ deferCommit: true });
    } catch (err) {
      reportError("Failed to initialize sidebar presets.", "lifecycle", "sidebar initialize failed", { error: String(err) });
    }
    if (timings) timings.sidebarMs = elapsed(sidebarStart);
    const commitStart = stamp();
    const commit = this.workspaces.commitInitialize();
    void commit.then(
      () => {
        if (timings) {
          debugLog("lifecycle", "startup commit complete", () => ({ ms: elapsed(commitStart) }));
        }
      },
      (err) => reportError("Failed to save Omux startup state.", "lifecycle", "startup save failed", { error: String(err) }),
    );
    const readyStart = stamp();
    this.markReady();
    this.statusBar.setup(this.getMinimalStatusBarEnabled());
    this.updateStatusBar();
    if (timings) {
      timings.readySetupMs = elapsed(readyStart);
      timings.totalMs = elapsed(phasesStart);
      debugLog("lifecycle", "startup timings", () => ({ ...timings }));
    }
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

  private persistData(): Promise<void> {
    const attempt = this.dataLane.run(() => this.saveData(this.state));
    void attempt.catch((err) => {
      logError("persist", "save failed", () => ({ error: String(err) }));
    });
    return attempt;
  }

  private updateStatusBar(): void {
    this.statusBar?.setMinimal(this.getMinimalStatusBarEnabled());
    this.statusBar?.update(this.workspaces.activeName, this.sidebars.activePresetName);
  }

  openAllPicker(): void {
    new UnifiedPickerModal(this).open();
  }

  openWorkspacePicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace"] }).open();
  }

  openSpacesPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "spaces"] }).open();
  }

  openTabsPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "tabs"] }).open();
  }

  openSidebarPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["sidebar"] }).open();
  }

  openPresetsPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["sidebar", "presets"] }).open();
  }

  openPanesPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["sidebar", "panes"] }).open();
  }

  openActionsPicker(): void {
    new UnifiedPickerModal(this, { initialModes: ["actions"] }).open();
  }

  openPickerAction(id: PickerActionId): void {
    switch (id) {
      case "all": this.openAllPicker(); return;
      case "workspace": this.openWorkspacePicker(); return;
      case "spaces": this.openSpacesPicker(); return;
      case "tabs": this.openTabsPicker(); return;
      case "sidebar": this.openSidebarPicker(); return;
      case "presets": this.openPresetsPicker(); return;
      case "panes": this.openPanesPicker(); return;
      case "actions": this.openActionsPicker(); return;
    }
  }

  newSpace(): void {
    void this.workspaces.create(nextWorkspaceName(this.workspaces.names));
  }

  renameSpace(): void {
    this.openRenameSpaceModal();
  }

  closeSpace(): Promise<void> {
    return this.workspaces.closeCurrent();
  }

  nextSpace(): Promise<void> {
    return this.cycleWorkspace(1);
  }

  previousSpace(): Promise<void> {
    return this.cycleWorkspace(-1);
  }

  swapSpace(direction: "next" | "previous"): Promise<void> {
    return this.swapWorkspace(direction);
  }

  recentSpace(): Promise<void> {
    return this.workspaces.loadMostRecent();
  }

  newPreset(): void {
    this.openNewPresetModal();
  }

  renamePreset(): void {
    const current = this.sidebars.activePresetName;
    if (current) this.openRenamePresetModal(current);
  }

  async closePreset(): Promise<void> {
    const current = this.sidebars.activePresetName;
    if (current) await this.sidebars.delete(current);
  }

  nextPreset(): Promise<void> {
    return this.cycleSidebar(1);
  }

  previousPreset(): Promise<void> {
    return this.cycleSidebar(-1);
  }

  swapPreset(direction: "next" | "previous"): Promise<void> {
    return this.swapSidebar(direction);
  }

  recentPreset(): Promise<void> {
    return this.sidebars.loadMostRecent();
  }

  moveCurrentTabToSpace(): void {
    new UnifiedPickerModal(this, { initialModes: ["workspace", "spaces"], moveTab: true }).open();
  }

  openRenameSpaceModal(targetName?: string): void {
    const current = targetName ?? this.workspaces.activeName;
    if (!current) return;
    new NameModal(this.app, {
      title: "Rename space",
      placeholder: "Space name",
      initial: current,
      submitLabel: "Rename",
      onSubmit: async (name) => this.workspaces.rename(name, current),
    }).open();
  }

  openRenamePresetModal(name: string): void {
    if (!name) return;
    new NameModal(this.app, {
      title: "Rename preset",
      placeholder: "Preset name",
      initial: name,
      submitLabel: "Rename",
      onSubmit: async (newName) => this.sidebars.renamePreset(name, newName),
    }).open();
  }

  openNewPresetModal(): void {
    new NameModal(this.app, {
      title: "New preset",
      placeholder: "Preset name",
      initial: this.sidebars.suggestPresetName(),
      onSubmit: async (name) => this.sidebars.create(name),
    }).open();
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

  getCloseEmptyWorkspacesEnabled(): boolean {
    return this.state.settings?.closeEmptyWorkspaces !== false;
  }

  async setCloseEmptyWorkspacesEnabled(value: boolean): Promise<void> {
    await this.updateSetting({ closeEmptyWorkspaces: value });
  }

  getNavigationHudEnabled(): boolean {
    return this.state.settings?.showNavigationHud !== false;
  }

  async setNavigationHudEnabled(value: boolean): Promise<void> {
    await this.updateSetting({ showNavigationHud: value });
  }

  getMinimalStatusBarEnabled(): boolean {
    return this.state.settings?.minimalStatusBar === true;
  }

  async setMinimalStatusBarEnabled(value: boolean): Promise<void> {
    await this.updateSetting({ minimalStatusBar: value });
    this.updateStatusBar();
  }

  getCommandActionEnabled(id: string): boolean {
    const toggle = actionToggle(id);
    const key = toggle?.id ?? id;
    return this.state.settings?.commandActions?.[key] ?? toggle?.defaultEnabled ?? false;
  }

  async setCommandActionEnabled(id: string, enabled: boolean): Promise<void> {
    const toggle = actionToggle(id);
    const key = toggle?.id ?? id;
    const commandActions = { ...(this.state.settings?.commandActions ?? {}), [key]: enabled };
    await this.updateSetting({ commandActions });
    this.commandController?.sync();
  }

  setRibbonItemsHidden(entries: Array<{ title: string; hidden: boolean }>): void {
    const ribbon = this.app.workspace.leftRibbon;
    if (!isLeftRibbonState(ribbon)) return;
    let changed = false;
    for (const entry of entries) {
      // Mobile ribbon menu filters leftRibbon.items on hidden; CSS display alone does not hide it there.
      const id = `${this.manifest.id}:${entry.title}`;
      const item = ribbon.items.find((candidate) => candidate.id === id) ??
        ribbon.items.find((candidate) => candidate.title === entry.title);
      if (!item || item.hidden === entry.hidden) continue;
      item.hidden = entry.hidden;
      changed = true;
    }
    if (changed) ribbon.onChange(false);
  }

  getRibbonItemEnabled(id: string): boolean {
    const action = actionById(id);
    return this.state.settings?.ribbonItems?.[id] ?? action?.ribbon?.defaultEnabled ?? false;
  }

  async setRibbonItemEnabled(id: string, enabled: boolean): Promise<void> {
    const ribbonItems = { ...(this.state.settings?.ribbonItems ?? {}), [id]: enabled };
    await this.updateSetting({ ribbonItems });
    this.ribbonController?.sync();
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
    this.commandController?.sync();
    this.ribbonController?.sync();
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

  async swapWorkspace(direction: "next" | "previous"): Promise<void> {
    let shown = false;
    const moved = await this.workspaces.swapActive(direction, () => {
      if (!this.getNavigationHudEnabled()) return;
      shown = true;
      this.navigationHud.showReorder({
        kind: "workspace",
        current: this.workspaces.activeName,
        names: this.workspaces.names,
      }, direction === "next" ? 1 : -1);
    });
    if (!moved && shown) this.navigationHud.hide();
  }

  async swapSidebar(direction: "next" | "previous"): Promise<void> {
    let shown = false;
    const moved = await this.sidebars.swapActive(direction, () => {
      if (!this.getNavigationHudEnabled()) return;
      shown = true;
      this.navigationHud.showReorder({
        kind: "sidebar",
        current: this.sidebars.activePresetName,
        names: this.sidebars.presetNames,
      }, direction === "next" ? 1 : -1);
    });
    if (!moved && shown) this.navigationHud.hide();
  }

  async cycleWorkspace(delta: number): Promise<void> {
    if (!this.initialized) {
      if (this.getNavigationHudEnabled()) this.navigationHud.showLoading("workspace");
      return;
    }
    await this.workspaces.cycle(
      delta,
      (info) => {
        this.statusBar?.setPlanned("workspace", info.target);
        if (this.getNavigationHudEnabled()) {
          this.navigationHud.show({ kind: "workspace", current: info.target, exited: info.exited, names: this.workspaces.names });
        }
      },
      () => {
        this.statusBar?.setPlanned("workspace", null);
        this.navigationHud.hide();
      },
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
        this.statusBar?.setPlanned("sidebar", info.target);
        if (this.getNavigationHudEnabled()) {
          this.navigationHud.show({ kind: "sidebar", current: info.target, exited: info.exited, names: this.sidebars.presetNames });
        }
      },
      () => {
        this.statusBar?.setPlanned("sidebar", null);
        this.navigationHud.hide();
      },
    );
  }
}
