import { Notice } from "obsidian";
import type {
  OmuxData,
  OwnedWorkspace,
  SerializedLayout,
  WorkspaceTab,
} from "../types";
import { deepClone, hasOwn, swapRecordKeys } from "../utils";
import {
  collectWorkspaceTabEntries,
  collectWorkspaceTabs,
  emptyOwnedWorkspace,
  insertTabInTree,
  moveLeafBetweenTrees,
  migrateWorkspaceTree,
  removeTabFromTree,
  resolveActiveLeafId,
  type WorkspaceTabEntry,
} from "../core/workspaces";
import type { ObsidianHost, WorkspaceBindings } from "../host/obsidian-host";
import type { CapturedPaneState } from "../host/pane-state";
import { CycleQueue } from "../core/cycle-queue";
import { debugLog } from "../debug";

export class WorkspaceManager {
  private loadingWorkspace = false;
  private layoutDirty = false;
  private workspaceSaveTimer: number | null = null;
  private stateRevision = 0;
  private workspacePaneCache = new Map<string, Map<string, CapturedPaneState>>();
  private bindings: WorkspaceBindings = new Map();
  private cycleQueue: CycleQueue;

  constructor(
    private host: ObsidianHost,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
    private onChange: () => void,
  ) {
    this.cycleQueue = new CycleQueue({
      getNames: () => this.names,
      getActive: () => this.activeName,
      run: (name) => this.load(name),
      isBusy: () => this.loadingWorkspace,
    });
  }

  get isLoading(): boolean {
    return this.loadingWorkspace;
  }

  get activeName(): string {
    return this.getState().workspaces?.active ?? "";
  }

  get names(): string[] {
    return Object.keys(this.getState().workspaces?.items ?? {});
  }

  get recentNames(): string[] {
    const wsState = this.getState().workspaces;
    if (!wsState) return [];
    const names = Object.keys(wsState.items);
    const stored = Array.isArray(wsState.recent) ? wsState.recent : [];
    const recent: string[] = [];
    for (const name of stored) {
      if (hasOwn(wsState.items, name) && !recent.includes(name)) recent.push(name);
    }
    for (const name of names) {
      if (!recent.includes(name)) recent.push(name);
    }
    return recent;
  }

  private touchRecent(name: string): void {
    const wsState = this.getState().workspaces;
    if (!wsState || !hasOwn(wsState.items, name)) return;
    wsState.recent = [name, ...this.recentNames.filter((item) => item !== name)];
  }

  getTabs(name: string): WorkspaceTab[] {
    const owned = this.getState().workspaces?.items?.[name];
    return owned ? collectWorkspaceTabs(owned.main) : [];
  }

  getTabEntries(name: string): WorkspaceTabEntry[] {
    const owned = this.getState().workspaces?.items?.[name];
    return owned ? collectWorkspaceTabEntries(owned.main) : [];
  }

  private captureActiveWorkspace(): { owned: OwnedWorkspace; bindings: WorkspaceBindings } {
    const result = this.host.captureWorkspace(this.bindings);
    this.bindings = result.bindings;
    return result;
  }

  private activeBecameEmpty(previous: OwnedWorkspace | undefined, current: OwnedWorkspace): boolean {
    return !!previous &&
      collectWorkspaceTabs(previous.main).length > 0 &&
      collectWorkspaceTabs(current.main).length === 0;
  }

  private async closeActiveIfEmptied(): Promise<boolean> {
    const wsState = this.getState().workspaces;
    const active = wsState?.active;
    if (!wsState || !active || !hasOwn(wsState.items, active)) return false;
    const previous = wsState.items[active];
    if (!previous) return false;
    const captured = this.captureActiveWorkspace();
    if (!this.activeBecameEmpty(previous, captured.owned)) return false;
    wsState.items[active] = captured.owned;
    return this.delete(active);
  }

  private async writeNativeCopy(): Promise<void> {
    const wsState = this.getState().workspaces;
    if (!wsState) return;
    await this.host.writeNativeWorkspaceCopy(wsState.active, wsState.items);
  }

