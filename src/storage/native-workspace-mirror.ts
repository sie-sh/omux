import type { WorkspaceItem } from "../base/data";
import { serializeWorkspaceTree } from "../core/tree";
import { OperationLane } from "../state/operation-lane";
import {
  errorMessage,
  isPlainObject,
  joinPath,
  normalizeDir,
  type StorageAdapter,
} from "./shared";

export type { StorageAdapter } from "./shared";

export interface NativeWorkspaceData {
  workspaces?: Record<string, unknown>;
  active?: string;
}

export type NativeReadResult =
  | { status: "missing" }
  | { status: "ok"; data: NativeWorkspaceData }
  | { status: "corrupt"; error: string };

export interface NativeMirrorIO {
  adapter?: StorageAdapter;
  configDir?: string;
  readConfigJson?(id: string): Promise<unknown>;
  writeConfigJson?(id: string, data: unknown): Promise<void>;
  syncNative?(activeName: string, workspaces: Record<string, unknown>): void;
}

/**
 * Mirrors internal workspaces into Obsidian's native workspaces.json shape through injected IO.
 * Reads return structured missing/ok/corrupt results; writes serialize on an OperationLane and
 * recover after caller-visible failures.
 */
export class NativeWorkspaceMirror {
  private readonly queue = new OperationLane();
  private readonly workspacesPath: string;

  constructor(private readonly io: NativeMirrorIO) {
    this.workspacesPath = joinPath(normalizeDir(io.configDir ?? ".obsidian"), "workspaces.json");
  }

  /**
   * Reads native workspaces without throwing for normal missing/read/parse/shape failures.
   * Prefers readConfigJson("workspaces") and falls back to <configDir>/workspaces.json via adapter.
   * Definite adapter.exists(false) yields missing; a failed existence probe falls through to the read.
   * Present unreadable/invalid/non-object data yields corrupt with a concise error.
   */
  async read(): Promise<NativeReadResult> {
    // 1. Probe existence when available; only a confirmed false short-circuits to missing.
    const path = this.workspacesPath;
    const adapter = this.io.adapter;
    if (adapter && typeof adapter.exists === "function") {
      try {
        if (!(await adapter.exists(path))) return { status: "missing" };
      } catch {
        // Probing failed; the read below decides between ok and corrupt.
      }
    }
    // 2. Read via config JSON callback first, otherwise parse adapter JSON text.
    let raw: unknown;
    if (typeof this.io.readConfigJson === "function") {
      try {
        raw = await this.io.readConfigJson("workspaces");
      } catch (err) {
        return { status: "corrupt", error: `failed to read native workspaces: ${errorMessage(err)}` };
      }
    } else if (adapter && typeof adapter.read === "function") {
      let text: string;
      try {
        text = await adapter.read(path);
      } catch (err) {
        return { status: "corrupt", error: `failed to read ${path}: ${errorMessage(err)}` };
      }
      try {
        raw = JSON.parse(text);
      } catch (err) {
        return { status: "corrupt", error: `invalid JSON in ${path}: ${errorMessage(err)}` };
      }
    } else {
      return { status: "corrupt", error: "No native workspaces reader is available" };
    }
    // 3. Present mirror data must be a plain object; reads never mutate mirror state.
    if (!isPlainObject(raw)) {
      return { status: "corrupt", error: `native workspaces in ${path} is not an object` };
    }
    return { status: "ok", data: raw as NativeWorkspaceData };
  }

  /**
   * Projects items to `{ workspaces: { name: { main, active? } }, active }` and writes the native mirror.
   * Writes serialize on an OperationLane; prefers writeConfigJson, else formatted adapter JSON.
   * Commit point: native write resolves. Write failure rejects this caller without calling syncNative
   * and the lane recovers for later writes. syncNative runs only after commit; its throw propagates
   * without rollback so callers report the mirror/sync mismatch.
   */
  async write(activeName: string, items: Record<string, WorkspaceItem>): Promise<void> {
    // 1. Snapshot the serialized native payload before enqueueing so queued writes keep call-time state.
    const workspaces: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(items)) {
      const main = item.surfaces.main;
      workspaces[name] = {
        main: serializeWorkspaceTree(main.root),
        ...(main.activeLeafId ? { active: main.activeLeafId } : {}),
      };
    }
    const payload = { workspaces, active: activeName };
    await this.queue.run(async () => {
      // 2. Write via preferred config callback or adapter fallback; failure rejects and skips sync.
      const io = this.io;
      const adapter = io.adapter;
      if (typeof io.writeConfigJson === "function") {
        await io.writeConfigJson("workspaces", payload);
      } else if (adapter && typeof adapter.write === "function") {
        await adapter.write(this.workspacesPath, JSON.stringify(payload, null, 2));
      } else {
        throw new Error("No native workspaces writer is available");
      }
      // 3. Commit point reached; sync the native plugin after write success, propagating sync errors.
      if (typeof io.syncNative === "function") {
        io.syncNative(activeName, workspaces);
      }
    });
  }
}
