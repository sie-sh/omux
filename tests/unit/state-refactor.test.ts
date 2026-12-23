import { describe, expect, test } from "bun:test";
import { CycleQueue } from "../../src/core/cycle-queue";
import { runDocumentTransition } from "../../src/state/document-transition";
import { LeafCache } from "../../src/state/leaf-cache";

describe("document transition and session state", () => {
  test("rolls back when commit fails", async () => {
    let state = "before";
    const seen: string[] = [];
    await expect(runDocumentTransition({
      snapshot: () => state,
      apply: () => {
        state = "applied";
        seen.push("apply");
      },
      verify: () => {
        seen.push("verify");
      },
      commit: async () => {
        seen.push("commit");
        throw new Error("disk full");
      },
      restore: (saved) => {
        state = saved;
        seen.push("restore");
      },
    })).rejects.toThrow("disk full");
    expect(state).toBe("before");
    expect(seen).toEqual(["apply", "verify", "commit", "restore"]);
  });

  test("restores when apply fails", async () => {
    let restored = false;
    await expect(runDocumentTransition({
      snapshot: () => 1,
      apply: () => {
        throw new Error("apply failed");
      },
      commit: async () => undefined,
      restore: () => {
        restored = true;
      },
    })).rejects.toThrow("apply failed");
    expect(restored).toBe(true);
  });

  test("LeafCache clone and replace preserve independent entries", () => {
    const cache = new LeafCache();
    cache.set("a", { ephemeral: null, scrolls: [] });
    const snapshot = cache.clone();
    cache.set("b", { ephemeral: null, scrolls: [] });
    cache.delete("a");
    expect(cache.size).toBe(1);
    cache.replaceWith(snapshot);
    expect(cache.size).toBe(1);
    expect(cache.get("a")?.scrolls).toEqual([]);
  });
});

describe("CycleQueue callback failure", () => {
  test("throwing onPlanned does not poison later cycles", async () => {
    let active = "a";
    const queue = new CycleQueue({
      getNames: () => ["a", "b", "c"],
      getActive: () => active,
      run: async (name) => {
        active = name;
      },
    });
    await queue.cycle(1, () => {
      throw new Error("HUD failed");
    });
    expect(active).toBe("b");
    await queue.cycle(1);
    expect(active).toBe("c");
  });
});
