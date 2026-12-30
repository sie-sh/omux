import { describe, expect, test } from "bun:test";
import { CycleQueue } from "../../src/core/cycle-queue";
import { DocumentStore } from "../../src/app/document-store";
import { OperationCoordinator } from "../../src/app/operation-coordinator";
import { OperationLane } from "../../src/state/operation-lane";
import { LeafCache } from "../../src/state/leaf-cache";
import { OMUX_DATA_VERSION, defaultOmuxSettings } from "../../src/core/migration";
import { runCases } from "../support/cases";

function storeWith(value = "before") {
  return new DocumentStore({ version: OMUX_DATA_VERSION, settings: defaultOmuxSettings(), paneRecency: [value] });
}

describe("state and concurrency contracts", () => {
  test("coordinator commits, rolls back, restores, and serializes operations", async () => {
    await runCases([
      ["rolls back document and calls live restore when commit fails", async () => {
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
      }],
      ["restores when apply fails", async () => {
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
      }],
      ["does not roll back document when a post-commit mirror fails", async () => {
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
      }],
      ["serializes operations", async () => {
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
      }],
    ]);
  });

  test("operation lane and leaf cache preserve ordering and independent snapshots", async () => {
    await runCases([
      ["serializes tasks and returns each result", async () => {
        const lane = new OperationLane();
        const order: string[] = [];
        const first = lane.run(async () => {
          order.push("first:start");
          await Promise.resolve();
          order.push("first:end");
          return 1;
        });
        const second = lane.run(async () => {
          order.push("second");
          return 2;
        });
        expect(await Promise.all([first, second])).toEqual([1, 2]);
        expect(order).toEqual(["first:start", "first:end", "second"]);
      }],
      ["recovers after a rejected task", async () => {
        const lane = new OperationLane();
        const failure = lane.run(async () => {
          throw new Error("failed");
        });
        const failed = await failure.then(() => false, (err: Error) => err.message === "failed");
        expect(failed).toBe(true);
        expect(await lane.run(async () => "next")).toBe("next");
      }],
      ["LeafCache clone and replace preserve independent entries", () => {
        const cache = new LeafCache();
        cache.set("a", { ephemeral: null, scrolls: [] });
        const snapshot = cache.clone();
        cache.set("b", { ephemeral: null, scrolls: [] });
        cache.delete("a");
        expect(cache.size).toBe(1);
        cache.replaceWith(snapshot);
        expect(cache.size).toBe(1);
        expect(cache.get("a")?.scrolls).toEqual([]);
      }],
    ]);
  });

  test("cycle queue coalesces rapid input and survives callback failure", async () => {
    await runCases([
      ["coalesces rapid cycles to the latest pending target", async () => {
        let active = "a";
        const order: string[] = [];
        const planned: string[] = [];
        const queue = new CycleQueue({
          getNames: () => ["a", "b", "c", "d"],
          getActive: () => active,
          run: async (name) => {
            active = name;
            order.push(name);
          },
        });
        await Promise.all([
          queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
          queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
          queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
        ]);
        expect(order).toEqual(["d"]);
        expect(active).toBe("d");
        expect(planned).toEqual(["a>b", "b>c", "c>d"]);
      }],
      ["runs the latest pending target after an in-flight cycle", async () => {
        let active = "a";
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let startedResolve!: () => void;
        const started = new Promise<void>((resolve) => {
          startedResolve = resolve;
        });
        let first = true;
        const order: string[] = [];
        const queue = new CycleQueue({
          getNames: () => ["a", "b", "c", "d"],
          getActive: () => active,
          run: async (name) => {
            if (first) {
              first = false;
              startedResolve();
              await gate;
            }
            active = name;
            order.push(name);
          },
        });
        const run = queue.cycle(1);
        await started;
        const pending = [queue.cycle(1), queue.cycle(1)];
        release();
        await Promise.all([run, ...pending]);
        expect(order).toEqual(["b", "d"]);
        expect(active).toBe("d");
      }],
      ["throwing onPlanned does not poison later cycles", async () => {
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
      }],
    ]);
  });
});
