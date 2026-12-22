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
  private track: HTMLElement | null = null;
  private previousRow: HTMLElement | null = null;
  private currentRow: HTMLElement | null = null;
  private nextRow: HTMLElement | null = null;
  private timer: number | null = null;
  private exitTimer: number | null = null;
  private lastKind: NavigationHudKind | null = null;
  private lastCurrent: string | null = null;
  private loading = false;

  constructor(private app: App) {}

  private clearTimers(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.exitTimer !== null) {
      window.clearTimeout(this.exitTimer);
      this.exitTimer = null;
    }
  }

  showLoading(kind: NavigationHudKind): void {
    const el = this.ensureElement();
    this.clearTimers();
    this.loading = true;
    this.setRow(this.previousRow, "", false, false);
    this.setRow(this.currentRow, "loading...", true, false);
    this.setRow(this.nextRow, "", false, false);
    el.dataset.kind = kind;
    this.position(el);
    el.classList.remove("is-leaving");
    el.classList.add("is-visible");
    this.track?.classList.remove("is-animating");
    if (this.track) this.track.style.transform = "";
    this.lastKind = null;
    this.lastCurrent = null;
  }

  hideLoading(): void {
    if (this.loading) this.hide();
  }

  show(state: NavigationHudState): void {
    const previousCurrent = this.lastCurrent;
    const wasVisible = this.el?.classList.contains("is-visible") ?? false;
    const previousKind = this.lastKind;
    const direction = this.directionOf(state, previousCurrent);
    const animate = previousCurrent !== state.current
      ? () => this.animate(direction, wasVisible && previousKind === state.kind)
      : undefined;
    this.render(state, animate);
  }

  showReorder(state: NavigationHudState, direction: 1 | -1 = 1): void {
    this.render(state, () => this.animate(direction, true));
  }

  private render(state: NavigationHudState, animate?: () => void): void {
    const el = this.ensureElement();
    this.loading = false;
    const index = state.names.indexOf(state.current);
    const count = state.names.length;
    const previous = index >= 0 && count > 1 ? state.names[(index - 1 + count) % count] ?? "" : "";
    const next = index >= 0 && count > 1 ? state.names[(index + 1) % count] ?? "" : "";
    const exited = state.exited && state.exited !== state.current ? state.exited : "";
    this.setRow(this.previousRow, previous, false, !!previous && previous === exited);
    this.setRow(this.currentRow, state.current, true, false);
    this.setRow(this.nextRow, next, false, !!next && next === exited);
    el.dataset.kind = state.kind;
    this.position(el);
    el.classList.remove("is-leaving");
    el.classList.add("is-visible");
    this.clearTimers();
    animate?.();
    this.lastKind = state.kind;
    this.lastCurrent = state.current;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.fadeOut();
    }, 800);
  }

  private fadeOut(): void {
    const el = this.el;
    if (!el?.classList.contains("is-visible")) return;
    this.track?.classList.remove("is-animating");
    if (this.track) this.track.style.transform = "";
    el.classList.add("is-leaving");
    if (this.exitTimer !== null) window.clearTimeout(this.exitTimer);
    this.exitTimer = window.setTimeout(() => {
      this.exitTimer = null;
      this.finishHide();
    }, 250);
  }

  hide(): void {
    this.clearTimers();
    this.finishHide();
  }

  private finishHide(): void {
    this.el?.classList.remove("is-visible", "is-leaving");
    this.track?.classList.remove("is-animating");
    if (this.track) this.track.style.transform = "";
    this.lastKind = null;
    this.lastCurrent = null;
    this.loading = false;
  }

  destroy(): void {
    this.hide();
    this.el?.remove();
    this.el = null;
    this.track = null;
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
    const track = document.createElement("div");
    track.className = "omux-navigation-hud-track";
    el.appendChild(track);
    const makeRow = (cls: string): HTMLElement => {
      const row = document.createElement("div");
      row.className = `omux-navigation-hud-row ${cls}`;
      track.appendChild(row);
      return row;
    };
    this.previousRow = makeRow("omux-navigation-hud-previous");
    this.currentRow = makeRow("omux-navigation-hud-current");
    this.nextRow = makeRow("omux-navigation-hud-next");
    document.body.appendChild(el);
    this.el = el;
    this.track = track;
    return el;
  }

  private directionOf(state: NavigationHudState, previousCurrent: string | null): 1 | -1 {
    const count = state.names.length;
    if (count <= 1) return 1;
    const from = state.exited && state.names.includes(state.exited) ? state.exited : previousCurrent;
    if (!from) return 1;
    const fromIndex = state.names.indexOf(from);
    const toIndex = state.names.indexOf(state.current);
    if (fromIndex < 0 || toIndex < 0) return 1;
    return toIndex === (fromIndex + 1) % count ? 1 : -1;
  }

  private animate(direction: 1 | -1, repeat: boolean): void {
    const track = this.track;
    if (!track) return;
    const rowHeight = this.currentRow?.offsetHeight ?? 24;
    const distance = repeat ? rowHeight + 2 : 16;
    track.classList.remove("is-animating");
    track.style.transform = `translateY(${direction * distance}px)`;
    void track.offsetWidth;
    track.classList.add("is-animating");
    track.style.transform = "translateY(0)";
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
