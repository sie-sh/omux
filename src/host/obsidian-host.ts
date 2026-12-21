import { App, Workspace, WorkspaceLeaf, ViewState } from "obsidian";
import type {
  OwnedWorkspace,
  PaneOption,
  SerializedLayout,
  SidebarPreset,
  TreeLeafNode,
  TreeNode,
  ViewRegistryLike,
} from "../types";
import { deepClone, hasOwn } from "../utils";
import {
  collectLeaves,
  firstLeafId,
  walkLeaves,
} from "../core/tree";
import {
  normalizeWorkspaceTree,
  serializeWorkspaceTree,
} from "../core/workspaces";
import {
  FILE_BOUND_PANE_TYPES,
  cleanSidebarPreset,
  getAvailablePanes,
  sameSidebarPreset,
  selectedSidebarLeaves,
  sidebarRootForPreset,
} from "../core/sidebars";
import { capturePaneState, restorePaneScrolls, restorePaneState, type CapturedPaneState } from "./pane-state";
import {
  activateLeaf,
  collectLiveLeaves,
  createLeafInTabs,
  findDesiredLeaf,
  findDesiredLeafById,
  reconcileTree,
} from "./obsidian-reconciler";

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

interface SidebarPaneSlot {
  state: Record<string, unknown>;
  capture?: CapturedPaneState;
}

export class ObsidianHost {
  private paneSlots: Record<"left" | "right", Map<string, SidebarPaneSlot[]>> = {
    left: new Map(),
    right: new Map(),
  };
  private nativeWriteChain: Promise<void> = Promise.resolve();

  constructor(private app: App) {}

  private get ws(): Workspace {
    return this.app.workspace;
  }

  getLiveLayout(): SerializedLayout {
    return this.ws.getLayout() as SerializedLayout;
  }

  requestSaveLayout(): void {
    this.ws.requestSaveLayout();
  }

  private requestResize(): void {
    const requestResize = (this.ws as unknown as { requestResize?: () => void }).requestResize;
    if (typeof requestResize !== "function") return;
    try {
      requestResize.call(this.ws);
    } catch (err) {
      console.error("omux: failed to request workspace resize", err);
    }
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
    const tree = normalizeWorkspaceTree(live.main);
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
    const holder = leaf as unknown as { working?: boolean };
    const deadline = Date.now() + 5000;
    while (holder.working === true && Date.now() < deadline) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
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
    const desiredRoot = normalizeWorkspaceTree(owned.main);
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
    return { bindings, activeLeaf: activeLeaf ?? null };
  }

  captureSidebarPreset(): SidebarPreset {
    const layout = this.getLiveLayout();
    return cleanSidebarPreset({ left: layout.left, right: layout.right });
  }

  private matchSidebarLeaves(
    desiredRoot: TreeNode,
    liveLeaves: WorkspaceLeaf[],
  ): Map<TreeLeafNode, WorkspaceLeaf> {
    const queues = new Map<string, WorkspaceLeaf[]>();
    for (const leaf of liveLeaves) {
      const viewType = leaf.view?.getViewType?.() ?? "";
      const queue = queues.get(viewType) ?? [];
      queue.push(leaf);
      queues.set(viewType, queue);
    }
    const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
    for (const desired of collectLeaves(desiredRoot)) {
      const queue = queues.get(desired.viewType);
      if (queue && queue.length > 0) {
        const leaf = queue.shift();
        if (leaf) matched.set(desired, leaf);
      }
    }
    return matched;
  }

  private isMobileDrawer(root: unknown): boolean {
    return !!root && typeof root === "object" && (root as { type?: string }).type === "mobile-drawer";
  }

  private presetCurrentTab(node: TreeNode | null): number {
    if (!node) return 0;
    if (node.type === "tabs") return typeof node.currentTab === "number" ? node.currentTab : 0;
    if (node.type === "split") {
      for (const child of node.children) {
        if (child.type === "tabs") return typeof child.currentTab === "number" ? child.currentTab : 0;
      }
    }
    return 0;
  }

