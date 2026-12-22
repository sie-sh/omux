import { Platform, type IconName } from "obsidian";
import { RIBBON_ACTIONS } from "../core/actions";
import { executeAction } from "./action-runner";
import type { ActionContext } from "./action-context";

export interface RibbonControllerHost {
  addRibbonIcon(icon: IconName, title: string, callback: () => void): HTMLElement;
  isActionEnabled(id: string): boolean;
  context(): ActionContext;
  reportError(message: string, error: unknown, id: string): void;
}

export class RibbonController {
  private elements = new Map<string, HTMLElement>();

  constructor(private host: RibbonControllerHost) {}

  setup(): void {
    for (const action of RIBBON_ACTIONS) {
      if (!action.ribbon) continue;
      const el = this.host.addRibbonIcon(action.ribbon.icon, `Omux: ${action.label}`, () => {
        void Promise.resolve(executeAction(action.id, this.host.context())).catch((err) => {
          this.host.reportError(`Failed to run "${action.label}".`, err, action.id);
        });
      });
      this.elements.set(action.id, el);
    }
    this.sync();
  }

  sync(): void {
    for (const action of RIBBON_ACTIONS) {
      if (!action.ribbon) continue;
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
