import { OMUX_DATA_VERSION, defaultOmuxSettings, migrateOmuxData } from "../core/migration";
import { canonicalizeSidebarPreset } from "../core/sidebars";
import { hasOwn, isUnsafeRecordKey } from "../core/utils";
import { canonicalizeWorkspaceItem } from "../core/workspaces";
import type {
  OmuxData,
  SidebarPreset,
  SidebarsState,
  WorkspaceItem,
  WorkspacesState,
} from "../base/data";
import { OperationLane } from "../state/operation-lane";
import {
  errorMessage,
  isAlreadyExistsError,
  isPlainObject,
  joinPath,
  normalizeDir,
  type StorageAdapter,
} from "./shared";

export type { StorageAdapter } from "./shared";

export type DataStoreLoadResult =
  | { status: "ok"; data: OmuxData; migrated: boolean }
  | { status: "fresh"; data: OmuxData }
  | { status: "corrupt"; data: OmuxData; error: string; backupPath?: string; backupError?: string };

// Bounded so a broken exists implementation fails backups explicitly instead of looping forever.
const MAX_BACKUP_ATTEMPTS = 1000;

function freshData(): OmuxData {
  return { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
}

/**
 * Filters a stored recent list to unique existing collection names, preserving order.
 * Throws on a non-array value so malformed recency is treated as corrupt data.
 */
function filterRecent(raw: unknown, names: Set<string>, field: string): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error(`omux: ${field} must be an array`);
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && names.has(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

/**
 * Validates and canonicalizes the persisted workspaces container.
 * Returns undefined when no items remain so the empty collection is dropped.
 * Throws on malformed container/item shapes; repairs active to the first existing key.
 */
function canonicalizeWorkspaces(raw: unknown): WorkspacesState | undefined {
  if (!isPlainObject(raw)) throw new Error("omux: workspaces must be an object");
  if (!isPlainObject(raw.items)) throw new Error("omux: workspaces.items must be an object");
  const items: Record<string, WorkspaceItem> = {};
  for (const [name, value] of Object.entries(raw.items)) {
    if (!name) continue;
    if (isUnsafeRecordKey(name)) throw new Error("omux: unsafe workspace key");
    if (!isPlainObject(value)) throw new Error(`omux: workspaces.items.${name} must be an object`);
    items[name] = canonicalizeWorkspaceItem(value);
  }
  const names = Object.keys(items);
  if (names.length === 0) return undefined;
  const active = typeof raw.active === "string" && hasOwn(items, raw.active)
    ? raw.active
    : names[0]!;
  const recent = filterRecent(raw.recent, new Set(names), "workspaces.recent");
  return { active, items, ...(recent !== undefined ? { recent } : {}) };
}

/**
 * Validates and canonicalizes persisted sidebar presets and the optional mobile preset.
 * Returns undefined when no presets or mobile remain; keeps mobile alone with active "".
 * Throws on malformed shapes; repairs active and recent against existing presets.
 */
function canonicalizeSidebars(raw: unknown): SidebarsState | undefined {
  if (!isPlainObject(raw)) throw new Error("omux: sidebars must be an object");
  if (!isPlainObject(raw.presets)) throw new Error("omux: sidebars.presets must be an object");
  const presets: Record<string, SidebarPreset> = {};
  for (const [name, value] of Object.entries(raw.presets)) {
    if (!name) continue;
    if (isUnsafeRecordKey(name)) throw new Error("omux: unsafe sidebar preset key");
    if (!isPlainObject(value)) throw new Error(`omux: sidebars.presets.${name} must be an object`);
    presets[name] = canonicalizeSidebarPreset(value);
  }
  let mobile: SidebarPreset | undefined;
  if (raw.mobile !== undefined) {
    if (!isPlainObject(raw.mobile)) throw new Error("omux: sidebars.mobile must be an object");
    mobile = canonicalizeSidebarPreset(raw.mobile);
  }
  const names = Object.keys(presets);
  if (names.length === 0 && !mobile) return undefined;
  const active = names.length > 0 && typeof raw.active === "string" && hasOwn(presets, raw.active)
    ? raw.active
    : names[0] ?? "";
  const recent = filterRecent(raw.recent, new Set(names), "sidebars.recent");
  return {
    active,
    presets,
    ...(recent !== undefined ? { recent } : {}),
    ...(mobile ? { mobile } : {}),
  };
}

/**
 * Applies strict current-version shape validation and canonicalization after migration.
 * Drops empty collections so managers can seed fresh state; throws on malformed containers.
 * Pure: validation failures leave the caller's persisted document untouched.
 */
function canonicalizeData(data: OmuxData): OmuxData {
  const out: OmuxData = { ...data };
  if (data.workspaces === undefined) {
    delete out.workspaces;
  } else {
    const workspaces = canonicalizeWorkspaces(data.workspaces);
    if (workspaces) out.workspaces = workspaces;
    else delete out.workspaces;
  }
  if (data.sidebars === undefined) {
    delete out.sidebars;
  } else {
    const sidebars = canonicalizeSidebars(data.sidebars);
    if (sidebars) out.sidebars = sidebars;
    else delete out.sidebars;
  }
  return out;
}

/**
 * Persists plugin data through an injected StorageAdapter and serializes writes on an OperationLane.
 * load() never rewrites data.json; corrupt loads only attempt a backup. save()/backupCurrent() surface
 * explicit failures and leave rollback decisions to the orchestrator.
 */
export class DataStore {
  private readonly queue = new OperationLane();
  private readonly pluginDir: string;
  private readonly dataPath: string;

  constructor(private readonly adapter: StorageAdapter, pluginDir: string) {
    this.pluginDir = normalizeDir(pluginDir);
    this.dataPath = joinPath(this.pluginDir, "data.json");
  }

  /**
   * Loads data.json without writing the main file or persisting migration output.
   * Missing file => fresh defaults; unreadable/invalid/malformed/migration failures => corrupt with
   * fallback data and a best-effort backup. Backup failure returns backupError and no backupPath so
   * callers can abort before overwriting; corrupt loads never mutate data.json.
   */
  async load(): Promise<DataStoreLoadResult> {
    // 1. Probe existence; only a definite false is fresh while probe errors are corrupt.
    const adapter = this.adapter;
    if (typeof adapter?.exists !== "function") {
      return this.corrupt("StorageAdapter.exists is required");
    }
    let exists: boolean;
    try {
      exists = await adapter.exists(this.dataPath);
    } catch (err) {
      return this.corrupt(`failed to check ${this.dataPath}: ${errorMessage(err)}`);
    }
    if (!exists) return { status: "fresh", data: freshData() };
    // 2. Read and parse JSON; read, parse, or non-object failures are corrupt.
    if (typeof adapter.read !== "function") {
      return this.corrupt("StorageAdapter.read is required");
    }
    let raw: string;
    try {
      raw = await adapter.read(this.dataPath);
    } catch (err) {
      return this.corrupt(`failed to read ${this.dataPath}: ${errorMessage(err)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return this.corrupt(`invalid JSON in ${this.dataPath}: ${errorMessage(err)}`);
    }
    if (!isPlainObject(parsed)) return this.corrupt(`${this.dataPath} is not an object`);
    // 3. Migrate and canonicalize valid documents; migration or validation errors are corrupt.
    const storedVersion = typeof parsed.version === "number" && Number.isFinite(parsed.version)
      ? Math.max(0, Math.floor(parsed.version))
      : 0;
    const migrated = storedVersion < OMUX_DATA_VERSION;
    try {
      const data = canonicalizeData(migrateOmuxData(parsed));
      return { status: "ok", data, migrated };
    } catch (err) {
      return this.corrupt(errorMessage(err));
    }
  }

  /**
   * Queues a deterministic pretty-JSON write to data.json on the shared OperationLane.
   * Commit point: adapter.write resolves; there is no rollback. A rejection fails only this caller,
   * while the lane tail recovers so later saves still run in order after a failed write.
   */
  async save(data: OmuxData): Promise<void> {
    await this.queue.run(async () => {
      // 1. Validate write capability and serialize before touching the directory.
      const adapter = this.adapter;
      if (!adapter || typeof adapter.write !== "function") {
        throw new Error("StorageAdapter.write is required");
      }
      const text = JSON.stringify(data, null, 2);
      if (text === undefined) throw new Error("Failed to serialize Omux data");
      // 2. Ensure the plugin directory exists when supported; only already-exists is tolerated.
      if (this.pluginDir && typeof adapter.mkdir === "function") {
        if (typeof adapter.exists !== "function") throw new Error("StorageAdapter.exists is required");
        if (!(await adapter.exists(this.pluginDir))) {
          try {
            await adapter.mkdir(this.pluginDir);
          } catch (err) {
            if (!isAlreadyExistsError(err)) throw err;
          }
        }
      }
      // 3. Commit point: adapter.write failure rejects this caller without blocking later saves.
      await adapter.write(this.dataPath, text);
    });
  }

  /**
   * Backs up data.json when present; returns null when no data file exists.
   * Used by reset, which can safely regenerate from the live layout without a backup.
   */
  async backupExisting(): Promise<string | null> {
    const adapter = this.adapter;
    if (!adapter || typeof adapter.exists !== "function") {
      throw new Error("StorageAdapter.exists is required");
    }
    if (!(await adapter.exists(this.dataPath))) return null;
    return this.backupCurrent();
  }

  /**
   * Copies current data.json content to a non-overwriting timestamped backup and returns its path.
   * Throws on missing adapter methods/source, read failure, exhausted collision probing, or write failure.
   * Commit point: adapter.write resolves; source data.json is never modified, existing backups are
   * never overwritten, and no path is returned for a failed write.
   */
  async backupCurrent(): Promise<string> {
    // 1. Validate required adapter capabilities explicitly; missing methods are failures, not no-ops.
    const adapter = this.adapter;
    if (!adapter) throw new Error("StorageAdapter is required");
    for (const method of ["read", "write", "exists"] as const) {
      if (typeof adapter[method] !== "function") {
        throw new Error(`StorageAdapter.${method} is required`);
      }
    }
    // 2. Source must exist and read successfully; otherwise throw.
    if (!(await adapter.exists(this.dataPath))) {
      throw new Error(`Cannot back up missing data file: ${this.dataPath}`);
    }
    const raw = await adapter.read(this.dataPath);
    // 3. Commit point: write to the first unused backup name; return path only after write resolves.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = await this.availableBackupPath(
      `${this.dataPath}.backup-${stamp}`,
      adapter,
    );
    await adapter.write(backupPath, raw);
    return backupPath;
  }

  /**
   * Builds a corrupt load result and attempts a backup; backup failure is reported via backupError
   * with no backupPath so callers must not overwrite the original file.
   */
  private async corrupt(error: string): Promise<DataStoreLoadResult> {
    try {
      const backupPath = await this.backupCurrent();
      return { status: "corrupt", data: freshData(), error, backupPath };
    } catch (backupErr) {
      return { status: "corrupt", data: freshData(), error, backupError: errorMessage(backupErr) };
    }
  }

  /**
   * Finds the first unused `<base>` or `<base>-N` backup path via adapter.exists.
   * Throws after MAX_BACKUP_ATTEMPTS; existence-probe errors propagate to the caller.
   */
  private async availableBackupPath(base: string, adapter: StorageAdapter): Promise<string> {
    let candidate = base;
    for (let attempt = 0; attempt < MAX_BACKUP_ATTEMPTS; attempt += 1) {
      if (!(await adapter.exists(candidate))) return candidate;
      candidate = `${base}-${attempt + 1}`;
    }
    throw new Error(`Backup path collision limit reached for ${base}`);
  }
}
