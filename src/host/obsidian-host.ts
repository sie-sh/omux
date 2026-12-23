import type { App, Workspace, WorkspaceLeaf, ViewState } from "obsidian";
import type {
  PaneOption,
  PaneVisual,
  SerializedLayout,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  WorkspaceTab,
  ViewRegistryLike,
} from "../base/tree";
import type { SidebarPreset, SidebarSurface, WorkspaceItem } from "../base/data";
import type { CapturedPaneState } from "../base/pane-state";
import { deepClone, randomId } from "../core/utils";
import {
  canonicalizeRoot,
  collectLeaves,
  findLeafById,
  firstLeafId,
  isLeaf,
  isSplit,
  isTabs,
  leafViewTypeFromLive,
  walkLeaves,
} from "../core/tree";
import {
  canonicalizeSidebarPreset,
  discoverPanes,
  isBuiltInContentView,
  sidebarRootForSide,
  type SidebarSideId,
} from "../core/sidebars";
import {
  canonicalizeWorkspaceItem,
  collectWorkspaceTabEntries,
  resolveActiveLeafId,
} from "../core/workspaces";
import {
  NativeWorkspaceMirror,
  type NativeMirrorIO,
  type NativeReadResult,
  type StorageAdapter,
} from "../storage";
import { capturePaneState, restoreLeafHistory, restorePaneState } from "./pane-state";
import { beginNoTransitions, withInstantSidedockAnimation } from "./transitions";
import { beginSwitchMotionGuards, type SwitchMotionGuard } from "./switch-motion";
import { WorkspaceInterop } from "./interop";
import {
  activateLeaf,
  applySidedockWidth,
  collectLiveLeaves,
  createLeafInTabs,
  reconcileTree,
  type LiveNodeLike,
} from "./reconcile";
import { debugLog, logger, logError } from "../logging";

export type WorkspaceBindings = Map<string, WorkspaceLeaf>;
export type WorkspaceReuseMode = "exact" | "signature" | "viewType";
export interface WorkspaceApplyOptions {
  reuse?: WorkspaceReuseMode;
}
export interface SidebarBindings {
  left: Map<string, WorkspaceLeaf>;
  right: Map<string, WorkspaceLeaf>;
}


function sideWidth(layoutSide: unknown, root: unknown): number | undefined {
  if (layoutSide && typeof layoutSide === "object" && "width" in layoutSide && typeof (layoutSide as { width?: unknown }).width === "number") {
    return (layoutSide as { width: number }).width;
  }
  if (root && typeof root === "object" && "size" in root && typeof (root as { size?: unknown }).size === "number") {
    return (root as { size: number }).size;
  }
  return undefined;
}

function isMobileDrawer(root: unknown): boolean {
  return !!root && typeof root === "object" && (root as { type?: string }).type === "mobile-drawer";
}

type TreeSplitNodeChild = TreeTabsNode | TreeSplitNode;

function workspaceMatchSignature(viewState: Record<string, unknown> | undefined, viewType: string): string {
  const type = typeof viewState?.type === "string" && viewState.type ? viewState.type : viewType;
  const state = viewState?.state && typeof viewState.state === "object" && !Array.isArray(viewState.state)
    ? viewState.state as Record<string, unknown>
    : {};
  const file = typeof state.file === "string" ? state.file : "";
  return `${type}|${file}`;
}

function workspaceTreeShape(node: TreeNode): unknown {
  if (isLeaf(node)) return ["leaf", workspaceMatchSignature(node.viewState, node.viewType), node.pinned === true];
  if (isTabs(node)) {
    return [
      "tabs",
      node.currentTab ?? 0,
      node.stacked === true,
      node.dimension ?? null,
      node.children.map(workspaceTreeShape),
    ];
  }
  return ["split", node.direction, node.dimension ?? null, node.children.map(workspaceTreeShape)];
}

function omitViewType(node: TreeNode, viewType: string): TreeNode | null {
  if (isLeaf(node)) return node.viewType === viewType ? null : node;
  if (isTabs(node)) {
    const children = node.children.filter((child) => child.viewType !== viewType);
    return children.length > 0 ? { ...node, children } : null;
  }
  const children = node.children
    .map((child) => omitViewType(child, viewType))
    .filter((child): child is TreeTabsNode | TreeSplitNode => !!child);
  return children.length > 0 ? { ...node, children } : null;
}

function filterMissingViews(
  node: TreeNode,
  failed: Set<string>,
  canCreate: (viewType: string) => boolean,
): TreeNode | null {
  if (isLeaf(node)) {
    if (!canCreate(node.viewType)) {
      failed.add(node.viewType);
      return null;
    }
    return node;
  }
  if (isTabs(node)) {
    const children = node.children.filter((child) => {
      const ok = canCreate(child.viewType);
      if (!ok) failed.add(child.viewType);
      return ok;
    });
    if (children.length === 0) return null;
    return { ...node, children };
  }
  const children = node.children
    .map((child) => filterMissingViews(child, failed, canCreate))
    .filter((child): child is TreeSplitNodeChild => !!child);
  if (children.length === 0) return null;
  return { ...node, children };
}

export class ObsidianHost {
  readonly interop: WorkspaceInterop;
  private readonly nativeMirror: NativeWorkspaceMirror;
  private readonly nativeIo: NativeMirrorIO;

  constructor(private app: App) {
    this.interop = new WorkspaceInterop(app);
    const vault = app.vault as unknown as { configDir?: string; adapter?: StorageAdapter };
    this.nativeIo = {
      adapter: vault.adapter,
      configDir: vault.configDir ?? ".obsidian",
      syncNative: (activeName, workspaces) => this.syncNativeWorkspacePlugin(activeName, workspaces),
    };
    this.nativeMirror = new NativeWorkspaceMirror(this.nativeIo);
  }

