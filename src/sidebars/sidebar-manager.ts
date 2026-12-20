import { App, Notice, WorkspaceLeaf } from "obsidian";
import type {
  OmuxData,
  PaneOption,
  SerializedLayout,
  SidebarNode,
  SidebarPreset,
  ViewRegistryLike,
} from "../types";
import { deepClone, hasOwn, uniqueName } from "../utils";
import {
  appendSidebarPane,
  buildSidebarLayout,
  cleanSidebarPreset,
  collectSidebarViewTypes,
  getAvailablePanes,
} from "./model";

export class SidebarManager {
  private dataSaveTimer: number | null = null;
  private applyingSidebar = false;

  constructor(
    private app: App,
    private getState: () => OmuxData,
    private persist: () => Promise<void>,
    private onChange: () => void,
  ) {}

  get isApplying(): boolean {
    return this.applyingSidebar;
  }

  get activePresetName(): string {
    return this.getState().sidebars?.active ?? "";
  }

  get presetNames(): string[] {
    return Object.keys(this.getState().sidebars?.presets ?? {});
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
    const registry = (this.app as unknown as { viewRegistry?: ViewRegistryLike }).viewRegistry;
    return getAvailablePanes(registry);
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
    const state = this.getState();
    state.settings = { ...(state.settings ?? {}), uniqueSidebarPanes: value };
    await this.persist();
  }

  async pickOrFocusPane(type: string): Promise<boolean> {
    if (!this.getUniqueSidebarPanes()) return false;
    if (await this.focusLivePane(type)) return true;
    const active = this.activePresetName;
    const activePreset = this.getPreset(active);
    if (activePreset && this.presetHasType(activePreset, type)) {
      await this.apply(active);
      await this.focusLivePane(type);
      return true;
    }
    for (const name of this.presetNames) {
      if (name === active) continue;
      const preset = this.getPreset(name);
      if (!preset || !this.presetHasType(preset, type)) continue;
      await this.select(name);
      await this.focusLivePane(type);
      return true;
    }
    return false;
  }

  private presetHasType(preset: SidebarPreset, type: string): boolean {
    return collectSidebarViewTypes(preset.left).includes(type) || collectSidebarViewTypes(preset.right).includes(type);
  }

