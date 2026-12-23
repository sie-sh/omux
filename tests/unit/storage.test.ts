import { describe, expect, test } from "bun:test";
import { defaultOmuxSettings, OMUX_DATA_VERSION } from "../../src/core/migration";
import { DataStore, NativeWorkspaceMirror } from "../../src/storage";
import type { StorageAdapter } from "../../src/storage";
import type { OmuxData, SidebarPreset, WorkspaceItem } from "../../src/base/data";

const DIR = "vault/.obsidian/plugins/omux";
const DATA_PATH = `${DIR}/data.json`;

class FakeAdapter implements StorageAdapter {
  files = new Map<string, string>();
  dirs = new Set<string>();
  writes: Array<{ path: string; data: string }> = [];
  readCalls: string[] = [];
  existsCalls: string[] = [];
  mkdirCalls: string[] = [];
  failRead?: (path: string, call: number) => Error | null;
  failWrite?: (path: string, data: string, call: number) => Error | null;
  failExists?: (path: string, call: number) => Error | null;
  private readCount = 0;
  private writeCount = 0;
  private existsCount = 0;

  async read(path: string): Promise<string> {
    this.readCalls.push(path);
    this.readCount += 1;
    const error = this.failRead?.(path, this.readCount);
    if (error) throw error;
    const data = this.files.get(path);
    if (data === undefined) throw new Error(`ENOENT: ${path}`);
    return data;
  }

  async write(path: string, data: string): Promise<void> {
    this.writeCount += 1;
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
    const error = this.failExists?.(path, this.existsCount);
    if (error) throw error;
    return this.files.has(path) || this.dirs.has(path);
  }

  async mkdir(path: string): Promise<void> {
    this.mkdirCalls.push(path);
    this.dirs.add(path);
  }
}

function dataWith(extra: Record<string, unknown>): Record<string, unknown> {
  return { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings(), ...extra };
}

function putData(adapter: FakeAdapter, data: unknown): string {
  const raw = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  adapter.files.set(DATA_PATH, raw);
  return raw;
}

function activeOf(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("active" in payload)) {
    throw new Error("expected payload.active");
  }
  const active = payload.active;
  if (typeof active !== "string") throw new Error("expected payload.active string");
  return active;
}

function paneRecencyLabel(text: string): string {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || !("paneRecency" in parsed)) return "?";
  const recent = parsed.paneRecency;
  if (!Array.isArray(recent) || typeof recent[0] !== "string") return "?";
  return recent[0];
}

function makeWorkspaceItem(leafId = "leaf-1"): WorkspaceItem {
  return {
    surfaces: {
      main: {
        root: {
          type: "split",
          id: "split-1",
          direction: "vertical",
          children: [{
            type: "tabs",
            id: "tabs-1",
            children: [{
              type: "leaf",
              id: leafId,
              viewType: "markdown",
              viewState: { type: "markdown", state: { file: "Note.md" } },
            }],
          }],
        },
        activeLeafId: leafId,
      },
    },
  };
}

function makeSidebarPreset(): SidebarPreset {
  return {
    surfaces: {
      left: {
        root: {
          type: "split",
          id: "left-root",
          direction: "horizontal",
          children: [{
            type: "tabs",
            id: "left-tabs",
            children: [{ type: "leaf", id: "left-leaf", viewType: "search" }],
          }],
        },
      },
      right: {
        root: { type: "split", id: "right-root", direction: "horizontal", children: [] },
      },
    },
  };
}

