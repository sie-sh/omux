import { describe, expect, test } from "bun:test";
import { DataStore } from "../../src/storage";
import type { StorageAdapter } from "../../src/storage";

function adapter(files: Map<string, string>): StorageAdapter {
  return {
    async read(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error("missing");
      return value;
    },
    async write(path, data) {
      files.set(path, data);
    },
    async exists(path) {
      return files.has(path);
    },
  };
}

describe("DataStore.backupExisting", () => {
  test("returns null when data.json is absent", async () => {
    const store = new DataStore(adapter(new Map()), "vault/.obsidian/plugins/omux");
    expect(await store.backupExisting()).toBeNull();
  });

  test("backs up an existing data.json", async () => {
    const files = new Map([["vault/.obsidian/plugins/omux/data.json", "{\"version\":1}"]]);
    const store = new DataStore(adapter(files), "vault/.obsidian/plugins/omux");
    const path = await store.backupExisting();
    expect(path).toMatch(/data\.json\.backup-/);
    expect(files.get(path ?? "")).toBe("{\"version\":1}");
    expect(files.get("vault/.obsidian/plugins/omux/data.json")).toBe("{\"version\":1}");
  });
});
