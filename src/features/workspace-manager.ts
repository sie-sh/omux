import { Notice } from "obsidian";
import type { OmuxData, WorkspaceItem } from "../base/data";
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
import { OperationLane } from "../state/operation-lane";
import { runDocumentTransition } from "../state/document-transition";
import type { ObsidianHost, WorkspaceBindings } from "../host/obsidian-host";
import { reportError } from "../errors";
import { debugLog, logError } from "../logging";

function mainOf(item: WorkspaceItem) {
  return item.surfaces.main;
}

export class WorkspaceManager {
  private loading = false;
  private layoutDirty = false;
  private saveTimer: number | null = null;
  private stateRevision = 0;
  private paneCache = new Map<string, Map<string, CapturedPaneState>>();
  private bindings: WorkspaceBindings = new Map();
  private readonly lane: OperationLane;
  private cycleQueue: CycleQueue;

  constructor(
    private host: ObsidianHost,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
    private onChange: () => void,
    private onActivePlanned?: (name: string | null) => void,
    lane?: OperationLane,
  ) {
    this.lane = lane ?? new OperationLane();
    this.cycleQueue = new CycleQueue({
      getNames: () => this.names,
      getActive: () => this.activeName,
      run: (name) => this.load(name),
      isBusy: () => this.loading,
    });
  }

  get isLoading(): boolean {
    return this.loading;
  }

  get activeName(): string {
    return this.getState().workspaces?.active ?? "";
  }

  get names(): string[] {
    return Object.keys(this.getState().workspaces?.items ?? {});
  }

  get recentNames(): string[] {
    const ws = this.getState().workspaces;
    if (!ws) return [];
    const names = Object.keys(ws.items);
    const stored = Array.isArray(ws.recent) ? ws.recent : [];
    const out: string[] = [];
    for (const name of stored) {
      if (hasOwn(ws.items, name) && !out.includes(name)) out.push(name);
    }
    for (const name of names) if (!out.includes(name)) out.push(name);
    return out;
  }

  private touchRecent(name: string): void {
    const ws = this.getState().workspaces;
    if (!ws || !hasOwn(ws.items, name)) return;
    ws.recent = [name, ...this.recentNames.filter((item) => item !== name)];
  }

  getTabs(name: string): WorkspaceTab[] {
    const item = this.getState().workspaces?.items?.[name];
    return item ? collectWorkspaceTabs(mainOf(item).root) : [];
  }

  getTabEntries(name: string): WorkspaceTabEntry[] {
    const item = this.getState().workspaces?.items?.[name];
    return item ? collectWorkspaceTabEntries(mainOf(item).root) : [];
  }

  private captureActiveWorkspace(): { item: WorkspaceItem; bindings: WorkspaceBindings } {
    const result = this.host.captureWorkspace(this.bindings);
    this.bindings = result.bindings;
    return result;
  }

  private shouldCloseEmptyWorkspaces(): boolean {
    return this.getState().settings?.closeEmptyWorkspaces !== false;
  }

  private activeBecameEmpty(previous: WorkspaceItem | undefined, current: WorkspaceItem): boolean {
    return !!previous &&
      collectWorkspaceTabs(mainOf(previous).root).length > 0 &&
      collectWorkspaceTabs(mainOf(current).root).length === 0;
  }

  private async closeActiveIfEmptied(): Promise<boolean> {
    if (!this.shouldCloseEmptyWorkspaces()) return false;
    const ws = this.getState().workspaces;
    const active = ws?.active;
    if (!ws || !active || !hasOwn(ws.items, active)) return false;
    const previous = ws.items[active];
    if (!previous) return false;
    const captured = this.captureActiveWorkspace();
    if (!this.activeBecameEmpty(previous, captured.item)) return false;
    ws.items[active] = captured.item;
    return this.deleteUnlocked(active);
  }

  private async writeNativeCopy(): Promise<void> {
    const ws = this.getState().workspaces;
    if (!ws) return;
    try {
      await this.host.writeNativeWorkspaceCopy(ws.active, ws.items);
    } catch (err) {
      reportError("Could not write Obsidian workspaces file.", "workspace", "native mirror failed", { error: String(err) });
    }
  }

  private async persistAndMirror(): Promise<void> {
    await this.persist();
    await this.writeNativeCopy();
  }

  private makeItemFromRaw(rawMain: unknown, activeLeafId?: string): WorkspaceItem {
    const item = canonicalizeWorkspaceItem({ main: rawMain, activeLeafId });
    const main = mainOf(item);
    main.activeLeafId = resolveActiveLeafId(main.root, main.activeLeafId);
    return item;
  }