  private makeOwnedFromRawMain(rawMain: unknown, preferredActive?: string): OwnedWorkspace {
    const tree = migrateWorkspaceTree(rawMain);
    const activeLeafId = resolveActiveLeafId(tree, preferredActive);
    return { main: tree, ...(activeLeafId ? { activeLeafId } : {}) };
  }

  async initialize(): Promise<void> {
    const state = this.getState();
    debugLog("workspace", "initialize start", () => ({
      active: state.workspaces?.active ?? "",
      workspaces: state.workspaces ? Object.keys(state.workspaces.items).length : 0,
    }));
    if (!state.workspaces || Object.keys(state.workspaces.items).length === 0) {
      const native = await this.host.readNativeWorkspaceConfig();
      const items: Record<string, OwnedWorkspace> = {};
      const nativeItems = native?.workspaces && typeof native.workspaces === "object"
        ? native.workspaces
        : {};
      for (const [name, layout] of Object.entries(nativeItems)) {
        if (!layout || typeof layout !== "object") continue;
        const full = layout as SerializedLayout;
        if (!full.main) continue;
        items[name] = this.makeOwnedFromRawMain(
          full.main,
          typeof full.active === "string" ? full.active : undefined,
        );
      }
      if (Object.keys(items).length === 0) {
        const live = this.host.getLiveLayout();
        items.default = this.makeOwnedFromRawMain(
          live.main,
          typeof live.active === "string" ? live.active : undefined,
        );
      }
      const names = Object.keys(items);
      const active =
        typeof native?.active === "string" && hasOwn(items, native.active)
          ? native.active
          : names[0] ?? "default";
      state.workspaces = { active, items };
      await this.persist();
      debugLog("workspace", "initialized from native/live", () => ({ active, workspaces: Object.keys(items).length }));
    }

    const wsState = state.workspaces;
    if (!wsState) return;
    wsState.recent = this.recentNames;
    debugLog("workspace", "initialize applying active", () => ({ active: wsState.active }));

    const owned = wsState.items[wsState.active];
    if (owned) {
      this.loadingWorkspace = true;
      try {
        const result = await this.host.applyWorkspace(owned, this.bindings);
        this.bindings = result.bindings;
        const captured = this.captureActiveWorkspace();
        wsState.items[wsState.active] = captured.owned;
        this.host.requestSaveLayout();
      } finally {
        this.loadingWorkspace = false;
        this.onChange();
      }
    }
    await this.persist();
    await this.writeNativeCopy();
  }

  private endWorkspaceOperation(): void {
    debugLog("workspace", "operation end", () => ({ layoutDirty: this.layoutDirty, active: this.activeName }));
    this.loadingWorkspace = false;
    if (this.layoutDirty) {
      this.layoutDirty = false;
      this.scheduleWorkspaceSave();
    }
    this.onChange();
  }

  onLayoutChange(): void {
    debugLog("workspace", "layout change", () => ({ loading: this.loadingWorkspace, active: this.activeName }));
    if (this.loadingWorkspace) {
      this.layoutDirty = true;
      return;
    }
    this.scheduleWorkspaceSave();
  }

  onUnload(): void {
    debugLog("workspace", "onUnload", () => ({ loading: this.loadingWorkspace, active: this.activeName }));
    if (this.workspaceSaveTimer !== null) {
      window.clearTimeout(this.workspaceSaveTimer);
      this.workspaceSaveTimer = null;
    }
    if (this.loadingWorkspace) {
      void this.persist().catch((err) => console.error("omux: failed to save workspaces on unload", err));
      return;
    }
    void this.saveCurrentWorkspace().catch((err) =>
      console.error("omux: failed to save active workspace on unload", err),
    );
  }

  private scheduleWorkspaceSave(): void {
    if (this.workspaceSaveTimer !== null) window.clearTimeout(this.workspaceSaveTimer);
    this.workspaceSaveTimer = window.setTimeout(() => {
      this.workspaceSaveTimer = null;
      void this.saveCurrentWorkspace().catch((err) =>
        console.error("omux: failed to autosave workspace", err),
      );
    }, 300);
  }

