import { Notice, Platform } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import type { OmuxData, OmuxSettings, SidebarPreset } from "../base/data";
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
import { OperationLane } from "../state/operation-lane";
import type { ObsidianHost, SidebarBindings } from "../host/obsidian-host";
import { capturePaneState } from "../host/pane-state";
import { LeafCache } from "../state/leaf-cache";
import { reportError } from "../errors";
import { debugLog, logger } from "../logging";

function sideOf(preset: SidebarPreset, side: SidebarSideId): SurfaceLayout {
  return preset.surfaces[side];
}

function isPresetEmpty(preset: SidebarPreset): boolean {
  return preset.surfaces.left.root.children.length === 0 &&
    preset.surfaces.right.root.children.length === 0;
}

export class SidebarManager {
  private bindings: SidebarBindings;
  private paneCache = new LeafCache();
  private lane = new OperationLane();
  private applying = false;
  private saveTimer: number | null = null;
  private lastApplyAt = 0;
  private livePreset: string | null = null;
  private cycleQueue: CycleQueue;

  constructor(
    private host: ObsidianHost,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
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

  get isApplying(): boolean {
    return this.applying;
  }

  get activePresetName(): string {
    if (Platform.isMobile) return "mobile";
    return this.getState().sidebars?.active ?? "";
  }

  get presetNames(): string[] {
    return Object.keys(this.getState().sidebars?.presets ?? {});
  }

  get recentPresetNames(): string[] {
    const state = this.getState();
    const names = this.presetNames;
    const stored = Array.isArray(state.sidebars?.recent) ? state.sidebars.recent : [];
    const out: string[] = [];
    for (const name of stored) if (names.includes(name) && !out.includes(name)) out.push(name);
    for (const name of names) if (!out.includes(name)) out.push(name);
    return out;
  }

  private touchPresetRecent(name: string): void {
    const sidebars = this.getState().sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return;
    sidebars.recent = [name, ...this.recentPresetNames.filter((item) => item !== name)];
  }

  getPreset(name: string): SidebarPreset | undefined {
    return this.getState().sidebars?.presets[name];
  }

  getPresetViews(name: string): { left: string[]; right: string[] } {
    const preset = this.getPreset(name);
    return {
      left: collectSidebarViewTypes(preset?.surfaces.left.root),
      right: collectSidebarViewTypes(preset?.surfaces.right.root),
    };
  }

  getAvailablePanes(): PaneOption[] {
    return this.host.getAvailablePanes();
  }

  refreshPaneVisuals(): void {
    if (!this.isReady()) {
      this.host.scanPaneVisuals();
      return;
    }
    this.capturePaneVisuals({ persist: true });
  }

  private recordPaneVisuals(): boolean {
    this.host.scanPaneVisuals();
    const state = this.getState();
    const { visuals, changed } = mergePaneVisuals(state.paneVisuals, this.host.getPaneVisuals());
    if (changed) state.paneVisuals = visuals;
    return changed;
  }

  private capturePaneVisuals(options: { persist?: boolean } = {}): void {
    if (!this.recordPaneVisuals()) return;
    if (!options.persist) return;
    void this.persist().catch((err) => {
      reportError("Failed to save pane visuals.", "sidebar", "pane visuals persist failed", { error: String(err) });
    });
  }

  getPaneVisuals(): Record<string, PaneOption> {
    return this.host.getPaneVisuals();
  }

  private recentPaneTypes(): string[] {
    const state = this.getState();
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
    const state = this.getState();
    const ordered = this.recentPaneTypes();
    if (!ordered.includes(type)) ordered.unshift(type);
    state.paneRecency = [type, ...ordered.filter((item) => item !== type)];
  }

  async reorderPane(type: string, neighborType: string): Promise<void> {
    if (Platform.isMobile || type === neighborType) return;
    await this.lane.run(async () => {
      const state = this.getState();
      const ordered = this.recentPaneTypes();
      const first = ordered.indexOf(type);
      const second = ordered.indexOf(neighborType);
      if (first < 0 || second < 0) return;
      const previous = state.paneRecency;
      [ordered[first], ordered[second]] = [ordered[second] as string, ordered[first] as string];
      state.paneRecency = ordered;
      try {
        await this.persist();
      } catch (err) {
        if (previous) state.paneRecency = previous;
        else delete state.paneRecency;
        reportError("Failed to save pane order.", "sidebar", "pane reorder failed", { error: String(err) });
        return;
      }
      this.onChange();
    });
  }

  getOrderedSides(): Array<"left" | "right"> {
    const state = this.getState();
    const recency = Array.isArray(state.sidebarSideRecency) ? state.sidebarSideRecency : [];
    const out: Array<"left" | "right"> = [];
    for (const side of recency) {
      if ((side === "left" || side === "right") && !out.includes(side)) out.push(side);
    }
    for (const side of ["right", "left"] as const) if (!out.includes(side)) out.push(side);
    return out;
  }

  getUniqueSidebarPanes(): boolean {
    return this.getState().settings?.uniqueSidebarPanes !== false;
  }

  getSaveSidebarWidth(): boolean {
    return this.getState().settings?.saveSidebarWidth === true;
  }

  getCaptureSidebarOpenState(): boolean {
    return this.getState().settings?.captureSidebarOpenState !== false;
  }

  private async updateSetting(patch: Partial<OmuxSettings>): Promise<void> {
    if (Platform.isMobile) return;
    await this.lane.run(async () => {
      const state = this.getState();
      const previous = state.settings;
      state.settings = { ...(state.settings ?? {}), ...patch };
      try {
        await this.persist();
      } catch (err) {
        if (previous) state.settings = previous;
        else delete state.settings;
        reportError("Failed to save sidebar setting.", "sidebar", "setting persist failed", { error: String(err) });
      }
    });
  }

  async setUniqueSidebarPanes(value: boolean): Promise<void> {
    await this.updateSetting({ uniqueSidebarPanes: value });
  }

  async setSaveSidebarWidth(value: boolean): Promise<void> {
    await this.updateSetting({ saveSidebarWidth: value });
  }

  async setCaptureSidebarOpenState(value: boolean): Promise<void> {
    await this.updateSetting({ captureSidebarOpenState: value });
  }

  presetHasType(preset: SidebarPreset | undefined, type: string): boolean {
    return presetHasSidebarPane(preset, type);
  }

  findPresetWithPane(type: string, excludeName?: string): string | undefined {
    if (Platform.isMobile) return undefined;
    return this.recentPresetNames.find((name) => name !== excludeName && this.presetHasType(this.getPreset(name), type));
  }

  private captureCurrent(options: { deep?: boolean } = {}): { preset: SidebarPreset; raw: SidebarPreset; bindings: SidebarBindings } {
    const captured = this.host.captureSidebarPreset(this.bindings);
    this.bindings = captured.bindings;
    if (options.deep !== false) {
      for (const side of ["left", "right"] as const) {
        for (const [id, leaf] of captured.bindings[side]) {
          this.paneCache.set(id, capturePaneState(leaf));
        }
      }
    }
    const preset = applySidebarCapturePolicy(captured.preset, this.getState().settings);
    return {
      preset,
      raw: captured.preset,
      bindings: captured.bindings,
    };
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private captureActivePreset(): SidebarPreset {
    const captured = this.captureCurrent();
    const state = this.getState();
    if (Platform.isMobile) {
      if (state.sidebars) state.sidebars.mobile = captured.preset;
    } else if (state.sidebars?.active) {
      state.sidebars.presets[state.sidebars.active] = captured.preset;
    }
    return captured.preset;
  }

  private bindLiveToTarget(
    target: SidebarPreset,
    live: { preset: SidebarPreset; bindings: SidebarBindings },
  ): SidebarBindings {
    const bindings: SidebarBindings = {
      left: new Map(live.bindings.left),
      right: new Map(live.bindings.right),
    };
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
        if (!queue || queue.length === 0) continue;
        const match = queue.shift();
        if (!match) continue;
        if (match.liveId !== targetLeaf.id) bindings[side].delete(match.liveId);
        bindings[side].set(targetLeaf.id, match.leaf);
      }
    }
    return bindings;
  }

