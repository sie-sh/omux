import { describe, expect, test } from "bun:test";
import { withInstantSidedockAnimation } from "../../src/host/transitions";

describe("withInstantSidedockAnimation", () => {
  test("suppresses animate for one toggle and restores inherited method after throw", () => {
    const inheritedAnimate = () => "real";
    const containerEl = Object.create({ animate: inheritedAnimate }) as Record<string, unknown>;
    const split = { containerEl };
    let seen: unknown;
    const result = withInstantSidedockAnimation(split, () => {
      seen = containerEl.animate;
      return 7;
    });
    expect(result).toBe(7);
    expect((seen as () => unknown)()).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(containerEl, "animate")).toBe(false);
    expect(containerEl.animate).toBe(inheritedAnimate);
    expect(() => withInstantSidedockAnimation(split, () => {
      throw new Error("toggle failed");
    })).toThrow("toggle failed");
    expect(Object.prototype.hasOwnProperty.call(containerEl, "animate")).toBe(false);
  });

  test("restores an existing own animate and runs safely without a sidedock element", () => {
    const ownAnimate = () => "real";
    const containerEl = { animate: ownAnimate };
    expect(withInstantSidedockAnimation({ containerEl }, () => true)).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(containerEl, "animate")).toBe(true);
    expect(containerEl.animate).toBe(ownAnimate);
    expect(withInstantSidedockAnimation(null, () => 3)).toBe(3);
  });
});
