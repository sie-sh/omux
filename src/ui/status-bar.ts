import { Menu, MenuItem, Platform, Plugin, setIcon, setTooltip } from "obsidian";
import { hideCurrentSubmenu, openSubmenuLeft } from "../host/obsidian-menu";

export interface StatusBarActions {
  openAllPicker(): void;
  openWorkspacePicker(): void;
  newWorkspace(): void;
  selectWorkspace(name: string): void;
  renameWorkspace(name: string): void;
  deleteWorkspace(name: string): void;
  workspaceNames(): string[];
  activeWorkspaceName(): string;
  openSidebarPresetPicker(): void;
  newSidebarPreset(): void;
  selectSidebarPreset(name: string): void;
  renameSidebarPreset(name: string): void;
  deleteSidebarPreset(name: string): void;
  sidebarPresetNames(): string[];
  activeSidebarPresetName(): string;
}

interface MenuItemInternals {
  dom?: HTMLElement;
}

const STATUS_NAME_LIMIT = 12;

function shortStatusName(name: string, fallback: string): string {
  const value = name || fallback;
  return value.length > STATUS_NAME_LIMIT ? `${value.slice(0, STATUS_NAME_LIMIT)}…` : value;
}

export class StatusBarController {
  private items: HTMLElement[] = [];
  private workspaceText: HTMLElement | null = null;
  private sidebarText: HTMLElement | null = null;
  private minimalText: HTMLElement | null = null;
  private minimal = false;
  private ready = false;
  private committedWorkspaceName = "";
  private committedSidebarName = "";
  private plannedWorkspaceName: string | null = null;
  private plannedSidebarName: string | null = null;

  constructor(private plugin: Plugin, private actions: StatusBarActions) {}

  setup(minimal = false): void {
    if (Platform.isMobile) return;
    this.teardown();
    this.ready = true;
    this.minimal = minimal;
    if (minimal) this.buildMinimal();
    else this.buildFull();
    this.renderText();
  }

  setMinimal(minimal: boolean): void {
    if (this.minimal === minimal) return;
    this.minimal = minimal;
    if (!this.ready || Platform.isMobile) return;
    this.teardown();
    this.ready = true;
    if (minimal) this.buildMinimal();
    else this.buildFull();
    this.renderText();
  }

  update(workspaceName: string, sidebarName: string): void {
    this.committedWorkspaceName = workspaceName;
    this.committedSidebarName = sidebarName;
    if (this.plannedWorkspaceName === workspaceName) this.plannedWorkspaceName = null;
    if (this.plannedSidebarName === sidebarName) this.plannedSidebarName = null;
    this.renderText();
  }

  setPlanned(kind: "workspace" | "sidebar", name: string | null): void {
    if (kind === "workspace") {
      if (this.plannedWorkspaceName === name) return;
      this.plannedWorkspaceName = name;
    } else {
      if (this.plannedSidebarName === name) return;
      this.plannedSidebarName = name;
    }
    this.renderText();
  }

  remove(): void {
    this.teardown();
    this.ready = false;
    this.plannedWorkspaceName = null;
    this.plannedSidebarName = null;
  }

  private teardown(): void {
    for (const item of this.items) item.remove();
    this.items = [];
    this.workspaceText = null;
    this.sidebarText = null;
    this.minimalText = null;
  }

  private renderText(): void {
    const workspaceName = this.plannedWorkspaceName ?? this.committedWorkspaceName;
    const sidebarName = this.plannedSidebarName ?? this.committedSidebarName;
    if (this.workspaceText) this.workspaceText.textContent = workspaceName || "No space";
    if (this.sidebarText) this.sidebarText.textContent = sidebarName || "No preset";
    if (this.minimalText) {
      this.minimalText.textContent =
        `${shortStatusName(workspaceName, "No space")} · ${shortStatusName(sidebarName, "No preset")}`;
    }
  }

  private buildFull(): void {
    const workspaceItem = this.plugin.addStatusBarItem();
    workspaceItem.addClass("omux-status-item", "omux-status-workspace", "mod-clickable");
    workspaceItem.setAttribute("aria-label", "Current space");
    setTooltip(workspaceItem, "Current space — click for spaces and actions");
    const workspaceIcon = workspaceItem.createSpan({ cls: "status-bar-item-segment icon" });
    setIcon(workspaceIcon, "lucide-layers");
    this.workspaceText = workspaceItem.createSpan({ cls: "status-bar-item-segment omux-status-text" });
    const openWorkspaceMenu = (evt: MouseEvent): void => {
      evt.preventDefault();
      evt.stopPropagation();
      this.showWorkspaceMenu(workspaceItem);
    };
    workspaceItem.addEventListener("click", openWorkspaceMenu);
    workspaceItem.addEventListener("contextmenu", openWorkspaceMenu);

    const sidebarItem = this.plugin.addStatusBarItem();
    sidebarItem.addClass("omux-status-item", "omux-status-sidebar", "mod-clickable");
    sidebarItem.setAttribute("aria-label", "Current sidebar preset");
    setTooltip(sidebarItem, "Current sidebar preset — click for presets and actions");
    const sidebarIcon = sidebarItem.createSpan({ cls: "status-bar-item-segment icon" });
    setIcon(sidebarIcon, "lucide-panel-right");
    this.sidebarText = sidebarItem.createSpan({ cls: "status-bar-item-segment omux-status-text" });
    const openSidebarMenu = (evt: MouseEvent): void => {
      evt.preventDefault();
      evt.stopPropagation();
      this.showSidebarMenu(sidebarItem);
    };
    sidebarItem.addEventListener("click", openSidebarMenu);
    sidebarItem.addEventListener("contextmenu", openSidebarMenu);
    this.items = [workspaceItem, sidebarItem];
  }

