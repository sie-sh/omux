import type { WorkspaceLeaf } from "obsidian";
import type { SidebarPreset, WorkspaceItem } from "../../src/base/data";
import type { CapturedPaneState } from "../../src/base/pane-state";
import type { PaneOption, PaneVisual, SerializedLayout } from "../../src/base/tree";
import { emptySidebarPreset } from "../../src/core/sidebars";
import { deepClone } from "../../src/core/utils";
import { emptyWorkspaceItem } from "../../src/core/workspaces";
import type {
  SidebarBindings,
  WorkspaceApplyOptions,
  WorkspaceBindings,
} from "../../src/host/obsidian-host";
import type { NativeReadResult, StorageAdapter } from "../../src/storage";

type StorageOp = "read" | "write" | "exists" | "mkdir";

function toError(error: Error | string): Error {
  return typeof error === "string" ? new Error(error) : error;
}

/**
 * In-memory StorageAdapter with deterministic call logs and explicit failure injection.
 * Used by storage/mirror pure contracts; tests should fail next calls rather than patch methods.
 */
export class FakeStorageAdapter implements StorageAdapter {
  files = new Map<string, string>();
  dirs = new Set<string>();
  writes: Array<{ path: string; data: string }> = [];
  readCalls: string[] = [];
  existsCalls: string[] = [];
  mkdirCalls: string[] = [];
  failRead?: (path: string, call: number) => Error | null;
  failWrite?: (path: string, data: string, call: number) => Error | null;
  failExists?: (path: string, call: number) => Error | null;
  failMkdir?: (path: string, call: number) => Error | null;
  private readonly nextFailures: Record<StorageOp, Error[]> = {
    read: [],
    write: [],
    exists: [],
    mkdir: [],
  };
  private readCount = 0;
  private writeCount = 0;
  private existsCount = 0;
  private mkdirCount = 0;

  failNext(op: StorageOp, error: Error | string = `injected ${op} failure`): void {
    this.nextFailures[op].push(toError(error));
  }

  private takeFailure(op: StorageOp): Error | null {
    return this.nextFailures[op].shift() ?? null;
  }

  seedFile(path: string, data: string): void {
    this.files.set(path, data);
    const slash = path.lastIndexOf("/");
    if (slash > 0) this.dirs.add(path.slice(0, slash));
  }

  readText(path: string): string | undefined {
    return this.files.get(path);
  }

  async read(path: string): Promise<string> {
    this.readCalls.push(path);
    this.readCount += 1;
    const queued = this.takeFailure("read");
    if (queued) throw queued;
    const error = this.failRead?.(path, this.readCount);
    if (error) throw error;
    const data = this.files.get(path);
    if (data === undefined) throw new Error(`ENOENT: ${path}`);
    return data;
  }

  async write(path: string, data: string): Promise<void> {
    this.writeCount += 1;
    const queued = this.takeFailure("write");
    if (queued) throw queued;
    const error = this.failWrite?.(path, data, this.writeCount);
    if (error) throw error;
    this.writes.push({ path, data });
    this.files.set(path, data);
    const slash = path.lastIndexOf("/");
    if (slash > 0) this.dirs.add(path.slice(0, slash));
  }

  async exists(path: string): Promise<boolean> {
    this.existsCalls.push(path);
    this.existsCount += 1;
    const queued = this.takeFailure("exists");
    if (queued) throw queued;
    const error = this.failExists?.(path, this.existsCount);
    if (error) throw error;
    return this.files.has(path) || this.dirs.has(path);
  }

  async mkdir(path: string): Promise<void> {
    this.mkdirCalls.push(path);
    this.mkdirCount += 1;
    const queued = this.takeFailure("mkdir");
    if (queued) throw queued;
    const error = this.failMkdir?.(path, this.mkdirCount);
    if (error) throw error;
    if (this.dirs.has(path)) {
      const existing = new Error(`EEXIST: ${path}`) as Error & { code?: string };
      existing.code = "EEXIST";
      throw existing;
    }
    this.dirs.add(path);
  }
}

export type FakeHostMethod =
  | "captureWorkspace"
  | "applyWorkspace"
  | "writeNativeWorkspaceCopy"
  | "readNativeWorkspaces"
  | "requestSaveLayout"
  | "saveNativeLayout"
  | "getOpenMainLeaves"
  | "getMostRecentMainLeaf"
  | "getFocusedMainLeaf"
  | "revealAndActivateLeaf"
  | "captureSidebarPreset"
  | "applySidebarPreset"
  | "revealSidebarPane"
  | "scanPaneVisuals"
  | "getPaneVisuals"
  | "mergePaneVisuals"
  | "getAvailablePanes"
  | "cancelFocusGuard"
  | "installFocusGuard";

function cloneSidebarBindings(bindings: SidebarBindings): SidebarBindings {
  return {
    left: new Map(bindings.left),
    right: new Map(bindings.right),
  };
}

/**
 * Small identity-preserving Host seam for controller/coordinator tests. It stores the current
 * workspace/sidebar model, records calls, and injects failures via `failNext(method)` instead of
 * monkeypatching Obsidian. It is deliberately not an Obsidian emulator; live behavior belongs in E2E.
 */
