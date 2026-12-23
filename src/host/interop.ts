import type { App, Workspace, WorkspaceLeaf } from "obsidian";
import { debugLog, logError, logger } from "../logging";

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
      logError("interop", "request workspace resize failed", () => ({ error: String(err) }));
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

  private sidebarLeafIds(): Set<string> {
    const ids = new Set<string>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const live = node as { type?: string; id?: string; children?: unknown[]; view?: unknown };
      if (live.type === "leaf" || "view" in live) {
        if (typeof live.id === "string") ids.add(live.id);
        return;
      }
      if (Array.isArray(live.children)) {
        for (const child of live.children) walk(child);
      }
    };
    walk(this.ws.leftSplit);
    walk(this.ws.rightSplit);
    return ids;
  }

  hookSidebarOpenTracing(): () => void {
    const ws = this.ws;
    const restores: Array<() => void> = [];
    const methods = [
      "ensureSideLeaf",
      "getLeftLeaf",
      "getRightLeaf",
      "getLeaf",
      "getUnpinnedLeaf",
      "createLeafInParent",
      "createLeafInTabGroup",
      "createLeafBySplit",
      "splitActiveLeaf",
      "splitLeafOrActive",
      "duplicateLeaf",
    ];
    const captureStack = (): string => new Error().stack?.split("\n").slice(2, 16).join("\n") ?? "";
    const summarize = (value: unknown): unknown => {
      if (value === null || typeof value !== "object") return value;
      if (Array.isArray(value)) return value.slice(0, 6).map(summarize);
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value).slice(0, 8)) {
        out[key] = entry !== null && typeof entry === "object" ? "[object]" : entry;
      }
      return out;
    };
    const leafSide = (leaf: unknown): "left" | "right" | null => {
      if (!leaf || typeof leaf !== "object") return null;
      let root: unknown;
      try {
        const getRoot = (leaf as { getRoot?: () => unknown }).getRoot;
        root = typeof getRoot === "function" ? getRoot.call(leaf) : (leaf as { parent?: unknown }).parent;
      } catch {
        root = (leaf as { parent?: unknown }).parent;
      }
      if (root === ws.leftSplit) return "left";
      if (root === ws.rightSplit) return "right";
      return null;
    };
    const leafViewType = (leaf: unknown): string => {
      try {
        const view = (leaf as { view?: { getViewType?: () => string } }).view;
        return view?.getViewType?.() ?? "";
      } catch {
        return "";
      }
    };
    const leafId = (leaf: unknown): string => {
      const id = leaf && typeof leaf === "object" ? (leaf as { id?: unknown }).id : undefined;
      return typeof id === "string" ? id : "";
    };
    let traceDepth = 0;
    for (const method of methods) {
      const target = ws as unknown as Record<string, unknown>;
      const original = target[method];
      if (typeof original !== "function") continue;
      const hadOwn = Object.prototype.hasOwnProperty.call(ws, method);
      const interop = this;
      const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        if (!logger.isDebugEnabled()) return Reflect.apply(original, this, args);
        const nested = traceDepth > 0;
        const stack = nested ? "" : captureStack();
        const before = nested ? new Set<string>() : interop.sidebarLeafIds();
        traceDepth += 1;
        let result: unknown;
        try {
          result = Reflect.apply(original, this, args);
        } finally {
          traceDepth -= 1;
        }
        const logLeaf = (leaf: unknown): void => {
          if (nested) return;
          const side = leafSide(leaf);
          if (!side) return;
          const id = leafId(leaf);
          logger.debugAlways("sidebar-open", method, {
            side,
            viewType: leafViewType(leaf),
            leafId: id,
            newLeaf: !!id && !before.has(id),
            args: args.map(summarize),
            stack,
          });
        };
        if (result && typeof (result as { then?: unknown }).then === "function") {
          return Promise.resolve(result).then((leaf) => {
            logLeaf(leaf);
            return leaf;
          });
        }
        logLeaf(result);
        return result;
      };
      target[method] = wrapped;
      restores.push(() => {
        if (target[method] === wrapped) {
          if (hadOwn) target[method] = original;
          else delete target[method];
        }
      });
    }
    return () => {
      for (const restore of restores) restore();
    };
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
