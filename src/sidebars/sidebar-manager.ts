import { Notice, Platform } from "obsidian";
import type {
  OmuxData,
  PaneOption,
  SidebarPreset,
  TreeNode,
} from "../types";
import { hasOwn, swapRecordKeys, uniqueName } from "../utils";
import {
  appendSidebarPane,
  cleanSidebarPreset,
  collectSidebarViewTypes,
  sameSidebarPreset,
} from "../core/sidebars";
import type { ObsidianHost } from "../host/obsidian-host";
import { CycleQueue } from "../core/cycle-queue";

const samePreset = sameSidebarPreset;

function presetContainsTypeOnSide(preset: SidebarPreset, type: string, side: "left" | "right"): boolean {
  const collect = (node: TreeNode | null): boolean => {
    if (!node) return false;
    if (node.type === "leaf") return node.viewType === type;
    return node.children.some((child) => collect(child));
  };
  return collect(preset[side]);
}

export class SidebarManager {
  private dataSaveTimer: number | null = null;
  private applyingSidebar = false;
  private layoutDirty = false;
  private operationDepth = 0;
  private operationChain: Promise<void> = Promise.resolve();
  private cycleQueue: CycleQueue;

  constructor(
    private host: ObsidianHost,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
    private onChange: () => void,
  ) {
    this.cycleQueue = new CycleQueue({
      getNames: () => this.presetNames,
      getActive: () => this.activePresetName,
      run: (name) => this.select(name),
      isBusy: () => this.operationDepth > 0 || this.applyingSidebar,
    });
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.operationChain.then(async () => {
      this.operationDepth += 1;
      try {
        return await task();
      } finally {
        this.operationDepth -= 1;
        if (this.operationDepth === 0 && !this.applyingSidebar && this.layoutDirty) {
          this.layoutDirty = false;
          this.captureLayoutChange();
        }
      }
    });
    this.operationChain = run.then(() => undefined, () => undefined);
    return run;
  }

  get isApplying(): boolean {
    return this.applyingSidebar || this.operationDepth > 0;
  }

  get activePresetName(): string {
    if (Platform.isMobile) return "mobile";
    return this.getState().sidebars?.active ?? "";
  }

  private getMobilePreset(): SidebarPreset | undefined {
    return this.getState().sidebars?.mobile;
  }

  get presetNames(): string[] {
    return Object.keys(this.getState().sidebars?.presets ?? {});
  }

  get recentPresetNames(): string[] {
    const state = this.getState();
    const names = this.presetNames;
    const stored = Array.isArray(state.sidebarPresetRecency) ? state.sidebarPresetRecency : [];
    const recent: string[] = [];
    for (const name of stored) {
      if (names.includes(name) && !recent.includes(name)) recent.push(name);
    }
    for (const name of names) {
      if (!recent.includes(name)) recent.push(name);
    }
    return recent;
  }

  private touchPresetRecent(name: string): void {
    const state = this.getState();
    if (!state.sidebars || !hasOwn(state.sidebars.presets, name)) return;
    state.sidebarPresetRecency = [name, ...this.recentPresetNames.filter((item) => item !== name)];
  }

  getPreset(name: string): SidebarPreset | undefined {
    return this.getState().sidebars?.presets[name];
  }

  getPresetViews(name: string): { left: string[]; right: string[] } {
    const preset = this.getPreset(name);
    return {
      left: collectSidebarViewTypes(preset?.left),
      right: collectSidebarViewTypes(preset?.right),
    };
  }

  getAvailablePanes(): PaneOption[] {
    return this.host.getAvailablePanes();
  }

  private recentPaneTypes(): string[] {
    const state = this.getState();
    const available = this.host.getAvailablePanes().map((pane) => pane.type);
    const stored = Array.isArray(state.paneRecency) ? state.paneRecency : [];
    const ordered: string[] = [];
    for (const type of stored) {
      if (available.includes(type) && !ordered.includes(type)) ordered.push(type);
    }
    for (const type of available) {
      if (!ordered.includes(type)) ordered.push(type);
    }
    return ordered;
  }