describe("DataStore.load", () => {
  test("missing data.json loads as fresh defaults without reading or writing", async () => {
    const adapter = new FakeAdapter();
    const store = new DataStore(adapter, DIR);
    const result = await store.load();
    expect(result).toEqual({
      status: "fresh",
      data: { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() },
    });
    expect(adapter.readCalls).toEqual([]);
    expect(adapter.writes).toEqual([]);
  });

  test("loads, canonicalizes current-version data, and never rewrites data.json", async () => {
    const adapter = new FakeAdapter();
    const rawData = dataWith({
      workspaces: {
        active: "ghost",
        recent: ["ghost", "work", "work"],
        items: {
          work: {
            main: {
              type: "split",
              direction: "vertical",
              children: [{
                type: "tabs",
                children: [{
                  type: "leaf",
                  id: "leaf-a",
                  state: { type: "markdown", state: { file: "A.md" } },
                }],
              }],
            },
            activeLeafId: "missing",
          },
        },
      },
    });
    const raw = putData(adapter, rawData);
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.migrated).toBe(false);
    expect(result.data.version).toBe(OMUX_DATA_VERSION);
    expect(result.data.workspaces?.active).toBe("work");
    expect(result.data.workspaces?.recent).toEqual(["work"]);
    const main = result.data.workspaces?.items.work?.surfaces.main;
    expect(main?.activeLeafId).toBe("leaf-a");
    expect(main?.root.id).toBeTruthy();
    expect(main?.root.children[0]?.id).toBeTruthy();
    expect(adapter.files.get(DATA_PATH)).toBe(raw);
    expect(adapter.writes).toEqual([]);
  });

  test("migrates old-version data, reports migrated, and filters recent names", async () => {
    const adapter = new FakeAdapter();
    const oldData = {
      version: 1,
      settings: { debugLogging: true },
      workspaces: {
        active: "work",
        recent: ["work", "gone"],
        items: {
          work: {
            main: {
              type: "split",
              direction: "vertical",
              children: [{
                type: "tabs",
                children: [{
                  type: "leaf",
                  id: "leaf-old",
                  state: { type: "markdown", state: { file: "Old.md" } },
                }],
              }],
            },
            activeLeafId: "leaf-old",
          },
        },
      },
      sidebars: {
        active: "preset",
        presets: {
          preset: {
            left: { tree: ["search"], open: true },
            right: { tree: null },
          },
        },
        mobile: { left: { tree: null }, right: { tree: null } },
      },
    };
    const raw = putData(adapter, oldData);
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.migrated).toBe(true);
    expect(result.data.version).toBe(OMUX_DATA_VERSION);
    expect(result.data.settings?.debugLogging).toBe(true);
    expect(result.data.workspaces?.active).toBe("work");
    expect(result.data.workspaces?.recent).toEqual(["work"]);
    expect(result.data.workspaces?.items.work?.surfaces.main.activeLeafId).toBe("leaf-old");
    expect(result.data.sidebars?.active).toBe("preset");
    expect(result.data.sidebars?.presets.preset?.surfaces.left.open).toBe(true);
    expect(result.data.sidebars?.mobile).toBeDefined();
    expect(adapter.files.get(DATA_PATH)).toBe(raw);
    expect(adapter.writes).toEqual([]);
  });

  test("rejects malformed current-version containers as corrupt and backs up the original", async () => {
    const item = makeWorkspaceItem();
    const preset = makeSidebarPreset();
    const cases: Array<{ name: string; data: unknown }> = [
      { name: "workspaces array", data: dataWith({ workspaces: [] }) },
      { name: "workspaces items missing", data: dataWith({ workspaces: { active: "a" } }) },
      { name: "workspaces items array", data: dataWith({ workspaces: { active: "a", items: [] } }) },
      { name: "workspaces items string", data: dataWith({ workspaces: { active: "a", items: "bad" } }) },
      { name: "workspace item scalar", data: dataWith({ workspaces: { active: "a", items: { a: "bad" } } }) },
      {
        name: "workspaces recent scalar",
        data: dataWith({ workspaces: { active: "a", items: { a: item }, recent: "bad" } }),
      },
      { name: "sidebars string", data: dataWith({ sidebars: "bad" }) },
      { name: "sidebars presets array", data: dataWith({ sidebars: { presets: [] } }) },
      { name: "sidebar preset scalar", data: dataWith({ sidebars: { presets: { a: 3 } } }) },
      {
        name: "sidebars recent object",
        data: dataWith({ sidebars: { presets: { a: preset }, recent: {} } }),
      },
      { name: "sidebars mobile array", data: dataWith({ sidebars: { presets: {}, mobile: [] } }) },
      { name: "sidebars mobile null", data: dataWith({ sidebars: { presets: {}, mobile: null } }) },
      { name: "top-level array", data: [] },
      { name: "top-level null", data: null },
      { name: "invalid json", data: "{ not json" },
    ];
    for (const testCase of cases) {
      const adapter = new FakeAdapter();
      const raw = putData(adapter, testCase.data);
      const result = await new DataStore(adapter, DIR).load();
      if (result.status !== "corrupt") throw new Error(`expected corrupt for ${testCase.name}`);
      expect(result.error.length).toBeGreaterThan(0);
      expect(result.backupError).toBeUndefined();
      expect(typeof result.backupPath).toBe("string");
      const backupPath = result.backupPath!;
      expect(backupPath.startsWith(`${DATA_PATH}.backup-`)).toBe(true);
      expect(result.data).toEqual({ version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() });
      expect(adapter.files.get(DATA_PATH)).toBe(raw);
      expect(adapter.files.get(backupPath)).toBe(raw);
      expect(adapter.writes.map((write) => write.path)).toEqual([backupPath]);
    }
  });

  test("repairs active names and filters recency to existing entries", async () => {
    const adapter = new FakeAdapter();
    putData(adapter, dataWith({
      workspaces: {
        active: "missing",
        recent: ["ghost", "keep", "keep", "other"],
        items: { keep: makeWorkspaceItem("leaf-keep") },
      },
      sidebars: {
        active: "missing",
        recent: ["ghost", "kept", "kept"],
        presets: { kept: makeSidebarPreset() },
        mobile: makeSidebarPreset(),
      },
    }));
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.data.workspaces?.active).toBe("keep");
    expect(result.data.workspaces?.recent).toEqual(["keep"]);
    expect(result.data.sidebars?.active).toBe("kept");
    expect(result.data.sidebars?.recent).toEqual(["kept"]);
    expect(result.data.sidebars?.mobile).toBeDefined();
    expect(Object.keys(result.data.workspaces?.items ?? {})).toEqual(["keep"]);
  });

  test("removes empty workspace and sidebar collections while preserving mobile", async () => {
    const adapter = new FakeAdapter();
    putData(adapter, dataWith({
      workspaces: { active: "ghost", recent: ["ghost"], items: {} },
      sidebars: { active: "ghost", recent: ["ghost"], presets: {}, mobile: makeSidebarPreset() },
    }));
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected ok");
    expect("workspaces" in result.data).toBe(false);
    expect(result.data.sidebars).toBeDefined();
    expect(result.data.sidebars?.active).toBe("");
    expect(result.data.sidebars?.presets).toEqual({});
    expect(result.data.sidebars?.recent).toEqual([]);
    expect(result.data.sidebars?.mobile?.surfaces.left.root.type).toBe("split");
  });

  test("removes an empty sidebars collection when no mobile preset remains", async () => {
    const adapter = new FakeAdapter();
    putData(adapter, dataWith({ sidebars: { active: "", presets: [] } }));
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("corrupt");

    const validAdapter = new FakeAdapter();
    putData(validAdapter, dataWith({ sidebars: { active: "", presets: {} } }));
    const valid = await new DataStore(validAdapter, DIR).load();
    expect(valid.status).toBe("ok");
    if (valid.status !== "ok") throw new Error("expected ok");
    expect("sidebars" in valid.data).toBe(false);
  });

  test("corrupt JSON backs up the original and leaves data.json untouched", async () => {
    const adapter = new FakeAdapter();
    const raw = "{ not valid json";
    adapter.files.set(DATA_PATH, raw);
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("corrupt");
    if (result.status !== "corrupt") throw new Error("expected corrupt");
    expect(result.error.length).toBeGreaterThan(0);
    expect(result.backupPath).toBeTruthy();
    expect(result.backupError).toBeUndefined();
    const backupPath = result.backupPath!;
    expect(backupPath.startsWith(`${DATA_PATH}.backup-`)).toBe(true);
    expect(adapter.files.get(DATA_PATH)).toBe(raw);
    expect(adapter.files.get(backupPath)).toBe(raw);
    expect(adapter.writes.map((write) => write.path)).toEqual([backupPath]);
  });

  test("a failed read of an existing file is corrupt, not fresh", async () => {
    const adapter = new FakeAdapter();
    const raw = JSON.stringify(dataWith({}));
    adapter.files.set(DATA_PATH, raw);
    adapter.failRead = (_path, call) => (call === 1 ? new Error("read failed") : null);
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("corrupt");
    if (result.status !== "corrupt") throw new Error("expected corrupt");
    expect(result.error).toContain("read failed");
    expect(result.backupPath).toBeTruthy();
    expect(adapter.files.get(DATA_PATH)).toBe(raw);
  });

  test("a failed existence check is corrupt, not fresh", async () => {
    const adapter = new FakeAdapter();
    adapter.failExists = () => new Error("exists failed");
    const result = await new DataStore(adapter, DIR).load();
    expect(result.status).toBe("corrupt");
    if (result.status !== "corrupt") throw new Error("expected corrupt");
    expect(result.error).toContain("exists failed");
    expect(result.backupError).toContain("exists failed");
    expect(result.backupPath).toBeUndefined();
    expect("backupPath" in result).toBe(false);
    expect(adapter.writes).toEqual([]);
  });

  test("backup read or write failures return backupError and no backupPath", async () => {
    const readAdapter = new FakeAdapter();
    readAdapter.files.set(DATA_PATH, "{ bad");
    readAdapter.failRead = () => new Error("disk read failed");
    const readResult = await new DataStore(readAdapter, DIR).load();
    expect(readResult.status).toBe("corrupt");
    if (readResult.status !== "corrupt") throw new Error("expected corrupt");
    expect(readResult.backupError).toContain("disk read failed");
    expect(readResult.backupPath).toBeUndefined();
    expect("backupPath" in readResult).toBe(false);
    expect(readAdapter.writes).toEqual([]);
    expect(readAdapter.files.get(DATA_PATH)).toBe("{ bad");

    const writeAdapter = new FakeAdapter();
    writeAdapter.files.set(DATA_PATH, "{ bad");
    writeAdapter.failWrite = () => new Error("disk full");
    const writeResult = await new DataStore(writeAdapter, DIR).load();
    expect(writeResult.status).toBe("corrupt");
    if (writeResult.status !== "corrupt") throw new Error("expected corrupt");
    expect(writeResult.backupError).toContain("disk full");
    expect(writeResult.backupPath).toBeUndefined();
    expect("backupPath" in writeResult).toBe(false);
    expect(writeAdapter.writes).toEqual([]);
    expect(writeAdapter.files.get(DATA_PATH)).toBe("{ bad");
  });
});

