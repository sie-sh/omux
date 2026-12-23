import { Notice, Platform } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import type { OmuxSettings, SidebarPreset } from "../base/data";
import type { PaneOption, SurfaceLayout } from "../base/tree";
import { deepClone, hasOwn, isUnsafeRecordKey, swapRecordKeys, uniqueName } from "../core/utils";
import { swapNeighbor, type SwapDirection } from "../core/order";
import { collectLeaves } from "../core/tree";
import {
  appendSidebarPane,
  applySidebarCapturePolicy,
  collectSidebarViewTypes,
  emptySidebarPreset,
  mergePaneVisuals,
  paneLabel,
  presetHasSidebarPane,
  sidebarTreeContainsType,
  type SidebarSideId,
} from "../core/sidebars";
import { CycleQueue } from "../core/cycle-queue";
import type { ObsidianHost, SidebarBindings } from "../host/obsidian-host";
import { capturePaneState } from "../host/pane-state";
import { LeafCache } from "../state/leaf-cache";
import type { DocumentStore } from "../app/document-store";
import type { OperationCoordinator } from "../app/operation-coordinator";
import { reportError } from "../errors";
import { debugLog, logError, logger } from "../logging";

function sideOf(preset: SidebarPreset, side: SidebarSideId): SurfaceLayout {
  return preset.surfaces[side];
}

function isPresetEmpty(preset: SidebarPreset): boolean {
  return preset.surfaces.left.root.children.length === 0 && preset.surfaces.right.root.children.length === 0;
}

export class SidebarController {
  private bindings: SidebarBindings;
  private paneCache = new LeafCache();
  private applying = false;
  private saveTimer: number | null = null;
  private lastApplyAt = 0;
  private livePreset: string | null = null;
  private readonly cycleQueue: CycleQueue;

  constructor(
    private host: ObsidianHost,
    private store: DocumentStore,
    private coordinator: OperationCoordinator,
    private onChange: () => void,
    private isReady: () => boolean = () => true,
    private onActivePlanned?: (name: string | null) => void,
  ) {
    this.bindings = host.getSidebarBindingsEmpty();
    this.cycleQueue = new CycleQueue({
      getNames: () => this.presetNames,
      getActive: () => this.activePresetName,
      run: (name) => this.select(name),
      isBusy: () => this.applying,
    });
  }

  get isApplying(): boolean { return this.applying; }
  get activePresetName(): string { return Platform.isMobile ? "mobile" : this.store.get().sidebars?.active ?? ""; }
  get presetNames(): string[] { return Object.keys(this.store.get().sidebars?.presets ?? {}); }

  get recentPresetNames(): string[] {
    const state = this.store.get();
    const names = this.presetNames;
    const stored = Array.isArray(state.sidebars?.recent) ? state.sidebars.recent : [];
    const out: string[] = [];
    for (const name of stored) if (names.includes(name) && !out.includes(name)) out.push(name);
    for (const name of names) if (!out.includes(name)) out.push(name);
    return out;
  }

  getPreset(name: string): SidebarPreset | undefined { return this.store.get().sidebars?.presets[name]; }

  getPresetViews(name: string): { left: string[]; right: string[] } {
    const preset = this.getPreset(name);
    return {
      left: collectSidebarViewTypes(preset?.surfaces.left.root),
      right: collectSidebarViewTypes(preset?.surfaces.right.root),
    };
  }

  getAvailablePanes(): PaneOption[] { return this.host.getAvailablePanes(); }
  getPaneVisuals(): Record<string, PaneOption> { return this.host.getPaneVisuals(); }
  paneLabel(type: string): string { return paneLabel(type); }
  getUniqueSidebarPanes(): boolean { return this.store.get().settings?.uniqueSidebarPanes !== false; }
  getSaveSidebarWidth(): boolean { return this.store.get().settings?.saveSidebarWidth === true; }
  getCaptureSidebarOpenState(): boolean { return this.store.get().settings?.captureSidebarOpenState !== false; }
  presetHasType(preset: SidebarPreset | undefined, type: string): boolean { return presetHasSidebarPane(preset, type); }

