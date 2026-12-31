import { Platform, type IconName } from "obsidian";
import { RIBBON_ACTIONS } from "../core/actions";
import { executeAction } from "./action-runner";
import type { ActionContext } from "./action-context";

export interface RibbonItemState {
  id: string;
  title: string;
  hidden: boolean;
}

export interface LeftRibbonState {
  items: RibbonItemState[];
  onChange(save: boolean): void;
}

function isRibbonItemState(value: unknown): value is RibbonItemState {
  return !!value && typeof value === "object" &&
    "id" in value && typeof value.id === "string" &&
    "title" in value && typeof value.title === "string" &&
    "hidden" in value && typeof value.hidden === "boolean";
}

export function isLeftRibbonState(value: unknown): value is LeftRibbonState {
  return !!value && typeof value === "object" &&
    "items" in value && Array.isArray(value.items) && value.items.every(isRibbonItemState) &&
    "onChange" in value && typeof value.onChange === "function";
}

// Undocumented Obsidian registry: addRibbonIcon's cleanup removes buttonEl but leaves the item
// listed in the Appearance ribbon manager, so dropped actions must be spliced out of items.
export function removeRibbonItem(ribbon: LeftRibbonState, id: string, title: string): void {
  const byId = ribbon.items.findIndex((item) => item.id === id);
  const index = byId >= 0 ? byId : ribbon.items.findIndex((item) => item.title === title);
  if (index < 0) return;
  ribbon.items.splice(index, 1);
  ribbon.onChange(false);
}

export interface RibbonControllerHost {
  addRibbonIcon(icon: IconName, title: string, callback: () => void): HTMLElement;
  removeRibbonIcon(title: string, element: HTMLElement): void;
  isActionEnabled(id: string): boolean;
  context(): ActionContext;
  reportError(message: string, error: unknown, id: string): void;
}

export class RibbonController {
  private elements = new Map<string, HTMLElement>();

  constructor(private host: RibbonControllerHost) {}

  setup(): void {
    this.sync();
  }

  sync(): void {
    for (const action of RIBBON_ACTIONS) {
      if (!action.ribbon) continue;
      const title = `Omux: ${action.label}`;
      const enabled = !(action.desktopOnly && Platform.isMobile) && this.host.isActionEnabled(action.id);
      const existing = this.elements.get(action.id);
      if (enabled && !existing) {
        const el = this.host.addRibbonIcon(action.ribbon.icon, title, () => {
          void Promise.resolve(executeAction(action.id, this.host.context())).catch((err) => {
            this.host.reportError(`Failed to run "${action.label}".`, err, action.id);
          });
        });
        this.elements.set(action.id, el);
      } else if (!enabled && existing) {
        this.elements.delete(action.id);
        this.host.removeRibbonIcon(title, existing);
      }
    }
  }

  destroy(): void {
    for (const action of RIBBON_ACTIONS) {
      if (!action.ribbon) continue;
      const el = this.elements.get(action.id);
      if (!el) continue;
      this.elements.delete(action.id);
      this.host.removeRibbonIcon(`Omux: ${action.label}`, el);
    }
  }
}