describe("DataStore.backupCurrent", () => {
  test("throws for a missing source or missing adapter methods", async () => {
    const missingAdapter = new FakeAdapter();
    await expect(new DataStore(missingAdapter, DIR).backupCurrent()).rejects.toThrow(/missing/);
    expect(missingAdapter.writes).toEqual([]);

    const validAdapter = new FakeAdapter();
    validAdapter.files.set(DATA_PATH, "{}");
    for (const method of ["read", "write", "exists"] as const) {
      const partial: Record<string, unknown> = {
        read: validAdapter.read.bind(validAdapter),
        write: validAdapter.write.bind(validAdapter),
        exists: validAdapter.exists.bind(validAdapter),
      };
      delete partial[method];
      const broken = partial as unknown as StorageAdapter;
      await expect(new DataStore(broken, DIR).backupCurrent()).rejects.toThrow(method);
    }
  });

  test("propagates read and write failures instead of returning a path", async () => {
    const readAdapter = new FakeAdapter();
    readAdapter.files.set(DATA_PATH, "{}");
    readAdapter.failRead = () => new Error("read boom");
    await expect(new DataStore(readAdapter, DIR).backupCurrent()).rejects.toThrow("read boom");

    const writeAdapter = new FakeAdapter();
    writeAdapter.files.set(DATA_PATH, "{}");
    writeAdapter.failWrite = () => new Error("write boom");
    await expect(new DataStore(writeAdapter, DIR).backupCurrent()).rejects.toThrow("write boom");
    expect(writeAdapter.writes).toEqual([]);
  });

  test("disambiguates collisions via exists and never overwrites an existing backup", async () => {
    const adapter = new FakeAdapter();
    adapter.files.set(DATA_PATH, "original");
    const backupCandidates: string[] = [];
    const originalExists = adapter.exists.bind(adapter);
    adapter.exists = async (path: string): Promise<boolean> => {
      if (path.startsWith(`${DATA_PATH}.backup-`) && backupCandidates.length < 2) {
        backupCandidates.push(path);
        adapter.files.set(path, "existing backup");
        return true;
      }
      return originalExists(path);
    };
    const backupPath = await new DataStore(adapter, DIR).backupCurrent();
    expect(backupCandidates).toHaveLength(2);
    expect(backupCandidates[1]?.endsWith("-1")).toBe(true);
    expect(backupPath.endsWith("-2")).toBe(true);
    expect(backupPath).not.toBe(backupCandidates[0]);
    expect(backupPath).not.toBe(backupCandidates[1]);
    expect(adapter.files.get(backupCandidates[0]!)).toBe("existing backup");
    expect(adapter.files.get(backupCandidates[1]!)).toBe("existing backup");
    expect(adapter.files.get(backupPath)).toBe("original");
  });

  test("reports explicit failures when collision probing throws or never resolves", async () => {
    const throwingAdapter = new FakeAdapter();
    throwingAdapter.files.set(DATA_PATH, "{}");
    throwingAdapter.failExists = (_path, call) => (call === 1 ? null : new Error("exists boom"));
    await expect(new DataStore(throwingAdapter, DIR).backupCurrent()).rejects.toThrow("exists boom");

    const collidingAdapter = new FakeAdapter();
    collidingAdapter.files.set(DATA_PATH, "{}");
    const originalExists = collidingAdapter.exists.bind(collidingAdapter);
    collidingAdapter.exists = async (path: string): Promise<boolean> => {
      if (path === DATA_PATH) return true;
      if (path.startsWith(`${DATA_PATH}.backup-`)) return true;
      return originalExists(path);
    };
    await expect(new DataStore(collidingAdapter, DIR).backupCurrent()).rejects.toThrow(/collision/i);
    expect(collidingAdapter.writes).toEqual([]);
  });
});

