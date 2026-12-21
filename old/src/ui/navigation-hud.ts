import { App } from "obsidian";

export type NavigationHudKind = "workspace" | "sidebar";

export interface NavigationHudState {
  kind: NavigationHudKind;
  current: string;
  exited?: string;
  names: string[];
}

export class NavigationHud {
  private el: HTMLElement | null = null;
  private previousRow: HTMLElement | null = null;
  private currentRow: HTMLElement | null = null;
  private nextRow: HTMLElement | null = null;
  private timer: number | null = null;

  constructor(private app: App) {}

  show(state: NavigationHudState): void {
    const el = this.ensureElement();
    const index = state.names.indexOf(state.current);
    const count = state.names.length;
    const previous = index >= 0 && count > 1
      ? state.names[(index - 1 + count) % count] ?? ""
      : "";
    const next = index >= 0 && count > 1
      ? state.names[(index + 1) % count] ?? ""
      : "";
    const exited = state.exited && state.exited !== state.current ? state.exited : "";
    this.setRow(this.previousRow, previous, false, !!previous && previous === exited);
    this.setRow(this.currentRow, state.current, true, false);
    this.setRow(this.nextRow, next, false, !!next && next === exited);
    el.dataset.kind = state.kind;
    this.position(el);
    el.classList.add("is-visible");
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.hide();
    }, 400);
  }

  hide(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.el?.classList.remove("is-visible");
  }

  destroy(): void {
    this.hide();
    this.el?.remove();
    this.el = null;
    this.previousRow = null;
    this.currentRow = null;
    this.nextRow = null;
  }

  private setRow(row: HTMLElement | null, name: string, current: boolean, exited: boolean): void {
    if (!row) return;
    if (row.textContent !== name) row.textContent = name;
    row.classList.toggle("is-empty", !name);
    row.classList.toggle("is-current", current);
    row.classList.toggle("is-exited", exited);
  }

  private ensureElement(): HTMLElement {
    if (this.el?.isConnected) return this.el;
    const el = document.createElement("div");
    el.className = "omux-navigation-hud";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    const makeRow = (cls: string): HTMLElement => {
      const row = document.createElement("div");
      row.className = `omux-navigation-hud-row ${cls}`;
      el.appendChild(row);
      return row;
    };
    this.previousRow = makeRow("omux-navigation-hud-previous");
    this.currentRow = makeRow("omux-navigation-hud-current");
    this.nextRow = makeRow("omux-navigation-hud-next");
    document.body.appendChild(el);
    this.el = el;
    return el;
  }

  private position(el: HTMLElement): void {
    const ws = this.app.workspace as unknown as {
      rootSplit?: { containerEl?: HTMLElement } | null;
      containerEl?: HTMLElement;
    };
    const anchor = ws.rootSplit?.containerEl ?? ws.containerEl;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.bottom = `${Math.max(0, window.innerHeight - rect.bottom + 96)}px`;
  }
}