  getOrderedAvailablePanes(sortMode: "recent" | "alphabetical"): PaneOption[] {
    const available = this.host.getAvailablePanes();
    if (sortMode === "alphabetical") {
      return [...available].sort((a, b) => a.label.localeCompare(b.label));
    }
    const byType = new Map(available.map((pane) => [pane.type, pane]));
    return this.recentPaneTypes()
      .map((type) => byType.get(type))
      .filter((pane): pane is PaneOption => !!pane);
  }

  private touchPaneRecent(type: string): void {
    if (!type) return;
    const state = this.getState();
    const ordered = this.recentPaneTypes();
    if (!ordered.includes(type)) ordered.unshift(type);
    state.paneRecency = [type, ...ordered.filter((item) => item !== type)];
  }

  async reorderPane(type: string, neighborType: string): Promise<void> {
    if (Platform.isMobile) return;
    await this.runExclusive(async () => {
      if (type === neighborType) return;
      const ordered = this.recentPaneTypes();
      const first = ordered.indexOf(type);
      const second = ordered.indexOf(neighborType);
      if (first < 0 || second < 0 || !this.getState().sidebars) return;
      [ordered[first], ordered[second]] = [ordered[second] as string, ordered[first] as string];
      this.getState().paneRecency = ordered;
      await this.persist();
      this.onChange();
    });
  }

  getOrderedSides(): Array<"left" | "right"> {
    const state = this.getState();
    const recency = Array.isArray(state.sidebarSideRecency) ? state.sidebarSideRecency : [];
    const ordered: Array<"left" | "right"> = [];
    for (const side of recency) {
      if ((side === "left" || side === "right") && !ordered.includes(side)) ordered.push(side);
    }
    for (const side of ["right", "left"] as const) {
      if (!ordered.includes(side)) ordered.push(side);
    }
    return ordered;
  }

  getUniqueSidebarPanes(): boolean {
    return this.getState().settings?.uniqueSidebarPanes !== false;
  }

  async setUniqueSidebarPanes(value: boolean): Promise<void> {
    if (Platform.isMobile) return;
    await this.runExclusive(async () => {
      const state = this.getState();
      state.settings = { ...(state.settings ?? {}), uniqueSidebarPanes: value };
      await this.persist();
    });
  }

  async pickOrFocusPane(type: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(async () => {
      const touched = async (): Promise<true> => {
        this.touchPaneRecent(type);
        await this.persist();
        return true;
      };
      if (await this.host.revealSidebarPane(type, this.getOrderedSides())) return touched();
      if (!this.getUniqueSidebarPanes()) return false;
      const active = this.activePresetName;
      const activePreset = this.getPreset(active);
      if (activePreset && this.presetHasType(activePreset, type)) {
        if (!(await this.apply(active))) return false;
        return (await this.host.revealSidebarPane(type, this.getOrderedSides())) ? touched() : false;
      }
      for (const name of this.presetNames) {
        if (name === active) continue;
        const preset = this.getPreset(name);
        if (!preset || !this.presetHasType(preset, type)) continue;
        if (!(await this.selectUnlocked(name))) continue;
        if (await this.host.revealSidebarPane(type, this.getOrderedSides())) return touched();
        if (active && this.getPreset(active)) await this.selectUnlocked(active);
      }
      if (active && this.getPreset(active)) await this.selectUnlocked(active);
      return false;
    });
  }

  presetHasType(preset: SidebarPreset | undefined, type: string): boolean {
    if (!preset) return false;
    return collectSidebarViewTypes(preset.left).includes(type) || collectSidebarViewTypes(preset.right).includes(type);
  }

  findPresetWithPane(type: string, excludeName?: string): string | undefined {
    if (Platform.isMobile) return undefined;
    return this.recentPresetNames.find(
      (name) => name !== excludeName && this.presetHasType(this.getPreset(name), type),
    );
  }

  private captureCurrentSidebarPreset(): SidebarPreset {
    return this.host.captureSidebarPreset();
  }

  private captureActiveSidebarPreset(): void {
    const state = this.getState();
    const active = state.sidebars?.active;
    if (!state.sidebars || !active) return;
    state.sidebars.presets[active] = this.captureCurrentSidebarPreset();
  }

