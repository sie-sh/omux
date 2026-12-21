import { Notice, Platform } from "obsidian";
import type {
  OmuxData,
  OmuxSettings,
  PaneOption,
} from "../types";
import type { SidebarPreset } from "../core/sidebars/schema";
import { hasOwn, swapRecordKeys, uniqueName } from "../utils";
import { debugLog } from "../debug";
import {
  appendSidebarPane,
  collectSidebarViewTypes,
  compareSidebarPresets,
  migrateSidebarPreset,
  needsSidebarPresetMigration,
  presetHasSidebarPane,
  sidebarTreeContainsType,
} from "../core/sidebars";
import type { SidebarHost } from "./contracts";
import { CycleQueue } from "../core/cycle-queue";
import {
  applySidebarSettingsPolicy,
  emptySidebarPreset,
  sidebarComparePolicyFor,
} from "./sidebar-state";
import { SidebarOperationRunner, SidebarTransaction } from "./sidebar-transaction";

export class SidebarManager {
  private dataSaveTimer: number | null = null;
  private runner: SidebarOperationRunner;
  private transaction: SidebarTransaction;
  private cycleQueue: CycleQueue;

  constructor(
    private host: SidebarHost,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
    private onChange: () => void,
  ) {
    this.runner = new SidebarOperationRunner(() => this.captureLayoutChange());
    this.transaction = new SidebarTransaction(
      host,
      getState,
      persist,
      onChange,
      this.runner,
    );
    this.cycleQueue = new CycleQueue({
      getNames: () => this.presetNames,
      getActive: () => this.activePresetName,
      run: (name) => this.select(name),
      isBusy: () => this.runner.busy,
    });
  }

  get isApplying(): boolean {
    return this.runner.busy;
  }

  get activePresetName(): string {
    if (Platform.isMobile) return "mobile";
    return this.getState().sidebars?.active ?? "";
  }

  private getMobilePreset(): SidebarPreset | undefined {
    const sidebars = this.getState().sidebars;
    const raw = sidebars?.mobile;
    if (!raw) return undefined;
    if (!needsSidebarPresetMigration(raw)) return raw;
    const preset = migrateSidebarPreset(raw);
    if (sidebars) sidebars.mobile = preset;
    debugLog("sidebar", "migrated mobile preset on pickup");
    this.scheduleDataSave();
    return preset;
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
    const sidebars = this.getState().sidebars;
    const raw = sidebars?.presets[name];
    if (!raw) return undefined;
    if (!needsSidebarPresetMigration(raw)) return raw;
    const preset = migrateSidebarPreset(raw);
    if (sidebars) sidebars.presets[name] = preset;
    debugLog("sidebar", "migrated preset on pickup", () => ({ name }));
    this.scheduleDataSave();
    return preset;
  }

