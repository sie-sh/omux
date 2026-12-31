import { Notice } from "obsidian";
import type { WorkspaceItem } from "../base/data";
import type { WorkspaceTab } from "../base/tree";
import type { CapturedPaneState } from "../base/pane-state";
import { deepClone, hasOwn, isUnsafeRecordKey, nextWorkspaceName } from "../core/utils";
import { swapNeighbor, type SwapDirection } from "../core/order";
import {
  collectWorkspaceTabEntries,
  collectWorkspaceTabs,
  type WorkspaceTabEntry,
} from "../core/workspaces";
import { CycleQueue } from "../core/cycle-queue";
import {
  planCloseTabWorkspace,
  planCreateWorkspace,
  planDeleteWorkspace,
  planInitializeWorkspace,
  planLoadWorkspace,
  planMoveCurrentTabWorkspace,
  planMoveTabWorkspace,
  nativeWorkspaceItems,
  recentWorkspaceNames,
  removeInactiveWorkspaceDocument,
  renameWorkspaceDocument,
  reorderWorkspaceDocument,
  setWorkspaceItemDocument,
} from "../domain/workspace";
import type { WorkspaceRuntime } from "../runtime/workspace-runtime";
import type { DocumentStore } from "../app/document-store";
import type { OperationCoordinator, OperationSpec } from "../app/operation-coordinator";
import { reportError } from "../errors";
import { debugLog, logError } from "../logging";

function mainOf(item: WorkspaceItem) {
  return item.surfaces.main;
}

export interface WorkspaceLoadHooks {
  onPlanned?: (name: string) => void;
  onFailed?: () => void;
}

