import { App, Workspace, WorkspaceLeaf, ViewState } from "obsidian";
import type {
  OwnedWorkspace,
  PaneOption,
  SerializedLayout,
  TreeLeafNode,
  ViewRegistryLike,
} from "../types";
import type { SidebarApplyOptions, SidebarPreset } from "../core/sidebars";
import { deepClone } from "../utils";
import {
  collectLeaves,
  firstLeafId,
  walkLeaves,
} from "../core/tree";
import {
  migrateWorkspaceTree,
  serializeWorkspaceTree,
} from "../core/workspaces";
import { getAvailablePanes } from "../core/sidebars";
import { capturePaneState, restorePaneState, type CapturedPaneState } from "./pane-state";
import {
  activateLeaf,
  collectLiveLeaves,
  createLeafInTabs,
  findDesiredLeaf,
  findDesiredLeafById,
  reconcileTree,
} from "./reconcile";
import { SidebarApplier } from "./sidebar/applier";
import { probeSidebarCapabilities, type SidebarCapability } from "./sidebar/capabilities";
import { debugLog } from "../debug";

export type WorkspaceBindings = Map<string, WorkspaceLeaf>;

function viewStateSignature(viewState: Record<string, unknown> | undefined): string {
  const type = typeof viewState?.type === "string" ? viewState.type : "";
  const state = viewState?.state as Record<string, unknown> | undefined;
  const file = typeof state?.file === "string" ? state.file : "";
  return `${type}|${file}`;
}

interface NativeWorkspaceFile {
  workspaces?: Record<string, unknown>;
  active?: string;
}

interface VaultConfigIO {
  readConfigJson?(id: string): Promise<unknown>;
  writeConfigJson?(id: string, data: unknown, options?: unknown): Promise<void>;
}

export class ObsidianHost {
  private nativeWriteChain: Promise<void> = Promise.resolve();
  private sidebar: SidebarApplier;

  constructor(private app: App) {
    this.sidebar = new SidebarApplier(app);
  }

  private get ws(): Workspace {
    return this.app.workspace;
  }

  cancelFocusGuard(): void {
    this.sidebar.interop.cancelFocusGuard();
  }

  hookSidebarToggle(onToggle: () => void): () => void {
    return this.sidebar.interop.hookSidebarToggle(onToggle);
  }

  hookGlobalSearch(
    interceptor: (proceed: () => unknown) => unknown,
  ): () => void {
    return this.sidebar.interop.hookGlobalSearch(interceptor);
  }

  getLiveLayout(): SerializedLayout {
    return this.ws.getLayout() as SerializedLayout;
  }

  requestSaveLayout(): void {
    this.ws.requestSaveLayout();
  }

  private requestResize(): void {
    this.sidebar.interop.requestResize();
  }

  getMostRecentMainLeaf(): WorkspaceLeaf | null {
    return this.ws.getMostRecentLeaf(this.ws.rootSplit);
  }

  getOpenMainLeaves(): WorkspaceLeaf[] {
    return collectLiveLeaves(this.ws.rootSplit).filter(
      (leaf) => (leaf.view?.getViewType?.() ?? "") !== "empty",
    );
  }

  getAvailablePanes(): PaneOption[] {
    const registry = (this.app as unknown as { viewRegistry?: ViewRegistryLike }).viewRegistry;
    return getAvailablePanes(registry);
  }

  captureLeafPaneState(leaf: WorkspaceLeaf): CapturedPaneState | null {
    return capturePaneState(leaf);
  }