  private syncNativeMirrorIo(): void {
    const vault = this.app.vault as unknown as {
      adapter?: StorageAdapter;
      readConfigJson?(id: string): Promise<unknown>;
      writeConfigJson?(id: string, data: unknown): Promise<void>;
    };
    this.nativeIo.adapter = vault.adapter;
    this.nativeIo.readConfigJson = typeof vault.readConfigJson === "function"
      ? (id) => vault.readConfigJson!(id)
      : undefined;
    this.nativeIo.writeConfigJson = typeof vault.writeConfigJson === "function"
      ? (id, data) => vault.writeConfigJson!(id, data)
      : undefined;
  }

  private get ws(): Workspace {
    return this.app.workspace;
  }

  cancelFocusGuard(): void {
    this.interop.cancelFocusGuard();
  }

  installFocusGuard(mainLeaf: WorkspaceLeaf): void {
    this.interop.installFocusGuard(mainLeaf);
  }

  hookSidebarToggle(onToggle: () => void): () => void {
    return this.interop.hookSidebarToggle(onToggle);
  }

  hookSidebarOpenTracing(): () => void {
    return this.interop.hookSidebarOpenTracing();
  }

  hookGlobalSearch(interceptor: (proceed: () => unknown) => unknown): () => void {
    return this.interop.hookGlobalSearch(interceptor);
  }

  getLiveLayout(): SerializedLayout {
    return this.ws.getLayout() as SerializedLayout;
  }

  requestSaveLayout(): void {
    this.ws.requestSaveLayout();
  }

  async saveNativeLayout(): Promise<void> {
    const ws = this.ws as unknown as { saveLayout?: () => Promise<void> };
    if (typeof ws.saveLayout === "function") {
      try {
        await ws.saveLayout();
        return;
      } catch (err) {
        logError("workspace-host", "save native layout failed", () => ({ error: String(err) }));
      }
    }
    this.ws.requestSaveLayout();
  }

  getMostRecentMainLeaf(): WorkspaceLeaf | null {
    const getter = (this.ws as unknown as { getMostRecentLeaf?: (root: unknown) => WorkspaceLeaf | null }).getMostRecentLeaf;
    return typeof getter === "function" ? getter.call(this.ws, this.ws.rootSplit) : null;
  }

  getOpenMainLeaves(): WorkspaceLeaf[] {
    return collectLiveLeaves(this.ws.rootSplit).filter(
      (leaf) => leafViewTypeFromLive(leaf) !== "empty",
    );
  }

  private paneVisuals: Record<string, PaneOption> = {};

  mergePaneVisuals(raw: Record<string, PaneVisual> | undefined): void {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    for (const [type, value] of Object.entries(raw)) {
      if (!type || isBuiltInContentView(type) || !value || typeof value !== "object" || Array.isArray(value)) continue;
      const entry = value as PaneVisual;
      const label = typeof entry.label === "string" && entry.label !== type ? entry.label : undefined;
      const icon = typeof entry.icon === "string" ? entry.icon : undefined;
      if (!label && !icon) continue;
      const previous = this.paneVisuals[type];
      const nextLabel = previous?.label ?? label;
      const nextIcon = icon ?? previous?.icon;
      this.paneVisuals[type] = {
        type,
        label: nextLabel ?? type,
        ...(nextIcon ? { icon: nextIcon } : {}),
      };
    }
  }

  scanPaneVisuals(): boolean {
    let changed = false;
    this.ws.iterateAllLeaves((leaf) => {
      const view = leaf.view as unknown as {
        getViewType?: () => string;
        getIcon?: () => string;
        getDisplayText?: () => string;
      };
      const type = typeof view?.getViewType === "function"
        ? view.getViewType()
        : leaf.getViewState?.().type;
      if (!type || isBuiltInContentView(type)) return;
      const label = typeof view?.getDisplayText === "function"
        ? view.getDisplayText()
        : typeof leaf.getDisplayText === "function"
          ? leaf.getDisplayText()
          : undefined;
      const icon = typeof view?.getIcon === "function"
        ? view.getIcon()
        : typeof leaf.getIcon === "function"
          ? leaf.getIcon()
          : undefined;
      const previous = this.paneVisuals[type];
      const nextLabel = label && label !== type ? label : previous?.label;
      const nextIcon = icon ?? previous?.icon;
      if (!nextLabel && !nextIcon) return;
      const next: PaneOption = {
        type,
        label: nextLabel ?? type,
        ...(nextIcon ? { icon: nextIcon } : {}),
      };
      if (!previous || previous.label !== next.label || previous.icon !== next.icon) {
        this.paneVisuals[type] = next;
        changed = true;
      }
    });
    return changed;
  }

  getPaneVisuals(): Record<string, PaneOption> {
    return { ...this.paneVisuals };
  }

  getAvailablePanes(): PaneOption[] {
    const registry = (this.app as unknown as { viewRegistry?: ViewRegistryLike }).viewRegistry;
    this.scanPaneVisuals();
    return discoverPanes(registry).map((pane) => {
      const visual = this.paneVisuals[pane.type];
      return {
        ...pane,
        ...(visual?.label ? { label: visual.label } : {}),
        ...(visual?.icon ? { icon: visual.icon } : {}),
      };
    });
  }