describe("DataStore.save", () => {
  test("writes formatted JSON and creates the plugin directory when needed", async () => {
    const adapter = new FakeAdapter();
    const store = new DataStore(adapter, `${DIR}/`);
    const data: OmuxData = {
      version: OMUX_DATA_VERSION,
      settings: defaultOmuxSettings(),
      paneRecency: ["outline", "search"],
    };
    await store.save(data);
    const expected = JSON.stringify(data, null, 2);
    expect(adapter.mkdirCalls).toEqual([DIR]);
    expect(adapter.writes).toEqual([{ path: DATA_PATH, data: expected }]);
    expect(adapter.files.get(DATA_PATH)).toBe(expected);
    await store.save(data);
    expect(adapter.mkdirCalls).toEqual([DIR]);
    expect(adapter.writes).toHaveLength(2);
  });

  test("tolerates an already-existing directory error from mkdir", async () => {
    const adapter = new FakeAdapter();
    adapter.mkdir = async () => {
      throw Object.assign(new Error("already exists"), { code: "EEXIST" });
    };
    const data: OmuxData = { version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() };
    await new DataStore(adapter, DIR).save(data);
    expect(adapter.writes).toEqual([
      { path: DATA_PATH, data: JSON.stringify(data, null, 2) },
    ]);
  });

  test("rejects mkdir failures that are not already-exists errors", async () => {
    const adapter = new FakeAdapter();
    adapter.mkdir = async () => {
      throw new Error("permission denied");
    };
    const store = new DataStore(adapter, DIR);
    const results = await Promise.allSettled([
      store.save({ version: OMUX_DATA_VERSION }),
      store.save({ version: OMUX_DATA_VERSION }),
    ]);
    expect(results[0]?.status).toBe("rejected");
    if (results[0]?.status === "rejected") {
      expect(String(results[0].reason)).toContain("permission denied");
    }
    expect(results[1]?.status).toBe("rejected");
    expect(adapter.writes).toEqual([]);
  });

  test("writes when adapter.mkdir is absent", async () => {
    const adapter = new FakeAdapter();
    const { read, write, exists } = adapter;
    const store = new DataStore(
      { read: read.bind(adapter), write: write.bind(adapter), exists: exists.bind(adapter) },
      DIR,
    );
    await store.save({ version: OMUX_DATA_VERSION, settings: defaultOmuxSettings() });
    expect(adapter.writes).toHaveLength(1);
    expect(adapter.mkdirCalls).toEqual([]);
  });

  test("rejects a failed write and recovers for the next save", async () => {
    const adapter = new FakeAdapter();
    adapter.failWrite = (_path, _data, call) => (call === 1 ? new Error("disk full") : null);
    const store = new DataStore(adapter, DIR);
    const firstData: OmuxData = { version: OMUX_DATA_VERSION, settings: { debugLogging: true } };
    const secondData: OmuxData = { version: OMUX_DATA_VERSION, settings: { debugLogging: false } };
    const results = await Promise.allSettled([store.save(firstData), store.save(secondData)]);
    expect(results[0]?.status).toBe("rejected");
    if (results[0]?.status === "rejected") {
      expect(String(results[0].reason)).toContain("disk full");
    }
    expect(results[1]?.status).toBe("fulfilled");
    expect(adapter.writes).toEqual([
      { path: DATA_PATH, data: JSON.stringify(secondData, null, 2) },
    ]);
  });

  test("preserves call order for pending writes", async () => {
    const adapter = new FakeAdapter();
    const gate = Promise.withResolvers<void>();
    const firstStarted = Promise.withResolvers<void>();
    const order: string[] = [];
    let first = true;
    adapter.write = async (path: string, text: string): Promise<void> => {
      order.push(paneRecencyLabel(text));
      if (first) {
        first = false;
        firstStarted.resolve();
        await gate.promise;
      }
      adapter.writes.push({ path, data: text });
      adapter.files.set(path, text);
    };
    const store = new DataStore(adapter, DIR);
    const saves = ["first", "second", "third"].map((label) => store.save({
      version: OMUX_DATA_VERSION,
      paneRecency: [label],
    }));
    await firstStarted.promise;
    expect(order).toEqual(["first"]);
    gate.resolve();
    await Promise.all(saves);
    expect(order).toEqual(["first", "second", "third"]);
    expect(paneRecencyLabel(adapter.files.get(DATA_PATH)!)).toBe("third");
  });
});