  private async applyMobileDrawerSide(
    drawer: unknown,
    desiredRoot: TreeNode,
    presetNode: TreeNode | null,
    matched: Map<TreeLeafNode, WorkspaceLeaf>,
    createLeaf: (tabs: unknown, index: number, desired: TreeLeafNode) => Promise<WorkspaceLeaf>,
    onMovedLeaf?: (leaf: WorkspaceLeaf) => void,
  ): Promise<void> {
    const live = drawer as unknown as {
      children?: WorkspaceLeaf[];
      currentTab?: number;
      insertChild?(index: number, child: WorkspaceLeaf): void;
      removeChild?(child: WorkspaceLeaf): void;
      selectTabIndex?(index: number): void;
      recomputeChildrenDimensions?(): void;
    };
    if (!Array.isArray(live.children)) return;
    const desiredLeaves = collectLeaves(desiredRoot);
    const desiredActual: WorkspaceLeaf[] = [];
    for (const desired of desiredLeaves) {
      let leaf = matched.get(desired);
      if (!leaf) {
        leaf = await createLeaf(drawer, live.children.length, desired);
        matched.set(desired, leaf);
      }
      desiredActual.push(leaf);
      if ((leaf as unknown as { parent?: unknown }).parent !== drawer) {
        (leaf as unknown as { setDimension?: (dimension: number | null) => void }).setDimension?.(null);
        live.insertChild?.(live.children.length, leaf);
        onMovedLeaf?.(leaf);
      }
    }
    const desiredSet = new Set<WorkspaceLeaf>(desiredActual);
    for (const child of live.children.slice()) {
      if (desiredSet.has(child)) continue;
      try {
        child.detach();
      } catch (err) {
        console.error("omux: failed to close old mobile drawer leaf", err);
      }
    }
    for (let index = 0; index < desiredActual.length; index += 1) {
      const target = desiredActual[index];
      if (!target || live.children[index] === target) continue;
      if (live.children.includes(target)) live.removeChild?.(target);
      live.insertChild?.(Math.min(index, live.children.length), target);
    }
    const count = desiredActual.length;
    const desiredCurrent = count > 0
      ? Math.max(0, Math.min(count - 1, this.presetCurrentTab(presetNode)))
      : 0;
    if (typeof live.selectTabIndex === "function") {
      if ((live.currentTab ?? 0) !== desiredCurrent) live.selectTabIndex(desiredCurrent);
      else live.recomputeChildrenDimensions?.();
    } else {
      live.currentTab = desiredCurrent;
      live.recomputeChildrenDimensions?.();
    }
    const current = live.children[desiredCurrent];
    if (current) await this.loadDeferredLeaf(current);
  }