  async initialize(options: { deferCommit?: boolean; fresh?: boolean } = {}): Promise<void> {
    const state = this.getState();
    debugLog("workspace", "initialize", () => ({ active: state.workspaces?.active ?? "" }));
    if (options.fresh) {
      this.paneCache.clear();
      this.bindings = new Map();
    }
    if (!state.workspaces || Object.keys(state.workspaces.items).length === 0) {
      const native = options.fresh ? null : await this.host.readNativeWorkspaces();
      if (native?.status === "corrupt") {
        reportError("Could not read Obsidian workspaces; using the current layout.", "workspace", "native workspaces corrupt");
      }
      const items: Record<string, WorkspaceItem> = {};
      if (native?.status === "ok" && native.data.workspaces) {
        for (const [name, raw] of Object.entries(native.data.workspaces)) {
          if (!name || !raw || typeof raw !== "object") continue;
          const full = raw as Record<string, unknown>;
          if (!full.main) continue;
          items[name] = this.makeItemFromRaw(full.main, typeof full.active === "string" ? full.active : undefined);
        }
      }
      if (Object.keys(items).length === 0) {
        const live = this.host.captureWorkspace(new Map());
        items.default = live.item;
        this.bindings = live.bindings;
      }
      const names = Object.keys(items);
      const active = native?.status === "ok" && typeof native.data.active === "string" && hasOwn(items, native.data.active)
        ? native.data.active
        : names[0] ?? "default";
      state.workspaces = { active, items };
      state.workspaces.recent = this.recentNames;
    }
    const ws = state.workspaces;
    if (!ws) return;
    ws.recent = this.recentNames;
    const active = ws.items[ws.active];
    if (active) {
      this.loading = true;
      try {
        const result = await this.host.applyWorkspace(active, this.bindings);
        this.bindings = result.bindings;
        const captured = this.captureActiveWorkspace();
        ws.items[ws.active] = captured.item;
        this.host.requestSaveLayout();
      } catch (err) {
        reportError("Failed to restore the active workspace.", "workspace", "initialize apply failed", { error: String(err) });
      } finally {
        this.loading = false;
      }
    }
    if (options.deferCommit) return;
    await this.commitInitialize();
  }

  async commitInitialize(): Promise<void> {
    await this.persist();
    await this.writeNativeCopy();
    this.onChange();
  }