describe("NativeWorkspaceMirror.read", () => {
  test("reports missing via adapter.exists without reading", async () => {
    const adapter = new FakeAdapter();
    let configReads = 0;
    const mirror = new NativeWorkspaceMirror({
      adapter,
      readConfigJson: async () => {
        configReads += 1;
        return { workspaces: {} };
      },
    });
    const result = await mirror.read();
    expect(result).toEqual({ status: "missing" });
    expect(configReads).toBe(0);
    expect(adapter.readCalls).toEqual([]);
  });

  test("prefers readConfigJson over the adapter file", async () => {
    const adapter = new FakeAdapter();
    adapter.files.set(".obsidian/workspaces.json", JSON.stringify({ active: "wrong" }));
    const native: { workspaces: Record<string, unknown>; active: string } = {
      workspaces: { work: { main: { id: "m" } } },
      active: "work",
    };
    const ids: string[] = [];
    const mirror = new NativeWorkspaceMirror({
      adapter,
      readConfigJson: async (id) => {
        ids.push(id);
        return native;
      },
    });
    const result = await mirror.read();
    expect(result).toEqual({ status: "ok", data: native });
    expect(ids).toEqual(["workspaces"]);
    expect(adapter.readCalls).toEqual([]);
  });

  test("falls back to adapter.read at the configured workspaces path", async () => {
    const adapter = new FakeAdapter();
    const data = { workspaces: { work: { main: { id: "m" } } }, active: "work" };
    adapter.files.set("custom/workspaces.json", JSON.stringify(data));
    const mirror = new NativeWorkspaceMirror({ adapter, configDir: "custom" });
    const result = await mirror.read();
    expect(result).toEqual({ status: "ok", data });
    expect(adapter.readCalls).toEqual(["custom/workspaces.json"]);
  });

  test("returns corrupt for unreadable, invalid, non-object, and unavailable sources", async () => {
    const cases: Array<{ name: string; create: () => NativeWorkspaceMirror }> = [
      {
        name: "invalid json",
        create: () => {
          const adapter = new FakeAdapter();
          adapter.files.set(".obsidian/workspaces.json", "{ not json");
          return new NativeWorkspaceMirror({ adapter });
        },
      },
      {
        name: "array json",
        create: () => {
          const adapter = new FakeAdapter();
          adapter.files.set(".obsidian/workspaces.json", "[]");
          return new NativeWorkspaceMirror({ adapter });
        },
      },
      {
        name: "adapter read rejects",
        create: () => {
          const adapter = new FakeAdapter();
          adapter.files.set(".obsidian/workspaces.json", "{}");
          adapter.failRead = () => new Error("read boom");
          return new NativeWorkspaceMirror({ adapter });
        },
      },
      {
        name: "readConfigJson rejects",
        create: () => new NativeWorkspaceMirror({
          readConfigJson: async () => {
            throw new Error("config boom");
          },
        }),
      },
      {
        name: "readConfigJson non-object",
        create: () => new NativeWorkspaceMirror({ readConfigJson: async () => null }),
      },
      {
        name: "no reader",
        create: () => new NativeWorkspaceMirror({}),
      },
    ];
    for (const testCase of cases) {
      const result = await testCase.create().read();
      if (result.status !== "corrupt") throw new Error(`expected corrupt for ${testCase.name}`);
      expect(result.error.length).toBeGreaterThan(0);
    }
  });

  test("lets the read decide when the existence probe fails", async () => {
    const adapter = new FakeAdapter();
    const data = { active: "work" };
    adapter.files.set(".obsidian/workspaces.json", JSON.stringify(data));
    adapter.failExists = () => new Error("exists boom");
    const mirror = new NativeWorkspaceMirror({ adapter });
    const result = await mirror.read();
    expect(result).toEqual({ status: "ok", data });
  });
});

