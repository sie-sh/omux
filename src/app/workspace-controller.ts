import { Notice } from "obsidian";
import type { WorkspaceItem } from "../base/data";
import type { WorkspaceTab } from "../base/tree";
import type { CapturedPaneState } from "../base/pane-state";
import { deepClone, hasOwn, isUnsafeRecordKey, nextWorkspaceName, swapRecordKeys } from "../core/utils";
import { swapNeighbor, type SwapDirection } from "../core/order";
import {
  canonicalizeWorkspaceItem,
  collectWorkspaceTabEntries,
  collectWorkspaceTabs,
  emptyWorkspaceItem,
  insertTabInTree,
  moveLeafBetweenTrees,
  removeTabFromTree,
  resolveActiveLeafId,
  type WorkspaceTabEntry,
} from "../core/workspaces";
import { CycleQueue } from "../core/cycle-queue";
import type { WorkspaceRuntime } from "../runtime/workspace-runtime";
import type { DocumentStore } from "../app/document-store";
import type { OperationCoordinator, OperationSpec } from "../app/operation-coordinator";
import { reportError } from "../errors";
import { debugLog, logError } from "../logging";

function mainOf(item: WorkspaceItem) {
  return item.surfaces.main;
}

export class WorkspaceController {
  private loading = false;
  private layoutDirty = false;
  private saveTimer: number | null = null;
  private readonly cycleQueue: CycleQueue;

  constructor(
    private runtime: WorkspaceRuntime,
    private store: DocumentStore,
    private coordinator: OperationCoordinator,
    private onChange: () => void,
    private onActivePlanned?: (name: string | null) => void,
  ) {
    this.cycleQueue = new CycleQueue({
      getNames: () => this.names,
      getActive: () => this.activeName,
      run: (name) => this.load(name),
      isBusy: () => this.loading,
    });
  }

  get isLoading(): boolean { return this.loading; }
  get activeName(): string { return this.store.get().workspaces?.active ?? ""; }
  get names(): string[] { return Object.keys(this.store.get().workspaces?.items ?? {}); }

  get recentNames(): string[] {
    const ws = this.store.get().workspaces;
    if (!ws) return [];
    const names = Object.keys(ws.items);
    const stored = Array.isArray(ws.recent) ? ws.recent : [];
    const out: string[] = [];
    for (const name of stored) if (hasOwn(ws.items, name) && !out.includes(name)) out.push(name);
    for (const name of names) if (!out.includes(name)) out.push(name);
    return out;
  }

  getTabs(name: string): WorkspaceTab[] {
    const item = this.store.get().workspaces?.items?.[name];
    return item ? collectWorkspaceTabs(mainOf(item).root) : [];
  }

  getTabEntries(name: string): WorkspaceTabEntry[] {
    const item = this.store.get().workspaces?.items?.[name];
    return item ? collectWorkspaceTabEntries(mainOf(item).root) : [];
  }

  suggestName(): string { return nextWorkspaceName(this.names); }

  private touchRecent(name: string): void {
    const ws = this.store.get().workspaces;
    if (!ws || !hasOwn(ws.items, name)) return;
    ws.recent = [name, ...this.recentNames.filter((item) => item !== name)];
  }

  private shouldCloseEmpty(): boolean {
    return this.store.get().settings?.closeEmptyWorkspaces !== false;
  }

  private becameEmpty(previous: WorkspaceItem | undefined, current: WorkspaceItem): boolean {
    return !!previous &&
      collectWorkspaceTabs(mainOf(previous).root).length > 0 &&
      collectWorkspaceTabs(mainOf(current).root).length === 0;
  }

  private makeItemFromRaw(rawMain: unknown, activeLeafId?: string): WorkspaceItem {
    const item = canonicalizeWorkspaceItem({ main: rawMain, activeLeafId });
    const main = mainOf(item);
    main.activeLeafId = resolveActiveLeafId(main.root, main.activeLeafId);
    return item;
  }

  private operation<T>(op: OperationSpec<T>): Promise<T> {
    return this.coordinator.run(op);
  }

