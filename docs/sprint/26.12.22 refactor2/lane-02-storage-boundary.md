---
updated: 2026-12-30
---

# Lane 02 — Storage boundary

- Branch: `omos/storage-boundary`
- Worktree: `.agent/worktrees/storage-boundary`
- Base: main commit recorded in the dispatch message (includes this spec and AGENTS.md)
- Owned files: new `src/storage/**`, new `tests/unit/storage*.test.ts`
- Forbidden: every existing file (`src/main.ts`, `src/core/migration.ts`, `src/host/**`, managers, package/manifest, docs, benchmark/fixture files)

## Read first

1. `docs/sprint/26.12.22 refactor2/rewrite/spec.md` sections Initialization and recovery, Persistence, Native Obsidian workspaces file.
2. `docs/architecture/overview.md` and `docs/architecture/development.md`; `docs/research/obsidian-api-support.md`.
3. Current code: `src/main.ts` (`backupDataFile`, `backupCorruptData`, `startDataPrefetch`, `initialize`, `performResetPluginState`), `src/core/migration.ts`, `src/core/workspaces.ts`, `src/core/sidebars.ts`, `src/core/tree.ts` (`serializeWorkspaceTree`), `src/host/obsidian-host.ts` native read/write area, `src/base/data.ts`.

Local docs are fallback; this spec wins where docs are stale.

## Goal

Create standalone, runtime-testable storage modules that the orchestrator integrates later. No Obsidian runtime imports (type-only imports are fine; no `obsidian` module import). All I/O goes through injected adapter/callbacks so Bun unit tests need no vault or DOM.

## Required exports/contracts

Use these names unless a small improvement is clearly better and reported:

```ts
export interface StorageAdapter {
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdir?(path: string): Promise<void>;
}

export type DataStoreLoadResult =
  | { status: "ok"; data: OmuxData; migrated: boolean }
  | { status: "fresh"; data: OmuxData }
  | { status: "corrupt"; data: OmuxData; error: string; backupPath?: string; backupError?: string };

export class DataStore {
  constructor(adapter: StorageAdapter, pluginDir: string);
  load(): Promise<DataStoreLoadResult>;
  save(data: OmuxData): Promise<void>;
  backupCurrent(): Promise<string>;
}

export interface NativeWorkspaceData { workspaces?: Record<string, unknown>; active?: string; }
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
  constructor(io: NativeMirrorIO);
  read(): Promise<NativeReadResult>;
  write(activeName: string, items: Record<string, WorkspaceItem>): Promise<void>;
}
```

### DataStore behavior

- Paths: join `pluginDir` and `data.json` safely without requiring a filesystem module; backups use `data.json.backup-<ISO timestamp>` with `-1`, `-2`, ... disambiguation via `adapter.exists`; never overwrite an existing backup.
- `load()`:
  - If file does not exist (`exists` false) => `{status:"fresh", data: defaultData}`. Do not treat a failed read of an existing/missing-uncertain file as fresh.
  - If file exists but `read` or `JSON.parse` fails, or parsed data is not a plain object, result is corrupt; attempt `backupCurrent()`.
  - Run `migrateOmuxData` (existing) on valid parsed data. Any migration/validation exception => corrupt + backup attempt.
  - Validate/canonicalize even when stored version is current: validate container types (`workspaces`, `workspaces.items`, `sidebars`, `sidebars.presets`, optional `mobile`), canonicalize every workspace item via `canonicalizeWorkspaceItem` and every sidebar preset via `canonicalizeSidebarPreset`. Malformed containers/shapes make the load corrupt. Repair active names: if active is missing, choose first existing key; if no workspaces/presets remain, remove the empty collection so managers can seed fresh (preserve mobile preset if present). Filter recent lists to existing names.
  - `load()` never writes the main `data.json` and never persists migrated output. For corrupt data it only attempts a backup. If backup fails, return `backupError` and no `backupPath`; the orchestrator will abort overwrite.
- `backupCurrent()`:
  - Source must exist and read successfully; otherwise **throw**. Write must succeed; otherwise throw. No silent returns.
  - Missing adapter methods, read errors, write errors, and backup-name collision errors are all explicit failures.
  - Return the backup path only after the write resolves.
- `save(data)`:
  - Serialize writes through one queue. Format JSON deterministically (`JSON.stringify(data, null, 2)`).
  - A failed save rejects its caller. The queue **must recover**: a later `save()` still attempts the write and can resolve. Do not leave a permanently rejected chain.
  - Ensure directory exists if `adapter.mkdir` is provided (or tolerate already-existing directory errors only in a deliberate, tested way).
- Use `defaultOmuxSettings()` / `OMUX_DATA_VERSION` from existing modules; no duplicate constants.

### NativeWorkspaceMirror behavior

- `read()`:
  - Missing file => `missing`.
  - Prefer `vault.readConfigJson("workspaces")` equivalent (`readConfigJson` callback); otherwise read `<configDir>/workspaces.json` via adapter.
  - A present file that is unreadable, invalid JSON, or not a plain object => `corrupt` with a concise error (never throw for normal corrupt read; return result). Missing detection uses adapter.exists when available.
- `write(activeName, items)`:
  - Build payload `{ workspaces: { [name]: { main: serializeWorkspaceTree(main.root), ...(main.activeLeafId ? { active: main.activeLeafId } : {}) } }, active: activeName }` using `serializeWorkspaceTree` from `src/core/tree.ts`.
  - Prefer `writeConfigJson("workspaces", payload)` callback; fallback `adapter.write(`${configDir}/workspaces.json`, JSON.stringify(payload, null, 2))`; if neither exists, reject.
  - Serialize writes with a recoverable queue model: if write N rejects, caller N rejects; write N+1 still executes after the prior failure. Call `syncNative(activeName, workspaces)` only after the write succeeds; if sync throws, propagate the failure.
  - No toast/Notice/logging imports needed; return/throw structured failures.

## Tests required (`tests/unit/storage*.test.ts`)

Use fake adapters/IO only; no real filesystem or Obsidian. Cover at least:

- missing data -> fresh; valid current/old data -> migrated/canonicalized; current-version malformed container -> corrupt; active name repair; recent filtering; no write to data.json on load.
- corrupt parse with backup success (backupPath returned, original untouched); backup read failure, write failure, and disambiguation collisions; backup failure represented so caller can abort.
- save queue: first write rejects, second succeeds and writes data; pending writes preserve order.
- mirror: missing/ok/corrupt read; writeConfigJson preferred over adapter; fallback adapter path; write failure then later success (chain recovers); sync callback only runs after success; payload shape matches current serialization.
- no swallowed catches; restore/mutate fake state assertions.

## Quality directives

- No new dependencies; no imports from `obsidian`; type-only imports from repo allowed.
- No overlapping responsibilities with managers/main: modules never mutate global plugin state, never show Notice, never persist on `load()`.
- Keep functions short and pure where possible; avoid duplicate backup/path/queue code across the two modules.
- Return typed errors/results instead of `console.error`.

## Commands

```sh
bun run verify:fast
bun test tests/unit/storage.test.ts
git diff --stat main...HEAD
```

## Good work conditions

You know you did good work when:

- `bun run verify:fast` passes, including all new storage tests.
- Every failure path above has a test and no path silently returns success after a read/write/backup failure.
- `save()` and mirror write queues both recover after a rejected write; tests prove it.
- Exports and behavior match the contract above so orchestrator can wire them into `main.ts`/managers without editing your modules.
- Only `src/storage/**` and `tests/unit/storage*.test.ts` changed; no existing source modified; one commit on `omos/storage-boundary` with report.