  onLayoutChange(): void {
    if (this.loading) {
      this.layoutDirty = true;
      return;
    }
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.lane.run(() => this.saveCurrentWorkspace()).catch((err) => {
        reportError("Failed to autosave workspace.", "workspace", "autosave failed", { error: String(err) });
      });
    }, 300);
  }

  /** Queues one final snapshot save on the shared document lane; unload cannot await it. */
  onUnload(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    void this.lane.run(() => this.saveCurrentWorkspace()).catch((err) => {
      reportError("Failed to save workspace on unload.", "workspace", "unload save failed", { error: String(err) });
    });
  }

  private async saveCurrentWorkspace(): Promise<void> {
    if (this.loading) return;
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || !ws.active || !hasOwn(ws.items, ws.active)) return;
    const active = ws.active;
    const previous = ws.items[active];
    const revision = ++this.stateRevision;
    const captured = this.captureActiveWorkspace();
    if (this.shouldCloseEmptyWorkspaces() && this.activeBecameEmpty(previous, captured.item)) {
      await this.deleteUnlocked(active);
      return;
    }
    ws.items[active] = captured.item;
    try {
      await this.persist();
    } catch (err) {
      if (previous) ws.items[active] = previous;
      reportError("Failed to save workspace.", "workspace", "autosave persist failed", { error: String(err) });
      return;
    }
    if (this.loading || revision !== this.stateRevision) return;
    await this.writeNativeCopy();
  }

  private endOperation(): void {
    this.loading = false;
    if (this.layoutDirty) {
      this.layoutDirty = false;
      this.onLayoutChange();
    }
    this.onChange();
  }

  /** Public switch command; runs after any in-flight document operation. */
  async load(name: string): Promise<boolean> {
    return this.lane.run(() => this.loadUnlocked(name));
  }

  private async loadUnlocked(name: string): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || this.loading || !hasOwn(ws.items, name)) return false;
    const previousActive = ws.active;
    if (name === previousActive) {
      this.host.requestSaveLayout();
      return true;
    }
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (await this.closeActiveIfEmptied()) {
      if (this.getState().workspaces?.active === name) {
        this.host.requestSaveLayout();
        return true;
      }
      return this.loadUnlocked(name);
    }
    const currentWs = this.getState().workspaces;
    if (!currentWs || this.loading || !hasOwn(currentWs.items, name)) return false;
    const from = currentWs.active;
    if (name === from) return true;
    const target = currentWs.items[name];
    if (!target) return false;
    const previousRecent = currentWs.recent ? [...currentWs.recent] : undefined;
    const previousFromItem = from && hasOwn(currentWs.items, from) ? currentWs.items[from] : undefined;
    const previousTargetItem = currentWs.items[name];
    const previousBindings = new Map(this.bindings);
    const previousCache = new Map(this.paneCache);
    let previousLive: WorkspaceItem | undefined;
    this.stateRevision += 1;
    if (from && hasOwn(currentWs.items, from)) {
      const captured = this.captureActiveWorkspace();
      currentWs.items[from] = captured.item;
      previousLive = captured.item;
      this.paneCache.set(from, this.host.captureWorkspacePaneStates(captured.bindings));
    }
    const restoreStates = this.paneCache.get(name);
    this.onActivePlanned?.(name);
    this.loading = true;
    try {
      await runDocumentTransition({
        snapshot: () => ({
          previousActive,
          from,
          previousFromItem,
          previousTargetItem,
          previousRecent,
          previousBindings,
          previousCache,
          previousLive,
        }),
        apply: async () => {
          const result = await this.host.applyWorkspace(target, this.bindings, restoreStates);
          this.bindings = result.bindings;
          this.paneCache.delete(name);
          const captured = this.captureActiveWorkspace();
          currentWs.items[name] = captured.item;
          currentWs.active = name;
          this.touchRecent(name);
          this.host.requestSaveLayout();
        },
        verify: () => {
          const latest = this.getState().workspaces;
          if (!latest || latest.active !== name || !hasOwn(latest.items, name)) {
            throw new Error("omux: workspace load did not commit the target");
          }
        },
        commit: () => this.persistAndMirror(),
        restore: async (saved) => {
          const latest = this.getState().workspaces;
          if (latest) {
            latest.active = saved.previousActive;
            if (saved.from) {
              if (saved.previousFromItem) latest.items[saved.from] = saved.previousFromItem;
              else delete latest.items[saved.from];
            }
            if (saved.previousTargetItem) latest.items[name] = saved.previousTargetItem;
            else delete latest.items[name];
            if (saved.previousRecent) latest.recent = saved.previousRecent;
            else delete latest.recent;
          }
          this.paneCache = saved.previousCache;
          if (saved.from && saved.previousLive) {
            try {
              const restored = await this.host.applyWorkspace(
                saved.previousLive,
                saved.previousBindings,
                this.paneCache.get(saved.from),
              );
              this.bindings = restored.bindings;
              const current = this.getState().workspaces;
              if (current && hasOwn(current.items, saved.from)) {
                current.items[saved.from] = this.captureActiveWorkspace().item;
              }
            } catch (recoveryErr) {
              logError("workspace", "restore live workspace failed", () => ({ error: String(recoveryErr) }));
            }
          } else {
            this.bindings = saved.previousBindings;
          }
        },
      });
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      reportError(`Failed to load workspace "${name}".`, "workspace", "load failed", { name, error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  async loadMostRecent(): Promise<void> {
    const ws = this.getState().workspaces;
    if (!ws || this.loading) return;
    const target = this.recentNames.find((name) => name !== ws.active && hasOwn(ws.items, name));
    if (target) await this.load(target);
  }

  async openTab(workspaceName: string, tabIndex: number, tabId?: string): Promise<void> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || this.loading || !hasOwn(ws.items, workspaceName)) return;
    if (workspaceName !== ws.active) await this.load(workspaceName);
    if (this.activeName !== workspaceName) return;
    const item = this.getState().workspaces?.items[workspaceName];
    if (!item) return;
    const entries = collectWorkspaceTabEntries(mainOf(item).root);
    const entry = tabId ? entries.find((candidate) => candidate.id === tabId) : entries[tabIndex];
    let leaf = entry?.id ? this.bindings.get(entry.id) : undefined;
    if (!leaf && !tabId) leaf = this.host.getOpenMainLeaves()[tabIndex];
    if (!leaf) return;
    await this.host.revealAndActivateLeaf(leaf);
  }

  async create(rawName: string): Promise<boolean> {
    return this.lane.run(() => this.createUnlocked(rawName));
  }

  /** Creates and activates a snapshot of the current main workspace; rollback restores live/state/cache. */
  private async createUnlocked(rawName: string): Promise<boolean> {
    const name = rawName.trim();
    let state = this.getState();
    let ws = state.workspaces;
    if (!ws || !name || isUnsafeRecordKey(name) || this.loading) return false;
    if (hasOwn(ws.items, name)) {
      new Notice(`Workspace "${name}" already exists.`);
      return false;
    }
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.closeActiveIfEmptied();
    state = this.getState();
    ws = state.workspaces;
    if (!ws || this.loading || hasOwn(ws.items, name)) return false;
    const snapshot = deepClone(ws);
    const previousBindings = new Map(this.bindings);
    const previousCache = new Map(this.paneCache);
    const previous = ws.active;
    let previousLive: WorkspaceItem | undefined;
    if (previous && hasOwn(ws.items, previous)) {
      const captured = this.captureActiveWorkspace();
      ws.items[previous] = captured.item;
      previousLive = captured.item;
      this.paneCache.set(previous, this.host.captureWorkspacePaneStates(captured.bindings));
    }
    const item = emptyWorkspaceItem();
    this.onActivePlanned?.(name);
    this.loading = true;
    try {
      const result = await this.host.applyWorkspace(item, this.bindings);
      this.bindings = result.bindings;
      const captured = this.captureActiveWorkspace();
      ws.items[name] = captured.item;
      ws.active = name;
      this.touchRecent(name);
      this.host.requestSaveLayout();
      await this.persistAndMirror();
      new Notice(`Created workspace "${name}"`);
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      const latest = this.getState().workspaces;
      if (latest) {
        latest.active = snapshot.active;
        latest.items = snapshot.items;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      this.paneCache = previousCache;
      if (previous && previousLive) {
        try {
          const restored = await this.host.applyWorkspace(previousLive, previousBindings, this.paneCache.get(previous));
          this.bindings = restored.bindings;
          const latest = this.getState().workspaces;
          if (latest && hasOwn(latest.items, previous)) latest.items[previous] = this.captureActiveWorkspace().item;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after create failed", () => ({ error: String(recoveryErr) }));
        }
      } else {
        this.bindings = previousBindings;
      }
      reportError(`Failed to create workspace "${name}".`, "workspace", "create failed", { name, error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  async rename(rawName: string, oldName?: string): Promise<boolean> {
    return this.lane.run(() => this.renameUnlocked(rawName, oldName));
  }

  /** Renames one stored workspace; commit persists data + native mirror, failure restores the snapshot. */
  private async renameUnlocked(rawName: string, oldName?: string): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    const name = rawName.trim();
    const current = oldName ?? ws?.active;
    if (!ws || !name || isUnsafeRecordKey(name) || this.loading || !current || !hasOwn(ws.items, current)) return false;
    if (name === current) return true;
    if (hasOwn(ws.items, name)) {
      new Notice(`Workspace "${name}" already exists.`);
      return false;
    }
    const previous = deepClone(ws);
    const activeChanged = ws.active === current;
    const oldKeys = Object.keys(ws.items);
    const items: Record<string, WorkspaceItem> = {};
    for (const key of oldKeys) {
      const value = ws.items[key];
      if (value) items[key === current ? name : key] = value;
    }
    ws.items = items;
    if (ws.active === current) ws.active = name;
    ws.recent = this.recentNames.map((item) => (item === current ? name : item));
    const cached = this.paneCache.get(current);
    if (cached) {
      this.paneCache.delete(current);
      this.paneCache.set(name, cached);
    }
    if (activeChanged) this.onActivePlanned?.(name);
    try {
      await this.persistAndMirror();
    } catch (err) {
      if (activeChanged) this.onActivePlanned?.(null);
      const latest = this.getState().workspaces;
      if (latest) {
        latest.items = previous.items;
        latest.active = previous.active;
        if (previous.recent) latest.recent = previous.recent;
        else delete latest.recent;
      }
      if (cached) {
        this.paneCache.delete(name);
        this.paneCache.set(current, cached);
      }
      reportError(`Failed to rename workspace "${name}".`, "workspace", "rename failed", { name, error: String(err) });
      return false;
    }
    this.onChange();
    new Notice(`Renamed workspace to "${name}"`);
    return true;
  }

  async swapActive(direction: SwapDirection, onPlanned?: () => void): Promise<boolean> {
    return this.lane.run(async () => {
      const name = this.activeName;
      const neighbor = swapNeighbor(this.names, name, direction);
      if (!neighbor || neighbor === name) return false;
      return this.reorderUnlocked(name, neighbor, onPlanned);
    });
  }

  async reorder(name: string, neighborName: string): Promise<boolean> {
    return this.lane.run(() => this.reorderUnlocked(name, neighborName));
  }

  private async reorderUnlocked(name: string, neighborName: string, onPlanned?: () => void): Promise<boolean> {
    const ws = this.getState().workspaces;
    if (!ws || name === neighborName || !hasOwn(ws.items, name) || !hasOwn(ws.items, neighborName)) return false;
    const previousItems = ws.items;
    const previousRecent = ws.recent;
    const recent = this.recentNames;
    const first = recent.indexOf(name);
    const second = recent.indexOf(neighborName);
    if (first >= 0 && second >= 0) {
      [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
      ws.recent = recent;
    }
    ws.items = swapRecordKeys(ws.items, name, neighborName);
    onPlanned?.();
    try {
      await this.persistAndMirror();
    } catch (err) {
      ws.items = previousItems;
      if (previousRecent) ws.recent = previousRecent;
      else delete ws.recent;
      reportError("Failed to reorder workspaces.", "workspace", "reorder failed", { error: String(err) });
      return false;
    }
    this.onChange();
    return true;
  }

  async delete(name: string): Promise<boolean> {
    return this.lane.run(() => this.deleteUnlocked(name));
  }

  /** Closes a workspace, applying/verifying the next live workspace before the persist/mirror commit. */
  private async deleteUnlocked(name: string): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || !hasOwn(ws.items, name) || this.loading) return false;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const snapshot = deepClone(ws);
    const previousBindings = new Map(this.bindings);
    const previousCache = new Map(this.paneCache);
    const active = ws.active;
    if (name !== active) {
      const remaining = { ...ws.items };
      delete remaining[name];
      ws.items = remaining;
      ws.recent = this.recentNames.filter((item) => item !== name);
      this.paneCache.delete(name);
      try {
        await this.persistAndMirror();
      } catch (err) {
        const latest = this.getState().workspaces;
        if (latest) {
          latest.items = snapshot.items;
          if (snapshot.recent) latest.recent = snapshot.recent;
          else delete latest.recent;
        }
        this.paneCache = previousCache;
        reportError(`Failed to close workspace "${name}".`, "workspace", "delete failed", { name, error: String(err) });
        return false;
      }
      this.onChange();
      return true;
    }
    const captured = this.captureActiveWorkspace();
    ws.items[name] = captured.item;
    const rollbackItem = captured.item;
    const rollbackBindings = captured.bindings;
    this.paneCache.set(name, this.host.captureWorkspacePaneStates(rollbackBindings));
    const names = Object.keys(ws.items);
    const index = names.indexOf(name);
    const remainingNames = names.filter((item) => item !== name);
    let plannedActive = false;
    this.loading = true;
    try {
      if (remainingNames.length === 0) {
        const fresh = "default";
        const item = emptyWorkspaceItem();
        this.onActivePlanned?.(fresh);
        plannedActive = true;
        const result = await this.host.applyWorkspace(item, this.bindings);
        this.bindings = result.bindings;
        const capturedFresh = this.captureActiveWorkspace();
        ws.items = { [fresh]: capturedFresh.item };
        ws.active = fresh;
        ws.recent = [fresh];
        this.paneCache.delete(name);
        this.paneCache.delete(fresh);
        this.host.requestSaveLayout();
        await this.persistAndMirror();
        new Notice(`Closed workspace "${name}" (started "${fresh}")`);
        return true;
      }
      let next = names[(index + 1) % names.length];
      if (!next || next === name || !hasOwn(ws.items, next)) next = remainingNames[0];
      if (!next) return false;
      const nextItem = ws.items[next];
      if (!nextItem) return false;
      this.onActivePlanned?.(next);
      plannedActive = true;
      const result = await this.host.applyWorkspace(nextItem, this.bindings, this.paneCache.get(next));
      this.bindings = result.bindings;
      this.paneCache.delete(next);
      const remaining = { ...ws.items };
      delete remaining[name];
      ws.items = remaining;
      const capturedNext = this.captureActiveWorkspace();
      ws.items[next] = capturedNext.item;
      ws.active = next;
      ws.recent = this.recentNames.filter((item) => item !== name);
      this.touchRecent(next);
      this.paneCache.delete(name);
      this.host.requestSaveLayout();
      await this.persistAndMirror();
      new Notice(`Closed workspace "${name}"`);
      return true;
    } catch (err) {
      if (plannedActive) this.onActivePlanned?.(null);
      const latest = this.getState().workspaces;
      if (latest) {
        latest.items = snapshot.items;
        latest.active = snapshot.active;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      this.paneCache = previousCache;
      try {
        const restored = await this.host.applyWorkspace(rollbackItem, rollbackBindings, this.paneCache.get(name));
        this.bindings = restored.bindings;
        const latest = this.getState().workspaces;
        if (latest && hasOwn(latest.items, name)) latest.items[name] = this.captureActiveWorkspace().item;
      } catch (recoveryErr) {
        logError("workspace", "restore live workspace after delete failed", () => ({ error: String(recoveryErr) }));
      }
      reportError(`Failed to close workspace "${name}".`, "workspace", "delete failed", { name, error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  async closeTab(workspaceName: string, tabId: string): Promise<boolean> {
    return this.lane.run(() => this.closeTabUnlocked(workspaceName, tabId));
  }

  /** Removes one tab, closing an emptied workspace when enabled; failure restores workspace and live state. */
  private async closeTabUnlocked(workspaceName: string, tabId: string): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || this.loading || !hasOwn(ws.items, workspaceName) || !tabId) return false;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const snapshot = deepClone(ws);
    const previousBindings = new Map(this.bindings);
    const active = ws.active;
    if (active === workspaceName) {
      const captured = this.captureActiveWorkspace();
      ws.items[workspaceName] = captured.item;
    }
    const item = ws.items[workspaceName];
    if (!item) return false;
    const result = removeTabFromTree(mainOf(item).root, tabId);
    if (!result.removed) return false;
    if (collectWorkspaceTabs(result.tree).length === 0 && this.shouldCloseEmptyWorkspaces()) {
      return this.deleteUnlocked(workspaceName);
    }
    const previousItem = deepClone(item);
    mainOf(item).root = result.tree;
    mainOf(item).activeLeafId = resolveActiveLeafId(result.tree, mainOf(item).activeLeafId);
    this.loading = true;
    try {
      if (active === workspaceName) {
        const activeItem = ws.items[workspaceName];
        if (!activeItem) return false;
        const applied = await this.host.applyWorkspace(activeItem, this.bindings);
        this.bindings = applied.bindings;
        ws.items[workspaceName] = this.captureActiveWorkspace().item;
      }
      this.host.requestSaveLayout();
      await this.persistAndMirror();
      return true;
    } catch (err) {
      const latest = this.getState().workspaces;
      if (latest) {
        latest.items = snapshot.items;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      if (active === workspaceName) {
        try {
          const restored = await this.host.applyWorkspace(previousItem, previousBindings);
          this.bindings = restored.bindings;
          const latest = this.getState().workspaces;
          if (latest && hasOwn(latest.items, workspaceName)) latest.items[workspaceName] = this.captureActiveWorkspace().item;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after close tab failed", () => ({ error: String(recoveryErr) }));
        }
      }
      reportError("Failed to close tab.", "workspace", "close tab failed", { error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  /**
   * Moves one tab between workspaces, carrying session pane state and applying close-on-empty.
   * Commit point: active workspace apply (if live), persist, and native mirror. Rollback restores
   * the pre-move layout, cache, bindings, and live workspace on failure.
   */
  async moveTabAcrossWorkspaces(
    sourceName: string,
    tabId: string,
    targetName: string,
    targetTabId: string | null,
    position: "before" | "after",
  ): Promise<boolean> {
    return this.lane.run(() => this.moveTabAcrossWorkspacesUnlocked(sourceName, tabId, targetName, targetTabId, position));
  }

  private async moveTabAcrossWorkspacesUnlocked(
    sourceName: string,
    tabId: string,
    targetName: string,
    targetTabId: string | null,
    position: "before" | "after",
  ): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || this.loading || !tabId || !hasOwn(ws.items, sourceName) || !hasOwn(ws.items, targetName)) return false;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    // 1. Snapshot state, bindings, and cache before mutating the source/target trees.
    const snapshot = deepClone(ws);
    const previousBindings = new Map(this.bindings);
    const previousCache = new Map<string, Map<string, CapturedPaneState>>();
    for (const [key, entries] of this.paneCache) previousCache.set(key, new Map(entries));
    const active = ws.active;
    const activeWasAffected = active === sourceName || active === targetName;
    if (activeWasAffected) {
      const captured = this.captureActiveWorkspace();
      ws.items[active] = captured.item;
    }
    const sourceItem = ws.items[sourceName];
    const targetItem = ws.items[targetName];
    if (!sourceItem || !targetItem) return false;
    let movedState = this.paneCache.get(sourceName)?.get(tabId);
    if (!movedState) {
      const bound = this.bindings.get(tabId);
      if (bound) movedState = this.host.captureWorkspacePaneStates(new Map([[tabId, bound]])).get(tabId);
    }
    const removed = removeTabFromTree(mainOf(sourceItem).root, tabId);
    if (!removed.removed) return false;
    const movedLeafId = removed.removed.id;
    let shouldApply = false;
    let activeAfter = active;
    this.loading = true;
    try {
      // 2. Move the tree node and transfer its session state/close-empty policy.
      if (sourceName === targetName) {
        const next = insertTabInTree(removed.tree, removed.removed, targetTabId, position);
        mainOf(sourceItem).root = next;
        mainOf(sourceItem).activeLeafId = resolveActiveLeafId(next, mainOf(sourceItem).activeLeafId);
        activeAfter = active;
        shouldApply = active === sourceName;
      } else {
        mainOf(sourceItem).root = removed.tree;
        mainOf(sourceItem).activeLeafId = resolveActiveLeafId(removed.tree, mainOf(sourceItem).activeLeafId);
        const nextTarget = insertTabInTree(mainOf(targetItem).root, removed.removed, targetTabId, position);
        mainOf(targetItem).root = nextTarget;
        mainOf(targetItem).activeLeafId = resolveActiveLeafId(nextTarget, mainOf(targetItem).activeLeafId);
        const sourceEmpty = collectWorkspaceTabs(removed.tree).length === 0;
        const closeSource = sourceEmpty && this.shouldCloseEmptyWorkspaces();
        if (movedState) {
          const targetCache = new Map(this.paneCache.get(targetName) ?? []);
          targetCache.set(movedLeafId, movedState);
          this.paneCache.set(targetName, targetCache);
          const sourceCache = this.paneCache.get(sourceName);
          if (sourceCache) sourceCache.delete(tabId);
        }
        if (closeSource) {
          delete ws.items[sourceName];
          ws.recent = (ws.recent ?? []).filter((name) => name !== sourceName);
          this.paneCache.delete(sourceName);
          if (active === sourceName) ws.active = targetName;
        }
        activeAfter = ws.active;
        shouldApply = activeAfter === sourceName || activeAfter === targetName;
      }
      // 3. Apply the live active workspace only when its tree changed.
      if (shouldApply) {
        const activeItem = activeAfter ? ws.items[activeAfter] : undefined;
        if (!activeItem) throw new Error("omux: active workspace disappeared during tab move");
        const restoreStates = activeAfter === targetName ? this.paneCache.get(targetName) : this.paneCache.get(activeAfter);
        const applied = await this.host.applyWorkspace(activeItem, this.bindings, restoreStates);
        this.bindings = applied.bindings;
        ws.items[activeAfter] = this.captureActiveWorkspace().item;
        if (activeAfter === targetName && sourceName !== targetName) this.paneCache.delete(targetName);
        this.host.requestSaveLayout();
      }
      await this.persistAndMirror();
      return true;
    } catch (err) {
      // 4. Roll back memory/cache and reapply the previous active workspace snapshot.
      const latest = this.getState().workspaces;
      if (latest) {
        latest.items = snapshot.items;
        latest.active = snapshot.active;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      this.paneCache = previousCache;
      this.bindings = previousBindings;
      if (shouldApply) {
        const activeItem = snapshot.items[snapshot.active];
        if (activeItem) {
          try {
            const restored = await this.host.applyWorkspace(
              activeItem,
              previousBindings,
              previousCache.get(snapshot.active),
            );
            this.bindings = restored.bindings;
            const latestNow = this.getState().workspaces;
            if (latestNow && hasOwn(latestNow.items, snapshot.active)) {
              latestNow.items[snapshot.active] = this.captureActiveWorkspace().item;
            }
          } catch (recoveryErr) {
            logError("workspace", "restore live workspace after tab move failed", () => ({ error: String(recoveryErr) }));
          }
        }
      }
      reportError("Failed to move tab.", "workspace", "move tab failed", { error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  async closeCurrent(): Promise<void> {
    if (this.activeName) await this.delete(this.activeName);
  }

  async moveCurrentTab(targetName: string): Promise<boolean> {
    return this.lane.run(() => this.moveCurrentTabUnlocked(targetName));
  }

  /** Moves the active main tab, restoring the full state/cache/bindings snapshot on any failure. */
  private async moveCurrentTabUnlocked(targetName: string): Promise<boolean> {
    const state = this.getState();
    const ws = state.workspaces;
    if (!ws || this.loading) return false;
    const active = ws.active;
    if (!active || targetName === active || !hasOwn(ws.items, targetName)) return false;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const leaf = this.host.getMostRecentMainLeaf();
    if (!leaf) {
      new Notice("No main tab to move.");
      return false;
    }
    const snapshot = deepClone(ws);
    const previousBindings = new Map(this.bindings);
    const previousCache = new Map<string, Map<string, CapturedPaneState>>();
    for (const [key, entries] of this.paneCache) previousCache.set(key, new Map(entries));
    const capturedSource = this.captureActiveWorkspace();
    ws.items[active] = capturedSource.item;
    const sourceItem = ws.items[active];
    const targetItem = ws.items[targetName];
    if (!sourceItem || !targetItem) return false;
    let sourceLeafId = "";
    for (const [id, bound] of this.bindings) {
      if (bound === leaf) {
        sourceLeafId = id;
        break;
      }
    }
    if (!sourceLeafId) return false;
    const movedState = this.host.captureWorkspacePaneStates(new Map([[sourceLeafId, leaf]])).get(sourceLeafId);
    const moved = moveLeafBetweenTrees(mainOf(sourceItem).root, mainOf(targetItem).root, sourceLeafId);
    if (!moved) {
      new Notice("Failed to move current tab.");
      return false;
    }
    const sourceEmpty = collectWorkspaceTabs(moved.source).length === 0;
    mainOf(sourceItem).root = moved.source;
    mainOf(sourceItem).activeLeafId = resolveActiveLeafId(
      moved.source,
      mainOf(sourceItem).activeLeafId === sourceLeafId ? undefined : mainOf(sourceItem).activeLeafId,
    );
    mainOf(targetItem).root = moved.target;
    mainOf(targetItem).activeLeafId = moved.movedLeafId;
    if (movedState) {
      const targetStates = this.paneCache.get(targetName) ?? new Map<string, CapturedPaneState>();
      targetStates.set(moved.movedLeafId, movedState);
      this.paneCache.set(targetName, targetStates);
    }
    if (sourceEmpty) {
      if (this.shouldCloseEmptyWorkspaces()) {
        const remaining = { ...ws.items };
        delete remaining[active];
        ws.items = remaining;
      }
      ws.active = targetName;
      this.touchRecent(targetName);
      this.onActivePlanned?.(targetName);
    }
    this.loading = true;
    try {
      const appliedItem = sourceEmpty ? ws.items[targetName] : ws.items[active];
      if (!appliedItem) return false;
      const restoreStates = sourceEmpty ? this.paneCache.get(targetName) : undefined;
      const result = await this.host.applyWorkspace(appliedItem, this.bindings, restoreStates);
      this.bindings = result.bindings;
      if (sourceEmpty) this.paneCache.delete(targetName);
      ws.items[ws.active] = this.captureActiveWorkspace().item;
      this.host.requestSaveLayout();
      await this.persistAndMirror();
      new Notice(`Moved tab to workspace "${targetName}"`);
      return true;
    } catch (err) {
      if (sourceEmpty) this.onActivePlanned?.(null);
      const latest = this.getState().workspaces;
      if (latest) {
        latest.items = snapshot.items;
        latest.active = snapshot.active;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      this.paneCache = previousCache;
      const previousSource = snapshot.items[active];
      if (previousSource) {
        try {
          const restored = await this.host.applyWorkspace(previousSource, previousBindings);
          this.bindings = restored.bindings;
          const latest = this.getState().workspaces;
          if (latest && hasOwn(latest.items, active)) latest.items[active] = this.captureActiveWorkspace().item;
        } catch (recoveryErr) {
          logError("workspace", "restore live workspace after current tab move failed", () => ({ error: String(recoveryErr) }));
        }
      }
      reportError("Failed to move current tab.", "workspace", "move current tab failed", { error: String(err) });
      return false;
    } finally {
      this.endOperation();
    }
  }

  suggestName(): string {
    return nextWorkspaceName(this.names);
  }
}