  async initialize(options: { deferCommit?: boolean; fresh?: boolean } = {}): Promise<void> {
    const state = this.getState();
    if (options.fresh) {
      this.paneCache.clear();
      this.bindings = this.host.getSidebarBindingsEmpty();
    }
    this.livePreset = null;
    this.host.mergePaneVisuals(state.paneVisuals);
    this.recordPaneVisuals();
    debugLog("sidebar", "initialize", () => ({ mobile: Platform.isMobile }));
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
        if (!options.deferCommit) await this.persist();
        return;
      }
      const timing = logger.isDebugEnabled();
      const bindStartedAt = timing ? performance.now() : 0;
      this.bindings = this.bindLiveToTarget(existing, current);
      if (timing) {
        debugLog("sidebar", "startup capture", () => ({
          bindMs: Math.round((performance.now() - bindStartedAt) * 100) / 100,
          left: current.bindings.left.size,
          right: current.bindings.right.size,
        }));
      }
      let applied = false;
      try {
        const failed = await this.applyPresetObject(existing, "mobile", { preserveUncachedHistory: true });
        applied = failed.length === 0;
      } catch (err) {
        await this.restoreLivePreset(current.raw, current.bindings);
        reportError("Failed to restore mobile sidebar preset.", "sidebar", "initialize mobile failed", { error: String(err) });
      }
      if (applied) this.livePreset = "mobile";
      if (!options.deferCommit) await this.persist();
      this.onChange();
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
      if (!options.deferCommit) await this.persist();
      this.onChange();
      return;
    }
    const active = state.sidebars.active;
    const target = this.getPreset(active);
    if (target) {
      const timing = logger.isDebugEnabled();
      const captureStartedAt = timing ? performance.now() : 0;
      const current = this.captureCurrent({ deep: false });
      const captureEndedAt = timing ? performance.now() : 0;
      this.bindings = this.bindLiveToTarget(target, current);
      if (timing) {
        debugLog("sidebar", "startup capture", () => ({
          captureMs: Math.round((captureEndedAt - captureStartedAt) * 100) / 100,
          bindMs: Math.round((performance.now() - captureEndedAt) * 100) / 100,
          left: current.bindings.left.size,
          right: current.bindings.right.size,
        }));
      }
      let applied = false;
      try {
        const failed = await this.applyPresetObject(target, active, { preserveUncachedHistory: true });
        applied = failed.length === 0;
      } catch (err) {
        await this.restoreLivePreset(current.raw, current.bindings);
        reportError(`Failed to restore sidebar preset "${active}".`, "sidebar", "initialize apply failed", { error: String(err) });
      }
      if (applied) {
        this.livePreset = active;
        this.touchPresetRecent(active);
      }
    }
    if (!options.deferCommit) await this.persist();
    this.onChange();
  }

  private async applyPresetObject(
    preset: SidebarPreset,
    label: string,
    options: { preserveUncachedHistory?: boolean } = {},
  ): Promise<string[]> {
    this.clearSaveTimer();
    this.livePreset = null;
    this.applying = true;
    try {
      const result = await this.host.applySidebarPreset(
        preset,
        this.bindings,
        this.paneCache,
        options,
      );
      this.bindings = result.bindings;
      this.lastApplyAt = Date.now();
      if (result.failedViewTypes.length > 0) {
        new Notice(`Could not open sidebar panes: ${result.failedViewTypes.join(", ")}`);
      }
      debugLog("sidebar", "apply complete", () => ({ label, failed: result.failedViewTypes }));
      return result.failedViewTypes;
    } finally {
      this.applying = false;
      this.recordPaneVisuals();
    }
  }

  private async applyCurrentPreset(): Promise<void> {
    const active = this.activePresetName;
    const preset = Platform.isMobile ? this.getState().sidebars?.mobile : this.getPreset(active);
    if (preset) {
      const failed = await this.applyPresetObject(preset, active);
      this.livePreset = failed.length === 0 ? active : null;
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
      console.error("omux: failed to restore sidebar preset", err);
      return false;
    } finally {
      this.applying = wasApplying;
      this.recordPaneVisuals();
    }
  }

  onLayoutChange(): void {
    if (this.applying) return;
    const active = this.activePresetName;
    if (!active || this.livePreset !== active) {
      debugLog("sidebar", "skip autosave", () => ({ active, livePreset: this.livePreset }));
      return;
    }
    this.capturePaneVisuals({ persist: true });
    if (Date.now() - this.lastApplyAt < 120) return;
    this.clearSaveTimer();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      if (this.applying) return;
      const activeNow = this.activePresetName;
      if (!activeNow || this.livePreset !== activeNow) {
        debugLog("sidebar", "skip autosave", () => ({ active: activeNow, livePreset: this.livePreset }));
        return;
      }
      const current = this.captureCurrent();
      const state = this.getState();
      if (!state.sidebars) return;
      if (Platform.isMobile) {
        if (JSON.stringify(state.sidebars.mobile) === JSON.stringify(current.preset)) return;
        state.sidebars.mobile = current.preset;
      } else {
        const existing = state.sidebars.presets[activeNow];
        if (JSON.stringify(existing) === JSON.stringify(current.preset)) return;
        state.sidebars.presets[activeNow] = current.preset;
      }
      void this.persist().catch((err) => {
        reportError("Failed to autosave sidebar preset.", "sidebar", "autosave failed", { error: String(err) });
      });
      void this.host.saveNativeLayout();
    }, 150);
  }

  onUnload(): void {
    this.host.cancelFocusGuard();
    this.clearSaveTimer();
    if (!this.applying && this.livePreset === this.activePresetName) this.captureActivePreset();
    void this.persist().catch((err) => console.error("omux: failed to save sidebar state on unload", err));
    void this.host.saveNativeLayout();
  }

  async select(name: string, options: { captureCurrent?: boolean } = {}): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(() => this.selectUnlocked(name, options));
  }

  private async selectUnlocked(name: string, options: { captureCurrent?: boolean } = {}): Promise<boolean> {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
    if (sidebars.active === name && this.livePreset === name) return true;
    const target = this.getPreset(name);
    if (!target) return false;
    const previousActive = sidebars.active;
    const sameActive = previousActive === name;
    const previousRecent = sidebars.recent ? [...sidebars.recent] : undefined;
    const previousBindings = new Map(this.bindings.left);
    const previousBindingsRight = new Map(this.bindings.right);
    const previousLivePreset = this.livePreset;
    const mainLeaf = this.host.getMostRecentMainLeaf();
    const capturePrevious = options.captureCurrent !== false && !sameActive && previousLivePreset === previousActive;
    this.host.cancelFocusGuard();
    this.clearSaveTimer();
    const previousRaw = this.captureCurrent();
    if (previousLivePreset !== previousActive) {
      this.bindings = this.host.getSidebarBindingsEmpty();
    }
    if (capturePrevious) {
      sidebars.presets[previousActive] = previousRaw.preset;
    }
    this.onActivePlanned?.(name);
    try {
      const failed = await this.applyPresetObject(target, name);
      const latest = this.getState().sidebars;
      if (!latest || !hasOwn(latest.presets, name)) {
        throw new Error("omux: target sidebar preset disappeared during apply");
      }
      latest.active = name;
      this.livePreset = failed.length === 0 ? name : null;
      this.touchPresetRecent(name);
      await this.persist();
      if (mainLeaf && !Platform.isMobile) this.host.installFocusGuard(mainLeaf);
      this.onChange();
      return true;
    } catch (err) {
      this.onActivePlanned?.(null);
      const latest = this.getState().sidebars;
      if (latest) {
        latest.active = previousActive;
        if (capturePrevious) {
          latest.presets[previousActive] = previousRaw.preset;
        }
        if (previousRecent) latest.recent = previousRecent;
        else delete latest.recent;
      }
      this.bindings = { left: previousBindings, right: previousBindingsRight };
      const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
      this.livePreset = restored ? previousLivePreset : null;
      reportError(`Failed to switch to sidebar preset "${name}".`, "sidebar", "select failed", { name, error: String(err) });
      this.onChange();
      return false;
    }
  }

  async create(rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      const state = this.getState();
      const name = rawName.trim();
      if (!name || isUnsafeRecordKey(name) || !state.sidebars) return false;
      if (hasOwn(state.sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      const previousBindings = this.bindings;
      const previousActive = state.sidebars.active;
      const previousRecent = state.sidebars.recent ? [...state.sidebars.recent] : undefined;
      const previousLivePreset = this.livePreset;
      const capturePrevious = previousLivePreset === previousActive;
      this.clearSaveTimer();
      const previousRaw = this.captureCurrent();
      if (capturePrevious) state.sidebars.presets[previousActive] = previousRaw.preset;
      const preset = emptySidebarPreset();
      this.onActivePlanned?.(name);
      try {
        const failed = await this.applyPresetObject(preset, name);
        state.sidebars.presets[name] = preset;
        state.sidebars.active = name;
        this.livePreset = failed.length === 0 ? name : null;
        this.touchPresetRecent(name);
        await this.persist();
        this.onChange();
        new Notice(`Created sidebar preset "${name}"`);
        return true;
      } catch (err) {
        this.onActivePlanned?.(null);
        const latest = this.getState().sidebars;
        if (latest) {
          delete latest.presets[name];
          latest.active = previousActive;
          if (capturePrevious) latest.presets[previousActive] = previousRaw.preset;
          if (previousRecent) latest.recent = previousRecent;
          else delete latest.recent;
        }
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
        reportError(`Failed to create sidebar preset "${name}".`, "sidebar", "create failed", { name, error: String(err) });
        this.onChange();
        return false;
      }
    });
  }

  async renamePreset(oldName: string, rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      const name = rawName.trim();
      if (!sidebars || !name || isUnsafeRecordKey(name) || !hasOwn(sidebars.presets, oldName)) return false;
      if (name === oldName) return true;
      if (hasOwn(sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      const snapshot = deepClone(sidebars);
      const wasLiveActive = this.livePreset === oldName;
      const wasActive = sidebars.active === oldName;
      const renamed: Record<string, SidebarPreset> = {};
      for (const [key, value] of Object.entries(sidebars.presets)) renamed[key === oldName ? name : key] = value;
      sidebars.presets = renamed;
      if (sidebars.active === oldName) sidebars.active = name;
      sidebars.recent = this.recentPresetNames.map((item) => (item === oldName ? name : item));
      if (wasActive) this.onActivePlanned?.(name);
      try {
        await this.persist();
      } catch (err) {
        if (wasActive) this.onActivePlanned?.(null);
        const latest = this.getState().sidebars;
        if (latest) {
          latest.active = snapshot.active;
          latest.presets = snapshot.presets;
          if (snapshot.recent) latest.recent = snapshot.recent;
          else delete latest.recent;
        }
        reportError(`Failed to rename sidebar preset "${name}".`, "sidebar", "rename failed", { name, error: String(err) });
        return false;
      }
      if (wasLiveActive) this.livePreset = name;
      this.onChange();
      new Notice(`Renamed sidebar preset to "${name}"`);
      return true;
    });
  }

  async swapActive(direction: SwapDirection, onPlanned?: () => void): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      const name = this.activePresetName;
      const neighbor = swapNeighbor(this.presetNames, name, direction);
      if (!neighbor || neighbor === name) return false;
      return this.reorderPresetUnlocked(name, neighbor, onPlanned);
    });
  }

  async reorderPreset(name: string, neighborName: string): Promise<boolean> {
    if (Platform.isMobile || name === neighborName) return false;
    return this.lane.run(() => this.reorderPresetUnlocked(name, neighborName));
  }

  private async reorderPresetUnlocked(
    name: string,
    neighborName: string,
    onPlanned?: () => void,
  ): Promise<boolean> {
    const sidebars = this.getState().sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name) || !hasOwn(sidebars.presets, neighborName)) return false;
    const snapshot = deepClone(sidebars);
    const recent = this.recentPresetNames;
    const first = recent.indexOf(name);
    const second = recent.indexOf(neighborName);
    if (first >= 0 && second >= 0) {
      [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
      sidebars.recent = recent;
    }
    sidebars.presets = swapRecordKeys(sidebars.presets, name, neighborName);
    onPlanned?.();
    try {
      await this.persist();
    } catch (err) {
      const latest = this.getState().sidebars;
      if (latest) {
        latest.presets = snapshot.presets;
        if (snapshot.recent) latest.recent = snapshot.recent;
        else delete latest.recent;
      }
      reportError("Failed to save sidebar preset order.", "sidebar", "reorder failed", { error: String(err) });
      return false;
    }
    this.onChange();
    return true;
  }

  async delete(name: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
      const snapshot = deepClone(sidebars);
      const previousBindings = this.bindings;
      const previousLivePreset = this.livePreset;
      const previousRaw = this.captureCurrent();
      if (sidebars.active !== name) {
        const remaining = { ...sidebars.presets };
        delete remaining[name];
        sidebars.presets = remaining;
        sidebars.recent = this.recentPresetNames.filter((item) => item !== name);
        try {
          await this.persist();
        } catch (err) {
          const latest = this.getState().sidebars;
          if (latest) {
            latest.presets = snapshot.presets;
            if (snapshot.recent) latest.recent = snapshot.recent;
            else delete latest.recent;
          }
          reportError(`Failed to delete sidebar preset "${name}".`, "sidebar", "delete failed", { name, error: String(err) });
          return false;
        }
        this.onChange();
        return true;
      }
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
        if (!next || next === name || !hasOwn(remaining, next)) next = Object.keys(remaining)[0];
      }
      if (!next) return false;
      this.clearSaveTimer();
      this.onActivePlanned?.(next);
      try {
        const failed = await this.applyPresetObject(remaining[next]!, next);
        sidebars.presets = remaining;
        sidebars.active = next;
        this.livePreset = failed.length === 0 ? next : null;
        sidebars.recent = [next, ...this.recentPresetNames.filter((item) => item !== next && item !== name)];
        await this.persist();
        this.onChange();
        new Notice(`Deleted sidebar preset "${name}"`);
        return true;
      } catch (err) {
        this.onActivePlanned?.(null);
        const latest = this.getState().sidebars;
        if (latest) {
          latest.active = snapshot.active;
          latest.presets = snapshot.presets;
          if (snapshot.recent) latest.recent = snapshot.recent;
          else delete latest.recent;
        }
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
        reportError(`Failed to delete sidebar preset "${name}".`, "sidebar", "delete failed", { name, error: String(err) });
        this.onChange();
        return false;
      }
    });
  }

  suggestPresetName(): string {
    return uniqueName(this.presetNames, "preset");
  }

  async loadMostRecent(): Promise<void> {
    if (Platform.isMobile) return;
    const active = this.activePresetName;
    const target = this.recentPresetNames.find(
      (name) => name !== active && this.presetNames.includes(name),
    );
    if (target) await this.select(target);
  }

  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  async addPane(side: "left" | "right", type: string): Promise<void> {
    if (Platform.isMobile) return;
    await this.lane.run(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars) return;
      const snapshot = deepClone(sidebars);
      const previousBindings = this.bindings;
      const previousLivePreset = this.livePreset;
      this.clearSaveTimer();
      const previousRaw = this.captureCurrent();
      const preset = sidebars.presets[sidebars.active];
      if (!preset) return;
      const previousSide = deepClone(preset.surfaces[side]);
      const previousSideRecency = state.sidebarSideRecency;
      preset.surfaces[side] = appendSidebarPane(preset.surfaces[side], type);
      state.sidebarSideRecency = [side, ...this.getOrderedSides().filter((item) => item !== side)];
      try {
        const failed = await this.applyPresetObject(preset, sidebars.active);
        this.livePreset = failed.length === 0 ? sidebars.active : null;
        this.touchPaneRecent(type);
        await this.persist();
        await this.host.revealSidebarPane(type, this.getOrderedSides());
        this.onChange();
      } catch (err) {
        const latest = this.getState().sidebars;
        if (latest) {
          latest.active = snapshot.active;
          latest.presets = snapshot.presets;
          if (snapshot.recent) latest.recent = snapshot.recent;
          else delete latest.recent;
        }
        if (previousSideRecency) state.sidebarSideRecency = previousSideRecency;
        else delete state.sidebarSideRecency;
        this.bindings = previousBindings;
        const restored = await this.restoreLivePreset(previousRaw.raw, previousRaw.bindings);
        this.livePreset = restored ? previousLivePreset : null;
        reportError(`Failed to add sidebar pane "${type}".`, "sidebar", "add pane failed", { side, type, error: String(err) });
        this.onChange();
      }
    });
  }

  async spawnPane(type: string): Promise<void> {
    if (Platform.isMobile) return;
    const side = this.getOrderedSides()[0] ?? "right";
    await this.addPane(side, type);
  }

  async pickOrFocusPane(type: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
        this.touchPaneRecent(type);
        await this.persist().catch((err) => reportError("Failed to save pane state.", "sidebar", "pane persist failed", { error: String(err) }));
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
        if (!(await this.selectUnlocked(name))) continue;
        if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
          this.touchPaneRecent(type);
          return true;
        }
      }
      if (active && this.getPreset(active)) await this.selectUnlocked(active);
      return false;
    });
  }

  async openPaneInPreset(presetName: string, viewType: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.lane.run(async () => {
      const preset = this.getPreset(presetName);
      if (!preset) return false;
      if (presetName !== this.activePresetName && !(await this.selectUnlocked(presetName))) return false;
      const preferred = (["left", "right"] as const).filter((side) => sidebarTreeContainsType(preset.surfaces[side].root, viewType));
      const sides = [...preferred, ...this.getOrderedSides().filter((side) => !preferred.includes(side))];
      if (await this.host.revealSidebarPane(viewType, sides)) {
        this.touchPaneRecent(viewType);
        await this.persist().catch(() => undefined);
        return true;
      }
      const failed = await this.applyPresetObject(preset, presetName);
      this.livePreset = failed.length === 0 ? presetName : null;
      const revealed = await this.host.revealSidebarPane(viewType, sides);
      if (revealed) {
        this.touchPaneRecent(viewType);
        await this.persist().catch(() => undefined);
      }
      return revealed;
    });
  }

  paneLabel(type: string): string {
    return paneLabel(type);
  }
}