  private async closeActiveIfEmptied(): Promise<boolean> {
    if (!this.shouldCloseEmpty()) return false;
    const ws = this.store.get().workspaces;
    const active = ws?.active;
    if (!ws || !active || !ws.items[active]) return false;
    const previous = ws.items[active];
    const captured = this.runtime.captureActive();
    if (!this.becameEmpty(previous, captured.item)) return false;
    ws.items[active] = captured.item;
    return this.deleteOp(active);
  }

  async initialize(options: { deferCommit?: boolean; fresh?: boolean } = {}): Promise<void> {
    await this.operation({
      description: "initialize workspaces",
      source: "workspace",
      commit: options.deferCommit !== true,
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      apply: async () => {
        const state = this.store.get();
        if (options.fresh) this.runtime.reset();
        if (!state.workspaces || Object.keys(state.workspaces.items).length === 0) {
          const native = options.fresh ? null : await this.runtime.readNativeWorkspaces();
          if (native?.status === "corrupt") {
            reportError("Could not read Obsidian workspaces; using the current layout.", "workspace", "native workspaces corrupt");
          }
          const items: Record<string, WorkspaceItem> = {};
          if (native?.status === "ok" && native.data.workspaces) {
            for (const [name, raw] of Object.entries(native.data.workspaces)) {
              if (!name || !raw || typeof raw !== "object") continue;
              const full = raw as Record<string, unknown>;
              if (full.main) items[name] = this.makeItemFromRaw(full.main, typeof full.active === "string" ? full.active : undefined);
            }
          }
          if (Object.keys(items).length === 0) {
            const live = this.runtime.captureLoose();
            items.default = live.item;
            this.runtime.bindings = live.bindings;
          }
          const names = Object.keys(items);
          const active = native?.status === "ok" && typeof native.data.active === "string" && hasOwn(items, native.data.active)
            ? native.data.active
            : names[0] ?? "default";
          state.workspaces = { active, items, recent: this.recentNames };
        }
        const ws = state.workspaces!;
        ws.recent = this.recentNames;
        const active = ws.items[ws.active];
        if (active) {
          this.loading = true;
          try {
            const result = await this.runtime.applyRaw(active, this.runtime.bindings);
            this.runtime.bindings = result.bindings;
            ws.items[ws.active] = this.runtime.captureActive().item;
          } catch (err) {
            reportError("Failed to restore the active workspace.", "workspace", "initialize apply failed", { error: String(err) });
          } finally {
            this.loading = false;
          }
        }
      },
      onSuccess: () => { this.runtime.requestSaveLayout(); },
    });
  }

  async commitInitialize(): Promise<void> {
    await this.coordinator.commit({ description: "save workspace state", source: "workspace", mirror: () => this.runtime.writeNativeCopy(this.store.get()) });
    this.onChange();
  }

