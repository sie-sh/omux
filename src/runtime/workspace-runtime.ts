import type { OmuxData, WorkspaceItem } from "../base/data";
import type { CapturedPaneState } from "../base/pane-state";
import type { NativeReadResult } from "../storage";
import type { ObsidianHost, WorkspaceBindings } from "../host/obsidian-host";

export type WorkspacePaneCache = Map<string, Map<string, CapturedPaneState>>;
export interface WorkspaceSessionSnapshot {
  bindings: WorkspaceBindings;
  cache: WorkspacePaneCache;
}

function cloneCache(cache: WorkspacePaneCache): WorkspacePaneCache {
  const out: WorkspacePaneCache = new Map();
  for (const [key, entries] of cache) out.set(key, new Map(entries));
  return out;
}

/**
 * Owns the live workspace session: stable leaf bindings, pane cache, host capture/apply/restore,
 * and native layout/mirror calls. It never reads or mutates the persisted document.
 */
export class WorkspaceRuntime {
  bindings: WorkspaceBindings = new Map();
  cache: WorkspacePaneCache = new Map();
  loading = false;
  layoutDirty = false;
  saveTimer: number | null = null;

  constructor(private host: ObsidianHost) {}

  reset(): void {
    this.bindings = new Map();
    this.cache = new Map();
  }

  scheduleAutosave(callback: () => void, delay = 300): void {
    if (this.loading) {
      this.layoutDirty = true;
      return;
    }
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

  snapshot(): WorkspaceSessionSnapshot {
    return { bindings: new Map(this.bindings), cache: cloneCache(this.cache) };
  }

  restoreSnapshot(snapshot: WorkspaceSessionSnapshot): void {
    this.bindings = snapshot.bindings;
    this.cache = snapshot.cache;
  }

  captureActive(): { item: WorkspaceItem; bindings: WorkspaceBindings } {
    const result = this.host.captureWorkspace(this.bindings);
    this.bindings = result.bindings;
    return result;
  }

  captureLoose(): { item: WorkspaceItem; bindings: WorkspaceBindings } {
    const result = this.host.captureWorkspace(new Map());
    this.bindings = result.bindings;
    return result;
  }

  capturePaneStates(bindings: WorkspaceBindings): Map<string, CapturedPaneState> {
    return this.host.captureWorkspacePaneStates(bindings);
  }

  async applyRaw(
    item: WorkspaceItem,
    bindings: WorkspaceBindings,
    restoreStates?: Map<string, CapturedPaneState>,
  ): Promise<void> {
    const result = await this.host.applyWorkspace(item, bindings, restoreStates);
    this.bindings = result.bindings;
  }

  async writeNativeCopy(doc: OmuxData): Promise<void> {
    const ws = doc.workspaces;
    if (ws) await this.host.writeNativeWorkspaceCopy(ws.active, ws.items);
  }

  readNativeWorkspaces(): Promise<NativeReadResult> {
    return this.host.readNativeWorkspaces();
  }

  requestSaveLayout(): void {
    this.host.requestSaveLayout();
  }

  getOpenMainLeaves(): ReturnType<ObsidianHost["getOpenMainLeaves"]> {
    return this.host.getOpenMainLeaves();
  }

  getMostRecentMainLeaf(): ReturnType<ObsidianHost["getMostRecentMainLeaf"]> {
    return this.host.getMostRecentMainLeaf();
  }

  getFocusedMainLeaf(): ReturnType<ObsidianHost["getFocusedMainLeaf"]> {
    return this.host.getFocusedMainLeaf();
  }

  revealAndActivateLeaf(leaf: Parameters<ObsidianHost["revealAndActivateLeaf"]>[0]): Promise<void> {
    return this.host.revealAndActivateLeaf(leaf);
  }

}