  private async focusLivePane(type: string): Promise<boolean> {
    const ws = this.app.workspace;
    for (const side of this.getOrderedSides()) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const matches = ws.getLeavesOfType(type).filter((leaf) => (leaf.getRoot() as unknown) === split);
      const target = matches[matches.length - 1];
      if (target) {
        await this.focusLeaf(target);
        return true;
      }
    }
    return false;
  }

  private async focusLeaf(leaf: WorkspaceLeaf): Promise<void> {
    try {
      await this.app.workspace.revealLeaf(leaf);
    } catch (err) {
      console.error("omux: failed to reveal sidebar pane", err);
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
  }

  async initialize(): Promise<void> {
    this.processLoadedState();
    const state = this.getState();
    if (!state.sidebars || !state.sidebars.active || Object.keys(state.sidebars.presets).length === 0) {
      const name = "default";
      state.sidebars = {
        active: name,
        presets: {
          ...(state.sidebars?.presets ?? {}),
          [name]: this.captureCurrentSidebarPreset(),
        },
      };
      await this.persist();
      return;
    }
    const active = state.sidebars.active;
    const target = this.getPreset(active);
    if (!target) return;
    const current = this.captureCurrentSidebarPreset();
    if (JSON.stringify(current) !== JSON.stringify(target)) {
      await this.apply(active);
      this.onChange();
    }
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
    state.sidebars = {
      active: active && presets[active] ? active : Object.keys(presets)[0] ?? "",
      presets,
    };
    const legacy = state.settings?.autoSelectSidebarWithPane;
    state.settings = {
      uniqueSidebarPanes:
        typeof state.settings?.uniqueSidebarPanes === "boolean"
          ? state.settings.uniqueSidebarPanes
          : typeof legacy === "boolean"
            ? legacy
            : true,
    };
  }

  onLayoutChange(): void {
    if (this.applyingSidebar) return;
    this.captureActiveSidebarPreset();
    this.scheduleDataSave();
  }

  onUnload(): void {
    if (this.dataSaveTimer !== null) {
      window.clearTimeout(this.dataSaveTimer);
      this.dataSaveTimer = null;
    }
    this.captureActiveSidebarPreset();
    void this.persist();
  }

  private scheduleDataSave(): void {
    if (this.dataSaveTimer !== null) window.clearTimeout(this.dataSaveTimer);
    this.dataSaveTimer = window.setTimeout(() => {
      this.dataSaveTimer = null;
      void this.persist();
    }, 150);
  }

  private captureCurrentSidebarPreset(): SidebarPreset {
    const layout = this.app.workspace.getLayout() as SerializedLayout;
    return cleanSidebarPreset({ left: layout.left, right: layout.right });
  }

  private captureActiveSidebarPreset(): void {
    const state = this.getState();
    const active = state.sidebars?.active;
    if (!state.sidebars || !active) return;
    state.sidebars.presets[active] = this.captureCurrentSidebarPreset();
  }

  async select(name: string): Promise<void> {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars || !hasOwn(sidebars.presets, name)) return;
    if (sidebars.active === name) return;
    this.captureActiveSidebarPreset();
    const previous = sidebars.active;
    sidebars.active = name;
    const applied = await this.apply(name);
    if (!applied) sidebars.active = previous;
    await this.persist();
    this.onChange();
  }

  async create(rawName: string): Promise<boolean> {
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
    await this.persist();
    this.onChange();
    new Notice(`Created sidebar preset "${name}"`);
    return true;
  }

  suggestPresetName(): string {
    return uniqueName(this.presetNames, "preset");
  }

  async cycle(delta: number): Promise<void> {
    const names = this.presetNames;
    if (names.length === 0) return;
    let index = names.indexOf(this.activePresetName);
    if (index < 0) index = 0;
    const next = names[(index + delta + names.length) % names.length];
    if (next) await this.select(next);
  }

  private async apply(name: string, focusPane?: { side: "left" | "right"; viewType: string }): Promise<boolean> {
    const preset = this.getPreset(name);
    if (!preset) return false;
    const ws = this.app.workspace;
    this.applyingSidebar = true;
    let current: SerializedLayout | null = null;
    try {
      const defaults: Record<string, unknown> = {};
      ws.iterateAllLeaves((leaf) => {
        const viewState = leaf.getViewState();
        if (viewState.type && !hasOwn(defaults, viewState.type)) {
          defaults[viewState.type] = deepClone(viewState.state ?? {});
        }
      });
      current = ws.getLayout() as SerializedLayout;
      const merged = deepClone(current);
      merged.left = buildSidebarLayout(preset.left, defaults, current.left);
      merged.right = buildSidebarLayout(preset.right, defaults, current.right);
      await ws.changeLayout(merged);
      if (focusPane) await this.focusPane(focusPane);
      ws.requestSaveLayout();
      return true;
    } catch (err) {
      console.error("omux: failed to apply sidebar preset", err);
      new Notice(`Failed to apply sidebar preset "${name}"`);
      if (current) {
        try {
          await ws.changeLayout(current);
        } catch (recoveryErr) {
          console.error("omux: failed to restore workspaces after preset error", recoveryErr);
        }
      }
      return false;
    } finally {
      this.applyingSidebar = false;
      this.onChange();
    }
  }

  private async focusPane(focusPane: { side: "left" | "right"; viewType: string }): Promise<void> {
    const ws = this.app.workspace;
    const split = focusPane.side === "left" ? ws.leftSplit : ws.rightSplit;
    const matches = ws.getLeavesOfType(focusPane.viewType).filter((leaf) => (leaf.getRoot() as unknown) === split);
    const target = matches[matches.length - 1];
    if (target) await this.focusLeaf(target);
  }

  async addPane(side: "left" | "right", type: string): Promise<void> {
    const state = this.getState();
    const sidebars = state.sidebars;
    if (!sidebars) return;
    this.captureActiveSidebarPreset();
    const preset = sidebars.presets[sidebars.active];
    if (!preset) return;
    const previous = preset[side];
    preset[side] = appendSidebarPane(preset[side], type);
    state.sidebarSideRecency = [side, ...this.getOrderedSides().filter((item) => item !== side)];
    const applied = await this.apply(sidebars.active, { side, viewType: type });
    if (!applied) preset[side] = previous;
    await this.persist();
    this.onChange();
  }
}

export type { SidebarNode };