  onLayoutChange(): void {
    if (this.loading) { this.layoutDirty = true; return; }
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveCurrent();
    }, 300);
  }

  private saveCurrent(): Promise<void> {
    return this.operation({
      description: "save workspace",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      apply: async () => {
        if (this.loading) return;
        const ws = this.store.get().workspaces;
        if (!ws?.active || !hasOwn(ws.items, ws.active)) return;
        const active = ws.active;
        const previous = ws.items[active];
        const captured = this.runtime.captureActive();
        if (this.shouldCloseEmpty() && this.becameEmpty(previous, captured.item)) {
          await this.deleteOp(active);
          return;
        }
        ws.items[active] = captured.item;
      },
      onSuccess: () => { this.runtime.requestSaveLayout(); },
    });
  }

  onUnload(): void {
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    void this.saveCurrent().catch((err) => {
      reportError("Failed to save workspace on unload.", "workspace", "unload save failed", { error: String(err) });
    });
  }

  private endOperation(): void {
    this.loading = false;
    if (this.layoutDirty) { this.layoutDirty = false; this.onLayoutChange(); }
    this.onChange();
  }

  async load(name: string): Promise<boolean> {
    return this.operation({
      description: `load workspace "${name}"`,
      source: "workspace",
      details: () => ({ name }),
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.loadOp(name),
      onSuccess: () => { this.runtime.requestSaveLayout(); this.endOperation(); },
      onFailure: () => this.endOperation(),
    });
  }

  private async loadOp(name: string): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.loading || !hasOwn(ws.items, name)) return false;
    if (ws.active === name) { this.runtime.requestSaveLayout(); return true; }
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (await this.closeActiveIfEmptied()) {
      if (this.store.get().workspaces?.active === name) { this.runtime.requestSaveLayout(); return true; }
      return this.loadOp(name);
    }
    const currentWs = this.store.get().workspaces;
    if (!currentWs || !hasOwn(currentWs.items, name)) return false;
    const from = currentWs.active;
    if (name === from) return true;
    const target = currentWs.items[name];
    if (!target) return false;
    const previousBindings = new Map(this.runtime.bindings);
    const previousCache = this.runtime.cloneCache();
    let previousLive: WorkspaceItem | undefined;
    if (from && hasOwn(currentWs.items, from)) {
      const captured = this.runtime.captureActive();
      currentWs.items[from] = captured.item;
      previousLive = captured.item;
      this.runtime.cache.set(from, this.runtime.capturePaneStates(captured.bindings));
    }
    const restoreStates = this.runtime.cache.get(name);
    this.onActivePlanned?.(name);
    this.loading = true;
    try {
      const result = await this.runtime.applyRaw(target, this.runtime.bindings, restoreStates);
      this.runtime.bindings = result.bindings;
      this.runtime.cache.delete(name);
      const captured = this.runtime.captureActive();
      currentWs.items[name] = captured.item;
      currentWs.active = name;
      this.touchRecent(name);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.cache = previousCache;
      if (from && previousLive) {
        try {
          const restored = await this.runtime.applyRaw(previousLive, previousBindings, this.runtime.cache.get(from));
          this.runtime.bindings = restored.bindings;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace failed", () => ({ error: String(recoveryErr) }));
        }
      } else this.runtime.bindings = previousBindings;
      throw err;
    } finally {
      this.loading = false;
    }
  }

  async cycle(delta: number, onPlanned?: (info: { target: string; exited: string }) => void, onFailed?: (info: { target: string; active: string }) => void): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  async loadMostRecent(): Promise<void> {
    const ws = this.store.get().workspaces;
    if (!ws || this.loading) return;
    const target = this.recentNames.find((name) => name !== ws.active && hasOwn(ws.items, name));
    if (target) await this.load(target);
  }

  async openTab(workspaceName: string, tabIndex: number, tabId?: string): Promise<void> {
    await this.operation({
      description: "open tab",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => undefined,
      apply: async () => {
        const ws = this.store.get().workspaces;
        if (!ws || this.loading || !hasOwn(ws.items, workspaceName)) return;
        if (workspaceName !== ws.active) {
          if (!(await this.loadOp(workspaceName))) return;
        }
        if (this.activeName !== workspaceName) return;
        const item = this.store.get().workspaces?.items[workspaceName];
        if (!item) return;
        const entries = collectWorkspaceTabEntries(mainOf(item).root);
        const entry = tabId ? entries.find((candidate) => candidate.id === tabId) : entries[tabIndex];
        let leaf = entry?.id ? this.runtime.bindings.get(entry.id) : undefined;
        if (!leaf && !tabId) leaf = this.runtime.getOpenMainLeaves()[tabIndex];
        if (leaf) await this.runtime.revealAndActivateLeaf(leaf);
      },
      onSuccess: () => { this.runtime.requestSaveLayout(); this.onChange(); },
    });
  }

  async create(rawName: string): Promise<boolean> {
    return this.operation({
      description: `create workspace "${rawName.trim()}"`,
      source: "workspace",
      details: () => ({ name: rawName.trim() }),
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.createOp(rawName),
      onSuccess: () => this.endOperation(),
      onFailure: () => { this.endOperation(); },
    });
  }

  private async createOp(rawName: string): Promise<boolean> {
    const name = rawName.trim();
    const state = this.store.get();
    const ws = state.workspaces;
    if (!ws || !name || isUnsafeRecordKey(name) || this.loading) return false;
    if (hasOwn(ws.items, name)) { new Notice(`Workspace "${name}" already exists.`); return false; }
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    await this.closeActiveIfEmptied();
    const next = this.store.get().workspaces;
    if (!next || this.loading || hasOwn(next.items, name)) return false;
    const previousBindings = new Map(this.runtime.bindings);
    const previousCache = this.runtime.cloneCache();
    const previous = next.active;
    let previousLive: WorkspaceItem | undefined;
    if (previous && hasOwn(next.items, previous)) {
      const captured = this.runtime.captureActive();
      next.items[previous] = captured.item;
      previousLive = captured.item;
      this.runtime.cache.set(previous, this.runtime.capturePaneStates(captured.bindings));
    }
    const item = emptyWorkspaceItem();
    this.onActivePlanned?.(name);
    this.loading = true;
    try {
      const result = await this.runtime.applyRaw(item, this.runtime.bindings);
      this.runtime.bindings = result.bindings;
      next.items[name] = this.runtime.captureActive().item;
      next.active = name;
      this.touchRecent(name);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.cache = previousCache;
      if (previous && previousLive) {
        try {
          const restored = await this.runtime.applyRaw(previousLive, previousBindings, this.runtime.cache.get(previous));
          this.runtime.bindings = restored.bindings;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after create failed", () => ({ error: String(recoveryErr) }));
        }
      } else this.runtime.bindings = previousBindings;
      throw err;
    } finally {
      this.loading = false;
    }
  }

  async rename(rawName: string, oldName?: string): Promise<boolean> {
    const name = rawName.trim();
    const ws = this.store.get().workspaces;
    const current = oldName ?? ws?.active;
    if (!ws || !name || isUnsafeRecordKey(name) || this.loading || !current || !ws.items[current]) return false;
    if (name === current) return true;
    if (hasOwn(ws.items, name)) { new Notice(`Workspace "${name}" already exists.`); return false; }
    const activeChanged = ws.active === current;
    let cached: Map<string, CapturedPaneState> | undefined;
    const result = await this.operation({
      description: `rename workspace "${name}"`,
      source: "workspace",
      details: () => ({ name, oldName: current }),
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: async () => {
        const items: Record<string, WorkspaceItem> = {};
        for (const [key, value] of Object.entries(ws.items)) items[key === current ? name : key] = value;
        ws.items = items;
        if (ws.active === current) ws.active = name;
        ws.recent = this.recentNames.map((item) => (item === current ? name : item));
        cached = this.runtime.cache.get(current);
        if (cached) { this.runtime.cache.delete(current); this.runtime.cache.set(name, cached); }
        if (activeChanged) this.onActivePlanned?.(name);
        return true;
      },
      restore: async () => {
        if (cached) { this.runtime.cache.delete(name); this.runtime.cache.set(current, cached); }
        if (activeChanged) this.onActivePlanned?.(null);
      },
      onSuccess: () => { this.onChange(); new Notice(`Renamed workspace to "${name}"`); },
    });
    return result;
  }

  async swapActive(direction: SwapDirection, onPlanned?: () => void): Promise<boolean> {
    return this.operation({
      description: "swap workspace",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: async () => {
        const name = this.activeName;
        const neighbor = swapNeighbor(this.names, name, direction);
        if (!neighbor || neighbor === name) return false;
        return this.reorderOp(name, neighbor, onPlanned);
      },
      onSuccess: () => this.onChange(),
    });
  }

  async reorder(name: string, neighborName: string): Promise<boolean> {
    return this.operation({
      description: "reorder workspaces",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.reorderOp(name, neighborName),
      onSuccess: () => this.onChange(),
    });
  }

  private async reorderOp(name: string, neighborName: string, onPlanned?: () => void): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || name === neighborName || !ws.items[name] || !ws.items[neighborName]) return false;
    const recent = this.recentNames;
    const first = recent.indexOf(name), second = recent.indexOf(neighborName);
    if (first >= 0 && second >= 0) {
      [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
      ws.recent = recent;
    }
    ws.items = swapRecordKeys(ws.items, name, neighborName);
    onPlanned?.();
    return true;
  }

  async delete(name: string): Promise<boolean> {
    return this.operation({
      description: `close workspace "${name}"`,
      source: "workspace",
      details: () => ({ name }),
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.deleteOp(name),
      onSuccess: () => this.endOperation(),
      onFailure: () => { this.endOperation(); },
    });
  }

  private async deleteOp(name: string): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || !ws.items[name] || this.loading) return false;
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    const previousBindings = new Map(this.runtime.bindings);
    const previousCache = this.runtime.cloneCache();
    if (ws.active !== name) {
      delete ws.items[name];
      ws.recent = this.recentNames.filter((item) => item !== name);
      this.runtime.cache.delete(name);
      return true;
    }
    const captured = this.runtime.captureActive();
    ws.items[name] = captured.item;
    const rollbackItem = captured.item;
    const rollbackBindings = captured.bindings;
    this.runtime.cache.set(name, this.runtime.capturePaneStates(rollbackBindings));
    const names = Object.keys(ws.items);
    const index = names.indexOf(name);
    const remainingNames = names.filter((item) => item !== name);
    this.loading = true;
    try {
      if (remainingNames.length === 0) {
        const fresh = "default";
        const item = emptyWorkspaceItem();
        this.onActivePlanned?.(fresh);
        const result = await this.runtime.applyRaw(item, this.runtime.bindings);
        this.runtime.bindings = result.bindings;
        const capturedFresh = this.runtime.captureActive();
        ws.items = { [fresh]: capturedFresh.item };
        ws.active = fresh;
        ws.recent = [fresh];
        this.runtime.cache.delete(name);
        this.runtime.cache.delete(fresh);
        return true;
      }
      let next = names[(index + 1) % names.length];
      if (!next || next === name || !ws.items[next]) next = remainingNames[0];
      if (!next) return false;
      this.onActivePlanned?.(next);
      const result = await this.runtime.applyRaw(ws.items[next]!, this.runtime.bindings, this.runtime.cache.get(next));
      this.runtime.bindings = result.bindings;
      this.runtime.cache.delete(next);
      delete ws.items[name];
      ws.items[next] = this.runtime.captureActive().item;
      ws.active = next;
      ws.recent = this.recentNames.filter((item) => item !== name);
      this.touchRecent(next);
      this.runtime.cache.delete(name);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.cache = previousCache;
      try {
        const restored = await this.runtime.applyRaw(rollbackItem, rollbackBindings, this.runtime.cache.get(name));
        this.runtime.bindings = restored.bindings;
      } catch (recoveryErr) {
        logError("workspace", "restore live workspace after delete failed", () => ({ error: String(recoveryErr) }));
      }
      throw err;
    } finally {
      this.loading = false;
    }
  }

  async closeTab(workspaceName: string, tabId: string): Promise<boolean> {
    return this.operation({
      description: "close tab",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.closeTabOp(workspaceName, tabId),
      onSuccess: () => this.endOperation(),
      onFailure: () => this.endOperation(),
    });
  }

  private async closeTabOp(workspaceName: string, tabId: string): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.loading || !ws.items[workspaceName] || !tabId) return false;
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    const previousBindings = new Map(this.runtime.bindings);
    const active = ws.active;
    if (active === workspaceName) ws.items[workspaceName] = this.runtime.captureActive().item;
    const item = ws.items[workspaceName];
    if (!item) return false;
    const result = removeTabFromTree(mainOf(item).root, tabId);
    if (!result.removed) return false;
    if (collectWorkspaceTabs(result.tree).length === 0 && this.shouldCloseEmpty()) return this.deleteOp(workspaceName);
    const previousItem = deepClone(item);
    mainOf(item).root = result.tree;
    mainOf(item).activeLeafId = resolveActiveLeafId(result.tree, mainOf(item).activeLeafId);
    this.loading = true;
    try {
      if (active === workspaceName) {
        const applied = await this.runtime.applyRaw(item, this.runtime.bindings);
        this.runtime.bindings = applied.bindings;
        ws.items[workspaceName] = this.runtime.captureActive().item;
      }
      return true;
    } catch (err) {
      if (active === workspaceName) {
        try {
          const restored = await this.runtime.applyRaw(previousItem, previousBindings);
          this.runtime.bindings = restored.bindings;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after close tab failed", () => ({ error: String(recoveryErr) }));
        }
      }
      throw err;
    } finally {
      this.loading = false;
    }
  }

  async moveTabAcrossWorkspaces(sourceName: string, tabId: string, targetName: string, targetTabId: string | null, position: "before" | "after"): Promise<boolean> {
    return this.operation({
      description: "move tab",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.moveTabOp(sourceName, tabId, targetName, targetTabId, position),
      onSuccess: () => this.endOperation(),
      onFailure: () => this.endOperation(),
    });
  }

  private async moveTabOp(sourceName: string, tabId: string, targetName: string, targetTabId: string | null, position: "before" | "after"): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.loading || !tabId || !ws.items[sourceName] || !ws.items[targetName]) return false;
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
      const previousBindings = new Map(this.runtime.bindings);
      const previousCache = this.runtime.cloneCache();
      const active = ws.active;
      const previousActiveItem = ws.items[active] ? deepClone(ws.items[active]) : undefined;
      const affected = active === sourceName || active === targetName;
      if (affected) ws.items[active] = this.runtime.captureActive().item;
    const sourceItem = ws.items[sourceName], targetItem = ws.items[targetName];
    if (!sourceItem || !targetItem) return false;
    let movedState = this.runtime.cache.get(sourceName)?.get(tabId);
    if (!movedState) {
      const bound = this.runtime.bindings.get(tabId);
      if (bound) movedState = this.runtime.capturePaneStates(new Map([[tabId, bound]])).get(tabId);
    }
    const removed = removeTabFromTree(mainOf(sourceItem).root, tabId);
    if (!removed.removed) return false;
    const movedLeafId = removed.removed.id;
    let shouldApply = false, activeAfter = active;
    this.loading = true;
    try {
      if (sourceName === targetName) {
        mainOf(sourceItem).root = insertTabInTree(removed.tree, removed.removed, targetTabId, position);
        mainOf(sourceItem).activeLeafId = resolveActiveLeafId(mainOf(sourceItem).root, mainOf(sourceItem).activeLeafId);
        shouldApply = active === sourceName;
      } else {
        mainOf(sourceItem).root = removed.tree;
        mainOf(sourceItem).activeLeafId = resolveActiveLeafId(removed.tree, mainOf(sourceItem).activeLeafId);
        const nextTarget = insertTabInTree(mainOf(targetItem).root, removed.removed, targetTabId, position);
        mainOf(targetItem).root = nextTarget;
        mainOf(targetItem).activeLeafId = resolveActiveLeafId(nextTarget, mainOf(targetItem).activeLeafId);
        const closeSource = collectWorkspaceTabs(removed.tree).length === 0 && this.shouldCloseEmpty();
        if (movedState) {
          const cache = new Map(this.runtime.cache.get(targetName) ?? []);
          cache.set(movedLeafId, movedState);
          this.runtime.cache.set(targetName, cache);
          this.runtime.cache.get(sourceName)?.delete(tabId);
        }
        if (closeSource) {
          delete ws.items[sourceName];
          ws.recent = (ws.recent ?? []).filter((item) => item !== sourceName);
          this.runtime.cache.delete(sourceName);
          if (active === sourceName) ws.active = targetName;
        }
        activeAfter = ws.active;
        shouldApply = activeAfter === sourceName || activeAfter === targetName;
      }
      if (shouldApply) {
        const activeItem = ws.items[activeAfter];
        if (!activeItem) throw new Error("omux: active workspace disappeared during tab move");
        const restoreStates = activeAfter === targetName ? this.runtime.cache.get(targetName) : this.runtime.cache.get(activeAfter);
        const applied = await this.runtime.applyRaw(activeItem, this.runtime.bindings, restoreStates);
        this.runtime.bindings = applied.bindings;
        ws.items[activeAfter] = this.runtime.captureActive().item;
        if (activeAfter === targetName && sourceName !== targetName) this.runtime.cache.delete(targetName);
      }
      return true;
    } catch (err) {
      this.runtime.cache = previousCache;
      this.runtime.bindings = previousBindings;
      if (shouldApply && previousActiveItem) {
        const activeItem = previousActiveItem;
        if (activeItem) {
          try {
            const restored = await this.runtime.applyRaw(activeItem, previousBindings, previousCache.get(activeAfter));
            this.runtime.bindings = restored.bindings;
          } catch (recoveryErr) {
            logError("workspace", "restore live workspace after tab move failed", () => ({ error: String(recoveryErr) }));
          }
        }
      }
      throw err;
    } finally {
      this.loading = false;
    }
  }

  async closeCurrent(): Promise<void> {
    if (this.activeName) await this.delete(this.activeName);
  }

  async moveCurrentTab(targetName: string): Promise<boolean> {
    return this.operation({
      description: "move current tab",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.moveCurrentTabOp(targetName),
      onSuccess: () => this.endOperation(),
      onFailure: () => this.endOperation(),
    });
  }

  private async moveCurrentTabOp(targetName: string): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.loading) return false;
    const active = ws.active;
    if (!active || targetName === active || !ws.items[targetName]) return false;
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
    const leaf = this.runtime.getMostRecentMainLeaf();
    if (!leaf) { new Notice("No main tab to move."); return false; }
    const previousBindings = new Map(this.runtime.bindings);
    const previousCache = this.runtime.cloneCache();
    const capturedSource = this.runtime.captureActive();
    const previousActiveItem = deepClone(capturedSource.item);
    ws.items[active] = capturedSource.item;
    const sourceItem = ws.items[active], targetItem = ws.items[targetName];
    if (!sourceItem || !targetItem) return false;
    let sourceLeafId = "";
    for (const [id, bound] of this.runtime.bindings) if (bound === leaf) { sourceLeafId = id; break; }
    if (!sourceLeafId) return false;
    const movedState = this.runtime.capturePaneStates(new Map([[sourceLeafId, leaf]])).get(sourceLeafId);
    const moved = moveLeafBetweenTrees(mainOf(sourceItem).root, mainOf(targetItem).root, sourceLeafId);
    if (!moved) { new Notice("Failed to move current tab."); return false; }
    const sourceEmpty = collectWorkspaceTabs(moved.source).length === 0;
    mainOf(sourceItem).root = moved.source;
    mainOf(sourceItem).activeLeafId = resolveActiveLeafId(moved.source, mainOf(sourceItem).activeLeafId === sourceLeafId ? undefined : mainOf(sourceItem).activeLeafId);
    mainOf(targetItem).root = moved.target;
    mainOf(targetItem).activeLeafId = moved.movedLeafId;
    if (movedState) {
      const states = new Map(this.runtime.cache.get(targetName) ?? []);
      states.set(moved.movedLeafId, movedState);
      this.runtime.cache.set(targetName, states);
    }
    if (sourceEmpty) {
      if (this.shouldCloseEmpty()) delete ws.items[active];
      ws.active = targetName;
      this.touchRecent(targetName);
      this.onActivePlanned?.(targetName);
    }
    this.loading = true;
    try {
      const appliedItem = sourceEmpty ? ws.items[targetName] : ws.items[active];
      if (!appliedItem) return false;
      const result = await this.runtime.applyRaw(appliedItem, this.runtime.bindings, sourceEmpty ? this.runtime.cache.get(targetName) : undefined);
      this.runtime.bindings = result.bindings;
      if (sourceEmpty) this.runtime.cache.delete(targetName);
      ws.items[ws.active] = this.runtime.captureActive().item;
      return true;
    } catch (err) {
      if (sourceEmpty) this.onActivePlanned?.(null);
      this.runtime.cache = previousCache;
      this.runtime.bindings = previousBindings;
      try {
        const restored = await this.runtime.applyRaw(previousActiveItem, previousBindings, previousCache.get(active));
        this.runtime.bindings = restored.bindings;
      } catch (recoveryErr) {
        logError("workspace", "restore live workspace after current tab move failed", () => ({ error: String(recoveryErr) }));
      }
      throw err;
    } finally {
      this.loading = false;
    }
  }
}
