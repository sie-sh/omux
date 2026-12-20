import { App, Notice } from "obsidian";
import type {
  CoreWorkspacePlugin,
  InternalPlugins,
  SerializedLayout,
  SessionTab,
  WorkspacePluginInstance,
} from "../types";
import { deepClone, formatNow, hasOwn, nextSessionName } from "../utils";
import { collectSessionTabs, mergeSidebars, moveLeafBetweenLayouts } from "./layout";

export class SessionManager {
  private core: WorkspacePluginInstance | null = null;
  private loadingSession = false;
  private sessionSaveTimer: number | null = null;

  constructor(
    private app: App,
    private onChange: () => void,
  ) {}

  get isLoading(): boolean {
    return this.loadingSession;
  }

  get activeName(): string {
    return this.core?.activeWorkspace ?? "";
  }

  get names(): string[] {
    return this.core ? Object.keys(this.core.workspaces) : [];
  }

  getTabs(name: string): SessionTab[] {
    const layout = this.core?.workspaces[name];
    return layout ? collectSessionTabs(layout) : [];
  }

  async initialize(): Promise<void> {
    await this.ensureCore();
    if (this.core) await this.initSessions();
  }

  private async ensureCore(): Promise<void> {
    const manager = (this.app as unknown as { internalPlugins?: InternalPlugins }).internalPlugins;
    const registry = manager?.getPluginById?.("workspaces") ?? manager?.plugins?.workspaces ?? null;
    if (!registry) {
      console.warn("omux: built-in Workspaces plugin is unavailable");
      return;
    }
    if (!registry.enabled) await registry.enable();
    const instance = registry.instance;
    if (!instance) return;
    if (!instance.workspaces || typeof instance.workspaces !== "object") instance.workspaces = {};
    if (typeof instance.activeWorkspace !== "string") instance.activeWorkspace = "";
    this.core = instance;
  }

  private async initSessions(): Promise<void> {
    const core = this.core;
    if (!core) return;
    const names = Object.keys(core.workspaces);
    const active = core.activeWorkspace;
    if (!active || !hasOwn(core.workspaces, active)) {
      const name = names.length === 0 ? "default" : nextSessionName(names);
      core.activeWorkspace = name;
      this.writeCurrentLayout(name);
    } else {
      this.writeCurrentLayout(active);
    }
    await core.saveData();
  }

  onLayoutChange(): void {
    if (this.loadingSession) return;
    this.scheduleSessionSave();
  }

  onUnload(): void {
    if (this.sessionSaveTimer !== null) {
      window.clearTimeout(this.sessionSaveTimer);
      this.sessionSaveTimer = null;
    }
    if (this.core?.activeWorkspace && hasOwn(this.core.workspaces, this.core.activeWorkspace)) {
      this.writeCurrentLayout(this.core.activeWorkspace);
      void this.core.saveData();
    }
  }

  private scheduleSessionSave(): void {
    if (this.sessionSaveTimer !== null) window.clearTimeout(this.sessionSaveTimer);
    this.sessionSaveTimer = window.setTimeout(() => {
      this.sessionSaveTimer = null;
      void this.saveCurrentSession();
    }, 300);
  }

  private cancelSessionSave(): void {
    if (this.sessionSaveTimer !== null) {
      window.clearTimeout(this.sessionSaveTimer);
      this.sessionSaveTimer = null;
    }
  }

  private writeCurrentLayout(name: string): void {
    if (!this.core) return;
    const layout = deepClone(this.app.workspace.getLayout()) as SerializedLayout;
    layout.mtime = formatNow();
    this.core.workspaces[name] = layout;
  }

  private async saveCurrentSession(): Promise<void> {
    const core = this.core;
    if (!core) return;
    const active = core.activeWorkspace;
    if (!active || !hasOwn(core.workspaces, active)) return;
    this.writeCurrentLayout(active);
    await core.saveData();
  }

  async load(name: string): Promise<void> {
    const core = this.core;
    if (!core || this.loadingSession || !hasOwn(core.workspaces, name)) return;
    this.cancelSessionSave();
    const previous = core.activeWorkspace;
    this.loadingSession = true;
    try {
      if (previous && hasOwn(core.workspaces, previous)) {
        this.writeCurrentLayout(previous);
        await core.saveData();
      }
      if (name === previous) {
        this.app.workspace.requestSaveLayout();
        return;
      }
      await this.applySessionLayout(name);
    } catch (err) {
      console.error("omux: failed to load session", err);
      if (previous && hasOwn(core.workspaces, previous)) core.activeWorkspace = previous;
      new Notice(`Failed to load session "${name}"`);
    } finally {
      this.loadingSession = false;
      this.onChange();
    }
  }

  private async applySessionLayout(name: string): Promise<void> {
    const core = this.core;
    if (!core || !hasOwn(core.workspaces, name)) return;
    const current = this.app.workspace.getLayout() as SerializedLayout;
    const saved = core.workspaces[name];
    if (!saved) return;
    const target = mergeSidebars(saved, current);
    core.activeWorkspace = name;
    await this.app.workspace.changeLayout(target);
    this.app.workspace.requestSaveLayout();
    await core.saveData();
  }

