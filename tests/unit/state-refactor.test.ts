import { describe, expect, test } from "bun:test";
import { CycleQueue } from "../../src/core/cycle-queue";
import { DocumentStore } from "../../src/app/document-store";
import { OperationCoordinator } from "../../src/app/operation-coordinator";
import { LeafCache } from "../../src/state/leaf-cache";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";

function storeWith(value = "before") {
  return new DocumentStore({ version: OMUX_DATA_VERSION, settings: defaultOmuxSettings(), paneRecency: [value] });
}

describe("OperationCoordinator", () => {
  test("rolls back document and calls live restore when commit fails", async () => {
    const store = storeWith();
    const seen: string[] = [];
    const coordinator = new OperationCoordinator(store, {
      save: async () => {
        seen.push("save");
        throw new Error("disk full");
      },
    });
    const result = await coordinator.run<string>({
      description: "mutate",
      source: "test",
      failureResult: () => "failed",
      apply: () => {
        store.get().paneRecency = ["applied"];
        seen.push("apply");
        return "applied";
      },
      verify: () => { seen.push("verify"); },
      restore: () => { seen.push("restore"); },
    });
    expect(result).toBe("failed");
    expect(store.get().paneRecency).toEqual(["before"]);
    expect(seen).toEqual(["apply", "verify", "save", "restore"]);
  });

  test("restores when apply fails", async () => {
    const store = storeWith();
    let restored = false;
    const coordinator = new OperationCoordinator(store, { save: async () => undefined });
    const result = await coordinator.run({
      description: "mutate",
      source: "test",
      failureResult: () => false,
      apply: () => {
        store.get().paneRecency = ["applied"];
        throw new Error("apply failed");
      },
      restore: () => { restored = true; },
    });
    expect(result).toBe(false);
    expect(restored).toBe(true);
    expect(store.get().paneRecency).toEqual(["before"]);
  });

  test("does not roll back document when a post-commit mirror fails", async () => {
    const store = storeWith();
    const errors: string[] = [];
    const coordinator = new OperationCoordinator(
      store,
      { save: async () => undefined },
      (message) => errors.push(message),
    );
    const result = await coordinator.run({
      description: "mutate",
      source: "test",
      apply: () => { store.get().paneRecency = ["committed"]; },
      mirror: async () => { throw new Error("mirror down"); },
    });
    expect(result).toBeUndefined();
    expect(store.get().paneRecency).toEqual(["committed"]);
    expect(errors).toEqual(["Could not save Obsidian workspace layout."]);
  });

  test("serializes operations", async () => {
    const store = storeWith();
    const order: string[] = [];
    const coordinator = new OperationCoordinator(store, { save: async () => undefined });
    const first = coordinator.run({
      description: "first",
      source: "test",
      apply: async () => {
        order.push("first:start");
        await Promise.resolve();
        order.push("first:end");
      },
    });
    const second = coordinator.run({
      description: "second",
      source: "test",
      apply: () => { order.push("second"); },
    });
    await Promise.all([first, second]);
    expect(order).toEqual(["first:start", "first:end", "second"]);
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
      run: async (name) => { active = name; },
    });
    await queue.cycle(1, () => { throw new Error("HUD failed"); });
    expect(active).toBe("b");
    await queue.cycle(1);
    expect(active).toBe("c");
  });
});