  async applySidebarPreset(preset: SidebarPreset): Promise<boolean> {
    const ws = this.ws;
    try {
      const target = cleanSidebarPreset(preset);
      const oldActive = ws.activeLeaf;
      const oldActiveRoot = oldActive?.getRoot?.();
      const oldActiveSide: "left" | "right" | null =
        oldActiveRoot === ws.leftSplit ? "left" : oldActiveRoot === ws.rightSplit ? "right" : null;
      const sideRoots: Record<"left" | "right", unknown> = {
        left: ws.leftSplit,
        right: ws.rightSplit,
      };

      const defaults: Record<string, Record<string, unknown>> = {};
      const liveSlots: Record<"left" | "right", Map<string, SidebarPaneSlot[]>> = {
        left: new Map(),
        right: new Map(),
      };
      const capturedByLeaf = new Map<WorkspaceLeaf, CapturedPaneState>();

      for (const side of ["left", "right"] as const) {
        for (const leaf of collectLiveLeaves(sideRoots[side])) {
          let viewState: ViewState;
          try {
            viewState = leaf.getViewState();
          } catch (err) {
            console.error("omux: failed to read sidebar leaf state", err);
            continue;
          }
          const viewType = typeof viewState.type === "string" ? viewState.type : "";
          const state = viewState.state && typeof viewState.state === "object"
            ? deepClone(viewState.state as Record<string, unknown>)
            : {};
          const capture = capturePaneState(leaf) ?? undefined;
          if (capture) capturedByLeaf.set(leaf, capture);
          const slot: SidebarPaneSlot = { state, ...(capture ? { capture } : {}) };
          const slots = liveSlots[side].get(viewType) ?? [];
          slots.push(slot);
          liveSlots[side].set(viewType, slots);
          if (viewType && !hasOwn(defaults, viewType)) defaults[viewType] = deepClone(state);
        }
        // Merge live occurrences into the cache, retaining trailing slots for
        // panes that are absent from the current preset.
        for (const [viewType, slots] of liveSlots[side]) {
          const cached = this.paneSlots[side].get(viewType) ?? [];
          for (let index = 0; index < slots.length; index += 1) {
            const slot = slots[index];
            if (slot) cached[index] = slot;
          }
          this.paneSlots[side].set(viewType, cached);
        }
      }

      const cachedSlots: Record<"left" | "right", Map<string, SidebarPaneSlot[]>> = {
        left: new Map(),
        right: new Map(),
      };
      for (const side of ["left", "right"] as const) {
        for (const [viewType, slots] of this.paneSlots[side]) {
          cachedSlots[side].set(viewType, slots.map((slot) => ({
            state: deepClone(slot.state),
            ...(slot.capture ? { capture: slot.capture } : {}),
          })));
        }
      }

      let activeFilePath = ws.getActiveFile()?.path;
      if (!activeFilePath) {
        for (const leaf of collectLiveLeaves(ws.rootSplit)) {
          const file = (leaf.view as unknown as { file?: { path?: string } }).file;
          if (typeof file?.path === "string") {
            activeFilePath = file.path;
            break;
          }
        }
      }

      const desiredLeft = sidebarRootForPreset(target.left);
      const desiredRight = sidebarRootForPreset(target.right);
      const occurrenceByLeaf = new Map<TreeLeafNode, number>();
      const indexOccurrences = (root: TreeNode): void => {
        const counts = new Map<string, number>();
        walkLeaves(root, (leaf) => {
          const occurrence = counts.get(leaf.viewType) ?? 0;
          occurrenceByLeaf.set(leaf, occurrence);
          counts.set(leaf.viewType, occurrence + 1);
        });
      };
      indexOccurrences(desiredLeft);
      indexOccurrences(desiredRight);

      const liveLeavesBySide: Record<"left" | "right", WorkspaceLeaf[]> = {
        left: collectLiveLeaves(ws.leftSplit),
        right: collectLiveLeaves(ws.rightSplit),
      };
      const matchedLeft = this.matchSidebarLeaves(desiredLeft, liveLeavesBySide.left);
      const matchedRight = this.matchSidebarLeaves(desiredRight, liveLeavesBySide.right);
      const createdCaptures = new Map<WorkspaceLeaf, CapturedPaneState>();
      const movedLeaves = new Set<WorkspaceLeaf>();
      const markMoved = (leaf: WorkspaceLeaf): void => {
        movedLeaves.add(leaf);
      };

      const makeCreateLeaf = (side: "left" | "right") => {
        return async (tabs: unknown, index: number, desired: TreeLeafNode): Promise<WorkspaceLeaf> => {
          const viewType = desired.viewType || "empty";
          const occurrence = occurrenceByLeaf.get(desired) ?? 0;
          const cachedSlot = cachedSlots[side].get(viewType)?.[occurrence];
          let state: Record<string, unknown>;
          if (cachedSlot) {
            state = deepClone(cachedSlot.state);
          } else if (defaults[viewType]) {
            state = deepClone(defaults[viewType] as Record<string, unknown>);
          } else {
            state = {};
          }
          if (FILE_BOUND_PANE_TYPES.has(viewType)) {
            if (activeFilePath) state.file = activeFilePath;
            else delete state.file;
          }
          const leaf = createLeafInTabs(ws, tabs, index);
          try {
            await leaf.setViewState(
              { type: viewType, state, active: false } as unknown as ViewState,
              cachedSlot?.capture?.ephemeral,
            );
          } catch (err) {
            console.error("omux: failed to create sidebar leaf", err);
            try {
              leaf.detach();
            } catch (detachErr) {
              console.error("omux: failed to detach sidebar leaf after create error", detachErr);
            }
            throw err;
          }
          if (cachedSlot?.capture) createdCaptures.set(leaf, cachedSlot.capture);
          return leaf;
        };
      };

      const createLeft = makeCreateLeaf("left");
      const createRight = makeCreateLeaf("right");
      if (this.isMobileDrawer(ws.leftSplit)) {
        await this.applyMobileDrawerSide(ws.leftSplit, desiredLeft, target.left, matchedLeft, createLeft, markMoved);
      } else {
        await reconcileTree({
          workspace: ws,
          root: ws.leftSplit,
          desiredRoot: desiredLeft,
          matchedLeaves: matchedLeft,
          createLeaf: createLeft,
          onMovedLeaf: markMoved,
        });
      }
      if (this.isMobileDrawer(ws.rightSplit)) {
        await this.applyMobileDrawerSide(ws.rightSplit, desiredRight, target.right, matchedRight, createRight, markMoved);
      } else {
        await reconcileTree({
          workspace: ws,
          root: ws.rightSplit,
          desiredRoot: desiredRight,
          matchedLeaves: matchedRight,
          createLeaf: createRight,
          onMovedLeaf: markMoved,
        });
      }

      if (oldActiveSide) {
        const sideRoot = oldActiveSide === "left" ? ws.leftSplit : ws.rightSplit;
        const desiredSide = oldActiveSide === "left" ? desiredLeft : desiredRight;
        const matchedSide = oldActiveSide === "left" ? matchedLeft : matchedRight;
        const sideLeaves = collectLiveLeaves(sideRoot);
        const liveSet = new Set(sideLeaves);
        const selected = selectedSidebarLeaves(desiredSide)
          .map((desired) => matchedSide.get(desired))
          .filter((leaf): leaf is WorkspaceLeaf => !!leaf && liveSet.has(leaf));
        let targetLeaf: WorkspaceLeaf | null = null;
        if (oldActive && liveSet.has(oldActive)) {
          if (selected.includes(oldActive)) {
            targetLeaf = oldActive;
          } else {
            const parent = (oldActive as unknown as {
              parent?: {
                type?: string;
                currentTab?: number;
                children?: WorkspaceLeaf[];
              } | null;
            }).parent;
            const groupSelected =
              parent?.type === "tabs" && Array.isArray(parent.children) && parent.children.length > 0
                ? parent.children[Math.max(0, Math.min(parent.children.length - 1, parent.currentTab ?? 0))]
                : null;
            if (groupSelected && liveSet.has(groupSelected)) targetLeaf = groupSelected;
          }
        }
        if (!targetLeaf) targetLeaf = selected[0] ?? sideLeaves[0] ?? null;
        if (!targetLeaf) targetLeaf = ws.getMostRecentLeaf(ws.rootSplit);
        if (targetLeaf) activateLeaf(ws, targetLeaf, true);
      } else if (
        oldActive &&
        ws.activeLeaf !== oldActive &&
        oldActive.getRoot() === ws.rootSplit
      ) {
        activateLeaf(ws, oldActive, true);
      }

      for (const leaf of movedLeaves) {
        const captured = capturedByLeaf.get(leaf);
        if (captured) restorePaneScrolls(leaf, captured);
      }
      for (const [leaf, captured] of createdCaptures) restorePaneScrolls(leaf, captured);

      this.requestResize();
      const actual = this.captureSidebarPreset();
      if (!sameSidebarPreset(actual, target)) {
        console.error("omux: sidebar layout did not match preset after apply");
        return false;
      }
      ws.requestSaveLayout();
      return true;
    } catch (err) {
      console.error("omux: failed to apply sidebar preset", err);
      return false;
    }
  }

