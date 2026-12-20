import { App, Notice, Plugin } from "obsidian";
import type { OmuxData } from "./types";
import { nextSessionName } from "./utils";
import { SessionManager } from "./sessions/session-manager";
import { SidebarManager } from "./sidebars/sidebar-manager";
import { registerCommands } from "./commands";
import { OmuxSettingTab } from "./settings";
import { NameModal } from "./ui/name-modal";
import { SessionPickerModal } from "./ui/session-picker";
import { SidebarPresetPickerModal } from "./ui/sidebar-preset-picker";
import { PanePickerModal } from "./ui/pane-pickers";
import { StatusBarController } from "./ui/status-bar";

export default class OmuxPlugin extends Plugin {
  state: OmuxData = {};
  initialized = false;
  sessions!: SessionManager;
  sidebars!: SidebarManager;
  private statusBar!: StatusBarController;
  private dataSaveChain: Promise<void> = Promise.resolve();

  onload(): void {
    this.sessions = new SessionManager(this.app, () => this.updateStatusBar());
    this.sidebars = new SidebarManager(
      this.app,
      () => this.state,
      () => this.persistData(),
      () => this.updateStatusBar(),
    );
    this.statusBar = new StatusBarController(this, {
      openSessionPicker: () => this.openSessionPicker(),
      newSession: () => this.newSession(),
      renameSession: () => this.openRenameSessionModal(),
      moveTabToSession: () => this.moveCurrentTabToSession(),
      closeSession: () => void this.sessions.closeCurrent(),
      openSidebarPresetPicker: () => this.openSidebarPresetPicker(),
      newSidebarPreset: () => this.openNewSidebarPresetModal(),
      openPanePicker: () => this.openAddPaneFlow(),
    });
    registerCommands(this);
    this.addSettingTab(new OmuxSettingTab(this.app, this));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.handleLayoutChange()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.handleLayoutChange()));
    this.app.workspace.onLayoutReady(() => {
      void this.initialize();
    });
  }

  onunload(): void {
    this.sessions.onUnload();
    this.sidebars.onUnload();
    this.statusBar.remove();
  }

  private async initialize(): Promise<void> {
    let loaded: OmuxData | null = null;
    try {
      loaded = (await this.loadData()) as OmuxData | null;
    } catch (err) {
      console.error("omux: failed to read plugin data", err);
    }
    this.state = loaded && typeof loaded === "object" && !Array.isArray(loaded) ? loaded : {};
    try {
      await this.sessions.initialize();
    } catch (err) {
      console.error("omux: failed to initialize sessions", err);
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
    if (this.sessions.isLoading || this.sidebars.isApplying) return;
    this.sessions.onLayoutChange();
    this.sidebars.onLayoutChange();
  }

  private async persistData(): Promise<void> {
    this.dataSaveChain = this.dataSaveChain
      .then(() => this.saveData(this.state))
      .catch((err) => {
        console.error("omux: failed to save plugin data", err);
      });
    return this.dataSaveChain;
  }

  private updateStatusBar(): void {
    this.statusBar.update(this.sessions.activeName, this.sidebars.activePresetName);
  }

  openSessionPicker(): void {
    new SessionPickerModal(this).open();
  }

  newSession(): void {
    void this.sessions.create(nextSessionName(this.sessions.names));
  }

  moveCurrentTabToSession(): void {
    new SessionPickerModal(this, "move-tab").open();
  }

  openRenameSessionModal(): void {
    const current = this.sessions.activeName;
    if (!current) return;
    new NameModal(this.app, {
      title: "Rename session",
      placeholder: "Session name",
      initial: current,
      submitLabel: "Rename",
      onSubmit: async (name) => this.sessions.rename(name),
    }).open();
  }

  openSidebarPresetPicker(): void {
    new SidebarPresetPickerModal(this).open();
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
    new PanePickerModal(this).open();
  }
}

export { cleanSidebarPreset, collectSidebarViewTypes, appendSidebarPane, buildSidebarLayout } from "./sidebars/model";
export { collectSessionTabs, mergeSidebars, moveLeafBetweenLayouts } from "./sessions/layout";
export { uniqueName, nextSessionName } from "./utils";
export type { App };