  private cancelWorkspaceSave(): void {
    if (this.workspaceSaveTimer !== null) {
      window.clearTimeout(this.workspaceSaveTimer);
      this.workspaceSaveTimer = null;
    }
  }

  private async saveCurrentWorkspace(): Promise<void> {
    if (this.loadingWorkspace) return;
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || !wsState.active || !hasOwn(wsState.items, wsState.active)) return;
    const active = wsState.active;
    debugLog("workspace", "autosave start", () => ({ active, revision: this.stateRevision }));
    const previous = wsState.items[active];
    const revision = ++this.stateRevision;
    const captured = this.captureActiveWorkspace();
    if (this.activeBecameEmpty(previous, captured.owned)) {
      await this.delete(active);
      return;
    }
    wsState.items[active] = captured.owned;
    await this.persist();
    if (this.loadingWorkspace || revision !== this.stateRevision) return;
    await this.writeNativeCopy();
    debugLog("workspace", "autosave complete", () => ({ active }));
  }

  async load(name: string): Promise<boolean> {
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || this.loadingWorkspace || !hasOwn(wsState.items, name)) {
      debugLog("workspace", "load ignored", () => ({ name, loading: this.loadingWorkspace, active: wsState?.active ?? "" }));
      return false;
    }
    const previous = wsState.active;
    debugLog("workspace", "load requested", () => ({ name, previous }));
    if (name === previous) {
      this.host.requestSaveLayout();
      return true;
    }
    this.cancelWorkspaceSave();
    if (await this.closeActiveIfEmptied()) {
      if (this.getState().workspaces?.active === name) {
        this.host.requestSaveLayout();
        return true;
      }
      return this.load(name);
    }
    const currentWs = this.getState().workspaces;
    if (!currentWs || this.loadingWorkspace || !hasOwn(currentWs.items, name)) return false;
    const from = currentWs.active;
    if (name === from) {
      this.host.requestSaveLayout();
      return true;
    }
    const owned = currentWs.items[name];
    if (!owned) return false;
    this.stateRevision += 1;
    debugLog("workspace", "load switch", () => ({ from, to: name, revision: this.stateRevision }));

    const previousRecent = Array.isArray(currentWs.recent) ? [...currentWs.recent] : undefined;
    let previousLive: OwnedWorkspace | undefined;
    let previousBindings: WorkspaceBindings = new Map(this.bindings);
    if (from && hasOwn(currentWs.items, from)) {
      const captured = this.captureActiveWorkspace();
      currentWs.items[from] = captured.owned;
      previousLive = captured.owned;
      previousBindings = captured.bindings;
      this.workspacePaneCache.set(from, this.host.captureWorkspacePaneStates(captured.bindings));
    }
    const restoreStates = this.workspacePaneCache.get(name);
    this.loadingWorkspace = true;
    try {
      const result = await this.host.applyWorkspace(owned, this.bindings, restoreStates);
      this.bindings = result.bindings;
      this.workspacePaneCache.delete(name);
      const captured = this.captureActiveWorkspace();
      currentWs.items[name] = captured.owned;
      currentWs.active = name;
      this.touchRecent(name);
      this.host.requestSaveLayout();
      await this.persist();
      await this.writeNativeCopy();
      debugLog("workspace", "load complete", () => ({ from, to: name }));
      return true;
    } catch (err) {
      console.error("omux: failed to load workspace", err);
      debugLog("workspace", "load failed", () => ({ from, to: name, error: String(err) }));
      currentWs.active = from ?? "";
      if (previousRecent) currentWs.recent = previousRecent;
      if (from && previousLive) {
        currentWs.items[from] = previousLive;
        try {
          const restored = await this.host.applyWorkspace(
            previousLive,
            previousBindings,
            this.workspacePaneCache.get(from),
          );
          this.bindings = restored.bindings;
          currentWs.items[from] = this.captureActiveWorkspace().owned;
        } catch (recoveryErr) {
          console.error("omux: failed to restore workspaces after load error", recoveryErr);
        }
      }
      new Notice(`Failed to load workspace "${name}"`);
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
  }

  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    debugLog("workspace", "cycle requested", () => ({ delta, active: this.activeName }));
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  async loadMostRecent(): Promise<void> {
    const wsState = this.getState().workspaces;
    if (!wsState || this.loadingWorkspace) return;
    const target = this.recentNames.find((name) => name !== wsState.active && hasOwn(wsState.items, name));
    if (target) await this.load(target);
  }

  async openTab(workspaceName: string, tabIndex: number, tabId?: string): Promise<void> {
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || this.loadingWorkspace || !hasOwn(wsState.items, workspaceName)) return;
    if (workspaceName !== wsState.active) await this.load(workspaceName);
    if (this.activeName !== workspaceName) return;
    const owned = this.getState().workspaces?.items[workspaceName];
    if (!owned) return;
    const entries = collectWorkspaceTabEntries(owned.main);
    const entry = tabId ? entries.find((candidate) => candidate.id === tabId) : entries[tabIndex];
    let leaf = entry?.id ? this.bindings.get(entry.id) : undefined;
    if (!leaf && !tabId) leaf = this.host.getOpenMainLeaves()[tabIndex];
    if (!leaf) return;
    await this.host.revealAndActivateLeaf(leaf);
  }

  async create(rawName: string): Promise<boolean> {
    const name = rawName.trim();
    debugLog("workspace", "create requested", () => ({ rawName, name }));
    let state = this.getState();
    let wsState = state.workspaces;
    if (!wsState || !name || this.loadingWorkspace) return false;
    if (hasOwn(wsState.items, name)) {
      new Notice(`Workspace "${name}" already exists.`);
      return false;
    }
    this.cancelWorkspaceSave();
    await this.closeActiveIfEmptied();
    state = this.getState();
    wsState = state.workspaces;
    if (!wsState || this.loadingWorkspace) return false;
    if (hasOwn(wsState.items, name)) {
      new Notice(`Workspace "${name}" already exists.`);
      return false;
    }
    this.stateRevision += 1;
    const previous = wsState.active;
    const previousRecent = Array.isArray(wsState.recent) ? [...wsState.recent] : undefined;
    let previousLive: OwnedWorkspace | undefined;
    let previousBindings: WorkspaceBindings = new Map(this.bindings);
    if (previous && hasOwn(wsState.items, previous)) {
      const captured = this.captureActiveWorkspace();
      wsState.items[previous] = captured.owned;
      previousLive = captured.owned;
      previousBindings = captured.bindings;
      this.workspacePaneCache.set(previous, this.host.captureWorkspacePaneStates(captured.bindings));
    }
    this.workspacePaneCache.delete(name);
    const owned = emptyOwnedWorkspace();
    this.loadingWorkspace = true;
    try {
      const result = await this.host.applyWorkspace(owned, this.bindings);
      this.bindings = result.bindings;
      const captured = this.captureActiveWorkspace();
      wsState.items[name] = captured.owned;
      wsState.active = name;
      this.touchRecent(name);
      this.host.requestSaveLayout();
      await this.persist();
      await this.writeNativeCopy();
    } catch (err) {
      console.error("omux: failed to create workspace", err);
      delete wsState.items[name];
      wsState.active = previous ?? "";
      if (previousRecent) wsState.recent = previousRecent;
      if (previous && previousLive) {
        try {
          const restored = await this.host.applyWorkspace(
            previousLive,
            previousBindings,
            this.workspacePaneCache.get(previous),
          );
          this.bindings = restored.bindings;
          wsState.items[previous] = this.captureActiveWorkspace().owned;
        } catch (recoveryErr) {
          console.error("omux: failed to restore workspaces after create error", recoveryErr);
        }
      }
      new Notice(`Failed to create workspace "${name}"`);
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
    new Notice(`Created workspace "${name}"`);
    return true;
  }

  async rename(rawName: string, oldName?: string): Promise<boolean> {
    debugLog("workspace", "rename requested", () => ({ rawName, oldName: oldName ?? null }));
    const state = this.getState();
    const wsState = state.workspaces;
    const name = rawName.trim();
    const current = oldName ?? wsState?.active;
    if (!wsState || !name || !current || !hasOwn(wsState.items, current)) return false;
    if (name === current) return true;
    if (hasOwn(wsState.items, name)) {
      new Notice(`Workspace "${name}" already exists.`);
      return false;
    }
    this.stateRevision += 1;
    const previousItems = wsState.items;
    const previousActive = wsState.active;
    const previousRecent = wsState.recent;
    const oldKeys = Object.keys(wsState.items);
    const items: Record<string, OwnedWorkspace> = {};
    for (const key of oldKeys) {
      const value = wsState.items[key];
      if (!value) continue;
      items[key === current ? name : key] = value;
    }
    wsState.items = items;
    if (wsState.active === current) wsState.active = name;
    wsState.recent = this.recentNames.map((item) => (item === current ? name : item));
    const cachedPaneStates = this.workspacePaneCache.get(current);
    if (cachedPaneStates) {
      this.workspacePaneCache.delete(current);
      this.workspacePaneCache.set(name, cachedPaneStates);
    }
    try {
      await this.persist();
      await this.writeNativeCopy();
    } catch (err) {
      console.error("omux: failed to rename workspace", err);
      wsState.items = previousItems;
      wsState.active = previousActive;
      wsState.recent = previousRecent;
      if (cachedPaneStates) {
        this.workspacePaneCache.delete(name);
        this.workspacePaneCache.set(current, cachedPaneStates);
      }
      new Notice(`Failed to rename workspace "${name}"`);
      return false;
    }
    this.onChange();
    new Notice(`Renamed workspace to "${name}"`);
    return true;
  }

  async reorder(name: string, neighborName: string): Promise<void> {
    debugLog("workspace", "reorder requested", () => ({ name, neighborName }));
    const wsState = this.getState().workspaces;
    if (!wsState || name === neighborName || !hasOwn(wsState.items, name) || !hasOwn(wsState.items, neighborName)) return;
    this.stateRevision += 1;
    const previousItems = wsState.items;
    const previousRecent = wsState.recent;
    const recent = this.recentNames;
    const first = recent.indexOf(name);
    const second = recent.indexOf(neighborName);
    if (first >= 0 && second >= 0) {
      [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
      wsState.recent = recent;
    }
    wsState.items = swapRecordKeys(wsState.items, name, neighborName);
    try {
      await this.persist();
      await this.writeNativeCopy();
    } catch (err) {
      console.error("omux: failed to reorder workspaces", err);
      wsState.items = previousItems;
      wsState.recent = previousRecent;
      return;
    }
    this.onChange();
  }

  async delete(name: string): Promise<boolean> {
    debugLog("workspace", "delete requested", () => ({ name }));
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || !hasOwn(wsState.items, name) || this.loadingWorkspace) return false;
    this.cancelWorkspaceSave();
    this.stateRevision += 1;
    const names = Object.keys(wsState.items);
    const active = wsState.active;
    if (name !== active) {
      const previousItems = wsState.items;
      const previousRecent = wsState.recent;
      const remaining = { ...wsState.items };
      delete remaining[name];
      wsState.items = remaining;
      const cachedPaneStates = this.workspacePaneCache.get(name);
      this.workspacePaneCache.delete(name);
      wsState.recent = this.recentNames.filter((item) => item !== name);
      try {
        await this.persist();
        await this.writeNativeCopy();
      } catch (err) {
        console.error("omux: failed to delete workspace", err);
        wsState.items = previousItems;
        wsState.recent = previousRecent;
        if (cachedPaneStates) this.workspacePaneCache.set(name, cachedPaneStates);
        new Notice(`Failed to close workspace "${name}"`);
        return false;
      }
      this.onChange();
      return true;
    }

    const previousItemsSnapshot = { ...wsState.items };
    const previousRecent = Array.isArray(wsState.recent) ? [...wsState.recent] : undefined;
    const currentCapture = this.captureActiveWorkspace();
    const rollbackOwned = currentCapture.owned;
    const rollbackBindings = currentCapture.bindings;
    wsState.items[name] = rollbackOwned;
    this.workspacePaneCache.set(name, this.host.captureWorkspacePaneStates(rollbackBindings));
    const index = names.indexOf(name);
    const remainingNames = names.filter((item) => item !== name);

    this.loadingWorkspace = true;
    try {
      if (remainingNames.length === 0) {
        const fresh = "default";
        this.workspacePaneCache.delete(fresh);
        const owned = emptyOwnedWorkspace();
        const result = await this.host.applyWorkspace(owned, this.bindings);
        this.bindings = result.bindings;
        const captured = this.captureActiveWorkspace();
        wsState.items = { [fresh]: captured.owned };
        wsState.active = fresh;
        wsState.recent = [fresh];
        this.workspacePaneCache.delete(name);
        this.host.requestSaveLayout();
        await this.persist();
        await this.writeNativeCopy();
        new Notice(`Closed workspace "${name}" (started "${fresh}")`);
        return true;
      } else {
        let next = names[(index + 1) % names.length];
        if (!next || next === name || !hasOwn(wsState.items, next)) next = remainingNames[0];
        if (!next) return false;
        const nextOwned = wsState.items[next];
        if (!nextOwned) return false;
        const restoreStates = this.workspacePaneCache.get(next);
        const result = await this.host.applyWorkspace(nextOwned, this.bindings, restoreStates);
        this.bindings = result.bindings;
        this.workspacePaneCache.delete(next);
        const remainingItems = { ...wsState.items };
        delete remainingItems[name];
        wsState.items = remainingItems;
        const captured = this.captureActiveWorkspace();
        wsState.items[next] = captured.owned;
        wsState.active = next;
        wsState.recent = this.recentNames.filter((item) => item !== name);
        this.touchRecent(next);
        this.workspacePaneCache.delete(name);
        this.host.requestSaveLayout();
        await this.persist();
        await this.writeNativeCopy();
        new Notice(`Closed workspace "${name}"`);
        return true;
      }
    } catch (err) {
      console.error("omux: failed to delete workspace", err);
      wsState.items = previousItemsSnapshot;
      wsState.active = name;
      if (previousRecent) wsState.recent = previousRecent;
      try {
        const restored = await this.host.applyWorkspace(
          rollbackOwned,
          rollbackBindings,
          this.workspacePaneCache.get(name),
        );
        this.bindings = restored.bindings;
        wsState.items[name] = this.captureActiveWorkspace().owned;
      } catch (recoveryErr) {
        console.error("omux: failed to restore workspace after delete error", recoveryErr);
      }
      new Notice(`Failed to close workspace "${name}"`);
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
  }

  async closeTab(workspaceName: string, tabId: string): Promise<boolean> {
    debugLog("workspace", "closeTab requested", () => ({ workspaceName, tabId }));
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || this.loadingWorkspace || !hasOwn(wsState.items, workspaceName) || !tabId) return false;
    this.cancelWorkspaceSave();
    this.stateRevision += 1;
    const active = wsState.active;
    if (active === workspaceName) {
      const captured = this.captureActiveWorkspace();
      wsState.items[workspaceName] = captured.owned;
    }
    const owned = wsState.items[workspaceName];
    if (!owned) return false;
    const result = removeTabFromTree(owned.main, tabId);
    if (!result.removed) return false;
    if (collectWorkspaceTabs(result.tree).length === 0) {
      await this.delete(workspaceName);
      return true;
    }
    const previousOwned = deepClone(owned);
    const previousBindings = new Map(this.bindings);
    owned.main = result.tree;
    owned.activeLeafId = resolveActiveLeafId(result.tree, owned.activeLeafId);
    this.loadingWorkspace = true;
    try {
      if (active === workspaceName) {
        const activeOwned = wsState.items[workspaceName];
        if (!activeOwned) return false;
        const applied = await this.host.applyWorkspace(activeOwned, this.bindings);
        this.bindings = applied.bindings;
        wsState.items[workspaceName] = this.captureActiveWorkspace().owned;
      }
      this.host.requestSaveLayout();
      await this.persist();
      await this.writeNativeCopy();
      return true;
    } catch (err) {
      console.error("omux: failed to close tab from picker", err);
      wsState.items[workspaceName] = previousOwned;
      if (active === workspaceName) {
        try {
          const restored = await this.host.applyWorkspace(previousOwned, previousBindings);
          this.bindings = restored.bindings;
          wsState.items[workspaceName] = this.captureActiveWorkspace().owned;
        } catch (recoveryErr) {
          console.error("omux: failed to restore workspace after tab close error", recoveryErr);
        }
      }
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
  }

  async moveTabAcrossWorkspaces(
    sourceName: string,
    tabId: string,
    targetName: string,
    targetTabId: string | null,
    position: "before" | "after",
  ): Promise<boolean> {
    debugLog("workspace", "moveTabAcrossWorkspaces requested", () => ({ sourceName, tabId, targetName, targetTabId, position }));
    const state = this.getState();
    const wsState = state.workspaces;
    if (
      !wsState ||
      this.loadingWorkspace ||
      !tabId ||
      !hasOwn(wsState.items, sourceName) ||
      !hasOwn(wsState.items, targetName)
    ) {
      return false;
    }
    this.cancelWorkspaceSave();
    this.stateRevision += 1;
    const active = wsState.active;
    const affectedActive = active === sourceName || active === targetName;
    if (affectedActive) {
      const captured = this.captureActiveWorkspace();
      wsState.items[active] = captured.owned;
    }
    const sourceOwned = wsState.items[sourceName];
    const targetOwned = wsState.items[targetName];
    if (!sourceOwned || !targetOwned) return false;
    const previousSource = deepClone(sourceOwned);
    const previousTarget = sourceName === targetName ? null : deepClone(targetOwned);
    const previousActiveOwned = affectedActive ? deepClone(wsState.items[active] as OwnedWorkspace) : null;
    const previousBindings = new Map(this.bindings);
    const removed = removeTabFromTree(sourceOwned.main, tabId);
    if (!removed.removed) return false;
    const movedLeaf = removed.removed;
    if (sourceName === targetName) {
      const nextTree = insertTabInTree(removed.tree, movedLeaf, targetTabId, position);
      sourceOwned.main = nextTree;
      sourceOwned.activeLeafId = resolveActiveLeafId(nextTree, sourceOwned.activeLeafId);
    } else {
      sourceOwned.main = removed.tree;
      sourceOwned.activeLeafId = resolveActiveLeafId(removed.tree, sourceOwned.activeLeafId);
      const nextTarget = insertTabInTree(targetOwned.main, movedLeaf, targetTabId, position);
      targetOwned.main = nextTarget;
      targetOwned.activeLeafId = resolveActiveLeafId(nextTarget, targetOwned.activeLeafId);
    }
    this.loadingWorkspace = true;
    try {
      if (affectedActive) {
        const activeOwned = wsState.items[active];
        if (!activeOwned) return false;
        const applied = await this.host.applyWorkspace(activeOwned, this.bindings);
        this.bindings = applied.bindings;
        wsState.items[active] = this.captureActiveWorkspace().owned;
        this.host.requestSaveLayout();
      }
      await this.persist();
      await this.writeNativeCopy();
      return true;
    } catch (err) {
      console.error("omux: failed to move tab across workspaces", err);
      wsState.items[sourceName] = previousSource;
      if (sourceName !== targetName) wsState.items[targetName] = previousTarget as OwnedWorkspace;
      if (affectedActive && previousActiveOwned) {
        wsState.items[active] = previousActiveOwned;
        try {
          const restored = await this.host.applyWorkspace(previousActiveOwned, previousBindings);
          this.bindings = restored.bindings;
          wsState.items[active] = this.captureActiveWorkspace().owned;
        } catch (recoveryErr) {
          console.error("omux: failed to restore workspace after tab move error", recoveryErr);
        }
      }
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
  }

  async closeCurrent(): Promise<void> {
    const active = this.activeName;
    if (!active) return;
    await this.delete(active);
  }

  async moveCurrentTab(targetName: string): Promise<boolean> {
    debugLog("workspace", "moveCurrentTab requested", () => ({ targetName, active: this.activeName }));
    const state = this.getState();
    const wsState = state.workspaces;
    if (!wsState || this.loadingWorkspace) return false;
    const active = wsState.active;
    if (!active || targetName === active || !hasOwn(wsState.items, targetName)) return false;
    this.cancelWorkspaceSave();
    const leaf = this.host.getMostRecentMainLeaf();
    if (!leaf) {
      new Notice("No main tab to move.");
      return false;
    }
    this.stateRevision += 1;
    const previousKeys = Object.keys(wsState.items);
    const capturedSource = this.captureActiveWorkspace();
    wsState.items[active] = capturedSource.owned;
    const sourceOwned = wsState.items[active];
    const targetOwned = wsState.items[targetName];
    if (!sourceOwned || !targetOwned) return false;
    let sourceLeafId = "";
    for (const [stableId, bound] of this.bindings) {
      if (bound === leaf) {
        sourceLeafId = stableId;
        break;
      }
    }
    if (!sourceLeafId) return false;
    const previousSource = deepClone(sourceOwned);
    const previousTarget = deepClone(targetOwned);
    const previousActive = active;
    const previousRecent = Array.isArray(wsState.recent) ? [...wsState.recent] : undefined;
    const previousBindings = new Map(this.bindings);
    const movedLeafState = this.host.captureLeafPaneState(leaf);
    const moved = moveLeafBetweenTrees(sourceOwned.main, targetOwned.main, sourceLeafId);
    if (!moved) {
      new Notice("Failed to move current tab.");
      return false;
    }
    const sourceEmpty = collectWorkspaceTabs(moved.source).length === 0;
    sourceOwned.main = moved.source;
    sourceOwned.activeLeafId = resolveActiveLeafId(
      moved.source,
      sourceOwned.activeLeafId === sourceLeafId ? undefined : sourceOwned.activeLeafId,
    );
    targetOwned.main = moved.target;
    targetOwned.activeLeafId = moved.movedLeafId;
    if (movedLeafState) {
      const targetStates = this.workspacePaneCache.get(targetName) ?? new Map<string, CapturedPaneState>();
      targetStates.set(moved.movedLeafId, movedLeafState);
      this.workspacePaneCache.set(targetName, targetStates);
    }
    if (sourceEmpty) {
      const remaining = { ...wsState.items };
      delete remaining[active];
      wsState.items = remaining;
      wsState.active = targetName;
      this.touchRecent(targetName);
    }
    this.loadingWorkspace = true;
    try {
      const appliedOwned = sourceEmpty ? wsState.items[targetName] : wsState.items[active];
      if (!appliedOwned) return false;
      const restoreStates = sourceEmpty ? this.workspacePaneCache.get(targetName) : undefined;
      const result = await this.host.applyWorkspace(appliedOwned, this.bindings, restoreStates);
      this.bindings = result.bindings;
      if (sourceEmpty) this.workspacePaneCache.delete(targetName);
      wsState.items[wsState.active] = this.captureActiveWorkspace().owned;
      this.host.requestSaveLayout();
      await this.persist();
      await this.writeNativeCopy();
      new Notice(`Moved tab to workspace "${targetName}"`);
      return true;
    } catch (err) {
      console.error("omux: failed to move tab to workspace", err);
      const restoredItems: Record<string, OwnedWorkspace> = {};
      for (const key of previousKeys) {
        if (key === active) restoredItems[key] = previousSource;
        else if (key === targetName) restoredItems[key] = previousTarget;
        else if (hasOwn(wsState.items, key)) restoredItems[key] = wsState.items[key] as OwnedWorkspace;
      }
      if (!hasOwn(restoredItems, active)) restoredItems[active] = previousSource;
      wsState.items = restoredItems;
      wsState.active = previousActive;
      if (previousRecent) wsState.recent = previousRecent;
      else delete wsState.recent;
      if (movedLeafState) {
        const targetStates = this.workspacePaneCache.get(targetName);
        targetStates?.delete(moved.movedLeafId);
      }
      try {
        const restored = await this.host.applyWorkspace(previousSource, previousBindings);
        this.bindings = restored.bindings;
        wsState.items[active] = this.captureActiveWorkspace().owned;
      } catch (recoveryErr) {
        console.error("omux: failed to restore workspace after tab move error", recoveryErr);
      }
      new Notice("Failed to move current tab.");
      return false;
    } finally {
      this.endWorkspaceOperation();
    }
  }
}
