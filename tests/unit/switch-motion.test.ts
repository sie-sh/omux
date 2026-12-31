import { describe, expect, test } from "bun:test";
import { beginSwitchMotionGuards } from "../../src/host/switch-motion";

describe("beginSwitchMotionGuards", () => {
  test("leaves Obsidian tab-header animations untouched", () => {
    const animate = () => "native";
    const header = { animate };
    const root = {
      querySelector(selector: string) {
        return selector === ".workspace-tab-header" ? header : null;
      },
    };
    const workspace = { rootSplit: { containerEl: root } };
    const guard = beginSwitchMotionGuards(workspace as never);
    expect(header.animate).toBe(animate);
    guard.finalize();
    guard.release();
  });
});
