import { describe, expect, test } from "bun:test";
import { CycleQueue } from "../../src/core/cycle-queue";

describe("CycleQueue", () => {
  test("coalesces rapid cycles to the latest pending target", async () => {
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
  });

  test("runs the latest pending target after an in-flight cycle", async () => {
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
    const pending = [
      queue.cycle(1),
      queue.cycle(1),
    ];
    release();
    await Promise.all([run, ...pending]);
    expect(order).toEqual(["b", "d"]);
    expect(active).toBe("d");
  });
});
