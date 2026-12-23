import { describe, expect, test } from "bun:test";
import { OperationLane } from "../../src/state/operation-lane";

describe("OperationLane", () => {
  test("serializes tasks and returns each result", async () => {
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
  });

  test("recovers after a rejected task", async () => {
    const lane = new OperationLane();
    const failure = lane.run(async () => {
      throw new Error("failed");
    });
    const failed = await failure.then(() => false, (err: Error) => err.message === "failed");
    expect(failed).toBe(true);
    expect(await lane.run(async () => "next")).toBe("next");
  });
});
