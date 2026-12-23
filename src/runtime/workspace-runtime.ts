import type { OmuxData, WorkspaceItem } from "../base/data";
import type { CapturedPaneState } from "../base/pane-state";
import type { NativeReadResult } from "../storage";
import type { ObsidianHost, WorkspaceBindings } from "../host/obsidian-host";

export type WorkspacePaneCache = Map<string, Map<string, CapturedPaneState>>;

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

  constructor(private host: ObsidianHost) {}

  reset(): void {
    this.bindings = new Map();
    this.cache = new Map();
  }

  cloneCache(): WorkspacePaneCache {
    return cloneCache(this.cache);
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
  ): Promise<{ bindings: WorkspaceBindings; activeLeaf: unknown }> {
    const result = await this.host.applyWorkspace(item, bindings, restoreStates);
    this.bindings = result.bindings;
    return result;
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

  revealAndActivateLeaf(leaf: Parameters<ObsidianHost["revealAndActivateLeaf"]>[0]): Promise<void> {
    return this.host.revealAndActivateLeaf(leaf);
  }

}
