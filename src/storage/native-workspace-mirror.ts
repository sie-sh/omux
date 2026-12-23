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

export class NativeWorkspaceMirror {
  private readonly queue = new OperationLane();
  private readonly workspacesPath: string;

  constructor(private readonly io: NativeMirrorIO) {
    this.workspacesPath = joinPath(normalizeDir(io.configDir ?? ".obsidian"), "workspaces.json");
  }

  async read(): Promise<NativeReadResult> {
    const path = this.workspacesPath;
    const adapter = this.io.adapter;
    if (adapter && typeof adapter.exists === "function") {
      try {
        if (!(await adapter.exists(path))) return { status: "missing" };
      } catch {
        // Probing failed; the read below decides between ok and corrupt.
      }
    }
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
    if (!isPlainObject(raw)) {
      return { status: "corrupt", error: `native workspaces in ${path} is not an object` };
    }
    return { status: "ok", data: raw as NativeWorkspaceData };
  }

  async write(activeName: string, items: Record<string, WorkspaceItem>): Promise<void> {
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
      const io = this.io;
      const adapter = io.adapter;
      if (typeof io.writeConfigJson === "function") {
        await io.writeConfigJson("workspaces", payload);
      } else if (adapter && typeof adapter.write === "function") {
        await adapter.write(this.workspacesPath, JSON.stringify(payload, null, 2));
      } else {
        throw new Error("No native workspaces writer is available");
      }
      if (typeof io.syncNative === "function") {
        io.syncNative(activeName, workspaces);
      }
    });
  }
}