  private buildMinimal(): void {
    const item = this.plugin.addStatusBarItem();
    item.addClass("omux-status-item", "omux-status-minimal", "mod-clickable");
    item.setAttribute("aria-label", "Current space and sidebar preset");
    setTooltip(item, "Current space and sidebar preset — click to open the picker");
    this.minimalText = item.createSpan({ cls: "omux-status-text" });
    item.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      this.actions.openAllPicker();
    });
    this.items = [item];
  }

  private showWorkspaceMenu(anchorEl: HTMLElement): void {
    const active = this.actions.activeWorkspaceName();
    const names = this.actions.workspaceNames();
    this.showStatusMenu(anchorEl, (menu, addEntry) => {
      menu.addItem((item) => {
        item.setTitle("Open Workspace…").setIcon("lucide-list").onClick(() => this.actions.openWorkspacePicker());
      });
      menu.addSeparator();
      for (const name of names) {
        addEntry(
          menu,
          "workspace",
          name,
          name === active,
          () => {
            menu.hide();
            this.actions.selectWorkspace(name);
          },
          () => this.actions.renameWorkspace(name),
          () => this.actions.deleteWorkspace(name),
        );
      }
      menu.addSeparator();
      menu.addItem((item) => {
        item.setTitle("New Space").setIcon("lucide-plus").onClick(() => {
          menu.hide();
          this.actions.newWorkspace();
        });
      });
    });
  }

  private showSidebarMenu(anchorEl: HTMLElement): void {
    const active = this.actions.activeSidebarPresetName();
    const names = this.actions.sidebarPresetNames();
    this.showStatusMenu(anchorEl, (menu, addEntry) => {
      menu.addItem((item) => {
        item.setTitle("Open Sidebar…").setIcon("lucide-layout-list").onClick(() => this.actions.openSidebarPresetPicker());
      });
      menu.addSeparator();
      for (const name of names) {
        addEntry(
          menu,
          "sidebar preset",
          name,
          name === active,
          () => {
            menu.hide();
            this.actions.selectSidebarPreset(name);
          },
          () => this.actions.renameSidebarPreset(name),
          () => this.actions.deleteSidebarPreset(name),
        );
      }
      menu.addSeparator();
      menu.addItem((item) => {
        item.setTitle("New Preset…").setIcon("lucide-plus").onClick(() => {
          menu.hide();
          this.actions.newSidebarPreset();
        });
      });
    });
  }

  private showStatusMenu(
    anchorEl: HTMLElement,
    build: (
      menu: Menu,
      addEntry: (
        menu: Menu,
        noun: string,
        name: string,
        active: boolean,
        onSelect: () => void,
        onRename: () => void,
        onDelete: () => void,
      ) => void,
    ) => void,
  ): void {
    const menu = new Menu();
    menu.setUseNativeMenu(false);
    build(menu, (targetMenu, noun, name, active, onSelect, onRename, onDelete) => {
      this.addListEntry(targetMenu, noun, name, active, onSelect, onRename, onDelete);
    });
    const rect = anchorEl.getBoundingClientRect();
    menu.setParentElement(anchorEl).showAtPosition(
      { x: rect.left, y: rect.top, width: rect.width, overlap: true },
      anchorEl.ownerDocument,
    );
  }

  private addListEntry(
    menu: Menu,
    noun: string,
    name: string,
    active: boolean,
    onSelect: () => void,
    onRename: () => void,
    onDelete: () => void,
  ): void {
    let menuItem: MenuItem | null = null;
    menu.addItem((item) => {
      menuItem = item;
      item.setTitle(name).setChecked(active).onClick(() => {
        menu.hide();
        onSelect();
      });
    });
    if (!menuItem) return;
    const dom = (menuItem as unknown as MenuItemInternals).dom;
    if (!dom) return;
    dom.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      hideCurrentSubmenu(menu);
      const submenu = new Menu();
      submenu.setUseNativeMenu(false);
      submenu.addItem((item) => {
        item.setTitle(`Rename ${noun}…`).setIcon("lucide-pencil").onClick(() => {
          menu.hide();
          onRename();
        });
      });
      submenu.addItem((item) => {
        item.setTitle(`Delete ${noun}`).setIcon("lucide-trash-2").setSection("danger").setWarning(true).onClick(() => {
          menu.hide();
          onDelete();
        });
      });
      openSubmenuLeft(menu, dom, submenu);
    });
  }
}