  async revealAndActivateLeaf(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await this.ws.revealLeaf(leaf);
    } catch (err) {
      logError("workspace-host", "reveal tab failed", () => ({ error: String(err) }));
    }
    await this.waitForLeafReady(leaf);
    activateLeaf(this.ws, leaf, true);
  }

  private canCreateView(viewType: string): boolean {
    if (!viewType || viewType === "empty") return true;
    const registry = (this.app as unknown as { viewRegistry?: ViewRegistryLike }).viewRegistry;
    if (!registry?.viewByType) return true;
    if (Object.prototype.hasOwnProperty.call(registry.viewByType, viewType)) return true;
    const extensionTypes = Object.values(registry.typeByExtension ?? {});
    return extensionTypes.includes(viewType);
  }

  async readNativeWorkspaces(): Promise<NativeReadResult> {
    this.syncNativeMirrorIo();
    const result = await this.nativeMirror.read();
    if (result.status === "corrupt") {
      logError("workspace-host", "read native workspaces failed", () => ({ error: result.error }));
    }
    return result;
  }

  async writeNativeWorkspaceCopy(activeName: string, items: Record<string, WorkspaceItem>): Promise<void> {
    debugLog("workspace-host", "write native copy", () => ({ activeName, workspaces: Object.keys(items).length }));
    this.syncNativeMirrorIo();
    await this.nativeMirror.write(activeName, items);
  }

  private syncNativeWorkspacePlugin(activeName: string, workspaces: Record<string, unknown>): void {
    const internal = (this.app as unknown as {
      internalPlugins?: { getPluginById?(id: string): unknown };
    }).internalPlugins;
    const wrapper = internal?.getPluginById?.("workspaces") as
      | { enabled?: boolean; instance?: { workspaces?: Record<string, unknown>; activeWorkspace?: string } }
      | undefined;
    if (!wrapper?.enabled || !wrapper.instance) return;
    wrapper.instance.workspaces = workspaces;
    wrapper.instance.activeWorkspace = activeName;
  }

  captureWorkspace(currentBindings: WorkspaceBindings): { item: WorkspaceItem; bindings: WorkspaceBindings } {
    const ws = this.ws;
    const layout = ws.getLayout() as SerializedLayout;
    const root = canonicalizeRoot(layout.main, { rootDirection: "vertical" });
    const reverse = new Map<WorkspaceLeaf, string>();
    for (const [id, leaf] of currentBindings) reverse.set(leaf, id);
    const nextBindings: WorkspaceBindings = new Map();
    const rawToStable = new Map<string, string>();
    walkLeaves(root, (leaf) => {
      const rawId = leaf.id;
      const liveLeaf = rawId ? ws.getLeafById(rawId) : null;
      const stableId = (liveLeaf ? reverse.get(liveLeaf) : undefined) ?? rawId ?? randomId();
      leaf.id = stableId;
      if (rawId) rawToStable.set(rawId, stableId);
      if (liveLeaf) {
        nextBindings.set(stableId, liveLeaf);
        if (!reverse.has(liveLeaf)) reverse.set(liveLeaf, stableId);
      }
    });
    let activeLeafId = "";
    const active = ws.activeLeaf;
    if (active && active.getRoot() === ws.rootSplit) {
      const rawId = (active as unknown as { id?: string }).id;
      if (typeof rawId === "string") activeLeafId = rawToStable.get(rawId) ?? reverse.get(active) ?? "";
    }
    if (!activeLeafId) {
      const recent = this.getMostRecentMainLeaf();
      const rawId = recent ? (recent as unknown as { id?: string }).id : undefined;
      if (recent && typeof rawId === "string") activeLeafId = rawToStable.get(rawId) ?? reverse.get(recent) ?? "";
    }
    if (!activeLeafId) activeLeafId = firstLeafId(root) ?? "";
    const item: WorkspaceItem = {
      surfaces: {
        main: {
          root,
          ...(activeLeafId ? { activeLeafId } : {}),
        },
      },
    };
    debugLog("workspace-host", "capture", () => ({ leaves: nextBindings.size, activeLeafId: activeLeafId || null }));
    return { item, bindings: nextBindings };
  }

  captureWorkspacePaneStates(bindings: WorkspaceBindings): Map<string, CapturedPaneState> {
    const ws = this.ws;
    const states = new Map<string, CapturedPaneState>();
    for (const [id, leaf] of bindings) {
      if (leaf.getRoot() !== ws.rootSplit) continue;
      const state = capturePaneState(leaf);
      if (state) states.set(id, state);
    }
    return states;
  }

  private scheduleCloseLocalGraphSettings(leaf: WorkspaceLeaf): void {
    const close = (): void => {
      try {
        const root = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
        if (!root) return;
        const button = root.querySelector<HTMLElement>(".graph-controls-button.mod-close");
        if (!button) return;
        const style = window.getComputedStyle(button);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
        button.click();
      } catch (err) {
        debugLog("sidebar-host", "local graph close failed", () => ({ error: String(err) }));
      }
    };
    window.setTimeout(close, 0);
    window.setTimeout(close, 100);
    window.setTimeout(close, 300);
  }

  private async waitForLeafReady(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await leaf.loadIfDeferred?.();
    } catch (err) {
      logError("workspace-host", "load deferred leaf failed", () => ({ error: String(err) }));
    }
    const deadline = Date.now() + 5000;
    let working = "working" in leaf && (leaf as unknown as { working?: boolean }).working === true;
    while (working && Date.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<void>();
      window.setTimeout(resolve, 10);
      await promise;
      working = "working" in leaf && (leaf as unknown as { working?: boolean }).working === true;
    }
  }

  private async createWorkspaceLeaf(
    tabs: unknown,
    index: number,
    desired: TreeLeafNode,
  ): Promise<WorkspaceLeaf> {
    const leaf = createLeafInTabs(this.ws, tabs, index);
    const viewState = {
      ...deepClone(desired.viewState ?? { type: desired.viewType || "empty", state: {} }),
      active: false,
    };
    try {
      await leaf.setViewState(viewState as unknown as ViewState);
    } catch (err) {
      try {
        leaf.detach();
      } catch {
        // Best-effort cleanup before propagating the mount failure.
      }
      logError("workspace-host", "failed to open workspace leaf", () => ({ viewType: desired.viewType, error: String(err) }));
      throw err;
    }
    if (desired.pinned) {
      try {
        leaf.setPinned?.(true);
      } catch (err) {
        logError("workspace-host", "restore pinned leaf failed", () => ({ error: String(err) }));
      }
    }
    if (desired.viewType === "localgraph") this.scheduleCloseLocalGraphSettings(leaf);
    return leaf;
  }

  /**
   * Applies a workspace tree in place, restores active leaf/cache/history, and verifies live state.
   * Structural reconciliation failures throw; callers own the snapshot and rollback. Persistence is
   * not performed here. Commit point is the caller's persist/mirror after this returns successfully.
   */
  async applyWorkspace(
    item: WorkspaceItem,
    currentBindings: WorkspaceBindings,
    restoreStates?: Map<string, CapturedPaneState>,
    options: WorkspaceApplyOptions = {},
  ): Promise<{ bindings: WorkspaceBindings; activeLeaf: WorkspaceLeaf | null }> {
    const motion = beginSwitchMotionGuards(this.ws);
    const release = beginNoTransitions();
    try {
      return await this.applyWorkspaceInner(item, currentBindings, restoreStates, options, motion);
    } finally {
      motion.release();
      release();
    }
  }

  private async applyWorkspaceInner(
    item: WorkspaceItem,
    currentBindings: WorkspaceBindings,
    restoreStates?: Map<string, CapturedPaneState>,
    options: WorkspaceApplyOptions = {},
    motion?: SwitchMotionGuard,
  ): Promise<{ bindings: WorkspaceBindings; activeLeaf: WorkspaceLeaf | null }> {
    // 1. Plan desired leaves by stable identity/signature/viewType and collect session state.
    const reuse = options.reuse ?? "viewType";
    const ws = this.ws;
    const target = canonicalizeWorkspaceItem(item);
    const main = target.surfaces.main;
    const desiredRoot = main.root;
    const liveLeaves = collectLiveLeaves(ws.rootSplit);
    const liveSet = new Set(liveLeaves);
    const desiredLeaves = collectLeaves(desiredRoot);
    const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
    const usedLive = new Set<WorkspaceLeaf>();
    const stateUpdates = new Map<TreeLeafNode, WorkspaceLeaf>();
    const matchSource = new Map<TreeLeafNode, "stable" | "signature" | "viewType">();
    const liveSignature = (leaf: WorkspaceLeaf): string => {
      try {
        const state = leaf.getViewState() as unknown as Record<string, unknown>;
        return workspaceMatchSignature(state, leafViewTypeFromLive(leaf));
      } catch {
        return "";
      }
    };
    for (const desired of desiredLeaves) {
      const bound = currentBindings.get(desired.id);
      if (!bound || !liveSet.has(bound)) continue;
      if (liveSignature(bound) !== workspaceMatchSignature(desired.viewState, desired.viewType)) continue;
      matched.set(desired, bound);
      usedLive.add(bound);
      matchSource.set(desired, "stable");
    }
    const liveBySignature = new Map<string, WorkspaceLeaf[]>();
    if (reuse !== "exact") {
      for (const leaf of liveLeaves) {
        if (usedLive.has(leaf)) continue;
        const signature = liveSignature(leaf);
        const queue = liveBySignature.get(signature) ?? [];
        queue.push(leaf);
        liveBySignature.set(signature, queue);
      }
      for (const desired of desiredLeaves) {
        if (matched.has(desired)) continue;
        const queue = liveBySignature.get(workspaceMatchSignature(desired.viewState, desired.viewType));
        const leaf = queue?.shift();
        if (!leaf) continue;
        matched.set(desired, leaf);
        usedLive.add(leaf);
        matchSource.set(desired, "signature");
      }
    }
    const identicalLayout = matched.size === desiredLeaves.length &&
      JSON.stringify(workspaceTreeShape(desiredRoot)) === JSON.stringify(
        workspaceTreeShape(canonicalizeRoot((ws.getLayout() as SerializedLayout).main, { rootDirection: "vertical" })),
      );
    const localStates = new Map<string, CapturedPaneState>();
    const desiredIds = new Set(desiredLeaves.map((leaf) => leaf.id));
    for (const [id, leaf] of currentBindings) {
      if (!liveSet.has(leaf) || !desiredIds.has(id)) continue;
      const state = capturePaneState(leaf);
      if (state) localStates.set(id, state);
    }
    // 2. Update reusable view types when allowed, then reconcile the live tree in place.
    if (!identicalLayout) {
      if (reuse === "viewType") {
        const liveByType = new Map<string, WorkspaceLeaf[]>();
        for (const leaf of liveLeaves) {
          if (usedLive.has(leaf)) continue;
          const type = leafViewTypeFromLive(leaf);
          const queue = liveByType.get(type) ?? [];
          queue.push(leaf);
          liveByType.set(type, queue);
        }
        for (const desired of desiredLeaves) {
          if (matched.has(desired)) continue;
          const queue = liveByType.get(desired.viewType);
          const leaf = queue?.shift();
          if (!leaf) continue;
          matched.set(desired, leaf);
          usedLive.add(leaf);
          stateUpdates.set(desired, leaf);
          matchSource.set(desired, "viewType");
        }
        for (const [desired, leaf] of stateUpdates) {
          try {
            await leaf.setViewState({
              ...deepClone(desired.viewState ?? { type: desired.viewType, state: {} }),
              active: false,
            } as unknown as ViewState);
          } catch (err) {
            logError("workspace-host", "failed to update reused workspace leaf", () => ({ viewType: desired.viewType, error: String(err) }));
            throw err;
          }
        }
      }
      await reconcileTree({
        workspace: ws,
        root: ws.rootSplit,
        desiredRoot,
        matchedLeaves: matched,
        createLeaf: (tabs, index, desired) => this.createWorkspaceLeaf(tabs, index, desired),
      });
    }
    debugLog("workspace-host", "leaf reuse", () => ({
      identicalLayout,
      leaves: desiredLeaves.map((desired) => {
        const leaf = matched.get(desired);
        const liveId = leaf ? (leaf as unknown as { id?: string }).id ?? null : null;
        return {
          desiredId: desired.id,
          liveId,
          viewType: desired.viewType,
          matchedBy: matchSource.get(desired) ?? "created",
          sameId: liveId === desired.id,
        };
      }),
    }));
    const bindings: WorkspaceBindings = new Map();
    for (const desired of desiredLeaves) {
      const actual = matched.get(desired);
      if (actual) bindings.set(desired.id, actual);
    }
    // 3. Bind leaves, load/activate the target active leaf, and restore pane/history state.
    const activeDesired =
      (main.activeLeafId ? findLeafById(desiredRoot, main.activeLeafId) : null) ??
      desiredLeaves.find((leaf) => leaf.viewType !== "empty") ??
      desiredLeaves[0];
    let activeLeaf = activeDesired ? matched.get(activeDesired) : undefined;
    if (!activeLeaf) activeLeaf = this.getMostRecentMainLeaf() ?? undefined;
    const restoreByLeaf = new Map<WorkspaceLeaf, CapturedPaneState>();
    for (const desired of desiredLeaves) {
      const actual = matched.get(desired);
      if (!actual) continue;
      const state = restoreStates?.get(desired.id) ?? localStates.get(desired.id);
      if (state) restoreByLeaf.set(actual, state);
    }
    if (activeLeaf) {
      await this.waitForLeafReady(activeLeaf);
      activateLeaf(ws, activeLeaf, true);
      const activeState = restoreByLeaf.get(activeLeaf);
      if (activeState) restorePaneState(activeLeaf, activeState, true);
    }
    for (const [leaf, state] of restoreByLeaf) {
      if (leaf !== activeLeaf) restorePaneState(leaf, state, false);
    }
    for (const desired of desiredLeaves) {
      const actual = matched.get(desired);
      if (!actual) continue;
      const state = restoreStates?.get(desired.id) ?? localStates.get(desired.id);
      restoreLeafHistory(actual, state?.history ?? null);
    }
    // 4. Finalize deferred motion work, then verify the live target before commit.
    motion?.finalize();
    this.verifyWorkspaceApply(desiredRoot, bindings, activeLeaf);
    ws.requestSaveLayout();
    debugLog("workspace-host", "apply complete", () => ({ bindings: bindings.size, identicalLayout }));
    return { bindings, activeLeaf: activeLeaf ?? null };
  }

  /** Checks the live main tree, bindings, extras, and active leaf before any persistence is allowed. */
  private verifyWorkspaceApply(
    desiredRoot: TreeSplitNode,
    bindings: WorkspaceBindings,
    activeLeaf: WorkspaceLeaf | undefined,
  ): void {
    const liveLeaves = collectLiveLeaves(this.ws.rootSplit);
    const desirables = collectLeaves(desiredRoot);
    const expected = desirables.map((leaf) => bindings.get(leaf.id));
    if (expected.some((leaf) => !leaf)) {
      throw new Error("omux: workspace apply did not bind every desired leaf");
    }
    for (const [index, leaf] of expected.entries()) {
      if (!leaf || !liveLeaves.includes(leaf)) {
        throw new Error(`omux: workspace leaf ${desirables[index]?.id ?? ""} is not live`);
      }
      const desired = desirables[index];
      if (desired && leafViewTypeFromLive(leaf) !== desired.viewType) {
        throw new Error(`omux: workspace leaf ${desired.id} has wrong view type`);
      }
    }
    const expectedSet = new Set(expected);
    if (liveLeaves.some((leaf) => !expectedSet.has(leaf))) {
      throw new Error("omux: workspace apply left extra live leaves");
    }
    if (activeLeaf && this.ws.activeLeaf !== activeLeaf) {
      throw new Error("omux: workspace apply did not activate the target leaf");
    }
  }

  captureSidebarPreset(currentBindings: SidebarBindings): { preset: SidebarPreset; bindings: SidebarBindings } {
    const ws = this.ws;
    const layout = ws.getLayout() as SerializedLayout;
    const nextBindings: SidebarBindings = { left: new Map(), right: new Map() };
    const captureSide = (side: SidebarSideId): SidebarSurface => {
      const root = canonicalizeRoot(layout[side], { sidebar: true });
      const reverse = new Map<WorkspaceLeaf, string>();
      for (const [id, leaf] of currentBindings[side]) reverse.set(leaf, id);
      const sideBindings = nextBindings[side];
      const rawToStable = new Map<string, string>();
      walkLeaves(root, (leaf) => {
        const rawId = leaf.id;
        const liveLeaf = rawId ? ws.getLeafById(rawId) : null;
        const stableId = (liveLeaf ? reverse.get(liveLeaf) : undefined) ?? rawId ?? randomId();
        leaf.id = stableId;
        if (rawId) rawToStable.set(rawId, stableId);
        if (liveLeaf) {
          sideBindings.set(stableId, liveLeaf);
          if (!reverse.has(liveLeaf)) reverse.set(liveLeaf, stableId);
        }
      });
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const surface: SidebarSurface = {
        root,
        open: !split.collapsed,
        ...(typeof sideWidth(layout[side], split) === "number" ? { width: sideWidth(layout[side], split) } : {}),
      };
      const active = ws.activeLeaf;
      if (active && active.getRoot() === split) {
        const rawId = (active as unknown as { id?: string }).id;
        const activeId = typeof rawId === "string"
          ? rawToStable.get(rawId) ?? reverse.get(active)
          : reverse.get(active);
        if (activeId) surface.activeLeafId = activeId;
      }
      return surface;
    };
    const preset: SidebarPreset = {
      surfaces: { left: captureSide("left"), right: captureSide("right") },
    };
    debugLog("sidebar-host", "capture", () => ({
      left: nextBindings.left.size,
      right: nextBindings.right.size,
    }));
    return { preset, bindings: nextBindings };
  }

  private async createSidebarLeaf(
    sideRoot: unknown,
    desired: TreeLeafNode,
    tabs: unknown,
    index: number,
  ): Promise<WorkspaceLeaf> {
    const leaf = createLeafInTabs(this.ws, tabs, index);
    try {
      await this.interop.suppressSidebarActivation(() =>
        leaf.setViewState({ type: desired.viewType, state: {}, active: false } as unknown as ViewState),
      );
    } catch (err) {
      try {
        leaf.detach();
      } catch {
        // Ignore cleanup failure.
      }
      logError("sidebar-host", "failed to create sidebar leaf", () => ({ viewType: desired.viewType, error: String(err) }));
      throw err;
    }
    if (desired.viewType === "localgraph") this.scheduleCloseLocalGraphSettings(leaf);
    return leaf;
  }

  private async applyMobileDrawerSide(
    drawer: unknown,
    desiredRoot: TreeNode,
    matched: Map<TreeLeafNode, WorkspaceLeaf>,
    createLeaf: (tabs: unknown, index: number, desired: TreeLeafNode) => Promise<WorkspaceLeaf>,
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
    const actual: WorkspaceLeaf[] = [];
    for (const desired of desiredLeaves) {
      let leaf = matched.get(desired);
      if (!leaf) {
        leaf = await createLeaf(drawer, live.children.length, desired);
        matched.set(desired, leaf);
      }
      actual.push(leaf);
      if ((leaf as unknown as { parent?: unknown }).parent !== drawer) {
        (leaf as unknown as { setDimension?: (dimension: number | null) => void }).setDimension?.(null);
        live.insertChild?.(live.children.length, leaf);
      }
    }
    const desiredSet = new Set(actual);
    const finalSet = new Set(actual);
    for (const child of live.children.slice()) {
      if (finalSet.has(child)) continue;
      try {
        child.detach();
      } catch (err) {
        logError("workspace-host", "close old mobile drawer leaf failed", () => ({ error: String(err) }));
      }
    }
    for (let index = 0; index < actual.length; index += 1) {
      const target = actual[index];
      if (!target || live.children[index] === target) continue;
      if (live.children.includes(target)) live.removeChild?.(target);
      live.insertChild?.(Math.min(index, live.children.length), target);
    }
    const count = actual.length;
    const desiredCurrent = count > 0 ? Math.max(0, Math.min(count - 1, 0)) : 0;
    if (typeof live.selectTabIndex === "function") live.selectTabIndex(desiredCurrent);
    else live.currentTab = desiredCurrent;
    live.recomputeChildrenDimensions?.();
  }

  /**
   * Maps target sidebar leaf IDs onto live leaves by stable ID first, then view-type
   * occurrence, so unchanged panes can stay mounted across preset switches.
   */
  private bindSidebarLeavesByOccurrence(target: SidebarPreset, currentBindings: SidebarBindings): SidebarBindings {
    const ws = this.ws;
    const bindings: SidebarBindings = { left: new Map(), right: new Map() };
    for (const side of ["left", "right"] as const) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const liveLeaves = collectLiveLeaves(split);
      const liveSet = new Set(liveLeaves);
      const used = new Set<WorkspaceLeaf>();
      const targetLeaves = collectLeaves(target.surfaces[side].root);
      for (const targetLeaf of targetLeaves) {
        const exact = currentBindings[side].get(targetLeaf.id);
        if (!exact || !liveSet.has(exact) || used.has(exact)) continue;
        if (leafViewTypeFromLive(exact) !== targetLeaf.viewType) continue;
        bindings[side].set(targetLeaf.id, exact);
        used.add(exact);
      }
      const queues = new Map<string, WorkspaceLeaf[]>();
      for (const leaf of liveLeaves) {
        if (used.has(leaf)) continue;
        const type = leafViewTypeFromLive(leaf);
        const queue = queues.get(type) ?? [];
        queue.push(leaf);
        queues.set(type, queue);
      }
      for (const targetLeaf of targetLeaves) {
        if (bindings[side].has(targetLeaf.id)) continue;
        const match = queues.get(targetLeaf.viewType)?.shift();
        if (!match) continue;
        bindings[side].set(targetLeaf.id, match);
        used.add(match);
      }
      for (const leaf of liveLeaves) {
        if (used.has(leaf)) continue;
        bindings[side].set(randomId(), leaf);
        used.add(leaf);
      }
    }
    return bindings;
  }

  /** Checks whether a live sidebar side already matches the desired tree and matched leaves. */
  private sidebarTreeMatches(
    desired: TreeNode,
    live: unknown,
    matched: Map<TreeLeafNode, WorkspaceLeaf>,
  ): boolean {
    const node = live as {
      type?: string;
      children?: unknown[];
      currentTab?: number;
      isStacked?: boolean;
      stacked?: boolean;
      direction?: string;
      dimension?: number | null;
    } | null;
    if (isLeaf(desired)) {
      if (!node || Array.isArray(node.children)) return false;
      if (matched.get(desired) !== (live as WorkspaceLeaf)) return false;
      return leafViewTypeFromLive(live as WorkspaceLeaf) === desired.viewType;
    }
    if (!node || !Array.isArray(node.children)) return false;
    if (isTabs(desired)) {
      if (node.type !== "tabs" || desired.children.length !== node.children.length) return false;
      const desiredCurrent = Math.max(0, Math.min(desired.children.length - 1, desired.currentTab ?? 0));
      const liveCurrent = Math.max(0, Math.min(node.children.length - 1, typeof node.currentTab === "number" ? node.currentTab : 0));
      if (desiredCurrent !== liveCurrent) return false;
      const liveStacked = !!(node.isStacked !== undefined ? node.isStacked : node.stacked);
      if ((desired.stacked === true) !== liveStacked) return false;
      if (typeof desired.dimension === "number") {
        if (typeof node.dimension !== "number" || Math.abs(node.dimension - desired.dimension) >= 0.01) return false;
      }
      return desired.children.every((child, index) =>
        this.sidebarTreeMatches(child, node.children![index], matched),
      );
    }
    if (node.type !== "split" || desired.children.length !== node.children.length) return false;
    if ((desired.direction ?? "horizontal") !== node.direction) return false;
    if (typeof desired.dimension === "number") {
      if (typeof node.dimension !== "number" || Math.abs(node.dimension - desired.dimension) >= 0.01) return false;
    }
    return desired.children.every((child, index) =>
      this.sidebarTreeMatches(child, node.children![index], matched),
    );
  }

  /** Applies both sidebar surfaces with transition suppression; callers own rollback and persistence. */
  async applySidebarPreset(
    preset: SidebarPreset,
    currentBindings: SidebarBindings,
    cache?: { get(id: string): CapturedPaneState | undefined },
    options: { preserveUncachedHistory?: boolean } = {},
  ): Promise<{ bindings: SidebarBindings; failedViewTypes: string[] }> {
    const release = beginNoTransitions();
    try {
      return await this.applySidebarPresetInner(preset, currentBindings, cache, options);
    } finally {
      release();
    }
  }

  /**
   * Applies both sidebar surfaces, restores focus/cache/history, and verifies represented leaves.
   * Structural failures propagate to the manager rollback; optional cleanup stays best-effort.
   * No persistence happens here; callers commit data/native layout after this succeeds.
   */
  private async applySidebarPresetInner(
    preset: SidebarPreset,
    currentBindings: SidebarBindings,
    cache?: { get(id: string): CapturedPaneState | undefined },
    options: { preserveUncachedHistory?: boolean } = {},
  ): Promise<{ bindings: SidebarBindings; failedViewTypes: string[] }> {
    const timing = logger.isDebugEnabled();
    const timings: Record<string, number> | null = timing ? {} : null;
    const stamp = (): number => (timing ? performance.now() : 0);
    const elapsed = (since: number): number => Math.round((performance.now() - since) * 100) / 100;
    const applyStartedAt = stamp();
    const ws = this.ws;
    const mobile = isMobileDrawer(ws.leftSplit) || isMobileDrawer(ws.rightSplit);
    const target = canonicalizeSidebarPreset(preset);
    const sourceBindings = mobile ? currentBindings : this.bindSidebarLeavesByOccurrence(target, currentBindings);
    const failed = new Set<string>();
    const nextBindings: SidebarBindings = { left: new Map(), right: new Map() };
    const oldActive = ws.activeLeaf;
    const oldActiveRoot = oldActive?.getRoot?.();
    const oldActiveMain = !!oldActive && oldActiveRoot === ws.rootSplit;
    let layoutChanged = false;
    // 1. Reconcile each side, skipping a failed view creator and retrying the rest of the tree.
    for (const side of ["left", "right"] as const) {
      const sideStartedAt = stamp();
      const surface = target.surfaces[side];
      const sideRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
      const desiredFiltered = filterMissingViews(surface.root, failed, (type) => this.canCreateView(type));
      let desiredRoot: TreeSplitNode = desiredFiltered
        ? canonicalizeRoot(desiredFiltered, { sidebar: true })
        : { type: "split", direction: "horizontal", children: [] };
      const liveLeaves = collectLiveLeaves(sideRoot);
      const liveSet = new Set(liveLeaves);
      const sideBindings = new Map<string, WorkspaceLeaf>();
      for (const [id, leaf] of sourceBindings[side]) {
        if (!liveSet.has(leaf)) continue;
        sideBindings.set(id, leaf);
      }
      let desiredLeaves = collectLeaves(desiredRoot);
      const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
      for (const desired of desiredLeaves) {
        const bound = sideBindings.get(desired.id);
        if (!bound || !liveSet.has(bound)) continue;
        const liveType = leafViewTypeFromLive(bound);
        if (liveType !== desired.viewType) {
          bound.detach();
          sideBindings.delete(desired.id);
          continue;
        }
        matched.set(desired, bound);
      }
      const structural = !mobile && this.sidebarTreeMatches(desiredRoot, sideRoot, matched);
      if (timings) {
        timings[`${side}PrepareMs`] = elapsed(sideStartedAt);
        timings[`${side}LiveLeaves`] = liveLeaves.length;
        timings[`${side}DesiredLeaves`] = desiredLeaves.length;
        timings[`${side}StructuralMatch`] = structural ? 1 : 0;
      }
      const reconcileStartedAt = stamp();
      if (!structural) {
        layoutChanged = true;
        for (let attempt = 0; ; attempt += 1) {
          let failedType: string | null = null;
          const createLeaf = async (tabs: unknown, index: number, desired: TreeLeafNode) => {
            try {
              return await this.createSidebarLeaf(sideRoot, desired, tabs, index);
            } catch (err) {
              failedType = desired.viewType;
              throw err;
            }
          };
          try {
            if (isMobileDrawer(sideRoot)) {
              await this.applyMobileDrawerSide(sideRoot, desiredRoot, matched, createLeaf);
            } else {
              await reconcileTree({
                workspace: ws,
                root: sideRoot,
                desiredRoot,
                matchedLeaves: matched,
                createLeaf,
                applyDimensions: true,
                sidedockWidth: surface.width,
                requestResize: false,
              });
            }
            break;
          } catch (err) {
            if (!failedType || attempt >= desiredLeaves.length) throw err;
            failed.add(failedType);
            const omittedType = failedType;
            for (const leaf of collectLeaves(desiredRoot)) {
              if (leaf.viewType === omittedType) matched.delete(leaf);
            }
            const next = omitViewType(desiredRoot, omittedType);
            desiredRoot = next && isSplit(next)
              ? next
              : { type: "split", direction: surface.root.direction, children: next && isTabs(next) ? [next] : [] };
            desiredLeaves = collectLeaves(desiredRoot);
          }
        }
      }
      if (timings) timings[`${side}ReconcileMs`] = elapsed(reconcileStartedAt);
      const postStartedAt = stamp();
      const liveAfter = collectLiveLeaves(sideRoot);
      const reverse = new Map<WorkspaceLeaf, string>();
      for (const [id, leaf] of sideBindings) reverse.set(leaf, id);
      for (const desired of desiredLeaves) {
        const leaf = matched.get(desired);
        if (!leaf) continue;
        sideBindings.set(desired.id, leaf);
        reverse.set(leaf, desired.id);
      }
      for (const leaf of liveAfter) {
        if (reverse.has(leaf)) continue;
        const id = randomId();
        sideBindings.set(id, leaf);
        reverse.set(leaf, id);
      }
      nextBindings[side] = sideBindings;
      if (typeof surface.open === "boolean") {
        const runToggle = (toggle: () => void): void => {
          if (mobile) toggle();
          else withInstantSidedockAnimation(sideRoot, toggle);
        };
        if (surface.open && sideRoot.collapsed) {
          runToggle(() => sideRoot.expand());
          layoutChanged = true;
        } else if (!surface.open && !sideRoot.collapsed) {
          runToggle(() => sideRoot.collapse());
          layoutChanged = true;
        }
      }
      if (structural && typeof surface.width === "number") {
        const splitState = sideRoot as unknown as { size?: number };
        if (typeof splitState.size !== "number" || Math.abs(splitState.size - surface.width) >= 0.5) {
          applySidedockWidth(sideRoot as unknown as LiveNodeLike, surface.width, "root split");
          layoutChanged = true;
        }
      }
      if (timings) {
        timings[`${side}PostMs`] = elapsed(postStartedAt);
        timings[`${side}TotalMs`] = elapsed(sideStartedAt);
      }
    }
    // 2. Preserve main-note focus and restore cached cursor/scroll for represented leaves.
    const focusStartedAt = stamp();
    if (oldActiveMain && oldActive && ws.activeLeaf !== oldActive && oldActive.getRoot() === ws.rootSplit) {
      activateLeaf(ws, oldActive, true);
    } else if (ws.activeLeaf && (ws.activeLeaf.getRoot() === ws.leftSplit || ws.activeLeaf.getRoot() === ws.rightSplit)) {
      const mainLeaf = this.getMostRecentMainLeaf();
      if (mainLeaf) activateLeaf(ws, mainLeaf, true);
    }
    const allSidebarLeaves: WorkspaceLeaf[] = [
      ...collectLiveLeaves(ws.leftSplit),
      ...collectLiveLeaves(ws.rightSplit),
    ];
    for (const leaf of allSidebarLeaves) {
      if (leafViewTypeFromLive(leaf) === "localgraph") this.scheduleCloseLocalGraphSettings(leaf);
    }
    const restore = new Map<WorkspaceLeaf, CapturedPaneState>();
    for (const side of ["left", "right"] as const) {
      for (const [id, leaf] of nextBindings[side]) {
        const state = cache?.get(id);
        if (state) restore.set(leaf, state);
      }
    }
    for (const [leaf, state] of restore) restorePaneState(leaf, state, false);
    if (timings) timings.focusRestoreMs = elapsed(focusStartedAt);
    // 3. Verify represented leaves and open state before returning to the commit path.
    const verifyStartedAt = stamp();
    for (const side of ["left", "right"] as const) {
      const surface = target.surfaces[side];
      const sideRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
      if (typeof surface.open === "boolean" && sideRoot.collapsed === surface.open) {
        throw new Error(`omux: sidebar ${side} open state did not match`);
      }
      const desiredFiltered = filterMissingViews(surface.root, new Set(), (type) =>
        this.canCreateView(type) && !failed.has(type),
      );
      if (!desiredFiltered) continue;
      const desiredLeaves = collectLeaves(desiredFiltered);
      const bindings = nextBindings[side];
      const expectedLeaves = new Set<WorkspaceLeaf>();
      for (const desired of desiredLeaves) {
        const leaf = bindings.get(desired.id);
        if (!leaf || !collectLiveLeaves(sideRoot).includes(leaf)) {
          throw new Error(`omux: sidebar ${side} leaf ${desired.id} was not applied`);
        }
        expectedLeaves.add(leaf);
        if (leafViewTypeFromLive(leaf) !== desired.viewType) {
          throw new Error(`omux: sidebar ${side} leaf ${desired.id} has wrong view type`);
        }
        const cached = cache?.get(desired.id);
        if (cached || !options.preserveUncachedHistory) {
          restoreLeafHistory(leaf, cached?.history ?? null);
        }
      }
      if (collectLiveLeaves(sideRoot).some((leaf) => !expectedLeaves.has(leaf))) {
        throw new Error(`omux: sidebar ${side} apply left extra live leaves`);
      }
    }
    if (timings) timings.verifyMs = elapsed(verifyStartedAt);
    if (layoutChanged) {
      const resizeStartedAt = stamp();
      this.interop.requestResize();
      if (timings) timings.resizeMs = elapsed(resizeStartedAt);
      const saveStartedAt = stamp();
      await this.saveNativeLayout();
      if (timings) timings.saveNativeLayoutMs = elapsed(saveStartedAt);
    }
    if (timings) {
      timings.totalMs = elapsed(applyStartedAt);
      debugLog("sidebar-host", "apply timings", () => ({ ...timings }));
    }
    debugLog("sidebar-host", "apply complete", () => ({ failed: [...failed] }));
    return { bindings: nextBindings, failedViewTypes: [...failed] };
  }

  async revealSidebarPane(
    type: string,
    orderedSides: Array<"left" | "right">,
  ): Promise<boolean> {
    const ws = this.ws;
    for (const side of orderedSides) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const target = ws.getLeavesOfType(type).find((leaf) => leaf.getRoot() === split);
      if (!target) continue;
      if (split.collapsed) split.expand();
      const parent = target.parent as unknown as {
        type?: string;
        children?: WorkspaceLeaf[];
        selectTab?(leaf: WorkspaceLeaf): void;
        selectTabIndex?(index: number): void;
      };
      if (parent?.type === "tabs") {
        if (typeof parent.selectTab === "function") parent.selectTab(target);
        else if (typeof parent.selectTabIndex === "function" && Array.isArray(parent.children)) {
          const index = parent.children.indexOf(target);
          if (index >= 0) parent.selectTabIndex(index);
        }
      }
      await this.waitForLeafReady(target);
      if (type === "localgraph") this.scheduleCloseLocalGraphSettings(target);
      return true;
    }
    return false;
  }

  getSidebarBindingsEmpty(): SidebarBindings {
    return { left: new Map(), right: new Map() };
  }
}

export type { SidebarSideId };
