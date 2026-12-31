import { App } from "obsidian";

export type NavigationHudKind = "workspace" | "sidebar";

export interface NavigationHudState {
  kind: NavigationHudKind;
  current: string;
  exited?: string;
  names: string[];
}

export interface NavigationHudShowOptions {
  animate?: boolean;
}

export function shouldAnimateNavigationHud(
  previousCurrent: string | null,
  state: NavigationHudState,
  options: NavigationHudShowOptions = {},
): boolean {
  return options.animate !== false && previousCurrent !== state.current;
}

export class NavigationHud {
  private el: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private viewportEl: HTMLElement | null = null;
  private sizerEl: HTMLElement | null = null;
  private track: HTMLElement | null = null;
  private previousRow: HTMLElement | null = null;
  private currentRow: HTMLElement | null = null;
  private nextRow: HTMLElement | null = null;
  private swapGhost: HTMLElement | null = null;
  private swapRow: HTMLElement | null = null;
  private swapEnteringRow: HTMLElement | null = null;
  private swapOrderTape: HTMLElement | null = null;
  private swapTimer: number | null = null;
  private scopeCount = 0;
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
    this.clearSwapAnimation();
  }

  private clearSwapAnimation(): void {
    if (this.swapTimer !== null) {
      window.clearTimeout(this.swapTimer);
      this.swapTimer = null;
    }
    this.swapGhost?.remove();
    this.swapGhost = null;
    this.swapOrderTape?.remove();
    this.swapOrderTape = null;
    this.el?.classList.remove("is-swapping");
    for (const row of [this.previousRow, this.currentRow, this.nextRow]) {
      row?.classList.remove("is-swap-entering", "is-swap-dim");
    }
    if (this.swapRow) {
      this.swapRow.style.visibility = "";
      this.swapRow = null;
    }
    if (this.swapEnteringRow) {
      this.swapEnteringRow.style.transition = "";
      this.swapEnteringRow.style.transform = "";
      this.swapEnteringRow = null;
    }
  }

  private setTitle(text: string): void {
    if (this.titleEl && this.titleEl.textContent !== text) this.titleEl.textContent = text;
  }

  private kindLabel(kind: NavigationHudKind): string {
    return kind === "workspace" ? "Space" : "Preset";
  }

  showLoading(kind: NavigationHudKind): void {
    const el = this.ensureElement();
    this.clearTimers();
    this.loading = true;
    this.setTitle(`Open · ${this.kindLabel(kind)}`);
    this.updateSizer([]);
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
    if (!this.loading) return;
    this.loading = false;
    this.fadeOut();
  }

  show(state: NavigationHudState, options: NavigationHudShowOptions = {}): void {
    const previousCurrent = this.lastCurrent;
    const wasVisible = this.el?.classList.contains("is-visible") ?? false;
    const previousKind = this.lastKind;
    const direction = this.directionOf(state, previousCurrent);
    const animate = shouldAnimateNavigationHud(previousCurrent, state, options)
      ? () => this.animate(direction, wasVisible && previousKind === state.kind)
      : undefined;
    this.render(state, "Open", animate);
  }

  showReorder(state: NavigationHudState, direction: 1 | -1 = 1): void {
    this.render(state, "Swap", () => this.animateSwap(direction));
  }

  private render(state: NavigationHudState, action: "Open" | "Swap", animate?: () => void): void {
    const el = this.ensureElement();
    this.clearTimers();
    this.loading = false;
    this.setTitle(`${action} · ${this.kindLabel(state.kind)}`);
    const index = state.names.indexOf(state.current);
    const count = state.names.length;
    const previousIndex = index >= 0 && count > 1 ? (index - 1 + count) % count : null;
    const nextIndex = index >= 0 && count > 1 ? (index + 1) % count : null;
    const previous = previousIndex === null ? "" : state.names[previousIndex] ?? "";
    const next = nextIndex === null ? "" : state.names[nextIndex] ?? "";
    const exited = state.exited && state.exited !== state.current ? state.exited : "";
    this.updateSizer(state.names);
    this.setRow(this.previousRow, previous, false, !!previous && previous === exited, previousIndex);
    this.setRow(this.currentRow, state.current, true, false, index >= 0 ? index : null);
    this.setRow(this.nextRow, next, false, !!next && next === exited, nextIndex);
    el.dataset.kind = state.kind;
    this.position(el);
    el.classList.remove("is-leaving");
    el.classList.add("is-visible");
    if (animate) animate();
    else {
      this.track?.classList.remove("is-animating");
      if (this.track) this.track.style.transform = "";
    }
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
    this.clearSwapAnimation();
    this.lastKind = null;
    this.lastCurrent = null;
    this.loading = false;
  }

  destroy(): void {
    this.hide();
    this.el?.remove();
    this.el = null;
    this.sizerEl?.remove();
    this.titleEl = null;
    this.viewportEl = null;
    this.sizerEl = null;
    this.track = null;
    this.previousRow = null;
    this.currentRow = null;
    this.nextRow = null;
  }

  private truncateName(name: string): string {
    return name.length > 20 ? `${name.slice(0, 20)}…` : name;
  }

  private setRowContent(row: HTMLElement, name: string, order: number | null): void {
    let orderEl = row.querySelector(".omux-navigation-hud-order");
    if (!orderEl) {
      orderEl = document.createElement("span");
      orderEl.className = "omux-navigation-hud-order";
      row.appendChild(orderEl);
    }
    let labelEl = row.querySelector(".omux-navigation-hud-label");
    if (!labelEl) {
      labelEl = document.createElement("span");
      labelEl.className = "omux-navigation-hud-label";
      row.appendChild(labelEl);
    }
    const orderText = order === null ? "" : `${order + 1}.`;
    if (order !== null) row.dataset.order = String(order + 1);
    else delete row.dataset.order;
    if (orderEl.textContent !== orderText) orderEl.textContent = orderText;
    const labelText = name ? this.truncateName(name) : "";
    if (labelEl.textContent !== labelText) labelEl.textContent = labelText;
  }

  private setRow(
    row: HTMLElement | null,
    name: string,
    current: boolean,
    exited: boolean,
    order: number | null = null,
  ): void {
    if (!row) return;
    this.setRowContent(row, name, order);
    row.classList.toggle("is-empty", !name);
    row.classList.toggle("is-current", current);
    row.classList.toggle("is-exited", exited);
  }

  private updateSizer(names: string[]): void {
    const sizer = this.sizerEl;
    if (!sizer) return;
    const digits = Math.max(1, String(Math.max(1, names.length)).length);
    const orderWidth = `${digits + 1}ch`;
    this.el?.style.setProperty("--omux-hud-order-width", orderWidth);
    sizer.style.setProperty("--omux-hud-order-width", orderWidth);
    this.scopeCount = names.length;
    sizer.replaceChildren();
    let width = 0;
    for (let index = 0; index < names.length; index += 1) {
      const row = document.createElement("div");
      row.className = "omux-navigation-hud-row";
      this.setRowContent(row, names[index] ?? "", index);
      sizer.appendChild(row);
      width = Math.max(width, Math.ceil(row.getBoundingClientRect().width));
    }
    if (this.viewportEl) this.viewportEl.style.width = width > 0 ? `${width}px` : "";
  }

  private ensureElement(): HTMLElement {
    if (this.el?.isConnected) return this.el;
    const el = document.createElement("div");
    el.className = "omux-navigation-hud";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    const title = document.createElement("div");
    title.className = "omux-navigation-hud-title";
    el.appendChild(title);
    this.titleEl = title;
    const viewport = document.createElement("div");
    viewport.className = "omux-navigation-hud-viewport";
    el.appendChild(viewport);
    this.viewportEl = viewport;
    const track = document.createElement("div");
    track.className = "omux-navigation-hud-track";
    viewport.appendChild(track);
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
    const sizer = document.createElement("div");
    sizer.className = "omux-navigation-hud-sizer";
    sizer.setAttribute("aria-hidden", "true");
    document.body.appendChild(sizer);
    this.sizerEl = sizer;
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

  private animateSwap(direction: 1 | -1): void {
    const track = this.track;
    const target = direction === 1 ? this.previousRow : this.nextRow;
    const entering = direction === 1 ? this.nextRow : this.previousRow;
    if (!track || !target || !entering) return;
    const text = target.textContent ?? "";
    if (!text) return;
    track.classList.remove("is-animating");
    track.style.transform = "";
    const viewport = this.viewportEl;
    if (!viewport) return;
    const trackRect = track.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const enteringRect = entering.getBoundingClientRect();
    const currentRowRect = this.currentRow?.getBoundingClientRect();
    const rowHeight = targetRect.height || this.currentRow?.offsetHeight || 24;
    const viewportHeight = viewportRect.height || trackRect.height || rowHeight * 3;
    const targetOffset = targetRect.top - trackRect.top;
    const originOffset = enteringRect.top - trackRect.top;
    const previousRect = direction === 1 ? targetRect : enteringRect;
    const nextRect = direction === 1 ? enteringRect : targetRect;
    const slotTop = previousRect.top - viewportRect.top;
    const rowStep = currentRowRect
      ? currentRowRect.top - previousRect.top
      : (nextRect.top - previousRect.top) / 2 || rowHeight + 2;
    const postTopNumber = Number.parseInt(this.previousRow?.dataset.order ?? "", 10);
    const ghost = target.cloneNode(true) as HTMLElement;
    ghost.className = "omux-navigation-hud-swap-ghost";
    ghost.style.top = `${targetOffset}px`;
    ghost.style.height = `${rowHeight}px`;
    ghost.style.transform = `translateY(${originOffset - targetOffset}px)`;
    target.classList.add("is-swap-dim");
    target.style.visibility = "hidden";
    track.appendChild(ghost);
    void ghost.offsetWidth;
    ghost.classList.add("is-animating", "is-swap-dim");
    ghost.style.transform = "translateY(0)";
    this.swapGhost = ghost;
    this.swapRow = target;
    const enterOffset = enteringRect.top - trackRect.top;
    const enterStart = direction === 1 ? viewportHeight - enterOffset : -rowHeight - enterOffset;
    entering.classList.remove("is-swap-entering");
    entering.style.transition = "none";
    entering.style.transform = `translateY(${enterStart}px)`;
    entering.classList.add("is-swap-entering");
    void entering.offsetWidth;
    entering.style.transition = "";
    entering.style.transform = "translateY(0)";
    this.swapEnteringRow = entering;

    const count = this.scopeCount;
    if (count > 0 && Number.isFinite(postTopNumber) && postTopNumber > 0) {
      const startNumber = direction === 1
        ? ((postTopNumber - 2 + count) % count) + 1
        : postTopNumber;
      const initialCurrentIndex = direction === 1 ? 1 : 2;
      const finalCurrentIndex = direction === 1 ? 2 : 1;
      const orderTape = document.createElement("div");
      orderTape.className = "omux-navigation-hud-order-tape";
      orderTape.style.transform = `translateY(${direction === 1 ? 0 : -rowStep}px)`;
      for (let index = 0; index < 4; index += 1) {
        const number = ((startNumber - 1 + index) % count) + 1;
        const span = document.createElement("span");
        span.className = "omux-navigation-hud-order omux-navigation-hud-order-tape-item";
        if (index === initialCurrentIndex) span.classList.add("is-current-slot");
        span.textContent = `${number}.`;
        span.style.top = `${slotTop + index * rowStep}px`;
        span.style.height = `${Math.max(1, rowHeight)}px`;
        orderTape.appendChild(span);
      }
      this.swapOrderTape = orderTape;
      viewport.appendChild(orderTape);
      this.el?.classList.add("is-swapping");
      void orderTape.offsetWidth;
      Array.from(orderTape.children).forEach((child, index) => {
        child.classList.toggle("is-current-slot", index === finalCurrentIndex);
      });
      orderTape.classList.add("is-animating");
      orderTape.style.transform = `translateY(${direction === 1 ? -rowStep : 0}px)`;
    }

    this.swapTimer = window.setTimeout(() => {
      this.swapTimer = null;
      const row = this.swapRow;
      const moving = this.swapGhost;
      const enteringRow = this.swapEnteringRow;
      const tape = this.swapOrderTape;
      this.swapGhost = null;
      this.swapRow = null;
      this.swapEnteringRow = null;
      this.swapOrderTape = null;
      moving?.remove();
      tape?.remove();
      this.el?.classList.remove("is-swapping");
      if (row) row.style.visibility = "";
      if (enteringRow) enteringRow.style.transform = "";
    }, 320);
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