  getOrderedSides(): Array<"left" | "right"> {
    const state = this.store.get();
    const recency = Array.isArray(state.sidebarSideRecency) ? state.sidebarSideRecency : [];
    const out: Array<"left" | "right"> = [];
    for (const side of recency) if ((side === "left" || side === "right") && !out.includes(side)) out.push(side);
    for (const side of ["right", "left"] as const) if (!out.includes(side)) out.push(side);
    return out;
  }

  private recentPaneTypes(): string[] {
    const state = this.store.get();
    const available = this.getAvailablePanes().map((pane) => pane.type);
    const stored = Array.isArray(state.paneRecency) ? state.paneRecency : [];
    const out: string[] = [];
    for (const type of stored) if (available.includes(type) && !out.includes(type)) out.push(type);
    for (const type of available) if (!out.includes(type)) out.push(type);
    return out;
  }

  getOrderedAvailablePanes(sortMode: "recent" | "alphabetical"): PaneOption[] {
    const available = this.getAvailablePanes();
    if (sortMode === "alphabetical") return [...available].sort((a, b) => a.label.localeCompare(b.label));
    const byType = new Map(available.map((pane) => [pane.type, pane]));
    return this.recentPaneTypes().map((type) => byType.get(type)).filter((pane): pane is PaneOption => !!pane);
  }

  private touchPaneRecent(type: string): void {
    if (!type) return;
    const state = this.store.get();
    const ordered = this.recentPaneTypes();
    if (!ordered.includes(type)) ordered.unshift(type);
    state.paneRecency = [type, ...ordered.filter((item) => item !== type)];
  }

  private touchPresetRecent(name: string): void {
    const sidebars = this.store.get().sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return;
    sidebars.recent = [name, ...this.recentPresetNames.filter((item) => item !== name)];
  }

  private recordPaneVisuals(): boolean {
    this.host.scanPaneVisuals();
    const state = this.store.get();
    const { visuals, changed } = mergePaneVisuals(state.paneVisuals, this.host.getPaneVisuals());
    if (changed) state.paneVisuals = visuals;
    return changed;
  }

  refreshPaneVisuals(): void {
    if (!this.isReady()) {
      this.host.scanPaneVisuals();
      return;
    }
    void this.coordinator.run({
      description: "save pane visuals",
      source: "sidebar",
      apply: () => { this.recordPaneVisuals(); },
    }).catch((err) => reportError("Failed to save pane visuals.", "sidebar", "pane visuals persist failed", { error: String(err) }));
  }

  async reorderPane(type: string, neighborType: string): Promise<void> {
    if (Platform.isMobile || type === neighborType) return;
    await this.coordinator.run({
      description: "reorder panes",
      source: "sidebar",
      apply: () => {
        const state = this.store.get();
        const ordered = this.recentPaneTypes();
        const first = ordered.indexOf(type), second = ordered.indexOf(neighborType);
        if (first < 0 || second < 0) return;
        [ordered[first], ordered[second]] = [ordered[second] as string, ordered[first] as string];
        state.paneRecency = ordered;
      },
      onSuccess: () => this.onChange(),
    });
  }

  private async updateSetting(patch: Partial<OmuxSettings>): Promise<void> {
    if (Platform.isMobile) return;
    await this.coordinator.run({
      description: "save sidebar setting",
      source: "sidebar",
      apply: () => {
        const state = this.store.get();
        state.settings = { ...(state.settings ?? {}), ...patch };
      },
    });
  }
  async setUniqueSidebarPanes(value: boolean): Promise<void> { await this.updateSetting({ uniqueSidebarPanes: value }); }
  async setSaveSidebarWidth(value: boolean): Promise<void> { await this.updateSetting({ saveSidebarWidth: value }); }
  async setCaptureSidebarOpenState(value: boolean): Promise<void> { await this.updateSetting({ captureSidebarOpenState: value }); }

  findPresetWithPane(type: string, excludeName?: string): string | undefined {
    if (Platform.isMobile) return undefined;
    return this.recentPresetNames.find((name) => name !== excludeName && this.presetHasType(this.getPreset(name), type));
  }

