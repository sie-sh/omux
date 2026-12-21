import { Menu, MenuItem, Platform, Plugin, setIcon, setTooltip } from "obsidian";
import { hideCurrentSubmenu, openSubmenuLeft } from "../host/obsidian-menu";

export interface StatusBarActions {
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

export class StatusBarController {
  private items: HTMLElement[] = [];
  private workspaceText: HTMLElement | null = null;
  private sidebarText: HTMLElement | null = null;
  private ready = false;

  constructor(
    private plugin: Plugin,
    private actions: StatusBarActions,
  ) {}

  setup(): void {
    if (this.ready || Platform.isMobile) return;
    this.ready = true;

    const workspaceItem = this.plugin.addStatusBarItem();
    workspaceItem.addClass("omux-status-item", "omux-status-workspace", "mod-clickable");
    workspaceItem.setAttribute("aria-label", "Current workspace");
    setTooltip(workspaceItem, "Current workspace — click for workspaces and actions");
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

  update(workspaceName: string, sidebarName: string): void {
    if (this.workspaceText) this.workspaceText.textContent = workspaceName || "No workspace";
    if (this.sidebarText) this.sidebarText.textContent = sidebarName || "No preset";
  }

  remove(): void {
    for (const item of this.items) item.remove();
    this.items = [];
    this.workspaceText = null;
    this.sidebarText = null;
    this.ready = false;
  }

  private showWorkspaceMenu(anchorEl: HTMLElement): void {
    const active = this.actions.activeWorkspaceName();
    const names = this.actions.workspaceNames();
    this.showStatusMenu(anchorEl, (menu, addEntry) => {
      menu.addItem((item) => {
        item
          .setTitle("Open Workspace Picker…")
          .setIcon("lucide-list")
          .onClick(() => this.actions.openWorkspacePicker());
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
        item
          .setTitle("New Workspace")
          .setIcon("lucide-plus")
          .onClick(() => {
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
        item
          .setTitle("Open Sidebar Picker…")
          .setIcon("lucide-layout-list")
          .onClick(() => this.actions.openSidebarPresetPicker());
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
        item
          .setTitle("New Sidebar Preset…")
          .setIcon("lucide-plus")
          .onClick(() => {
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
      item
        .setTitle(name)
        .setChecked(active)
        .onClick(() => {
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
        item
          .setTitle(`Rename ${noun}…`)
          .setIcon("lucide-pencil")
          .onClick(() => {
            menu.hide();
            onRename();
          });
      });
      submenu.addItem((item) => {
        item
          .setTitle(`Delete ${noun}`)
          .setIcon("lucide-trash-2")
          .setSection("danger")
          .setWarning(true)
          .onClick(() => {
            menu.hide();
            onDelete();
          });
      });
      openSubmenuLeft(menu, dom, submenu);
    });
  }
}