  async cycle(delta: number): Promise<void> {
    const core = this.core;
    if (!core) return;
    const names = Object.keys(core.workspaces);
    if (names.length === 0) return;
    let index = names.indexOf(core.activeWorkspace);
    if (index < 0) index = 0;
    const next = names[(index + delta + names.length) % names.length];
    if (next) await this.load(next);
  }

  async create(rawName: string): Promise<boolean> {
    const name = rawName.trim();
    const core = this.core;
    if (!core || !name) return false;
    if (hasOwn(core.workspaces, name)) {
      new Notice(`Session "${name}" already exists.`);
      return false;
    }
    this.cancelSessionSave();
    const active = core.activeWorkspace;
    if (active && hasOwn(core.workspaces, active)) this.writeCurrentLayout(active);
    this.writeCurrentLayout(name);
    core.activeWorkspace = name;
    await core.saveData();
    this.onChange();
    new Notice(`Created session "${name}"`);
    return true;
  }

  async rename(rawName: string): Promise<boolean> {
    const core = this.core;
    const name = rawName.trim();
    const current = core?.activeWorkspace;
    if (!core || !name || !current || !hasOwn(core.workspaces, current)) return false;
    if (name === current) return true;
    if (hasOwn(core.workspaces, name)) {
      new Notice(`Session "${name}" already exists.`);
      return false;
    }
    this.cancelSessionSave();
    this.writeCurrentLayout(current);
    const layout = core.workspaces[current];
    if (!layout) return false;
    const reordered: Record<string, SerializedLayout> = {};
    for (const [key, value] of Object.entries(core.workspaces)) {
      reordered[key === current ? name : key] = key === current ? layout : value;
    }
    core.workspaces = reordered;
    core.activeWorkspace = name;
    await core.saveData();
    this.onChange();
    new Notice(`Renamed session to "${name}"`);
    return true;
  }

  async delete(name: string): Promise<void> {
    const core = this.core;
    if (!core || !hasOwn(core.workspaces, name)) return;
    if (this.loadingSession) return;
    this.cancelSessionSave();
    const names = Object.keys(core.workspaces);
    const active = core.activeWorkspace;
    if (name !== active) {
      delete core.workspaces[name];
      await core.saveData();
      return;
    }
    const index = names.indexOf(name);
    delete core.workspaces[name];
    const remaining = Object.keys(core.workspaces);
    if (remaining.length === 0) {
      const fresh = "default";
      core.activeWorkspace = fresh;
      this.writeCurrentLayout(fresh);
      await core.saveData();
      this.onChange();
      new Notice(`Closed session "${name}" (started "${fresh}")`);
      return;
    }
    let next = names[(index + 1) % names.length];
    if (!next || next === name || !hasOwn(core.workspaces, next)) next = remaining[0];
    if (!next) return;
    core.activeWorkspace = next;
    this.loadingSession = true;
    try {
      await core.saveData();
      await this.applySessionLayout(next);
    } finally {
      this.loadingSession = false;
      this.onChange();
    }
    new Notice(`Closed session "${name}"`);
  }

  async closeCurrent(): Promise<void> {
    const core = this.core;
    if (!core) return;
    const active = core.activeWorkspace;
    if (!active || !hasOwn(core.workspaces, active)) return;
    await this.delete(active);
  }

  async moveCurrentTab(targetName: string): Promise<boolean> {
    const core = this.core;
    if (!core || this.loadingSession) return false;
    const active = core.activeWorkspace;
    if (!active || targetName === active || !hasOwn(core.workspaces, targetName)) return false;
    const ws = this.app.workspace;
    const leaf = ws.getMostRecentLeaf(ws.rootSplit);
    if (!leaf) {
      new Notice("No main tab to move.");
      return false;
    }
    // Leaf ids are part of the persisted layout schema and not exposed by the public API.
    const leafId = (leaf as unknown as { id?: string }).id;
    this.cancelSessionSave();
    this.writeCurrentLayout(active);
    const sourceLayout = core.workspaces[active];
    const targetLayout = core.workspaces[targetName];
    if (!sourceLayout || !targetLayout || !leafId) return false;
    const moved = moveLeafBetweenLayouts(sourceLayout, targetLayout, leafId);
    if (!moved) {
      new Notice("Failed to move current tab.");
      return false;
    }
    this.loadingSession = true;
    try {
      core.workspaces[targetName] = moved.target;
      core.workspaces[active] = moved.source;
      core.activeWorkspace = active;
      await ws.changeLayout(moved.source);
      ws.requestSaveLayout();
      await core.saveData();
      new Notice(`Moved tab to session "${targetName}"`);
      return true;
    } catch (err) {
      console.error("omux: failed to move tab to session", err);
      core.workspaces[active] = sourceLayout;
      core.workspaces[targetName] = targetLayout;
      core.activeWorkspace = active;
      new Notice("Failed to move current tab.");
      return false;
    } finally {
      this.loadingSession = false;
      this.onChange();
    }
  }
}