export class FakeHost {
  workspace: WorkspaceItem = emptyWorkspaceItem();
  sidebar: SidebarPreset = emptySidebarPreset();
  recentMainLeaf: WorkspaceLeaf | null = null;
  focusedMainLeaf: WorkspaceLeaf | null = null;
  capturedPaneStates = new Map<string, CapturedPaneState>();
  paneVisuals: Record<string, PaneOption> = {};
  nativeLayoutSaves = 0;
  nativeCopies: Array<{ activeName: string; items: Record<string, WorkspaceItem> }> = [];
  calls: Array<{ method: FakeHostMethod; details?: Record<string, unknown> }> = [];
  private readonly nextFailures = new Map<FakeHostMethod, Error[]>();

  failNext(method: FakeHostMethod, error: Error | string = `injected ${method} failure`): void {
    const queue = this.nextFailures.get(method) ?? [];
    queue.push(toError(error));
    this.nextFailures.set(method, queue);
  }

  callCount(method: FakeHostMethod): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  private record(method: FakeHostMethod, details?: Record<string, unknown>): void {
    this.calls.push(details ? { method, details } : { method });
    const failure = this.nextFailures.get(method)?.shift();
    if (failure) throw failure;
  }

  getSidebarBindingsEmpty(): SidebarBindings {
    return { left: new Map(), right: new Map() };
  }

  getLiveLayout(): SerializedLayout {
    return {};
  }

  requestSaveLayout(): void {
    this.record("requestSaveLayout");
  }

  async saveNativeLayout(): Promise<void> {
    this.record("saveNativeLayout");
    this.nativeLayoutSaves += 1;
  }

  getMostRecentMainLeaf(): WorkspaceLeaf | null {
    this.record("getMostRecentMainLeaf");
    return this.recentMainLeaf;
  }

  getFocusedMainLeaf(): WorkspaceLeaf | null {
    this.record("getFocusedMainLeaf");
    return this.focusedMainLeaf;
  }

  getOpenMainLeaves(): WorkspaceLeaf[] {
    this.record("getOpenMainLeaves");
    return [];
  }

  async revealAndActivateLeaf(_leaf: WorkspaceLeaf): Promise<void> {
    this.record("revealAndActivateLeaf");
  }

  mergePaneVisuals(_raw: Record<string, PaneVisual> | undefined): void {
    this.record("mergePaneVisuals");
  }

  scanPaneVisuals(): boolean {
    this.record("scanPaneVisuals");
    return false;
  }

  getPaneVisuals(): Record<string, PaneOption> {
    this.record("getPaneVisuals");
    return this.paneVisuals;
  }

  getAvailablePanes(): PaneOption[] {
    this.record("getAvailablePanes");
    return [];
  }

  async readNativeWorkspaces(): Promise<NativeReadResult> {
    this.record("readNativeWorkspaces");
    return { status: "missing" };
  }

  async writeNativeWorkspaceCopy(activeName: string, items: Record<string, WorkspaceItem>): Promise<void> {
    this.record("writeNativeWorkspaceCopy", { activeName, names: Object.keys(items) });
    this.nativeCopies.push({ activeName, items: deepClone(items) });
  }

  captureWorkspace(currentBindings: WorkspaceBindings): { item: WorkspaceItem; bindings: WorkspaceBindings } {
    this.record("captureWorkspace");
    return { item: deepClone(this.workspace), bindings: new Map(currentBindings) };
  }

  captureWorkspacePaneStates(bindings: WorkspaceBindings): Map<string, CapturedPaneState> {
    const out = new Map<string, CapturedPaneState>();
    for (const id of bindings.keys()) {
      const state = this.capturedPaneStates.get(id);
      if (state) out.set(id, deepClone(state));
    }
    return out;
  }

  async applyWorkspace(
    item: WorkspaceItem,
    currentBindings: WorkspaceBindings,
    _states?: Map<string, CapturedPaneState>,
    _options?: WorkspaceApplyOptions,
  ): Promise<{ bindings: WorkspaceBindings; activeLeaf: WorkspaceLeaf | null }> {
    this.record("applyWorkspace", { activeLeafId: item.surfaces.main.activeLeafId ?? null });
    this.workspace = deepClone(item);
    return { bindings: new Map(currentBindings), activeLeaf: null };
  }

  captureSidebarPreset(currentBindings: SidebarBindings): {
    preset: SidebarPreset;
    bindings: SidebarBindings;
  } {
    this.record("captureSidebarPreset");
    return {
      preset: deepClone(this.sidebar),
      bindings: cloneSidebarBindings(currentBindings),
    };
  }

  async applySidebarPreset(
    preset: SidebarPreset,
    currentBindings: SidebarBindings,
    _cache?: { get(id: string): CapturedPaneState | undefined },
    _options?: { preserveUncachedHistory?: boolean },
  ): Promise<{ bindings: SidebarBindings; failedViewTypes: string[] }> {
    this.record("applySidebarPreset");
    this.sidebar = deepClone(preset);
    return { bindings: cloneSidebarBindings(currentBindings), failedViewTypes: [] };
  }

  async revealSidebarPane(_type: string, _sides: Array<"left" | "right">): Promise<boolean> {
    this.record("revealSidebarPane");
    return false;
  }

  cancelFocusGuard(): void {
    this.record("cancelFocusGuard");
  }

  installFocusGuard(_leaf: WorkspaceLeaf): void {
    this.record("installFocusGuard");
  }
}