describe("NativeWorkspaceMirror.write", () => {
  test("builds the serialized native payload and prefers writeConfigJson", async () => {
    const adapter = new FakeAdapter();
    const item: WorkspaceItem = {
      surfaces: {
        main: {
          root: {
            type: "split",
            id: "root-1",
            direction: "vertical",
            children: [{
              type: "tabs",
              id: "tabs-1",
              children: [{
                type: "leaf",
                id: "leaf-1",
                viewType: "markdown",
                viewState: { type: "markdown", state: { file: "Note.md" } },
                pinned: true,
              }],
            }],
          },
          activeLeafId: "leaf-1",
        },
      },
    };
    const bare: WorkspaceItem = {
      surfaces: {
        main: {
          root: {
            type: "split",
            id: "root-2",
            direction: "vertical",
            children: [{
              type: "tabs",
              id: "tabs-2",
              children: [{
                type: "leaf",
                id: "leaf-2",
                viewType: "empty",
                viewState: { type: "empty", state: {} },
              }],
            }],
          },
        },
      },
    };
    const expectedWorkspaces: Record<string, unknown> = {
      work: {
        main: {
          id: "root-1",
          type: "split",
          direction: "vertical",
          children: [{
            id: "tabs-1",
            type: "tabs",
            children: [{
              id: "leaf-1",
              type: "leaf",
              pinned: true,
              state: { type: "markdown", state: { file: "Note.md" } },
            }],
          }],
        },
        active: "leaf-1",
      },
      bare: {
        main: {
          id: "root-2",
          type: "split",
          direction: "vertical",
          children: [{
            id: "tabs-2",
            type: "tabs",
            children: [{ id: "leaf-2", type: "leaf", state: { type: "empty", state: {} } }],
          }],
        },
      },
    };
    const events: string[] = [];
    let writtenPayload: unknown;
    let syncedWorkspaces: Record<string, unknown> | undefined;
    const mirror = new NativeWorkspaceMirror({
      adapter,
      writeConfigJson: async (id, data) => {
        expect(id).toBe("workspaces");
        events.push("write");
        writtenPayload = data;
      },
      syncNative: (activeName, workspaces) => {
        events.push(`sync:${activeName}`);
        syncedWorkspaces = workspaces;
      },
    });
    await mirror.write("work", { work: item, bare });
    expect(writtenPayload).toEqual({ workspaces: expectedWorkspaces, active: "work" });
    expect(adapter.writes).toEqual([]);
    expect(events).toEqual(["write", "sync:work"]);
    expect(syncedWorkspaces).toEqual(expectedWorkspaces);
  });

  test("falls back to adapter.write with formatted JSON", async () => {
    const adapter = new FakeAdapter();
    const item: WorkspaceItem = {
      surfaces: {
        main: {
          root: { type: "split", id: "root-9", direction: "vertical", children: [] },
        },
      },
    };
    const expectedWorkspaces: Record<string, unknown> = {
      alpha: { main: { id: "root-9", type: "split", direction: "vertical", children: [] } },
    };
    const syncCalls: Array<{ activeName: string; names: string[] }> = [];
    const mirror = new NativeWorkspaceMirror({
      adapter,
      configDir: "vault-config",
      syncNative: (activeName, workspaces) => {
        syncCalls.push({ activeName, names: Object.keys(workspaces) });
      },
    });
    await mirror.write("alpha", { alpha: item });
    const path = "vault-config/workspaces.json";
    const expectedText = JSON.stringify({ workspaces: expectedWorkspaces, active: "alpha" }, null, 2);
    expect(adapter.writes).toEqual([{ path, data: expectedText }]);
    expect(adapter.files.get(path)).toBe(expectedText);
    expect(syncCalls).toEqual([{ activeName: "alpha", names: ["alpha"] }]);
  });

  test("rejects when no writer is available and does not sync", async () => {
    let syncCalls = 0;
    const mirror = new NativeWorkspaceMirror({
      syncNative: () => {
        syncCalls += 1;
      },
    });
    await expect(mirror.write("work", {})).rejects.toThrow(/writer/i);
    expect(syncCalls).toBe(0);
  });

  test("rejects a failed write without syncing and recovers for the next write", async () => {
    const attempted: string[] = [];
    const syncPayloads: Array<{ activeName: string; names: string[] }> = [];
    const mirror = new NativeWorkspaceMirror({
      writeConfigJson: async (_id, data) => {
        const active = activeOf(data);
        attempted.push(active);
        if (active === "first") throw new Error("disk full");
      },
      syncNative: (activeName, workspaces) => {
        syncPayloads.push({ activeName, names: Object.keys(workspaces) });
      },
    });
    const results = await Promise.allSettled([
      mirror.write("first", { first: makeWorkspaceItem("leaf-a") }),
      mirror.write("second", { second: makeWorkspaceItem("leaf-b") }),
    ]);
    expect(results[0]?.status).toBe("rejected");
    if (results[0]?.status === "rejected") {
      expect(String(results[0].reason)).toContain("disk full");
    }
    expect(results[1]?.status).toBe("fulfilled");
    expect(attempted).toEqual(["first", "second"]);
    expect(syncPayloads).toEqual([{ activeName: "second", names: ["second"] }]);
  });

  test("serializes pending writes and syncs each after its write", async () => {
    const events: string[] = [];
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let first = true;
    const mirror = new NativeWorkspaceMirror({
      writeConfigJson: async (_id, data) => {
        const active = activeOf(data);
        events.push(`start:${active}`);
        if (first) {
          first = false;
          started.resolve();
          await gate.promise;
        }
        events.push(`end:${active}`);
      },
      syncNative: (activeName) => {
        events.push(`sync:${activeName}`);
      },
    });
    const writes = [
      mirror.write("one", {}),
      mirror.write("two", {}),
    ];
    await started.promise;
    expect(events).toEqual(["start:one"]);
    gate.resolve();
    await Promise.all(writes);
    expect(events).toEqual(["start:one", "end:one", "sync:one", "start:two", "end:two", "sync:two"]);
  });

  test("propagates syncNative failures and still allows later writes", async () => {
    const writes: string[] = [];
    const mirror = new NativeWorkspaceMirror({
      writeConfigJson: async (_id, data) => {
        writes.push(activeOf(data));
      },
      syncNative: (activeName) => {
        if (activeName === "bad") throw new Error("sync boom");
      },
    });
    const results = await Promise.allSettled([
      mirror.write("bad", {}),
      mirror.write("good", {}),
    ]);
    expect(results[0]?.status).toBe("rejected");
    if (results[0]?.status === "rejected") {
      expect(String(results[0].reason)).toContain("sync boom");
    }
    expect(results[1]?.status).toBe("fulfilled");
    expect(writes).toEqual(["bad", "good"]);
  });
});
