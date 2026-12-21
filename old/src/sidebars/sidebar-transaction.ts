import { Notice } from "obsidian";
import type { OmuxData } from "../types";
import {
  SIDEBAR_COMPARE_FULL,
  compareSidebarPresets,
  type SidebarApplyOptions,
  type SidebarPreset,
} from "../core/sidebars";
import { deepClone } from "../utils";
import { debugLog } from "../debug";
import type { SidebarHost, SidebarStateGetter } from "./contracts";

export interface SidebarStateSnapshot {
  sidebars: OmuxData["sidebars"];
  sidebarPresetRecency: OmuxData["sidebarPresetRecency"];
  sidebarSideRecency: OmuxData["sidebarSideRecency"];
  paneRecency: OmuxData["paneRecency"];
  live: SidebarPreset;
}

export class SidebarOperationRunner {
  private chain: Promise<void> = Promise.resolve();
  private depth = 0;
  private applying = false;
  private dirty = false;

  constructor(private onDirty: () => void) {}

  get busy(): boolean {
    return this.depth > 0 || this.applying;
  }

  get isApplying(): boolean {
    return this.applying;
  }

  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    debugLog("sidebar-runner", "queue operation", () => ({ depth: this.depth, applying: this.applying, busy: this.busy }));
    const run = this.chain.then(async () => {
      this.depth += 1;
      debugLog("sidebar-runner", "operation start", () => ({ depth: this.depth, applying: this.applying }));
      try {
        return await task();
      } finally {
        this.depth -= 1;
        debugLog("sidebar-runner", "operation end", () => ({ depth: this.depth, applying: this.applying, dirty: this.dirty }));
        if (this.depth === 0 && !this.applying && this.dirty) {
          this.dirty = false;
          debugLog("sidebar-runner", "flush dirty layout");
          this.onDirty();
        }
      }
    });
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  onLayoutChange(): void {
    debugLog("sidebar-runner", "layout change", () => ({ busy: this.busy, applying: this.applying, dirty: this.dirty }));
    if (this.busy) {
      this.dirty = true;
      return;
    }
    this.onDirty();
  }

  beginApply(): void {
    debugLog("sidebar-runner", "begin apply", () => ({ dirty: this.dirty }));
    this.applying = true;
  }

  endApply(applied: boolean): void {
    debugLog("sidebar-runner", "end apply", () => ({ applied, dirty: this.dirty }));
    this.applying = false;
    if (this.dirty) {
      this.dirty = false;
      if (applied) this.onDirty();
    }
  }

  clearDirty(): void {
    this.dirty = false;
  }
}

export class SidebarTransaction {
  constructor(
    private host: SidebarHost,
    private getState: SidebarStateGetter,
    private persist: () => Promise<void>,
    private onChange: () => void,
    private runner: SidebarOperationRunner,
  ) {}

  snapshot(): SidebarStateSnapshot {
    const state = this.getState();
    const snapshot = {
      sidebars: deepClone(state.sidebars),
      sidebarPresetRecency: deepClone(state.sidebarPresetRecency),
      sidebarSideRecency: deepClone(state.sidebarSideRecency),
      paneRecency: deepClone(state.paneRecency),
      live: this.host.captureSidebarPreset(),
    };
    debugLog("sidebar-transaction", "snapshot", () => ({
      active: snapshot.sidebars?.active ?? null,
      presets: snapshot.sidebars ? Object.keys(snapshot.sidebars.presets).length : 0,
    }));
    return snapshot;
  }

  private restore(snapshot: SidebarStateSnapshot): void {
    const state = this.getState();
    if (snapshot.sidebars === undefined) delete state.sidebars;
    else state.sidebars = deepClone(snapshot.sidebars);
    if (snapshot.sidebarPresetRecency === undefined) delete state.sidebarPresetRecency;
    else state.sidebarPresetRecency = deepClone(snapshot.sidebarPresetRecency);
    if (snapshot.sidebarSideRecency === undefined) delete state.sidebarSideRecency;
    else state.sidebarSideRecency = deepClone(snapshot.sidebarSideRecency);
    if (snapshot.paneRecency === undefined) delete state.paneRecency;
    else state.paneRecency = deepClone(snapshot.paneRecency);
  }

  private async rollbackAfterPersistFailure(snapshot: SidebarStateSnapshot, label: string): Promise<void> {
    debugLog("sidebar-transaction", "persist rollback", () => ({ label }));
    const liveNow = this.host.captureSidebarPreset();
    const liveChanged = !compareSidebarPresets(liveNow, snapshot.live, SIDEBAR_COMPARE_FULL);
    this.restore(snapshot);
    if (liveChanged) {
      this.runner.beginApply();
      try {
        const restored = await this.host.applySidebarPreset(snapshot.live, {
          applyDimensions: true,
          comparePolicy: SIDEBAR_COMPARE_FULL,
        });
        if (!restored) console.error("omux: failed to restore sidebar layout after save failure");
      } catch (err) {
        console.error("omux: failed to restore sidebar layout after save failure", err);
      } finally {
        this.runner.endApply(false);
        this.runner.clearDirty();
      }
    }
    this.onChange();
    new Notice(`Failed to save sidebar ${label}; reverted.`);
    debugLog("sidebar-transaction", "persist rollback complete", () => ({ label }));
  }

  async persistOrRollback(snapshot: SidebarStateSnapshot, label: string): Promise<boolean> {
    try {
      await this.persist();
      debugLog("sidebar-transaction", "persist ok", () => ({ label }));
      return true;
    } catch (err) {
      console.error(`omux: failed to save sidebar ${label}`, err);
      debugLog("sidebar-transaction", "persist failed", () => ({ label, error: String(err) }));
      await this.rollbackAfterPersistFailure(snapshot, label);
      return false;
    }
  }

  async applyPreset(
    preset: SidebarPreset,
    label: string,
    options: SidebarApplyOptions,
  ): Promise<boolean> {
    debugLog("sidebar-transaction", "apply preset start", () => ({ label, applyDimensions: options.applyDimensions !== false }));
    this.runner.beginApply();
    const previous = this.host.captureSidebarPreset();
    let applied = false;
    try {
      applied = await this.host.applySidebarPreset(preset, options);
      debugLog("sidebar-transaction", "apply preset result", () => ({ label, applied }));
      if (!applied) {
        try {
          const restored = await this.host.applySidebarPreset(previous, {
            applyDimensions: true,
            comparePolicy: SIDEBAR_COMPARE_FULL,
          });
          if (!restored) console.error("omux: failed to restore previous sidebar layout");
        } catch (recoveryErr) {
          console.error("omux: failed to restore sidebars after apply error", recoveryErr);
        }
        new Notice(`Failed to apply sidebar preset "${label}"`);
      }
      return applied;
    } finally {
      this.runner.endApply(applied);
      this.onChange();
      debugLog("sidebar-transaction", "apply preset complete", () => ({ label, applied }));
    }
  }
}
