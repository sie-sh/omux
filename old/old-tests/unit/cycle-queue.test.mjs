import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

// CycleQueue serializes rapid Next hits and reports planned targets in order.
{
  const order = [];
  const planned = [];
  let active = "a";
  let busy = false;
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b", "c"],
    getActive: () => active,
    run: async (name) => {
      busy = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      active = name;
      busy = false;
      order.push(name);
    },
    isBusy: () => busy,
  });
  await Promise.all([
    queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
    queue.cycle(1, (info) => planned.push(`${info.exited}>${info.target}`)),
  ]);
  assert.deepEqual(order, ["b", "c"]);
  assert.deepEqual(planned, ["a>b", "b>c"]);
  assert.equal(active, "c");
}
// CycleQueue stops processing queued steps when a run fails and reports failure.
{
  const order = [];
  const failures = [];
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b", "c"],
    getActive: () => "a",
    run: async (name) => {
      order.push(name);
      return false;
    },
  });
  await Promise.all([
    queue.cycle(1, undefined, (info) => failures.push(info)),
    queue.cycle(1, undefined, (info) => failures.push(info)),
  ]);
  assert.deepEqual(order, ["b"], "failed cycle run stops queued steps");
  assert.deepEqual(failures, [{ target: "b", active: "a" }], "failed cycle reports actual active state");
}
// CycleQueue catches thrown run errors and reports failure.
{
  const failures = [];
  const queue = new mod.CycleQueue({
    getNames: () => ["a", "b"],
    getActive: () => "a",
    run: async () => {
      throw new Error("apply failed");
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    await queue.cycle(1, undefined, (info) => failures.push(info));
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(failures, [{ target: "b", active: "a" }], "thrown cycle error reports failure");
}
