import type { App, Workspace, WorkspaceLeaf } from "obsidian";
import { debugLog } from "../logging";

function leafContainer(leaf: WorkspaceLeaf): HTMLElement | undefined {
  if ("containerEl" in leaf && leaf.containerEl instanceof HTMLElement) return leaf.containerEl;
  return undefined;
}

function isExplicitFocus(args: unknown[]): boolean {
  const params = args[0];
  return (typeof params === "object" && params !== null && "focus" in params && params.focus === true) ||
    (typeof params === "boolean" && args[1] === true);
}

export class WorkspaceInterop {
  private focusGuardCleanup: (() => void) | null = null;

  constructor(private app: App) {}

  private get ws(): Workspace {
    return this.app.workspace;
  }

  cancelFocusGuard(): void {
    this.focusGuardCleanup?.();
    this.focusGuardCleanup = null;
  }

  requestResize(): void {
    const ws = this.ws;
    const requestResize = (ws as unknown as { requestResize?: () => void }).requestResize;
    if (typeof requestResize !== "function") return;
    try {
      Reflect.apply(requestResize, ws, []);
    } catch (err) {
      console.error("omux: failed to request workspace resize", err);
    }
  }

  async suppressSidebarActivation<T>(task: () => Promise<T>): Promise<T> {
    const ws = this.ws;
    const original = ws.setActiveLeaf;
    if (typeof original !== "function") return task();
    const hadOwn = Object.prototype.hasOwnProperty.call(ws, "setActiveLeaf");
    const filtered = function (this: Workspace, leaf: WorkspaceLeaf, ...args: unknown[]): void {
      const root = leaf && typeof leaf === "object" && "getRoot" in leaf && typeof leaf.getRoot === "function"
        ? Reflect.apply(leaf.getRoot, leaf, [])
        : undefined;
      if (root === ws.leftSplit || root === ws.rightSplit) return;
      Reflect.apply(original, this, [leaf, ...args]);
    } as typeof ws.setActiveLeaf;
    ws.setActiveLeaf = filtered;
    try {
      return await task();
    } finally {
      if (hadOwn) ws.setActiveLeaf = original;
      else Reflect.deleteProperty(ws, "setActiveLeaf");
    }
  }

  installFocusGuard(mainLeaf: WorkspaceLeaf): void {
    this.cancelFocusGuard();
    const ws = this.ws;
    const doc = leafContainer(mainLeaf)?.ownerDocument ?? window.document;
    let timer: number | null = null;
    const original = ws.setActiveLeaf;
    const cleanup = (): void => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      doc.removeEventListener("pointerdown", cancel, true);
      doc.removeEventListener("keydown", cancel, true);
      if (ws.setActiveLeaf === guarded) ws.setActiveLeaf = original;
      if (this.focusGuardCleanup === cleanup) this.focusGuardCleanup = null;
    };
    const cancel = (): void => cleanup();
    const guarded = function (this: Workspace, leaf: WorkspaceLeaf, ...args: unknown[]): void {
      const root = leaf && typeof leaf === "object" && "getRoot" in leaf && typeof leaf.getRoot === "function"
        ? Reflect.apply(leaf.getRoot, leaf, [])
        : undefined;
      if (root === ws.leftSplit || root === ws.rightSplit) {
        if (isExplicitFocus(args)) cancel();
        else return;
      }
      Reflect.apply(original, this, [leaf, ...args]);
    } as typeof ws.setActiveLeaf;
    ws.setActiveLeaf = guarded;
    doc.addEventListener("pointerdown", cancel, true);
    doc.addEventListener("keydown", cancel, true);
    this.focusGuardCleanup = cleanup;
    timer = window.setTimeout(cleanup, 800);
  }

  hookSidebarToggle(onToggle: () => void): () => void {
    const ws = this.ws;
    const restores: Array<() => void> = [];
    for (const root of [ws.leftSplit, ws.rightSplit]) {
      for (const method of ["collapse", "expand"] as const) {
        const original = root[method];
        if (typeof original !== "function") continue;
        const hadOwn = Object.prototype.hasOwnProperty.call(root, method);
        const wrapped = function (this: unknown, ...args: unknown[]): unknown {
          const before = root.collapsed;
          const result = Reflect.apply(original, this, args);
          if (root.collapsed !== before) onToggle();
          return result;
        } as typeof original;
        root[method] = wrapped;
        restores.push(() => {
          if (root[method] === wrapped) {
            if (hadOwn) root[method] = original;
            else Reflect.deleteProperty(root, method);
          }
        });
      }
    }
    return () => {
      for (const restore of restores) restore();
    };
  }

  hookGlobalSearch(interceptor: (proceed: () => unknown) => unknown): () => void {
    const internal = (this.app as unknown as {
      internalPlugins?: { getEnabledPluginById?: (id: string) => unknown };
    }).internalPlugins;
    const searchPlugin = internal?.getEnabledPluginById?.("global-search") as
      | { openGlobalSearch?: (...args: unknown[]) => unknown }
      | null
      | undefined;
    if (!searchPlugin || typeof searchPlugin.openGlobalSearch !== "function") return () => {};
    const original = searchPlugin.openGlobalSearch;
    let active = true;
    const wrapper = (...args: unknown[]): unknown => {
      if (!active) return original.apply(searchPlugin, args);
      return interceptor(() => original.apply(searchPlugin, args));
    };
    searchPlugin.openGlobalSearch = wrapper;
    return () => {
      active = false;
      if (searchPlugin.openGlobalSearch === wrapper) searchPlugin.openGlobalSearch = original;
    };
  }
}

export function logInterop(message: string): void {
  debugLog("interop", message);
}