  private captureCurrent(options: { deep?: boolean } = {}): { preset: SidebarPreset; raw: SidebarPreset; bindings: SidebarBindings } {
    const captured = this.host.captureSidebarPreset(this.bindings);
    this.bindings = captured.bindings;
    if (options.deep !== false) {
      for (const side of ["left", "right"] as const) {
        for (const [id, leaf] of captured.bindings[side]) this.paneCache.set(id, capturePaneState(leaf));
      }
    }
    return {
      preset: applySidebarCapturePolicy(captured.preset, this.store.get().settings),
      raw: captured.preset,
      bindings: captured.bindings,
    };
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); this.saveTimer = null; }
  }

  private captureActivePreset(): SidebarPreset {
    const captured = this.captureCurrent();
    const state = this.store.get();
    if (Platform.isMobile) {
      if (state.sidebars) state.sidebars.mobile = captured.preset;
    } else if (state.sidebars?.active) {
      state.sidebars.presets[state.sidebars.active] = captured.preset;
    }
    return captured.preset;
  }

  private bindLiveToTarget(target: SidebarPreset, live: { preset: SidebarPreset; bindings: SidebarBindings }): SidebarBindings {
    const bindings: SidebarBindings = { left: new Map(live.bindings.left), right: new Map(live.bindings.right) };
    for (const side of ["left", "right"] as const) {
      const queues = new Map<string, Array<{ liveId: string; leaf: WorkspaceLeaf }>>();
      for (const leaf of collectLeaves(live.preset.surfaces[side].root)) {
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

  private async applyPresetObject(preset: SidebarPreset, label: string, options: { preserveUncachedHistory?: boolean } = {}): Promise<string[]> {
    this.clearSaveTimer();
    this.livePreset = null;
    this.applying = true;
    try {
      const result = await this.host.applySidebarPreset(preset, this.bindings, this.paneCache, options);
      this.bindings = result.bindings;
      this.lastApplyAt = Date.now();
      if (result.failedViewTypes.length > 0) new Notice(`Could not open sidebar panes: ${result.failedViewTypes.join(", ")}`);
      debugLog("sidebar", "apply complete", () => ({ label, failed: result.failedViewTypes }));
      return result.failedViewTypes;
    } finally {
      this.applying = false;
      this.recordPaneVisuals();
    }
  }

  private async restoreLivePreset(preset: SidebarPreset, bindings: SidebarBindings): Promise<boolean> {
    this.clearSaveTimer();
    const wasApplying = this.applying;
    this.applying = true;
    try {
      const result = await this.host.applySidebarPreset(preset, bindings, this.paneCache);
      this.bindings = result.bindings;
      this.lastApplyAt = Date.now();
      return result.failedViewTypes.length === 0;
    } catch (err) {
      logError("sidebar", "restore live preset failed", () => ({ error: String(err) }));
      return false;
    } finally {
      this.applying = wasApplying;
    }
  }

  private async applyCurrentPreset(): Promise<void> {
    const active = this.activePresetName;
    const preset = Platform.isMobile ? this.store.get().sidebars?.mobile : this.getPreset(active);
    if (preset) this.livePreset = (await this.applyPresetObject(preset, active)).length === 0 ? active : null;
  }

  async initialize(options: { deferCommit?: boolean; fresh?: boolean } = {}): Promise<void> {
    await this.coordinator.run({
      description: "initialize sidebar presets",
      source: "sidebar",
      commit: options.deferCommit !== true,
      apply: async () => {
        const state = this.store.get();
        this.livePreset = null;
        this.host.mergePaneVisuals(state.paneVisuals);
        this.recordPaneVisuals();
        if (options.fresh) {
          this.paneCache.clear();
          this.bindings = this.host.getSidebarBindingsEmpty();
        }
        if (Platform.isMobile) {
          const current = this.captureCurrent({ deep: false });
          const existing = state.sidebars?.mobile;
          if (!existing || isPresetEmpty(existing)) {
            state.sidebars = {
              active: state.sidebars?.active ?? "",
              presets: state.sidebars?.presets ?? {},
              recent: state.sidebars?.recent,
              mobile: current.preset,
            };
            this.livePreset = "mobile";
            return;
          }
          this.bindings = this.bindLiveToTarget(existing, current);
          try {
            const failed = await this.applyPresetObject(existing, "mobile", { preserveUncachedHistory: true });
            this.livePreset = failed.length === 0 ? "mobile" : null;
          } catch (err) {
            await this.restoreLivePreset(current.raw, current.bindings);
            this.livePreset = null;
            reportError("Failed to restore mobile sidebar preset.", "sidebar", "initialize mobile failed", { error: String(err) });
          }
          return;
        }
        if (!state.sidebars || !state.sidebars.active || this.presetNames.length === 0) {
          const name = "default";
          const current = this.captureCurrent({ deep: false });
          state.sidebars = {
            active: name,
            presets: { ...(state.sidebars?.presets ?? {}), [name]: current.preset },
            recent: [name],
            ...(state.sidebars?.mobile ? { mobile: state.sidebars.mobile } : {}),
          };
          this.livePreset = name;
          return;
        }
        const active = state.sidebars.active;
        const target = this.getPreset(active);
        if (!target) return;
        const current = this.captureCurrent({ deep: false });
        this.bindings = this.bindLiveToTarget(target, current);
        try {
          const failed = await this.applyPresetObject(target, active, { preserveUncachedHistory: true });
          if (failed.length === 0) {
            this.livePreset = active;
            this.touchPresetRecent(active);
          }
        } catch (err) {
          // Never rewrite the saved preset from restored live fallback; fail closed on this load.
          await this.restoreLivePreset(current.raw, current.bindings);
          this.livePreset = null;
          reportError(`Failed to restore sidebar preset "${active}".`, "sidebar", "initialize apply failed", { error: String(err) });
        }
      },
      onSuccess: () => this.onChange(),
    });
  }

  onLayoutChange(): void {
    if (this.applying) return;
    const active = this.activePresetName;
    if (!active || this.livePreset !== active) return;
    if (Date.now() - this.lastApplyAt < 120) return;
    this.clearSaveTimer();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveCurrentLayout().catch((err) => {
        reportError("Failed to autosave sidebar preset.", "sidebar", "autosave failed", { error: String(err) });
      });
    }, 150);
  }

  private saveCurrentLayout(): Promise<void> {
    return this.coordinator.run({
      description: "autosave sidebar preset",
      source: "sidebar",
      mirror: () => this.host.saveNativeLayout(),
      apply: () => {
        if (this.applying) return;
        this.recordPaneVisuals();
        const active = this.activePresetName;
        if (!active || this.livePreset !== active) return;
        const current = this.captureCurrent();
        const state = this.store.get();
        if (!state.sidebars) return;
        const target = Platform.isMobile ? state.sidebars.mobile : state.sidebars.presets[active];
        if (JSON.stringify(target) === JSON.stringify(current.preset)) return;
        if (Platform.isMobile) state.sidebars.mobile = current.preset;
        else state.sidebars.presets[active] = current.preset;
      },
    });
  }

  onUnload(): void {
    this.host.cancelFocusGuard();
    this.clearSaveTimer();
    void this.coordinator.run({
      description: "save sidebar state",
      source: "sidebar",
      mirror: () => this.host.saveNativeLayout(),
      failureResult: () => undefined,
      apply: () => {
        if (!this.applying && this.livePreset === this.activePresetName) this.captureActivePreset();
      },
    }).catch((err) => {
      reportError("Failed to save sidebar state on unload.", "sidebar", "unload save failed", { error: String(err) });
    });
  }

  async select(name: string, options: { captureCurrent?: boolean } = {}): Promise<boolean> {
    if (Platform.isMobile) return false;
    const sidebars = this.store.get().sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
    if (sidebars.active === name && this.livePreset === name) return true;
    const target = this.getPreset(name);
    if (!target) return false;
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousActive = sidebars.active;
    const sameActive = previousActive === name;
    const capturePrevious = options.captureCurrent !== false && !sameActive && previousLivePreset === previousActive;
    const mainLeaf = this.host.getMostRecentMainLeaf();
    this.host.cancelFocusGuard();
    this.clearSaveTimer();
    const previousRaw = this.captureCurrent();
    this.onActivePlanned?.(name);
    return this.coordinator.run({
      description: `switch to sidebar preset "${name}"`,
      source: "sidebar",
      details: () => ({ name }),
      failureResult: () => false,
      apply: async () => {
        const before = this.store.get().sidebars!;
        if (capturePrevious) before.presets[previousActive] = previousRaw.preset;
        const failed = await this.applyPresetObject(target, name);
        const latest = this.store.get().sidebars;
        if (!latest || !hasOwn(latest.presets, name)) throw new Error("omux: target sidebar preset disappeared during apply");
        latest.active = name;
        this.livePreset = failed.length === 0 ? name : null;
        this.touchPresetRecent(name);
        return true;
      },
      verify: () => {
        if (this.store.get().sidebars?.active !== name) throw new Error("omux: sidebar active state did not commit");
      },
      restore: async () => {
        this.paneCache.replaceWith(previousCache);
        this.bindings = { left: new Map(previousBindings.left), right: new Map(previousBindings.right) };
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
      onSuccess: () => {
        if (mainLeaf && !Platform.isMobile) this.host.installFocusGuard(mainLeaf);
        this.onChange();
      },
      onFailure: () => {
        this.onActivePlanned?.(null);
        this.onChange();
      },
    });
  }

  async create(rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    const name = rawName.trim();
    const state = this.store.get();
    if (!name || isUnsafeRecordKey(name) || !state.sidebars) return false;
    if (hasOwn(state.sidebars.presets, name)) { new Notice(`Sidebar preset "${name}" already exists.`); return false; }
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousActive = state.sidebars.active;
    const capturePrevious = previousLivePreset === previousActive;
    this.clearSaveTimer();
    const previousRaw = this.captureCurrent();
    const preset = emptySidebarPreset();
    this.onActivePlanned?.(name);
    return this.coordinator.run({
      description: `create sidebar preset "${name}"`,
      source: "sidebar",
      failureResult: () => false,
      apply: async () => {
        const before = this.store.get().sidebars!;
        if (capturePrevious) before.presets[previousActive] = previousRaw.preset;
        const failed = await this.applyPresetObject(preset, name);
        const latest = this.store.get().sidebars!;
        latest.presets[name] = preset;
        latest.active = name;
        this.livePreset = failed.length === 0 ? name : null;
        this.touchPresetRecent(name);
        return true;
      },
      restore: async () => {
        this.paneCache.replaceWith(previousCache);
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
      onSuccess: () => { this.onChange(); new Notice(`Created sidebar preset "${name}"`); },
      onFailure: () => { this.onActivePlanned?.(null); this.onChange(); },
    });
  }

  async renamePreset(oldName: string, rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    const sidebars = this.store.get().sidebars;
    const name = rawName.trim();
    if (!sidebars || !name || isUnsafeRecordKey(name) || !hasOwn(sidebars.presets, oldName)) return false;
    if (name === oldName) return true;
    if (hasOwn(sidebars.presets, name)) { new Notice(`Sidebar preset "${name}" already exists.`); return false; }
    const wasActive = sidebars.active === oldName;
    const wasLive = this.livePreset === oldName;
    return this.coordinator.run({
      description: `rename sidebar preset "${name}"`,
      source: "sidebar",
      failureResult: () => false,
      apply: () => {
        const latest = this.store.get().sidebars!;
        const renamed: Record<string, SidebarPreset> = {};
        for (const [key, value] of Object.entries(latest.presets)) renamed[key === oldName ? name : key] = value;
        latest.presets = renamed;
        if (latest.active === oldName) latest.active = name;
        latest.recent = this.recentPresetNames.map((item) => (item === oldName ? name : item));
        if (wasActive) this.onActivePlanned?.(name);
        if (wasLive) this.livePreset = name;
        return true;
      },
      onSuccess: () => { this.onChange(); new Notice(`Renamed sidebar preset to "${name}"`); },
      onFailure: () => { if (wasActive) this.onActivePlanned?.(null); this.onChange(); },
    });
  }

  async swapActive(direction: SwapDirection, onPlanned?: () => void): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.coordinator.run({
      description: "swap sidebar preset",
      source: "sidebar",
      failureResult: () => false,
      apply: async () => {
        const name = this.activePresetName;
        const neighbor = swapNeighbor(this.presetNames, name, direction);
        if (!neighbor || neighbor === name) return false;
        return this.reorderPresetOp(name, neighbor, onPlanned);
      },
      onSuccess: () => this.onChange(),
    });
  }

  async reorderPreset(name: string, neighborName: string): Promise<boolean> {
    if (Platform.isMobile || name === neighborName) return false;
    return this.coordinator.run({
      description: "reorder sidebar presets",
      source: "sidebar",
      failureResult: () => false,
      apply: () => this.reorderPresetOp(name, neighborName),
      onSuccess: () => this.onChange(),
    });
  }

  private async reorderPresetOp(name: string, neighborName: string, onPlanned?: () => void): Promise<boolean> {
    const sidebars = this.store.get().sidebars;
    if (!sidebars || !sidebars.presets[name] || !sidebars.presets[neighborName]) return false;
    const recent = this.recentPresetNames;
    const first = recent.indexOf(name), second = recent.indexOf(neighborName);
    if (first >= 0 && second >= 0) {
      [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
      sidebars.recent = recent;
    }
    sidebars.presets = swapRecordKeys(sidebars.presets, name, neighborName);
    onPlanned?.();
    return true;
  }

  async delete(name: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    const sidebars = this.store.get().sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
    if (sidebars.active !== name) {
      return this.coordinator.run({
        description: `delete sidebar preset "${name}"`,
        source: "sidebar",
        failureResult: () => false,
        apply: () => {
          const latest = this.store.get().sidebars!;
          delete latest.presets[name];
          latest.recent = this.recentPresetNames.filter((item) => item !== name);
          return true;
        },
        onSuccess: () => this.onChange(),
      });
    }
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousRaw = this.captureCurrent();
    const names = this.presetNames;
    const index = names.indexOf(name);
    const remaining = { ...sidebars.presets };
    delete remaining[name];
    let next: string | undefined;
    if (Object.keys(remaining).length === 0) {
      next = "default";
      remaining[next] = emptySidebarPreset();
    } else {
      next = names[(index + 1) % names.length];
      if (!next || next === name || !remaining[next]) next = Object.keys(remaining)[0];
    }
    if (!next) return false;
    this.clearSaveTimer();
    this.onActivePlanned?.(next);
    return this.coordinator.run({
      description: `delete sidebar preset "${name}"`,
      source: "sidebar",
      failureResult: () => false,
      apply: async () => {
        const failed = await this.applyPresetObject(remaining[next!]!, next!);
        const latest = this.store.get().sidebars!;
        latest.presets = remaining;
        latest.active = next!;
        this.livePreset = failed.length === 0 ? next! : null;
        latest.recent = [next!, ...this.recentPresetNames.filter((item) => item !== next && item !== name)];
        return true;
      },
      restore: async () => {
        this.paneCache.replaceWith(previousCache);
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
      onSuccess: () => { this.onChange(); new Notice(`Deleted sidebar preset "${name}"`); },
      onFailure: () => { this.onActivePlanned?.(null); this.onChange(); },
    });
  }

  async addPane(side: "left" | "right", type: string): Promise<void> {
    if (Platform.isMobile) return;
    const sidebars = this.store.get().sidebars;
    if (!sidebars) return;
    const preset = sidebars.presets[sidebars.active];
    if (!preset) return;
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousRaw = this.captureCurrent();
    const previousSideRecency = this.store.get().sidebarSideRecency;
    const orderedSides = this.getOrderedSides();
    this.clearSaveTimer();
    await this.coordinator.run({
      description: `add sidebar pane "${type}"`,
      source: "sidebar",
      failureResult: () => undefined,
      apply: async () => {
        preset.surfaces[side] = appendSidebarPane(preset.surfaces[side], type);
        this.store.get().sidebarSideRecency = [side, ...orderedSides.filter((item) => item !== side)];
        const failed = await this.applyPresetObject(preset, sidebars.active);
        this.livePreset = failed.length === 0 ? sidebars.active : null;
        this.touchPaneRecent(type);
        await this.host.revealSidebarPane(type, this.getOrderedSides());
      },
      restore: async () => {
        if (previousSideRecency) this.store.get().sidebarSideRecency = previousSideRecency;
        else delete this.store.get().sidebarSideRecency;
        this.paneCache.replaceWith(previousCache);
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
      onSuccess: () => this.onChange(),
      onFailure: () => this.onChange(),
    });
  }

  async spawnPane(type: string): Promise<void> {
    if (Platform.isMobile) return;
    const side = this.getOrderedSides()[0] ?? "right";
    await this.addPane(side, type);
  }

  async pickOrFocusPane(type: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousRaw = this.captureCurrent();
    return this.coordinator.run({
      description: `open sidebar pane "${type}"`,
      source: "sidebar",
      failureResult: () => false,
      onSuccess: () => this.onChange(),
      apply: async () => {
        if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
          this.touchPaneRecent(type);
          return true;
        }
        if (!this.getUniqueSidebarPanes()) return false;
        const active = this.activePresetName;
        const activePreset = this.getPreset(active);
        if (activePreset && this.presetHasType(activePreset, type)) {
          await this.applyCurrentPreset();
          return this.host.revealSidebarPane(type, this.getOrderedSides());
        }
        for (const name of this.presetNames) {
          if (name === active) continue;
          const preset = this.getPreset(name);
          if (!preset || !this.presetHasType(preset, type)) continue;
          if (!(await this.selectOp(name))) continue;
          if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
            this.touchPaneRecent(type);
            return true;
          }
        }
        if (active && this.getPreset(active)) await this.selectOp(active);
        return false;
      },
      restore: async () => {
        this.paneCache.replaceWith(previousCache);
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
    });
  }

  async openPaneInPreset(presetName: string, viewType: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    const preset = this.getPreset(presetName);
    if (!preset) return false;
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousRaw = this.captureCurrent();
    return this.coordinator.run({
      description: `open pane "${viewType}" in preset "${presetName}"`,
      source: "sidebar",
      failureResult: () => false,
      onSuccess: () => this.onChange(),
      apply: async () => {
        if (presetName !== this.activePresetName && !(await this.selectOp(presetName))) return false;
        const preferred = (["left", "right"] as const).filter((side) => sidebarTreeContainsType(preset.surfaces[side].root, viewType));
        const sides = [...preferred, ...this.getOrderedSides().filter((side) => !preferred.includes(side))];
        if (await this.host.revealSidebarPane(viewType, sides)) {
          this.touchPaneRecent(viewType);
          return true;
        }
        const failed = await this.applyPresetObject(preset, presetName);
        this.livePreset = failed.length === 0 ? presetName : null;
        const revealed = await this.host.revealSidebarPane(viewType, sides);
        if (revealed) this.touchPaneRecent(viewType);
        return revealed;
      },
      restore: async () => {
        this.paneCache.replaceWith(previousCache);
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
      },
    });
  }

  private async selectOp(name: string): Promise<boolean> {
    const sidebars = this.store.get().sidebars;
    if (!sidebars || !sidebars.presets[name]) return false;
    if (sidebars.active === name && this.livePreset === name) return true;
    const target = sidebars.presets[name];
    const previousCache = this.paneCache.clone();
    const previousBindings = this.bindings;
    const previousLivePreset = this.livePreset;
    const previousActive = sidebars.active;
    const previousRaw = this.captureCurrent();
    if (this.livePreset === previousActive) sidebars.presets[previousActive] = previousRaw.preset;
    this.clearSaveTimer();
    try {
      const failed = await this.applyPresetObject(target, name);
      sidebars.active = name;
      this.livePreset = failed.length === 0 ? name : null;
      this.touchPresetRecent(name);
      return true;
    } catch (err) {
      this.paneCache.replaceWith(previousCache);
      this.bindings = previousBindings;
      const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
      this.livePreset = restored ? previousLivePreset : null;
      throw err;
    }
  }

  async loadMostRecent(): Promise<void> {
    if (Platform.isMobile) return;
    const active = this.activePresetName;
    const target = this.recentPresetNames.find((name) => name !== active && this.presetNames.includes(name));
    if (target) await this.select(target);
  }

  async cycle(delta: number, onPlanned?: (info: { target: string; exited: string }) => void, onFailed?: (info: { target: string; active: string }) => void): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  suggestPresetName(): string { return uniqueName(this.presetNames, "preset"); }
}