  private captureMobilePreset(): void {
    const state = this.getState();
    if (!state.sidebars) return;
    state.sidebars.mobile = this.captureCurrentSidebarPreset();
  }

  private sidesForPresetPane(preset: SidebarPreset, viewType: string): Array<"left" | "right"> {
    const preferred = (["left", "right"] as const).filter((side) =>
      presetContainsTypeOnSide(preset, viewType, side),
    );
    return [...preferred, ...this.getOrderedSides().filter((side) => !preferred.includes(side))];
  }

  async openPaneInPreset(presetName: string, viewType: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(async () => {
      const preset = this.getPreset(presetName);
      if (!preset) return false;
      if (presetName !== this.activePresetName && !(await this.selectUnlocked(presetName))) return false;
      if (this.activePresetName !== presetName) return false;
      const sides = this.sidesForPresetPane(preset, viewType);
      if (await this.host.revealSidebarPane(viewType, sides)) {
        this.touchPaneRecent(viewType);
        await this.persist();
        return true;
      }
      if (!(await this.apply(presetName))) return false;
      const revealed = await this.host.revealSidebarPane(viewType, sides);
      if (revealed) {
        this.touchPaneRecent(viewType);
        await this.persist();
      }
      return revealed;
    });
  }

  async initialize(): Promise<void> {
    this.processLoadedState();
    const state = this.getState();
    if (Platform.isMobile) {
      const current = this.captureCurrentSidebarPreset();
      const existing = this.getMobilePreset();
      const existingEmpty = !!existing && !existing.left && !existing.right;
      const currentHasPanes = !!(current.left || current.right);
      const mobile = !existing || (existingEmpty && currentHasPanes) ? current : existing;
      state.sidebars = {
        active: state.sidebars?.active ?? "",
        presets: state.sidebars?.presets ?? {},
        mobile,
      };
      state.sidebarPresetRecency = this.recentPresetNames;
      if (!samePreset(current, mobile)) {
        await this.applyCandidate(mobile, "mobile");
        this.onChange();
      }
      await this.persist();
      return;
    }
    if (!state.sidebars || !state.sidebars.active || Object.keys(state.sidebars.presets).length === 0) {
      const name = "default";
      state.sidebars = {
        active: name,
        presets: {
          ...(state.sidebars?.presets ?? {}),
          [name]: this.captureCurrentSidebarPreset(),
        },
        ...(state.sidebars?.mobile ? { mobile: state.sidebars.mobile } : {}),
      };
      state.sidebarPresetRecency = [name, ...this.recentPresetNames.filter((item) => item !== name)];
      await this.persist();
      return;
    }
    const active = state.sidebars.active;
    const target = this.getPreset(active);
    if (!target) return;
    const current = this.captureCurrentSidebarPreset();
    if (!samePreset(current, target)) {
      await this.apply(active);
      this.onChange();
    }
    this.touchPresetRecent(active);
    await this.persist();
  }

