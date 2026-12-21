import type { App, Workspace, WorkspaceLeaf } from "obsidian";
import { debugLog } from "../../debug";

function leafContainer(leaf: WorkspaceLeaf): HTMLElement | undefined {
  if ("containerEl" in leaf && leaf.containerEl instanceof HTMLElement) return leaf.containerEl;
  return undefined;
}

function isExplicitFocus(args: unknown[]): boolean {
  const params = args[0];
  return (typeof params === "object" && params !== null && "focus" in params && params.focus === true)
    || (typeof params === "boolean" && args[1] === true);
}

export class WorkspaceInterop {
  private focusGuardCleanup: (() => void) | null = null;

  constructor(private app: App) {}

  private get ws(): Workspace {
    return this.app.workspace;
  }

  cancelFocusGuard(): void {
    if (this.focusGuardCleanup) debugLog("interop", "cancel focus guard");
    this.focusGuardCleanup?.();
    this.focusGuardCleanup = null;
  }

  requestResize(): void {
    const ws = this.ws;
    if (!("requestResize" in ws) || typeof ws.requestResize !== "function") {
      debugLog("interop", "requestResize unavailable");
      return;
    }
    debugLog("interop", "requestResize");
    try {
      Reflect.apply(ws.requestResize, ws, []);
    } catch (err) {
      console.error("omux: failed to request workspace resize", err);
      debugLog("interop", "requestResize failed", () => ({ error: String(err) }));
    }
  }

  async suppressSidebarActivation<T>(task: () => Promise<T>): Promise<T> {
    const ws = this.ws;
    const original = ws.setActiveLeaf;
    if (typeof original !== "function") return task();
    debugLog("interop", "suppress sidebar activation start");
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
      debugLog("interop", "suppress sidebar activation end");
    }
  }

  installFocusGuard(mainLeaf: WorkspaceLeaf): void {
    debugLog("interop", "install focus guard");
    this.cancelFocusGuard();
    const ws = this.ws;
    const mainContainer = leafContainer(mainLeaf);
    const doc = mainContainer?.ownerDocument ?? window.document;
    let timer: number | null = null;
    const originalSetActiveLeaf = ws.setActiveLeaf;
    const cleanup = (): void => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      doc.removeEventListener("pointerdown", cancel, true);
      doc.removeEventListener("keydown", cancel, true);
      if (ws.setActiveLeaf === guardedSetActiveLeaf) ws.setActiveLeaf = originalSetActiveLeaf;
      if (this.focusGuardCleanup === cleanup) this.focusGuardCleanup = null;
    };
    const cancel = (): void => {
      cleanup();
    };
    const guardedSetActiveLeaf = function (this: Workspace, leaf: WorkspaceLeaf, ...args: unknown[]): void {
      const root = leaf && typeof leaf === "object" && "getRoot" in leaf && typeof leaf.getRoot === "function"
        ? Reflect.apply(leaf.getRoot, leaf, [])
        : undefined;
      if (root === ws.leftSplit || root === ws.rightSplit) {
        if (isExplicitFocus(args)) {
          debugLog("interop", "focus guard explicit focus cancel");
          cancel();
        } else {
          debugLog("interop", "focus guard suppressed sidebar activation");
          return;
        }
      }
      Reflect.apply(originalSetActiveLeaf, this, [leaf, ...args]);
    } as typeof ws.setActiveLeaf;
    ws.setActiveLeaf = guardedSetActiveLeaf;
    doc.addEventListener("pointerdown", cancel, true);
    doc.addEventListener("keydown", cancel, true);
    this.focusGuardCleanup = cleanup;
    timer = window.setTimeout(cleanup, 800);
  }

  hookSidebarToggle(onToggle: () => void): () => void {
    const ws = this.ws;
    debugLog("interop", "hook sidebar toggle");
    const restores: Array<() => void> = [];
    for (const root of [ws.leftSplit, ws.rightSplit]) {
      for (const method of ["collapse", "expand"] as const) {
        const original = root[method];
        if (typeof original !== "function") continue;
        const hadOwn = Object.prototype.hasOwnProperty.call(root, method);
        const wrapped = function (this: unknown, ...args: unknown[]): unknown {
          const before = root.collapsed;
          const result = Reflect.apply(original, this, args);
          if (root.collapsed !== before) {
            debugLog("interop", "sidebar toggle hook", () => ({ method, before, after: root.collapsed }));
            onToggle();
          }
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
      debugLog("interop", "unhook sidebar toggle");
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
    if (!searchPlugin || typeof searchPlugin.openGlobalSearch !== "function") {
      debugLog("interop", "global search hook unavailable");
      return () => {};
    }
    const original = searchPlugin.openGlobalSearch;
    debugLog("interop", "global search hook installed");
    let active = true;
    const wrapper = (...args: unknown[]): unknown => {
      if (!active) return original.apply(searchPlugin, args);
      return interceptor(() => original.apply(searchPlugin, args));
    };
    searchPlugin.openGlobalSearch = wrapper;
    return () => {
      debugLog("interop", "global search hook removed");
      active = false;
      if (searchPlugin.openGlobalSearch === wrapper) {
        searchPlugin.openGlobalSearch = original;
      }
    };
  }
}
