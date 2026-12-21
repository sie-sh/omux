import type { App, Workspace, WorkspaceLeaf, ViewState } from "obsidian";
import type { TreeLeafNode, TreeNode } from "../../types";
import { deepClone } from "../../utils";
import { walkLeaves } from "../../core/tree";
import {
  FILE_BOUND_PANE_TYPES,
  SIDEBAR_COMPARE_OPTIONAL,
  compareSidebarPresets,
  migrateSidebarPreset,
  planSidebarApply,
  selectedSidebarLeaves,
  type SidebarApplyOptions,
  type SidebarPreset,
  type SidebarSideId,
} from "../../core/sidebars";
import { collectLeaves } from "../../core/tree";
import { restorePaneScrolls, type CapturedPaneState } from "../pane-state";
import { debugLog } from "../../debug";
import {
  activateLeaf,
  collectLiveLeaves,
  createLeafInTabs,
  reconcileTree,
} from "../reconcile";
import { captureSidebarPreset } from "./capture";
import { WorkspaceInterop } from "./interop";
import { SidebarPaneCache } from "./pane-cache";

function leafViewType(leaf: WorkspaceLeaf): string {
  try {
    return leaf.view?.getViewType?.() ?? leaf.getViewState?.().type ?? "";
  } catch {
    return "";
  }
}

function activeFilePathOf(ws: Workspace): string | undefined {
  let activeFilePath = ws.getActiveFile()?.path;
  if (activeFilePath) return activeFilePath;
  for (const leaf of collectLiveLeaves(ws.rootSplit)) {
    const view = leaf.view;
    if (!view || typeof view !== "object" || !("file" in view)) continue;
    const file = view.file;
    if (file && typeof file === "object" && "path" in file && typeof file.path === "string") {
      activeFilePath = file.path;
      break;
    }
  }
  return activeFilePath;
}

function buildMatchedLeaves(
  desiredRoot: TreeNode,
  matchIndices: number[],
  liveLeaves: WorkspaceLeaf[],
): Map<TreeLeafNode, WorkspaceLeaf> {
  const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
  collectLeaves(desiredRoot).forEach((desired, index) => {
    const liveIndex = matchIndices[index];
    if (liveIndex === undefined || liveIndex < 0) return;
    const liveLeaf = liveLeaves[liveIndex];
    if (liveLeaf) matched.set(desired, liveLeaf);
  });
  return matched;
}

function indexLeafOccurrences(
  root: TreeNode,
  occurrenceByLeaf: Map<TreeLeafNode, number>,
): void {
  const counts = new Map<string, number>();
  walkLeaves(root, (leaf) => {
    const occurrence = counts.get(leaf.viewType) ?? 0;
    occurrenceByLeaf.set(leaf, occurrence);
    counts.set(leaf.viewType, occurrence + 1);
  });
}

function presetCurrentTab(node: TreeNode | null): number {
  if (!node) return 0;
  if (node.type === "tabs") return typeof node.currentTab === "number" ? node.currentTab : 0;
  if (node.type === "split") {
    for (const child of node.children) {
      if (child.type === "tabs") return typeof child.currentTab === "number" ? child.currentTab : 0;
    }
  }
  return 0;
}

function isMobileDrawer(root: unknown): boolean {
  return !!root && typeof root === "object" && (root as { type?: string }).type === "mobile-drawer";
}

export class SidebarApplier {
  readonly interop: WorkspaceInterop;
  private readonly paneCache = new SidebarPaneCache();

  constructor(private app: App, interop?: WorkspaceInterop) {
    this.interop = interop ?? new WorkspaceInterop(app);
  }

  private get ws(): Workspace {
    return this.app.workspace;
  }

  capture(): SidebarPreset {
    return captureSidebarPreset(this.ws);
  }

