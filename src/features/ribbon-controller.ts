import { Platform, type IconName } from "obsidian";
import { PICKER_ACTIONS, type PickerActionId } from "../core/picker-actions";

export interface RibbonControllerHost {
  addRibbonIcon(icon: IconName, title: string, callback: () => void): HTMLElement;
  isActionEnabled(id: PickerActionId): boolean;
  open(id: PickerActionId): void;
}

export class RibbonController {
  private elements = new Map<PickerActionId, HTMLElement>();

  constructor(private host: RibbonControllerHost) {}

  setup(): void {
    for (const action of PICKER_ACTIONS) {
      const el = this.host.addRibbonIcon(action.icon, action.ribbonTitle, () => this.host.open(action.id));
      this.elements.set(action.id, el);
    }
    this.sync();
  }

  sync(): void {
    for (const action of PICKER_ACTIONS) {
      const el = this.elements.get(action.id);
      if (!el) continue;
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.host.isActionEnabled(action.id);
      el.style.display = enabled ? "" : "none";
    }
  }

  destroy(): void {
    for (const el of this.elements.values()) el.remove();
    this.elements.clear();
  }
}