  async revealAndActivateLeaf(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await this.ws.revealLeaf(leaf);
    } catch (err) {
      console.error("omux: failed to reveal tab", err);
    }
    await this.loadDeferredLeaf(leaf);
    activateLeaf(this.ws, leaf, true);
  }

  async readNativeWorkspaceConfig(): Promise<NativeWorkspaceFile | null> {
    const vault = this.app.vault as unknown as VaultConfigIO;
    if (typeof vault.readConfigJson !== "function") return null;
    try {
      return (await vault.readConfigJson("workspaces")) as NativeWorkspaceFile | null;
    } catch (err) {
      console.error("omux: failed to read native workspace copy", err);
      return null;
    }
  }

  async writeNativeWorkspaceCopy(
    activeName: string,
    items: Record<string, OwnedWorkspace>,
  ): Promise<void> {
    debugLog("workspace-host", "write native copy", () => ({ activeName, workspaces: Object.keys(items).length }));
    const vault = this.app.vault as unknown as VaultConfigIO;
    if (typeof vault.writeConfigJson !== "function") return;
    const live = deepClone(this.getLiveLayout());
    const workspaces: Record<string, SerializedLayout> = {};
    for (const [name, owned] of Object.entries(items)) {
      const copy = deepClone(live);
      copy.main = serializeWorkspaceTree(owned.main);
      if (owned.activeLeafId) copy.active = owned.activeLeafId;
      else delete copy.active;
      workspaces[name] = copy;
    }
    const payload = { workspaces, active: activeName };
    this.nativeWriteChain = this.nativeWriteChain
      .then(() => vault.writeConfigJson?.("workspaces", payload))
      .then(() => undefined)
      .catch((err) => {
        console.error("omux: failed to write native workspace copy", err);
      });
    await this.nativeWriteChain;
  }

  captureWorkspace(currentBindings: WorkspaceBindings): {
    owned: OwnedWorkspace;
    bindings: WorkspaceBindings;
  } {
    const ws = this.ws;
    const live = ws.getLayout() as SerializedLayout;
    const tree = migrateWorkspaceTree(live.main);
    const reverse = new Map<WorkspaceLeaf, string>();
    for (const [stableId, leaf] of currentBindings) reverse.set(leaf, stableId);
    const nextBindings: WorkspaceBindings = new Map();
    const rawToStable = new Map<string, string>();
    walkLeaves(tree, (leaf) => {
      const rawId = leaf.id;
      const liveLeaf = rawId ? ws.getLeafById(rawId) : null;
      const stableId = (liveLeaf ? reverse.get(liveLeaf) : undefined) ?? rawId ?? "";
      const id = stableId || rawId || (leaf.id as string);
      leaf.id = id;
      if (rawId) rawToStable.set(rawId, id);
      if (liveLeaf) {
        nextBindings.set(id, liveLeaf);
        if (!reverse.has(liveLeaf)) reverse.set(liveLeaf, id);
      }
    });
    let activeLeafId = "";
    const active = ws.activeLeaf;
    if (active && active.getRoot() === ws.rootSplit) {
      const activeId = (active as unknown as { id?: string }).id;
      if (typeof activeId === "string") activeLeafId = rawToStable.get(activeId) ?? reverse.get(active) ?? "";
    }
    if (!activeLeafId) {
      const recent = ws.getMostRecentLeaf(ws.rootSplit);
      const recentId = recent ? (recent as unknown as { id?: string }).id : undefined;
      if (recent && typeof recentId === "string") activeLeafId = rawToStable.get(recentId) ?? reverse.get(recent) ?? "";
    }
    if (!activeLeafId) activeLeafId = firstLeafId(tree) ?? "";
    debugLog("workspace-host", "capture workspace", () => ({
      leaves: nextBindings.size,
      activeLeafId: activeLeafId || null,
    }));
    return {
      owned: { main: tree, ...(activeLeafId ? { activeLeafId } : {}) },
      bindings: nextBindings,
    };
  }

  captureWorkspacePaneStates(bindings: WorkspaceBindings): Map<string, CapturedPaneState> {
    const ws = this.ws;
    const states = new Map<string, CapturedPaneState>();
    for (const [stableId, leaf] of bindings) {
      if (leaf.getRoot() !== ws.rootSplit) continue;
      const state = capturePaneState(leaf);
      if (state) states.set(stableId, state);
    }
    return states;
  }

  private async waitForWorkingLeaf(leaf: WorkspaceLeaf): Promise<void> {
    const deadline = Date.now() + 5000;
    let working = "working" in leaf && leaf.working === true;
    while (working && Date.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<void>();
      window.setTimeout(resolve, 10);
      await promise;
      working = "working" in leaf && leaf.working === true;
    }
  }

  private async loadDeferredLeaf(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await leaf.loadIfDeferred?.();
    } catch (err) {
      console.error("omux: failed to load deferred leaf", err);
    }
    await this.waitForWorkingLeaf(leaf);
  }

  private async createWorkspaceLeaf(
    tabs: unknown,
    index: number,
    desired: TreeLeafNode,
  ): Promise<WorkspaceLeaf> {
    const ws = this.ws;
    const leaf = createLeafInTabs(ws, tabs, index);
    try {
      const viewState = {
        ...deepClone(desired.viewState ?? { type: desired.viewType || "empty", state: {} }),
        active: false,
      };
      await leaf.setViewState(viewState as unknown as ViewState);
    } catch (err) {
      console.error("omux: failed to open workspace leaf", err);
      try {
        await leaf.setViewState({ type: "empty", state: {}, active: false });
      } catch {
        // The empty view is a best-effort fallback.
      }
    }
    if (desired.pinned) {
      try {
        leaf.setPinned?.(true);
      } catch (err) {
        console.error("omux: failed to restore pinned leaf", err);
      }
    }
    return leaf;
  }

  async applyWorkspace(
    owned: OwnedWorkspace,
    currentBindings: WorkspaceBindings,
    restoreStates?: Map<string, CapturedPaneState>,
  ): Promise<{ bindings: WorkspaceBindings; activeLeaf: WorkspaceLeaf | null }> {
    const ws = this.ws;
    debugLog("workspace-host", "apply workspace start", () => ({
      activeLeafId: owned.activeLeafId ?? null,
      currentBindings: currentBindings.size,
      restoreStates: restoreStates?.size ?? 0,
    }));
    const desiredRoot = migrateWorkspaceTree(owned.main);
    const liveLeaves = collectLiveLeaves(ws.rootSplit);
    const liveSet = new Set(liveLeaves);
    const desiredLeaves = collectLeaves(desiredRoot);
    const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
    const remainingLive = new Set<WorkspaceLeaf>(liveLeaves);
    for (const desired of desiredLeaves) {
      if (!desired.id) continue;
      const bound = currentBindings.get(desired.id);
      if (bound && liveSet.has(bound)) {
        matched.set(desired, bound);
        remainingLive.delete(bound);
      }
    }
    // Reuse still-live views from the previous workspace when they open the
    // same view type and file, avoiding teardown/remount on workspace switches.
    if (remainingLive.size > 0 && matched.size < desiredLeaves.length) {
      const liveBySignature = new Map<string, WorkspaceLeaf[]>();
      for (const leaf of remainingLive) {
        let signature = "";
        try {
          signature = viewStateSignature(leaf.getViewState() as unknown as Record<string, unknown>);
        } catch {
          continue;
        }
        const queue = liveBySignature.get(signature) ?? [];
        queue.push(leaf);
        liveBySignature.set(signature, queue);
      }
      for (const desired of desiredLeaves) {
        if (matched.has(desired)) continue;
        const signature = viewStateSignature(desired.viewState ?? { type: desired.viewType, state: {} });
        const queue = liveBySignature.get(signature);
        if (!queue || queue.length === 0) continue;
        const leaf = queue.shift();
        if (leaf) matched.set(desired, leaf);
      }
    }
    const localStates = new Map<string, CapturedPaneState>();
    for (const [stableId, leaf] of currentBindings) {
      if (!liveSet.has(leaf)) continue;
      const state = capturePaneState(leaf);
      if (state) localStates.set(stableId, state);
    }
    await reconcileTree({
      workspace: ws,
      root: ws.rootSplit,
      desiredRoot,
      matchedLeaves: matched,
      createLeaf: (tabs, index, desired) => this.createWorkspaceLeaf(tabs, index, desired),
    });
    this.requestResize();
    const bindings: WorkspaceBindings = new Map();
    for (const desired of desiredLeaves) {
      if (!desired.id) continue;
      const actual = matched.get(desired);
      if (actual) bindings.set(desired.id, actual);
    }
    const activeDesired =
      (owned.activeLeafId ? findDesiredLeafById(desiredRoot, owned.activeLeafId) : null) ??
      findDesiredLeaf(desiredRoot, (leaf) => leaf.viewType !== "empty") ??
      findDesiredLeaf(desiredRoot, () => true);
    let activeLeaf = activeDesired ? matched.get(activeDesired) : undefined;
    if (!activeLeaf) activeLeaf = ws.getMostRecentLeaf(ws.rootSplit) ?? undefined;
    if (activeLeaf) {
      await this.loadDeferredLeaf(activeLeaf);
      activateLeaf(ws, activeLeaf, true);
    }
    const restoreByLeaf = new Map<WorkspaceLeaf, CapturedPaneState>();
    for (const desired of desiredLeaves) {
      const actual = matched.get(desired);
      if (!actual) continue;
      const cached = desired.id ? restoreStates?.get(desired.id) ?? localStates.get(desired.id) : undefined;
      if (cached) restoreByLeaf.set(actual, cached);
    }
    await Promise.all(
      [...restoreByLeaf.keys()]
        .filter((leaf) => leaf !== activeLeaf)
        .map((leaf) => this.waitForWorkingLeaf(leaf)),
    );
    for (const [leaf, state] of restoreByLeaf) {
      restorePaneState(leaf, state, leaf === activeLeaf);
    }
    debugLog("workspace-host", "apply workspace complete", () => ({
      bindings: bindings.size,
      activeLeaf: activeLeaf ? "set" : null,
      restoredPaneStates: restoreByLeaf.size,
    }));
    return { bindings, activeLeaf: activeLeaf ?? null };
  }

  getSidebarCapabilities(): SidebarCapability[] {
    return probeSidebarCapabilities(this.app);
  }

  captureSidebarPreset(): SidebarPreset {
    return this.sidebar.capture();
  }

  applySidebarPreset(
    preset: SidebarPreset,
    options: SidebarApplyOptions = {},
  ): Promise<boolean> {
    return this.sidebar.apply(preset, options);
  }

  revealSidebarPane(
    type: string,
    orderedSides: Array<"left" | "right">,
  ): Promise<boolean> {
    return this.sidebar.revealPane(type, orderedSides);
  }
}