export class WorkspaceController {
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
      isBusy: () => this.runtime.loading,
    });
  }

  get isLoading(): boolean { return this.runtime.loading; }
  get activeName(): string { return this.store.get().workspaces?.active ?? ""; }
  get names(): string[] { return Object.keys(this.store.get().workspaces?.items ?? {}); }

  get recentNames(): string[] {
    return recentWorkspaceNames(this.store.get());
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

  private shouldCloseEmpty(): boolean {
    return this.store.get().settings?.closeEmptyWorkspaces !== false;
  }

  private becameEmpty(previous: WorkspaceItem | undefined, current: WorkspaceItem): boolean {
    return !!previous &&
      collectWorkspaceTabs(mainOf(previous).root).length > 0 &&
      collectWorkspaceTabs(mainOf(current).root).length === 0;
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
    const next = setWorkspaceItemDocument(this.store.get(), active, captured.item);
    if (next) this.store.replace(next);
    return this.deleteOp(active);
  }

  async initialize(options: { deferCommit?: boolean; fresh?: boolean } = {}): Promise<void> {
    await this.operation({
      description: "initialize workspaces",
      source: "workspace",
      commit: options.deferCommit !== true,
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      apply: async () => {
        if (options.fresh) this.runtime.reset();
        const native = options.fresh ? null : await this.runtime.readNativeWorkspaces();
        if (native?.status === "corrupt") {
          reportError("Could not read Obsidian workspaces; using the current layout.", "workspace", "native workspaces corrupt");
        }
        const nativeItems = native?.status === "ok" ? nativeWorkspaceItems(native.data.workspaces) : {};
        const state = this.store.get();
        const needsSeed = !state.workspaces || Object.keys(state.workspaces.items).length === 0;
        const fallbackLive = needsSeed && Object.keys(nativeItems).length === 0
          ? this.runtime.captureLoose().item
          : undefined;
        const plan = planInitializeWorkspace(
          this.store.get(),
          nativeItems,
          native?.status === "ok" && typeof native.data.active === "string" ? native.data.active : undefined,
          fallbackLive,
        );
        if (!plan) return;
        this.store.replace(plan.document);
        if (plan.live) {
          const active = this.store.get().workspaces?.items[plan.live.activeName];
          if (!active) return;
          this.runtime.loading = true;
          try {
            await this.runtime.applyRaw(active, this.runtime.bindings);
            const captured = this.runtime.captureActive();
            const updated = setWorkspaceItemDocument(this.store.get(), plan.live.activeName, captured.item);
            if (updated) this.store.replace(updated);
          } catch (err) {
            reportError("Failed to restore the active workspace.", "workspace", "initialize apply failed", { error: String(err) });
          } finally {
            this.runtime.loading = false;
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
    this.runtime.scheduleAutosave(() => { void this.saveCurrent(); });
  }

  private saveCurrent(): Promise<void> {
    return this.operation({
      description: "save workspace",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      apply: async () => {
        if (this.runtime.loading) return;
        const ws = this.store.get().workspaces;
        if (!ws?.active || !hasOwn(ws.items, ws.active)) return;
        const active = ws.active;
        const previous = ws.items[active];
        const captured = this.runtime.captureActive();
        if (this.shouldCloseEmpty() && this.becameEmpty(previous, captured.item)) {
          await this.deleteOp(active);
          return;
        }
        const next = setWorkspaceItemDocument(this.store.get(), active, captured.item);
        if (next) this.store.replace(next);
      },
      onSuccess: () => { this.runtime.requestSaveLayout(); },
    });
  }

  onUnload(): void {
    this.runtime.cancelSaveTimer();
    void this.saveCurrent().catch((err) => {
      reportError("Failed to save workspace on unload.", "workspace", "unload save failed", { error: String(err) });
    });
  }

  private endOperation(): void {
    this.runtime.loading = false;
    if (this.runtime.layoutDirty) { this.runtime.layoutDirty = false; this.onLayoutChange(); }
    this.onChange();
  }

  async load(name: string, hooks?: WorkspaceLoadHooks): Promise<boolean> {
    const result = await this.operation({
      description: `load workspace "${name}"`,
      source: "workspace",
      details: () => ({ name }),
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.loadOp(name, hooks),
      onSuccess: () => { this.runtime.requestSaveLayout(); this.endOperation(); },
      onFailure: () => this.endOperation(),
    });
    if (!result) hooks?.onFailed?.();
    return result;
  }

  private async loadOp(name: string, hooks?: WorkspaceLoadHooks): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.runtime.loading || !hasOwn(ws.items, name)) return false;
    if (ws.active === name) { this.runtime.requestSaveLayout(); return true; }
    this.runtime.cancelSaveTimer();
    if (await this.closeActiveIfEmptied()) {
      if (this.store.get().workspaces?.active === name) { this.runtime.requestSaveLayout(); return true; }
      return this.loadOp(name);
    }
    const currentWs = this.store.get().workspaces;
    if (!currentWs || !hasOwn(currentWs.items, name)) return false;
    const from = currentWs.active;
    if (name === from) return true;
    const previousSession = this.runtime.snapshot();
    let previousLive: WorkspaceItem | undefined;
    let capturedActive: { name: string; item: WorkspaceItem } | undefined;
    if (from && hasOwn(currentWs.items, from)) {
      const captured = this.runtime.captureActive();
      previousLive = captured.item;
      capturedActive = { name: from, item: captured.item };
      this.runtime.cache.set(from, this.runtime.capturePaneStates(captured.bindings));
    }
    const plan = planLoadWorkspace(this.store.get(), name, capturedActive);
    if (!plan?.live) return false;
    this.store.replace(plan.document);
    const restoreStates = this.runtime.cache.get(name);
    this.onActivePlanned?.(name);
    hooks?.onPlanned?.(name);
    this.runtime.loading = true;
    try {
      const target = this.store.get().workspaces?.items[name];
      if (!target) return false;
      await this.runtime.applyRaw(target, this.runtime.bindings, restoreStates);
      this.runtime.cache.delete(name);
      const captured = this.runtime.captureActive();
      const next = setWorkspaceItemDocument(this.store.get(), name, captured.item);
      if (next) this.store.replace(next);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.restoreSnapshot(previousSession);
      if (from && previousLive) {
        try {
          await this.runtime.applyRaw(previousLive, previousSession.bindings, this.runtime.cache.get(from));
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace failed", () => ({ error: String(recoveryErr) }));
        }
      }
      throw err;
    } finally {
      this.runtime.loading = false;
    }
  }

  async cycle(delta: number, onPlanned?: (info: { target: string; exited: string }) => void, onFailed?: (info: { target: string; active: string }) => void): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  async loadMostRecent(): Promise<void> {
    const ws = this.store.get().workspaces;
    if (!ws || this.runtime.loading) return;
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
        if (!ws || this.runtime.loading || !hasOwn(ws.items, workspaceName)) return;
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
    const initial = this.store.get();
    const ws = initial.workspaces;
    if (!ws || !name || isUnsafeRecordKey(name) || this.runtime.loading) return false;
    if (hasOwn(ws.items, name)) { new Notice(`Workspace "${name}" already exists.`); return false; }
    this.runtime.cancelSaveTimer();
    await this.closeActiveIfEmptied();
    const next = this.store.get().workspaces;
    if (!next || this.runtime.loading || hasOwn(next.items, name)) return false;
    const previousSession = this.runtime.snapshot();
    const previous = next.active;
    let previousLive: WorkspaceItem | undefined;
    let capturedActive: { name: string; item: WorkspaceItem } | undefined;
    if (previous && hasOwn(next.items, previous)) {
      const captured = this.runtime.captureActive();
      previousLive = captured.item;
      capturedActive = { name: previous, item: captured.item };
      this.runtime.cache.set(previous, this.runtime.capturePaneStates(captured.bindings));
    }
    const plan = planCreateWorkspace(this.store.get(), name, capturedActive);
    if (!plan?.live) return false;
    this.store.replace(plan.document);
    this.onActivePlanned?.(name);
    this.runtime.loading = true;
    try {
      const item = this.store.get().workspaces?.items[name];
      if (!item) return false;
      await this.runtime.applyRaw(item, this.runtime.bindings);
      const captured = this.runtime.captureActive();
      const updated = setWorkspaceItemDocument(this.store.get(), name, captured.item);
      if (updated) this.store.replace(updated);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.restoreSnapshot(previousSession);
      if (previous && previousLive) {
        try {
          await this.runtime.applyRaw(previousLive, previousSession.bindings, this.runtime.cache.get(previous));
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after create failed", () => ({ error: String(recoveryErr) }));
        }
      }
      throw err;
    } finally {
      this.runtime.loading = false;
    }
  }

  async rename(rawName: string, oldName?: string): Promise<boolean> {
    const name = rawName.trim();
    const ws = this.store.get().workspaces;
    const current = oldName ?? ws?.active;
    if (!ws || !name || isUnsafeRecordKey(name) || this.runtime.loading || !current || !ws.items[current]) return false;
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
        const next = renameWorkspaceDocument(this.store.get(), current, name);
        if (!next) return false;
        this.store.replace(next);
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
    const next = reorderWorkspaceDocument(this.store.get(), name, neighborName);
    if (!next) return false;
    this.store.replace(next);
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
    if (!ws || !ws.items[name] || this.runtime.loading) return false;
    this.runtime.cancelSaveTimer();
    const previousSession = this.runtime.snapshot();
    if (ws.active !== name) {
      const next = removeInactiveWorkspaceDocument(this.store.get(), name);
      if (!next) return false;
      this.store.replace(next);
      this.runtime.cache.delete(name);
      return true;
    }
    const captured = this.runtime.captureActive();
    const rollbackItem = captured.item;
    const rollbackBindings = captured.bindings;
    this.runtime.cache.set(name, this.runtime.capturePaneStates(rollbackBindings));
    const plan = planDeleteWorkspace(this.store.get(), name, { name, item: captured.item });
    if (!plan?.live) return false;
    this.store.replace(plan.document);
    const activeAfter = plan.live.activeName;
    this.onActivePlanned?.(activeAfter);
    this.runtime.loading = true;
    try {
      const target = this.store.get().workspaces?.items[activeAfter];
      if (!target) return false;
      await this.runtime.applyRaw(target, this.runtime.bindings, this.runtime.cache.get(activeAfter));
      this.runtime.cache.delete(activeAfter);
      const capturedNext = this.runtime.captureActive();
      const updated = setWorkspaceItemDocument(this.store.get(), activeAfter, capturedNext.item);
      if (updated) this.store.replace(updated);
      this.runtime.cache.delete(name);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      this.runtime.restoreSnapshot(previousSession);
      try {
        await this.runtime.applyRaw(rollbackItem, rollbackBindings, this.runtime.cache.get(name));
      } catch (recoveryErr) {
        logError("workspace", "restore live workspace after delete failed", () => ({ error: String(recoveryErr) }));
      }
      throw err;
    } finally {
      this.runtime.loading = false;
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
    if (!ws || this.runtime.loading || !ws.items[workspaceName] || !tabId) return false;
    this.runtime.cancelSaveTimer();
    const previousSession = this.runtime.snapshot();
    const active = ws.active;
    let previousItem = deepClone(ws.items[workspaceName]!);
    let capturedActive: { name: string; item: WorkspaceItem } | undefined;
    if (active === workspaceName) {
      const captured = this.runtime.captureActive();
      previousItem = deepClone(captured.item);
      capturedActive = { name: workspaceName, item: captured.item };
    }
    const plan = planCloseTabWorkspace(this.store.get(), workspaceName, tabId, this.shouldCloseEmpty(), capturedActive);
    if (!plan) return false;
    this.store.replace(plan.document);
    this.runtime.loading = true;
    try {
      if (plan.live) {
        const target = this.store.get().workspaces?.items[plan.live.activeName];
        if (!target) return false;
        await this.runtime.applyRaw(target, this.runtime.bindings);
        const captured = this.runtime.captureActive();
        const updated = setWorkspaceItemDocument(this.store.get(), plan.live.activeName, captured.item);
        if (updated) this.store.replace(updated);
      }
      return true;
    } catch (err) {
      if (active === workspaceName) {
        try {
          await this.runtime.applyRaw(previousItem, previousSession.bindings);
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after close tab failed", () => ({ error: String(recoveryErr) }));
        }
      }
      throw err;
    } finally {
      this.runtime.loading = false;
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
    if (!ws || this.runtime.loading || !tabId || !ws.items[sourceName] || !ws.items[targetName]) return false;
    this.runtime.cancelSaveTimer();
    const previousSession = this.runtime.snapshot();
    const active = ws.active;
    const previousActiveItem = ws.items[active] ? deepClone(ws.items[active]) : undefined;
    const affected = active === sourceName || active === targetName;
    const capturedActive = affected ? { name: active, item: this.runtime.captureActive().item } : undefined;
    let movedState = this.runtime.cache.get(sourceName)?.get(tabId);
    if (!movedState) {
      const bound = this.runtime.bindings.get(tabId);
      if (bound) movedState = this.runtime.capturePaneStates(new Map([[tabId, bound]])).get(tabId);
    }
    const plan = planMoveTabWorkspace(
      this.store.get(), sourceName, tabId, targetName, targetTabId, position, this.shouldCloseEmpty(), capturedActive,
    );
    if (!plan || !plan.movedLeafId) return false;
    const movedLeafId = plan.movedLeafId;
    const shouldApply = !!plan.live;
    const activeAfter = plan.live?.activeName ?? active;
    if (sourceName !== targetName && movedState) {
      const cache = new Map(this.runtime.cache.get(targetName) ?? []);
      cache.set(movedLeafId, movedState);
      this.runtime.cache.set(targetName, cache);
      this.runtime.cache.get(sourceName)?.delete(tabId);
    }
    if (plan.closedSource) this.runtime.cache.delete(sourceName);
    this.store.replace(plan.document);
    this.runtime.loading = true;
    try {
      if (shouldApply) {
        const activeItem = this.store.get().workspaces?.items[activeAfter];
        if (!activeItem) throw new Error("omux: active workspace disappeared during tab move");
        const restoreStates = activeAfter === targetName ? this.runtime.cache.get(targetName) : this.runtime.cache.get(activeAfter);
        await this.runtime.applyRaw(activeItem, this.runtime.bindings, restoreStates);
        const captured = this.runtime.captureActive();
        const updated = setWorkspaceItemDocument(this.store.get(), activeAfter, captured.item);
        if (updated) this.store.replace(updated);
        if (activeAfter === targetName && sourceName !== targetName) this.runtime.cache.delete(targetName);
      }
      return true;
    } catch (err) {
      this.runtime.restoreSnapshot(previousSession);
      if (shouldApply && previousActiveItem) {
        try {
          await this.runtime.applyRaw(previousActiveItem, previousSession.bindings, previousSession.cache.get(activeAfter));
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after tab move failed", () => ({ error: String(recoveryErr) }));
        }
      }
      throw err;
    } finally {
      this.runtime.loading = false;
    }
  }

  async closeCurrent(): Promise<void> {
    if (this.activeName) await this.delete(this.activeName);
  }

  async moveCurrentTab(targetName: string, background = false): Promise<boolean> {
    return this.operation({
      description: background ? "move focused tab in background" : "move focused tab",
      source: "workspace",
      mirror: () => this.runtime.writeNativeCopy(this.store.get()),
      failureResult: () => false,
      apply: () => this.moveCurrentTabOp(targetName, background),
      onSuccess: () => this.endOperation(),
      onFailure: () => this.endOperation(),
    });
  }

  private async moveCurrentTabOp(targetName: string, background: boolean): Promise<boolean> {
    const ws = this.store.get().workspaces;
    if (!ws || this.runtime.loading) return false;
    const active = ws.active;
    if (!active || targetName === active || !ws.items[targetName]) return false;
    this.runtime.cancelSaveTimer();
    const previousSession = this.runtime.snapshot();
    const capturedSource = this.runtime.captureActive();
    const previousActiveItem = deepClone(capturedSource.item);
    const leaf = this.runtime.getFocusedMainLeaf() ?? this.runtime.getMostRecentMainLeaf();
    if (!leaf) { new Notice("No main tab to move."); return false; }
    let sourceLeafId = "";
    for (const [id, bound] of this.runtime.bindings) if (bound === leaf) { sourceLeafId = id; break; }
    const sourceTab = sourceLeafId
      ? collectWorkspaceTabEntries(mainOf(capturedSource.item).root).find((entry) => entry.id === sourceLeafId)
      : undefined;
    if (!sourceTab) { new Notice("No main tab to move."); return false; }
    const movedState = this.runtime.capturePaneStates(new Map([[sourceLeafId, leaf]])).get(sourceLeafId);
    const plan = planMoveCurrentTabWorkspace(
      this.store.get(), targetName, sourceLeafId, this.shouldCloseEmpty(),
      { name: active, item: capturedSource.item }, background,
    );
    if (!plan?.live || !plan.movedLeafId) { new Notice("Failed to move current tab."); return false; }
    if (movedState) {
      const states = new Map(this.runtime.cache.get(targetName) ?? []);
      states.set(plan.movedLeafId, movedState);
      this.runtime.cache.set(targetName, states);
    }
    this.runtime.cache.get(active)?.delete(sourceLeafId);
    this.store.replace(plan.document);
    const appliedName = plan.live.activeName;
    const switched = appliedName !== active;
    if (switched) this.onActivePlanned?.(appliedName);
    this.runtime.loading = true;
    try {
      const appliedItem = this.store.get().workspaces?.items[appliedName];
      if (!appliedItem) throw new Error("omux: active workspace disappeared during tab move");
      await this.runtime.applyRaw(
        appliedItem,
        this.runtime.bindings,
        appliedName === targetName ? this.runtime.cache.get(targetName) : undefined,
      );
      if (appliedName === targetName) this.runtime.cache.delete(targetName);
      const captured = this.runtime.captureActive();
      const updated = setWorkspaceItemDocument(this.store.get(), appliedName, captured.item);
      if (updated) this.store.replace(updated);
      return true;
    } catch (err) {
      if (switched) this.onActivePlanned?.(null);
      this.runtime.restoreSnapshot(previousSession);
      try {
        await this.runtime.applyRaw(previousActiveItem, previousSession.bindings, previousSession.cache.get(active));
      } catch (recoveryErr) {
        logError("workspace", "restore live workspace after current tab move failed", () => ({ error: String(recoveryErr) }));
      }
      throw err;
    } finally {
      this.runtime.loading = false;
    }
  }
}
