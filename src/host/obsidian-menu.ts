import { Menu } from "obsidian";

interface MenuInternals {
  currentSubmenu?: Menu | null;
  parentMenu?: Menu | null;
  omuxCustomSubmenu?: Menu | null;
  omuxHookedOpenSubmenu?: boolean;
  openSubmenu?: (item: { submenu?: Menu | null }) => void;
}

export function hideCurrentSubmenu(menu: Menu): void {
  (menu as unknown as MenuInternals).currentSubmenu?.hide();
}

export function openSubmenuLeft(parentMenu: Menu, anchorEl: HTMLElement, submenu: Menu): void {
  const parent = parentMenu as unknown as MenuInternals;
  if (!parent.omuxHookedOpenSubmenu) {
    const original = parent.openSubmenu;
    if (typeof original === "function") {
      const originalOpen = original as (this: Menu, item: { submenu?: Menu | null }) => void;
      parent.openSubmenu = function openSubmenuPatched(
        this: Menu,
        item: { submenu?: Menu | null },
      ): void {
        const self = this as unknown as MenuInternals;
        // Obsidian's hover timer calls openSubmenu(item) with no submenu and closes
        // any current submenu. Keep our right-click submenu open while hovering.
        if (self.omuxCustomSubmenu && item?.submenu !== self.omuxCustomSubmenu) return;
        originalOpen.call(this, item);
      };
    }
    parent.omuxHookedOpenSubmenu = true;
  }
  parent.omuxCustomSubmenu = submenu;
  submenu.onHide(() => {
    if (parent.omuxCustomSubmenu === submenu) parent.omuxCustomSubmenu = null;
  });
  parent.currentSubmenu?.hide();
  (submenu as unknown as MenuInternals).parentMenu = parentMenu;
  parent.currentSubmenu = submenu;
  const rect = anchorEl.getBoundingClientRect();
  submenu.setParentElement(anchorEl).showAtPosition(
    { x: rect.left, y: rect.top, width: rect.width, left: true },
    anchorEl.ownerDocument,
  );
}
