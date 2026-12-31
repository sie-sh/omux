import { mock } from "bun:test";
import { describe, expect, test } from "bun:test";

mock.module("obsidian", () => ({
  App: class {},
}));

const { shouldAnimateNavigationHud } = await import("../../src/ui/navigation-hud");

describe("NavigationHud static show option", () => {
  test("suppresses position animation for static jumps while keeping normal cycling animated", () => {
    const state = { kind: "workspace" as const, current: "two", exited: "one", names: ["one", "two", "three"] };
    expect(shouldAnimateNavigationHud("one", state)).toBe(true);
    expect(shouldAnimateNavigationHud("one", state, { animate: false })).toBe(false);
    expect(shouldAnimateNavigationHud("two", state)).toBe(false);
    expect(shouldAnimateNavigationHud(null, state, { animate: false })).toBe(false);
  });
});