  getPresetViews(name: string): { left: string[]; right: string[] } {
    const preset = this.getPreset(name);
    return {
      left: collectSidebarViewTypes(preset?.left.tree),
      right: collectSidebarViewTypes(preset?.right.tree),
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
    await this.runner.runExclusive(async () => {
      if (type === neighborType) return;
      const ordered = this.recentPaneTypes();
      const first = ordered.indexOf(type);
      const second = ordered.indexOf(neighborType);
      if (first < 0 || second < 0 || !this.getState().sidebars) return;
      const snapshot = this.transaction.snapshot();
      [ordered[first], ordered[second]] = [ordered[second] as string, ordered[first] as string];
      this.getState().paneRecency = ordered;
      if (!(await this.transaction.persistOrRollback(snapshot, "pane order"))) return;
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

  getSaveSidebarDimensions(): boolean {
    return this.getState().settings?.saveSidebarDimensions === true;
  }

  getCaptureSidebarOpenState(): boolean {
    return this.getState().settings?.captureSidebarOpenState !== false;
  }

  private async updateSetting(patch: Partial<OmuxSettings>): Promise<void> {
    if (Platform.isMobile) return;
    debugLog("sidebar", "update settings", () => patch);
    await this.runner.runExclusive(async () => {
      const state = this.getState();
      const snapshot = this.transaction.snapshot();
      state.settings = { ...(state.settings ?? {}), ...patch };
      await this.transaction.persistOrRollback(snapshot, "settings");
    });
  }

  async setUniqueSidebarPanes(value: boolean): Promise<void> {
    await this.updateSetting({ uniqueSidebarPanes: value });
  }

  async setSaveSidebarDimensions(value: boolean): Promise<void> {
    await this.updateSetting({ saveSidebarDimensions: value });
  }

  async setCaptureSidebarOpenState(value: boolean): Promise<void> {
    await this.updateSetting({ captureSidebarOpenState: value });
  }

  async pickOrFocusPane(type: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    debugLog("sidebar", "pickOrFocusPane start", () => ({ type, active: this.activePresetName }));
    return this.runner.runExclusive(async () => {
      const snapshot = this.transaction.snapshot();
      const touched = async (): Promise<boolean> => {
        this.touchPaneRecent(type);
        return this.transaction.persistOrRollback(snapshot, "pane selection");
      };
      if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
        debugLog("sidebar", "pickOrFocusPane revealed existing", () => ({ type }));
        return touched();
      }
      if (!this.getUniqueSidebarPanes()) {
        debugLog("sidebar", "pickOrFocusPane not found; unique panes disabled", () => ({ type }));
        return false;
      }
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
        if (await this.host.revealSidebarPane(type, this.getOrderedSides())) {
          debugLog("sidebar", "pickOrFocusPane switched preset", () => ({ type, preset: name }));
          return touched();
        }
        if (active && this.getPreset(active)) await this.selectUnlocked(active);
      }
      if (active && this.getPreset(active)) await this.selectUnlocked(active);
      debugLog("sidebar", "pickOrFocusPane not found", () => ({ type }));
      return false;
    });
  }

  presetHasType(preset: SidebarPreset | undefined, type: string): boolean {
    return presetHasSidebarPane(preset, type);
  }

  findPresetWithPane(type: string, excludeName?: string): string | undefined {
    if (Platform.isMobile) return undefined;
    return this.recentPresetNames.find(
      (name) => name !== excludeName && this.presetHasType(this.getPreset(name), type),
    );
  }

  private filterPresetBySettings(preset: SidebarPreset): SidebarPreset {
    const migrated = migrateSidebarPreset(preset);
    return applySidebarSettingsPolicy(migrated, this.getState().settings, Platform.isMobile);
  }

  private captureCurrentSidebarPreset(): SidebarPreset {
    return this.filterPresetBySettings(this.host.captureSidebarPreset());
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
      sidebarTreeContainsType(preset[side].tree, viewType),
    );
    return [...preferred, ...this.getOrderedSides().filter((side) => !preferred.includes(side))];
  }

  async openPaneInPreset(presetName: string, viewType: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    debugLog("sidebar", "openPaneInPreset start", () => ({ presetName, viewType }));
    return this.runner.runExclusive(async () => {
      const snapshot = this.transaction.snapshot();
      const preset = this.getPreset(presetName);
      if (!preset) return false;
      if (presetName !== this.activePresetName && !(await this.selectUnlocked(presetName))) return false;
      if (this.activePresetName !== presetName) return false;
      const sides = this.sidesForPresetPane(preset, viewType);
      if (await this.host.revealSidebarPane(viewType, sides)) {
        debugLog("sidebar", "openPaneInPreset revealed", () => ({ presetName, viewType, sides }));
        this.touchPaneRecent(viewType);
        return this.transaction.persistOrRollback(snapshot, "pane reveal");
      }
      if (!(await this.apply(presetName))) return false;
      const revealed = await this.host.revealSidebarPane(viewType, sides);
      debugLog("sidebar", "openPaneInPreset apply result", () => ({ presetName, viewType, revealed }));
      if (revealed) {
        this.touchPaneRecent(viewType);
        if (!(await this.transaction.persistOrRollback(snapshot, "pane reveal"))) return false;
      }
      return revealed;
    });
  }

  async initialize(): Promise<void> {
    const state = this.getState();
    debugLog("sidebar", "initialize start", () => ({
      mobile: Platform.isMobile,
      active: state.sidebars?.active ?? "",
      presets: state.sidebars ? Object.keys(state.sidebars.presets).length : 0,
    }));
    if (Platform.isMobile) {
      const current = this.captureCurrentSidebarPreset();
      const existing = this.getMobilePreset();
      const existingEmpty = !!existing && !existing.left.tree && !existing.right.tree;
      const currentHasPanes = !!(current.left.tree || current.right.tree);
      const mobile = !existing || (existingEmpty && currentHasPanes) ? current : existing;
      state.sidebars = {
        active: state.sidebars?.active ?? "",
        presets: state.sidebars?.presets ?? {},
        mobile,
      };
      state.sidebarPresetRecency = this.recentPresetNames;
      const policy = sidebarComparePolicyFor(state.settings, true, "capture");
      if (!compareSidebarPresets(current, mobile, policy)) {
        debugLog("sidebar", "initialize mobile apply");
        await this.applyPresetObject(mobile, "mobile");
        this.onChange();
      }
      await this.persist();
      debugLog("sidebar", "initialize mobile complete");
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
      debugLog("sidebar", "initialize created default", () => ({ name }));
      return;
    }
    const active = state.sidebars.active;
    const target = this.getPreset(active);
    if (!target) return;
    const current = this.captureCurrentSidebarPreset();
    if (this.getSaveSidebarDimensions()) {
      for (const side of ["left", "right"] as const) {
        if (target[side].width === undefined && typeof current[side].width === "number") {
          target[side].width = current[side].width;
        }
      }
    }
    if (!Platform.isMobile && this.getCaptureSidebarOpenState()) {
      for (const side of ["left", "right"] as const) {
        if (target[side].open === undefined && typeof current[side].open === "boolean") {
          target[side].open = current[side].open;
        }
      }
    }
    const policy = sidebarComparePolicyFor(state.settings, false, "capture");
    if (!compareSidebarPresets(current, target, policy)) {
      debugLog("sidebar", "initialize apply active preset", () => ({ active }));
      await this.apply(active);
      this.onChange();
    }
    this.touchPresetRecent(active);
    await this.persist();
    debugLog("sidebar", "initialize complete", () => ({ active }));
  }

  onLayoutChange(): void {
    this.runner.onLayoutChange();
  }

  private captureLayoutChange(): void {
    const current = this.captureCurrentSidebarPreset();
    const state = this.getState();
    const policy = sidebarComparePolicyFor(state.settings, Platform.isMobile, "capture");
    debugLog("sidebar", "capture layout change", () => ({ mobile: Platform.isMobile, active: state.sidebars?.active ?? "" }));
    if (Platform.isMobile) {
      const existing = this.getMobilePreset();
      if (!state.sidebars || (existing && compareSidebarPresets(current, existing, policy))) return;
      state.sidebars.mobile = current;
      debugLog("sidebar", "autosaved mobile preset");
      this.scheduleDataSave();
      return;
    }
    const active = state.sidebars?.active;
    if (!state.sidebars || !active) return;
    const existing = state.sidebars.presets[active];
    if (existing && compareSidebarPresets(current, existing, policy)) {
      debugLog("sidebar", "layout change matches stored preset", () => ({ active }));
      return;
    }
    state.sidebars.presets[active] = current;
    debugLog("sidebar", "autosaved active preset", () => ({ active }));
    this.scheduleDataSave();
  }

  onUnload(): void {
    debugLog("sidebar", "onUnload", () => ({ busy: this.runner.busy }));
    if (this.dataSaveTimer !== null) {
      window.clearTimeout(this.dataSaveTimer);
      this.dataSaveTimer = null;
    }
    if (!this.runner.busy) {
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
    debugLog("sidebar", "select requested", () => ({ name, captureCurrent: options.captureCurrent !== false }));
    return this.runner.runExclusive(() => this.selectUnlocked(name, options));
  }

  private async selectUnlocked(
    name: string,
    options: { captureCurrent?: boolean } = {},
  ): Promise<boolean> {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) {
      debugLog("sidebar", "select ignored: missing preset", () => ({ name }));
      return false;
    }
    if (sidebars.active === name) {
      debugLog("sidebar", "select ignored: already active", () => ({ name }));
      return true;
    }
    if (!this.getPreset(name)) return false;
    const snapshot = this.transaction.snapshot();
    if (options.captureCurrent !== false) this.captureActiveSidebarPreset();
    const previous = sidebars.active;
    sidebars.active = name;
    debugLog("sidebar", "select apply", () => ({ previous, target: name }));
    const applied = await this.apply(name);
    if (!applied) sidebars.active = previous;
    else this.touchPresetRecent(name);
    if (!(await this.transaction.persistOrRollback(snapshot, "preset switch"))) return false;
    this.onChange();
    debugLog("sidebar", "select complete", () => ({ previous, target: name, applied, active: sidebars.active }));
    return applied;
  }

  async create(rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    debugLog("sidebar", "create requested", () => ({ rawName }));
    return this.runner.runExclusive(async () => {
      const state = this.getState();
      const name = rawName.trim();
      if (!name || !state.sidebars) return false;
      if (hasOwn(state.sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      const snapshot = this.transaction.snapshot();
      this.captureActiveSidebarPreset();
      const previous = state.sidebars.active;
      state.sidebars.presets[name] = emptySidebarPreset();
      state.sidebars.active = name;
      const applied = await this.apply(name);
      if (!applied) {
        delete state.sidebars.presets[name];
        state.sidebars.active = previous;
        if (!(await this.transaction.persistOrRollback(snapshot, "preset creation"))) return false;
        this.onChange();
        return false;
      }
      this.touchPresetRecent(name);
      if (!(await this.transaction.persistOrRollback(snapshot, "preset creation"))) return false;
      this.onChange();
      new Notice(`Created sidebar preset "${name}"`);
      debugLog("sidebar", "create complete", () => ({ name }));
      return true;
    });
  }

  async renamePreset(oldName: string, rawName: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    debugLog("sidebar", "rename requested", () => ({ oldName, rawName }));
    return this.runner.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      const name = rawName.trim();
      if (!sidebars || !name || !hasOwn(sidebars.presets, oldName)) return false;
      if (name === oldName) return true;
      if (hasOwn(sidebars.presets, name)) {
        new Notice(`Sidebar preset "${name}" already exists.`);
        return false;
      }
      const snapshot = this.transaction.snapshot();
      const renamed: Record<string, SidebarPreset> = {};
      for (const [key, value] of Object.entries(sidebars.presets)) {
        renamed[key === oldName ? name : key] = value;
      }
      sidebars.presets = renamed;
      if (sidebars.active === oldName) sidebars.active = name;
      state.sidebarPresetRecency = this.recentPresetNames.map((item) => (item === oldName ? name : item));
      if (!(await this.transaction.persistOrRollback(snapshot, "preset rename"))) return false;
      this.onChange();
      new Notice(`Renamed sidebar preset to "${name}"`);
      debugLog("sidebar", "rename complete", () => ({ oldName, name }));
      return true;
    });
  }

  async reorderPreset(name: string, neighborName: string): Promise<void> {
    if (Platform.isMobile) return;
    debugLog("sidebar", "reorder requested", () => ({ name, neighborName }));
    await this.runner.runExclusive(async () => {
      const sidebars = this.getState().sidebars;
      if (!sidebars || name === neighborName || !hasOwn(sidebars.presets, name) || !hasOwn(sidebars.presets, neighborName)) return;
      const state = this.getState();
      const snapshot = this.transaction.snapshot();
      const recent = this.recentPresetNames;
      const first = recent.indexOf(name);
      const second = recent.indexOf(neighborName);
      if (first >= 0 && second >= 0) {
        [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
        state.sidebarPresetRecency = recent;
      }
      sidebars.presets = swapRecordKeys(sidebars.presets, name, neighborName);
      if (!(await this.transaction.persistOrRollback(snapshot, "preset order"))) return;
      this.onChange();
    });
  }

  async delete(name: string): Promise<boolean> {
    if (Platform.isMobile) return false;
    debugLog("sidebar", "delete requested", () => ({ name }));
    return this.runner.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars || !hasOwn(sidebars.presets, name)) return false;
      const snapshot = this.transaction.snapshot();
      if (sidebars.active !== name) {
        const remaining = { ...sidebars.presets };
        delete remaining[name];
        sidebars.presets = remaining;
        state.sidebarPresetRecency = this.recentPresetNames.filter((item) => item !== name);
        if (!(await this.transaction.persistOrRollback(snapshot, "preset deletion"))) return false;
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
        remaining[fresh] = emptySidebarPreset();
        sidebars.presets = remaining;
        sidebars.active = fresh;
        const applied = await this.apply(fresh);
        if (!applied) {
          sidebars.presets = previousPresets;
          sidebars.active = previousActive;
          await this.transaction.persistOrRollback(snapshot, "preset deletion");
          this.onChange();
          return false;
        }
        state.sidebarPresetRecency = [fresh];
        if (!(await this.transaction.persistOrRollback(snapshot, "preset deletion"))) return false;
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
        await this.transaction.persistOrRollback(snapshot, "preset deletion");
        this.onChange();
        return false;
      }
      state.sidebarPresetRecency = [next, ...this.recentPresetNames.filter((item) => item !== next && item !== name)];
      if (!(await this.transaction.persistOrRollback(snapshot, "preset deletion"))) return false;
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
    debugLog("sidebar", "cycle requested", () => ({ delta, active: this.activePresetName }));
    await this.cycleQueue.cycle(delta, onPlanned, onFailed);
  }

  private async applyPresetObject(preset: SidebarPreset, label: string): Promise<boolean> {
    const target = this.filterPresetBySettings(preset);
    const state = this.getState();
    debugLog("sidebar", "apply preset object", () => ({
      label,
      applyDimensions: this.getSaveSidebarDimensions(),
      openState: this.getCaptureSidebarOpenState(),
    }));
    return this.transaction.applyPreset(target, label, {
      applyDimensions: this.getSaveSidebarDimensions(),
      comparePolicy: sidebarComparePolicyFor(state.settings, Platform.isMobile, "apply"),
    });
  }

  private async apply(name: string): Promise<boolean> {
    const preset = this.getPreset(name);
    if (!preset) return false;
    return this.applyPresetObject(preset, name);
  }

  async addPane(side: "left" | "right", type: string): Promise<void> {
    if (Platform.isMobile) return;
    debugLog("sidebar", "addPane requested", () => ({ side, type }));
    await this.runner.runExclusive(async () => {
      const state = this.getState();
      const sidebars = state.sidebars;
      if (!sidebars) return;
      const snapshot = this.transaction.snapshot();
      this.captureActiveSidebarPreset();
      const preset = sidebars.presets[sidebars.active];
      if (!preset) return;
      const previous = preset[side];
      const previousSideRecency = state.sidebarSideRecency;
      preset[side] = { ...previous, tree: appendSidebarPane(previous.tree, type) };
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
      if (!(await this.transaction.persistOrRollback(snapshot, "pane addition"))) return;
      this.onChange();
      debugLog("sidebar", "addPane complete", () => ({ side, type, applied }));
    });
  }
}
