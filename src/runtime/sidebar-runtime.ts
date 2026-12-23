import type { WorkspaceLeaf } from "obsidian";
import type { OmuxSettings, SidebarPreset } from "../base/data";
import type { PaneOption, PaneVisual } from "../base/tree";
import { applySidebarCapturePolicy } from "../core/sidebars";
import { collectLeaves } from "../core/tree";
import type { ObsidianHost, SidebarBindings } from "../host/obsidian-host";
import { capturePaneState } from "../host/pane-state";
import { LeafCache } from "../state/leaf-cache";

export interface CapturedSidebar {
  preset: SidebarPreset;
  raw: SidebarPreset;
  bindings: SidebarBindings;
}

/**
 * Owns sidebar live bindings, pane cache, applying/live-preset status, and host capture/apply/restore.
 * Document policy and timers remain in the controller; this class never reads or mutates OmuxData.
 */
export class SidebarRuntime {
  bindings: SidebarBindings;
  cache = new LeafCache();
  applying = false;
  lastApplyAt = 0;
  livePreset: string | null = null;
  saveTimer: number | null = null;

  constructor(private host: ObsidianHost) {
    this.bindings = host.getSidebarBindingsEmpty();
  }

  emptyBindings(): SidebarBindings {
    return this.host.getSidebarBindingsEmpty();
  }

  snapshotBindings(): SidebarBindings {
    return { left: new Map(this.bindings.left), right: new Map(this.bindings.right) };
  }

  scheduleAutosave(callback: () => void, delay = 150): void {
    this.cancelSaveTimer();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      callback();
    }, delay);
  }

  cancelSaveTimer(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  snapshot(): { cache: LeafCache; bindings: SidebarBindings; livePreset: string | null } {
    return { cache: this.cache.clone(), bindings: this.snapshotBindings(), livePreset: this.livePreset };
  }

  restoreSnapshot(snapshot: { cache: LeafCache; bindings: SidebarBindings }): void {
    this.cache.replaceWith(snapshot.cache);
    this.bindings = { left: new Map(snapshot.bindings.left), right: new Map(snapshot.bindings.right) };
  }

  captureCurrent(settings: OmuxSettings | undefined, deep = true): CapturedSidebar {
    const captured = this.host.captureSidebarPreset(this.bindings);
    this.bindings = captured.bindings;
    if (deep) {
      for (const side of ["left", "right"] as const) {
        for (const [id, leaf] of captured.bindings[side]) this.cache.set(id, capturePaneState(leaf));
      }
    }
    return {
      preset: applySidebarCapturePolicy(captured.preset, settings),
      raw: captured.preset,
      bindings: captured.bindings,
    };
  }

  bindLiveToTarget(target: SidebarPreset, live: CapturedSidebar): SidebarBindings {
    const bindings: SidebarBindings = { left: new Map(live.bindings.left), right: new Map(live.bindings.right) };
    for (const side of ["left", "right"] as const) {
      const queues = new Map<string, Array<{ liveId: string; leaf: WorkspaceLeaf }>>();
      for (const leaf of collectLeaves(live.raw.surfaces[side].root)) {
        const bound = bindings[side].get(leaf.id);
        if (!bound) continue;
        const queue = queues.get(leaf.viewType) ?? [];
        queue.push({ liveId: leaf.id, leaf: bound });
        queues.set(leaf.viewType, queue);
      }
      for (const targetLeaf of collectLeaves(target.surfaces[side].root)) {
        const queue = queues.get(targetLeaf.viewType);
        if (!queue?.length) continue;
        const match = queue.shift()!;
        if (match.liveId !== targetLeaf.id) bindings[side].delete(match.liveId);
        bindings[side].set(targetLeaf.id, match.leaf);
      }
    }
    return bindings;
  }

  async applyPreset(preset: SidebarPreset, options: { preserveUncachedHistory?: boolean } = {}): Promise<string[]> {
    this.livePreset = null;
    this.applying = true;
    try {
      const result = await this.host.applySidebarPreset(preset, this.bindings, this.cache, options);
      this.bindings = result.bindings;
      this.lastApplyAt = Date.now();
      return result.failedViewTypes;
    } finally {
      this.applying = false;
    }
  }

  async restoreLive(preset: SidebarPreset, bindings: SidebarBindings): Promise<boolean> {
    const wasApplying = this.applying;
    this.applying = true;
    try {
      const result = await this.host.applySidebarPreset(preset, bindings, this.cache);
      this.bindings = result.bindings;
      this.lastApplyAt = Date.now();
      return result.failedViewTypes.length === 0;
    } catch {
      return false;
    } finally {
      this.applying = wasApplying;
    }
  }

  scanPaneVisuals(): void {
    this.host.scanPaneVisuals();
  }

  getPaneVisuals(): Record<string, PaneOption> {
    return this.host.getPaneVisuals();
  }

  getAvailablePanes(): PaneOption[] {
    return this.host.getAvailablePanes();
  }

  mergePaneVisuals(raw: Record<string, PaneVisual> | undefined): void {
    this.host.mergePaneVisuals(raw);
  }

  revealSidebarPane(type: string, sides: Array<"left" | "right">): Promise<boolean> {
    return this.host.revealSidebarPane(type, sides);
  }

  saveNativeLayout(): Promise<void> {
    return this.host.saveNativeLayout();
  }

  cancelFocusGuard(): void {
    this.host.cancelFocusGuard();
  }

  getMostRecentMainLeaf(): ReturnType<ObsidianHost["getMostRecentMainLeaf"]> {
    return this.host.getMostRecentMainLeaf();
  }

  installFocusGuard(leaf: Parameters<ObsidianHost["installFocusGuard"]>[0]): void {
    this.host.installFocusGuard(leaf);
  }
}