  private async loadDeferredLeaf(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await leaf.loadIfDeferred?.();
    } catch (err) {
      console.error("omux: failed to load deferred sidebar leaf", err);
    }
    const deadline = Date.now() + 5000;
    let working = "working" in leaf && leaf.working === true;
    while (working && Date.now() < deadline) {
      const { promise, resolve } = Promise.withResolvers<void>();
      window.setTimeout(resolve, 10);
      await promise;
      working = "working" in leaf && leaf.working === true;
    }
  }

  private async applyMobileDrawerSide(
    drawer: unknown,
    desiredRoot: TreeNode,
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
      ? Math.max(0, Math.min(count - 1, presetCurrentTab(desiredRoot)))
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

  async apply(
    preset: SidebarPreset,
    options: SidebarApplyOptions = {},
  ): Promise<boolean> {
    const ws = this.ws;
    const applyDimensions = options.applyDimensions !== false;
    const comparePolicy = options.comparePolicy ?? SIDEBAR_COMPARE_OPTIONAL;
    debugLog("sidebar-applier", "apply start", () => ({
      applyDimensions,
      comparePolicy,
      focusIntent: options.focusIntent ?? "auto",
      leftOpen: typeof preset.left.open === "boolean" ? preset.left.open : undefined,
      rightOpen: typeof preset.right.open === "boolean" ? preset.right.open : undefined,
    }));
    this.interop.cancelFocusGuard();
    try {
      const target = migrateSidebarPreset(preset);
      const oldActive = ws.activeLeaf;
      const oldActiveRoot = oldActive?.getRoot?.();
      const activeSide: SidebarSideId | null =
        oldActiveRoot === ws.leftSplit ? "left" : oldActiveRoot === ws.rightSplit ? "right" : null;
      const activeIsMain = !!oldActive && oldActiveRoot === ws.rootSplit;
      const liveLeavesBySide: Record<SidebarSideId, WorkspaceLeaf[]> = {
        left: collectLiveLeaves(ws.leftSplit),
        right: collectLiveLeaves(ws.rightSplit),
      };
      const liveViewTypes: Record<SidebarSideId, string[]> = {
        left: liveLeavesBySide.left.map(leafViewType),
        right: liveLeavesBySide.right.map(leafViewType),
      };
      const plan = planSidebarApply({
        desired: target,
        liveOpen: { left: !ws.leftSplit.collapsed, right: !ws.rightSplit.collapsed },
        liveViewTypes,
        activeSide,
        activeIsMain,
        focusIntent: options.focusIntent ?? "auto",
      });
      debugLog("sidebar-applier", "plan", () => ({
        liveViewTypes,
        matches: plan.matches,
        openActions: plan.openActions,
        effectiveOpen: plan.effectiveOpen,
        focus: plan.focus,
        activeSide,
        activeIsMain,
      }));
      const prepared = this.paneCache.prepare(ws, { left: ws.leftSplit, right: ws.rightSplit });
      debugLog("sidebar-applier", "pane cache prepared", () => ({
        defaults: Object.keys(prepared.defaults),
        capturedLeaves: prepared.capturedByLeaf.size,
        cachedSlots: {
          left: [...prepared.cachedSlots.left.entries()].map(([type, slots]) => [type, slots.length]),
          right: [...prepared.cachedSlots.right.entries()].map(([type, slots]) => [type, slots.length]),
        },
      }));
      const activeFilePath = activeFilePathOf(ws);
      const occurrenceByLeaf = new Map<TreeLeafNode, number>();
      indexLeafOccurrences(plan.roots.left, occurrenceByLeaf);
      indexLeafOccurrences(plan.roots.right, occurrenceByLeaf);

      const matchedLeft = buildMatchedLeaves(plan.roots.left, plan.matches.left, liveLeavesBySide.left);
      const matchedRight = buildMatchedLeaves(plan.roots.right, plan.matches.right, liveLeavesBySide.right);
      const createdCaptures = new Map<WorkspaceLeaf, CapturedPaneState>();
      const movedLeaves = new Set<WorkspaceLeaf>();
      const markMoved = (leaf: WorkspaceLeaf): void => {
        movedLeaves.add(leaf);
      };

      const makeCreateLeaf = (side: SidebarSideId) => {
        return async (tabs: unknown, index: number, desired: TreeLeafNode): Promise<WorkspaceLeaf> => {
          const viewType = desired.viewType || "empty";
          const occurrence = occurrenceByLeaf.get(desired) ?? 0;
          const cachedSlot = prepared.cachedSlots[side].get(viewType)?.[occurrence];
          let state: Record<string, unknown>;
          let stateSource = "empty";
          if (cachedSlot) {
            state = deepClone(cachedSlot.state);
            stateSource = "cached-slot";
          } else if (prepared.defaults[viewType]) {
            state = deepClone(prepared.defaults[viewType] as Record<string, unknown>);
            stateSource = "default";
          } else {
            state = {};
          }
          if (FILE_BOUND_PANE_TYPES.has(viewType)) {
            if (activeFilePath) state.file = activeFilePath;
            else delete state.file;
          }
          const leaf = createLeafInTabs(ws, tabs, index);
          try {
            await this.interop.suppressSidebarActivation(() =>
              leaf.setViewState(
                { type: viewType, state, active: false } as unknown as ViewState,
                cachedSlot?.capture?.ephemeral,
              ),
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
          debugLog("sidebar-applier", "create leaf", () => ({
            side,
            viewType,
            occurrence,
            stateSource,
            hasCapture: !!cachedSlot?.capture,
            fileBound: FILE_BOUND_PANE_TYPES.has(viewType),
          }));
          return leaf;
        };
      };

      const createLeft = makeCreateLeaf("left");
      const createRight = makeCreateLeaf("right");
      if (isMobileDrawer(ws.leftSplit)) {
        await this.applyMobileDrawerSide(ws.leftSplit, plan.roots.left, matchedLeft, createLeft, markMoved);
      } else {
        await reconcileTree({
          workspace: ws,
          root: ws.leftSplit,
          desiredRoot: plan.roots.left,
          matchedLeaves: matchedLeft,
          createLeaf: createLeft,
          onMovedLeaf: markMoved,
          applyDimensions,
          sidedockWidth: target.left.width,
        });
      }
      if (isMobileDrawer(ws.rightSplit)) {
        await this.applyMobileDrawerSide(ws.rightSplit, plan.roots.right, matchedRight, createRight, markMoved);
      } else {
        await reconcileTree({
          workspace: ws,
          root: ws.rightSplit,
          desiredRoot: plan.roots.right,
          matchedLeaves: matchedRight,
          createLeaf: createRight,
          onMovedLeaf: markMoved,
          applyDimensions,
          sidedockWidth: target.right.width,
        });
      }

      for (const side of ["left", "right"] as const) {
        const desiredOpen = target[side].open;
        if (typeof desiredOpen !== "boolean") continue;
        const root = side === "left" ? ws.leftSplit : ws.rightSplit;
        if (desiredOpen && root.collapsed) root.expand();
        else if (!desiredOpen && !root.collapsed) root.collapse();
      }

      if (plan.focus === "restore-sidebar" && activeSide) {
        const sideRoot = activeSide === "left" ? ws.leftSplit : ws.rightSplit;
        const desiredSide = plan.roots[activeSide];
        const matchedSide = activeSide === "left" ? matchedLeft : matchedRight;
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
      } else if (plan.focus === "focus-main") {
        const mainLeaf = ws.getMostRecentLeaf(ws.rootSplit);
        if (mainLeaf) activateLeaf(ws, mainLeaf, true);
      } else if (
        plan.focus === "preserve-main" &&
        oldActive &&
        ws.activeLeaf !== oldActive &&
        oldActive.getRoot() === ws.rootSplit
      ) {
        activateLeaf(ws, oldActive, true);
      }

      for (const leaf of movedLeaves) {
        const captured = prepared.capturedByLeaf.get(leaf);
        if (captured) restorePaneScrolls(leaf, captured);
      }
      for (const [leaf, captured] of createdCaptures) restorePaneScrolls(leaf, captured);

      this.interop.requestResize();
      const actual = this.capture();
      const verified = compareSidebarPresets(actual, target, comparePolicy);
      debugLog("sidebar-applier", "verify", () => ({
        verified,
        actualOpen: { left: actual.left.open, right: actual.right.open },
        targetOpen: { left: target.left.open, right: target.right.open },
        movedLeaves: movedLeaves.size,
        createdLeaves: createdCaptures.size,
      }));
      if (!verified) {
        console.error("omux: sidebar layout did not match preset after apply");
        return false;
      }
      ws.requestSaveLayout();
      if (plan.focus === "preserve-main" && oldActive && activeIsMain) {
        this.interop.installFocusGuard(oldActive);
      }
      debugLog("sidebar-applier", "apply success", () => ({ focus: plan.focus, openActions: plan.openActions }));
      return true;
    } catch (err) {
      console.error("omux: failed to apply sidebar preset", err);
      debugLog("sidebar-applier", "apply threw", () => ({ error: String(err) }));
      return false;
    }
  }

  async revealPane(
    type: string,
    orderedSides: Array<"left" | "right">,
  ): Promise<boolean> {
    const ws = this.ws;
    debugLog("sidebar-applier", "reveal pane", () => ({ type, orderedSides }));
    for (const side of orderedSides) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const matches = ws.getLeavesOfType(type).filter((leaf) => leaf.getRoot() === split);
      const target = matches[0];
      if (!target) continue;
      if (split.collapsed) split.expand();
      const parent = target.parent as unknown as {
        type?: string;
        children?: WorkspaceLeaf[];
        selectTabIndex?(index: number): void;
        selectTab?(leaf: WorkspaceLeaf): void;
      };
      if (parent?.type === "tabs") {
        if (typeof parent.selectTab === "function") parent.selectTab(target);
        else if (typeof parent.selectTabIndex === "function" && Array.isArray(parent.children)) {
          const index = parent.children.indexOf(target);
          if (index >= 0) parent.selectTabIndex(index);
        }
      }
      await this.loadDeferredLeaf(target);
      debugLog("sidebar-applier", "reveal pane success", () => ({ type, side, matches: matches.length }));
      return true;
    }
    debugLog("sidebar-applier", "reveal pane miss", () => ({ type }));
    return false;
  }
}
