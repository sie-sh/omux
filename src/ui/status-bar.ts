import { Menu, Platform, Plugin, setIcon, setTooltip } from "obsidian";

export interface StatusBarActions {
  openSessionPicker(): void;
  newSession(): void;
  renameSession(): void;
  moveTabToSession(): void;
  closeSession(): void;
  openSidebarPresetPicker(): void;
  newSidebarPreset(): void;
  openPanePicker(): void;
}

export class StatusBarController {
  private items: HTMLElement[] = [];
  private sessionText: HTMLElement | null = null;
  private sidebarText: HTMLElement | null = null;
  private ready = false;

  constructor(
    private plugin: Plugin,
    private actions: StatusBarActions,
  ) {}

  setup(): void {
    if (this.ready || Platform.isMobile) return;
    this.ready = true;

    const sessionItem = this.plugin.addStatusBarItem();
    sessionItem.addClass("omux-status-item", "omux-status-session", "mod-clickable");
    sessionItem.setAttribute("aria-label", "Current session");
    setTooltip(sessionItem, "Current session — click to switch, right-click for actions");
    const sessionIcon = sessionItem.createSpan({ cls: "status-bar-item-segment icon" });
    setIcon(sessionIcon, "lucide-layers");
    this.sessionText = sessionItem.createSpan({ cls: "status-bar-item-segment omux-status-text" });
    sessionItem.addEventListener("click", () => this.actions.openSessionPicker());
    sessionItem.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      const menu = new Menu();
      menu.setUseNativeMenu(false);
      menu.addItem((item) => item.setTitle("Open session picker…").setIcon("lucide-list").onClick(() => this.actions.openSessionPicker()));
      menu.addItem((item) => item.setTitle("New session").setIcon("lucide-plus").onClick(() => this.actions.newSession()));
      menu.addItem((item) => item.setTitle("Rename session…").setIcon("lucide-pencil").onClick(() => this.actions.renameSession()));
      menu.addItem((item) => item.setTitle("Move current tab to session…").setIcon("lucide-arrow-right").onClick(() => this.actions.moveTabToSession()));
      menu.addItem((item) => item.setTitle("Close current session").setIcon("lucide-x").onClick(() => this.actions.closeSession()));
      menu.showAtMouseEvent(evt);
    });

    const sidebarItem = this.plugin.addStatusBarItem();
    sidebarItem.addClass("omux-status-item", "omux-status-sidebar", "mod-clickable");
    sidebarItem.setAttribute("aria-label", "Current sidebar preset");
    setTooltip(sidebarItem, "Current sidebar preset — click to switch, right-click for actions");
    const sidebarIcon = sidebarItem.createSpan({ cls: "status-bar-item-segment icon" });
    setIcon(sidebarIcon, "lucide-panel-right");
    this.sidebarText = sidebarItem.createSpan({ cls: "status-bar-item-segment omux-status-text" });
    sidebarItem.addEventListener("click", () => this.actions.openSidebarPresetPicker());
    sidebarItem.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      const menu = new Menu();
      menu.setUseNativeMenu(false);
      menu.addItem((item) => item.setTitle("Open sidebar preset picker…").setIcon("lucide-layout-list").onClick(() => this.actions.openSidebarPresetPicker()));
      menu.addItem((item) => item.setTitle("New sidebar preset…").setIcon("lucide-plus").onClick(() => this.actions.newSidebarPreset()));
      menu.addItem((item) => item.setTitle("Open sidebar pane picker…").setIcon("lucide-plus-square").onClick(() => this.actions.openPanePicker()));
      menu.showAtMouseEvent(evt);
    });

    this.items = [sessionItem, sidebarItem];
  }

  update(sessionName: string, sidebarName: string): void {
    if (this.sessionText) this.sessionText.textContent = sessionName || "No session";
    if (this.sidebarText) this.sidebarText.textContent = sidebarName || "No preset";
  }

  remove(): void {
    for (const item of this.items) item.remove();
    this.items = [];
    this.sessionText = null;
    this.sidebarText = null;
    this.ready = false;
  }
}