  hookGlobalSearch(
    interceptor: (proceed: () => unknown) => unknown,
  ): () => void {
    const internal = (this.app as unknown as {
      internalPlugins?: {
        getEnabledPluginById?: (id: string) => unknown;
      };
    }).internalPlugins;
    const searchPlugin = internal?.getEnabledPluginById?.("global-search") as
      | { openGlobalSearch?: (...args: unknown[]) => unknown }
      | null
      | undefined;
    if (!searchPlugin || typeof searchPlugin.openGlobalSearch !== "function") {
      return () => {};
    }
    const original = searchPlugin.openGlobalSearch;
    let active = true;
    const wrapper = (...args: unknown[]): unknown => {
      if (!active) return original.apply(searchPlugin, args);
      return interceptor(() => original.apply(searchPlugin, args));
    };
    searchPlugin.openGlobalSearch = wrapper;
    return () => {
      active = false;
      if (searchPlugin.openGlobalSearch === wrapper) {
        searchPlugin.openGlobalSearch = original;
      }
    };
  }

  async revealSidebarPane(type: string, orderedSides: Array<"left" | "right">): Promise<boolean> {
    const ws = this.ws;
    for (const side of orderedSides) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const matches = ws.getLeavesOfType(type).filter((leaf) => (leaf.getRoot() as unknown) === split);
      const target = matches[0];
      if (!target) continue;
      const root = target.getRoot() as unknown as { collapsed?: boolean; expand?: () => void };
      if (root?.collapsed && typeof root.expand === "function") root.expand();
      const parent = target.parent as unknown as {
        type?: string;
        children?: WorkspaceLeaf[];
        selectTabIndex?(index: number): void;
        selectTab?(leaf: WorkspaceLeaf): void;
      };
      if (parent?.type === "tabs") {
        const tabsParent = parent;
        if (typeof tabsParent.selectTab === "function") tabsParent.selectTab(target);
        else if (typeof tabsParent.selectTabIndex === "function" && Array.isArray(tabsParent.children)) {
          const index = tabsParent.children.indexOf(target);
          if (index >= 0) tabsParent.selectTabIndex(index);
        }
      }
      try {
        await target.loadIfDeferred?.();
      } catch (err) {
        console.error("omux: failed to load sidebar pane", err);
      }
      return true;
    }
    return false;
  }
}