  private processLoadedState(): void {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars || typeof sidebars !== "object") return;
    const presets: Record<string, SidebarPreset> = {};
    for (const [name, preset] of Object.entries(sidebars.presets ?? {})) {
      if (name) presets[name] = cleanSidebarPreset(preset);
    }
    const active = typeof sidebars.active === "string" ? sidebars.active : "";
    const mobile = sidebars.mobile ? cleanSidebarPreset(sidebars.mobile) : undefined;
    state.sidebars = {
      active: active && presets[active] ? active : Object.keys(presets)[0] ?? "",
      presets,
      ...(mobile ? { mobile } : {}),
    };
    if (Array.isArray(state.paneRecency)) {
      state.paneRecency = state.paneRecency.filter((item): item is string => typeof item === "string");
    } else {
      delete state.paneRecency;
    }
    const legacy = state.settings?.autoSelectSidebarWithPane;
    state.settings = {
      ...state.settings,
      uniqueSidebarPanes:
        typeof state.settings?.uniqueSidebarPanes === "boolean"
          ? state.settings.uniqueSidebarPanes
          : typeof legacy === "boolean"
            ? legacy
            : true,
    };
  }

  onLayoutChange(): void {
    if (this.applyingSidebar || this.operationDepth > 0) {
      this.layoutDirty = true;
      return;
    }
    this.captureLayoutChange();
  }

  private captureLayoutChange(): void {
    const current = this.captureCurrentSidebarPreset();
    const state = this.getState();
    if (Platform.isMobile) {
      const existing = this.getMobilePreset();
      if (!state.sidebars || (existing && samePreset(current, existing))) return;
      state.sidebars.mobile = current;
      this.scheduleDataSave();
      return;
    }
    const active = state.sidebars?.active;
    if (!state.sidebars || !active) return;
    const existing = state.sidebars.presets[active];
    if (existing && samePreset(current, existing)) return;
    state.sidebars.presets[active] = current;
    this.scheduleDataSave();
  }

  onUnload(): void {
    if (this.dataSaveTimer !== null) {
      window.clearTimeout(this.dataSaveTimer);
      this.dataSaveTimer = null;
    }
    if (!this.applyingSidebar && this.operationDepth === 0) {
      if (Platform.isMobile) this.captureMobilePreset();
      else this.captureActiveSidebarPreset();
    }
    void this.persist().catch((err) => console.error("omux: failed to save sidebar state on unload", err));
  }

  private scheduleDataSave(): void {
    if (this.dataSaveTimer !== null) window.clearTimeout(this.dataSaveTimer);
    this.dataSaveTimer = window.setTimeout(() => {
      this.dataSaveTimer = null;
      void this.persist().catch((err) => console.error("omux: failed to save sidebar state", err));
    }, 150);
  }

  async select(name: string, options: { captureCurrent?: boolean } = {}): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(() => this.selectUnlocked(name, options));
  }

  private async selectUnlocked(
    name: string,
    options: { captureCurrent?: boolean } = {},
  ): Promise<boolean> {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
    if (sidebars.active === name) return true;
    if (options.captureCurrent !== false) this.captureActiveSidebarPreset();
    const previous = sidebars.active;
    sidebars.active = name;
    const applied = await this.apply(name);
    if (!applied) sidebars.active = previous;
    else this.touchPresetRecent(name);
    await this.persist();
    this.onChange();
    return applied;
  }

  async create(rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(async () => {
      const state = this.getState();
      const name = rawName.trim();
      if (!name || !state.sidebars) return false;
      if (hasOwn(state.sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      this.captureActiveSidebarPreset();
      const previous = state.sidebars.active;
      state.sidebars.presets[name] = { left: null, right: null };
      state.sidebars.active = name;
      const applied = await this.apply(name);
      if (!applied) {
        delete state.sidebars.presets[name];
        state.sidebars.active = previous;
        await this.persist();
        this.onChange();
        return false;
      }
      this.touchPresetRecent(name);
      await this.persist();
      this.onChange();
      new Notice(`Created sidebar preset "${name}"`);
      return true;
    });
  }

  async renamePreset(oldName: string, rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      const name = rawName.trim();
      if (!sidebars || !name || !hasOwn(sidebars.presets, oldName)) return false;
      if (name === oldName) return true;
      if (hasOwn(sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      const renamed: Record<string, SidebarPreset> = {};
      for (const [key, value] of Object.entries(sidebars.presets)) {
        renamed[key === oldName ? name : key] = value;
      }
      sidebars.presets = renamed;
      if (sidebars.active === oldName) sidebars.active = name;
      state.sidebarPresetRecency = this.recentPresetNames.map((item) => (item === oldName ? name : item));
      await this.persist();
      this.onChange();
      new Notice(`Renamed sidebar preset to "${name}"`);
      return true;
    });
  }

  async reorderPreset(name: string, neighborName: string): Promise<void> {
    if (Platform.isMobile) return;
    await this.runExclusive(async () => {
      const sidebars = this.getState().sidebars;
      if (!sidebars || name === neighborName || !hasOwn(sidebars.presets, name) || !hasOwn(sidebars.presets, neighborName)) return;
      const state = this.getState();
      const recent = this.recentPresetNames;
      const first = recent.indexOf(name);
      const second = recent.indexOf(neighborName);
      if (first >= 0 && second >= 0) {
        [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
        state.sidebarPresetRecency = recent;
      }
      sidebars.presets = swapRecordKeys(sidebars.presets, name, neighborName);
      await this.persist();
      this.onChange();
    });
  }

  async delete(name: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    return this.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
      if (sidebars.active !== name) {
        const remaining = { ...sidebars.presets };
        delete remaining[name];
        sidebars.presets = remaining;
        state.sidebarPresetRecency = this.recentPresetNames.filter((item) => item !== name);
        await this.persist();
        this.onChange();
        return true;
      }
      const names = this.presetNames;
      const index = names.indexOf(name);
      const previousPresets = sidebars.presets;
      const previousActive = sidebars.active;
      const remaining = { ...sidebars.presets };
      delete remaining[name];
      if (Object.keys(remaining).length === 0) {
        const fresh = "default";
        remaining[fresh] = { left: null, right: null };
        sidebars.presets = remaining;
        sidebars.active = fresh;
        const applied = await this.apply(fresh);
        if (!applied) {
          sidebars.presets = previousPresets;
          sidebars.active = previousActive;
          await this.persist();
          return false;
        }
        state.sidebarPresetRecency = [fresh];
        await this.persist();
        this.onChange();
        new Notice(`Deleted sidebar preset "${name}" (started "${fresh}")`);
        return true;
      }
      const keys = Object.keys(remaining);
      let next = names[(index + 1) % names.length];
      if (!next || next === name || !hasOwn(remaining, next)) next = keys[0];
      if (!next) return false;
      sidebars.presets = remaining;
      sidebars.active = next;
      const applied = await this.apply(next);
      if (!applied) {
        sidebars.presets = previousPresets;
        sidebars.active = previousActive;
        await this.persist();
        return false;
      }
      state.sidebarPresetRecency = [next, ...this.recentPresetNames.filter((item) => item !== next && item !== name)];
      await this.persist();
      this.onChange();
      new Notice(`Deleted sidebar preset "${name}"`);
      return true;
 
    });
  }
  suggestPresetName(): string {
    return uniqueName(this.presetNames, "preset");
  }

  async cycle(
    delta: number,
    onPlanned?: (info: { target: string; exited: string }) => void,
    onFailed?: (info: { target: string; active: string }) => void,
  ): Promise<void> {
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  private async applyCandidate(
    preset: SidebarPreset,
    label: string,
  ): Promise<boolean> {
    this.applyingSidebar = true;
    const previous = this.host.captureSidebarPreset();
    let applied = false;
    try {
      applied = await this.host.applySidebarPreset(preset);
      if (!applied) {
        try {
          const restored = await this.host.applySidebarPreset(previous);
          if (!restored) console.error("omux: failed to restore previous sidebar layout");
        } catch (recoveryErr) {
          console.error("omux: failed to restore sidebars after apply error", recoveryErr);
        }
        new Notice(`Failed to apply sidebar preset "${label}"`);
      }
      return applied;
    } finally {
      this.applyingSidebar = false;
      if (this.layoutDirty) {
        this.layoutDirty = false;
        if (applied) this.captureLayoutChange();
      }
      this.onChange();
    }
  }

  private async apply(name: string): Promise<boolean> {
    const preset = this.getPreset(name);
    if (!preset) return false;
    return this.applyCandidate(preset, name);
  }

  async addPane(side: "left" | "right", type: string): Promise<void> {
    if (Platform.isMobile) return;
    await this.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars) return;
      this.captureActiveSidebarPreset();
      const preset = sidebars.presets[sidebars.active];
      if (!preset) return;
      const previous = preset[side];
      const previousSideRecency = state.sidebarSideRecency;
      preset[side] = appendSidebarPane(preset[side], type);
      state.sidebarSideRecency = [side, ...this.getOrderedSides().filter((item) => item !== side)];
      const applied = await this.apply(sidebars.active);
      if (!applied) {
        preset[side] = previous;
        if (previousSideRecency === undefined) delete state.sidebarSideRecency;
        else state.sidebarSideRecency = previousSideRecency;
      } else {
        this.touchPaneRecent(type);
        await this.host.revealSidebarPane(type, this.getOrderedSides());
      }
      await this.persist();
      this.onChange();
    });
  }
}

export type { TreeNode };
