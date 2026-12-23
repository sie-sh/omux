import { describe, expect, test } from "bun:test";
import { migrateOmuxData } from "../../src/core/migration";
import { swapRecordKeys } from "../../src/core/utils";
import type { OmuxData } from "../../src/base/data";

/** Treats an object as safe only when its prototype is the ordinary or null prototype. */
function protoSafe(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

describe("__proto__ names", () => {
  /**
   * Swaps a JSON-parsed own __proto__ key with another key.
   * Expects either a clean throw or all keys preserved as own data properties with no prototype shift.
   */
  test("swapRecordKeys keeps own __proto__ keys without changing prototypes", () => {
    const record = JSON.parse(
      '{"__proto__":{"id":"P"},"a":{"id":"A"},"c":{"id":"C"}}',
    ) as Record<string, { id: string }>;

    let result: Record<string, { id: string }> | null = null;
    let thrown: unknown = null;
    try {
      result = swapRecordKeys(record, "__proto__", "a");
    } catch (err) {
      thrown = err;
    }

    if (thrown !== null) {
      expect(thrown).toBeInstanceOf(Error);
      return;
    }

    expect(result).not.toBeNull();
    expect(protoSafe(result!)).toBe(true);
    expect(Object.keys(result!)).toEqual(["a", "__proto__", "c"]);
    expect(Object.prototype.hasOwnProperty.call(result, "__proto__")).toBe(true);
    expect(result!["__proto__"]).toEqual({ id: "P" });
    expect(result!.a).toEqual({ id: "A" });
    const serialized = JSON.parse(JSON.stringify(result!)) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(serialized, "__proto__")).toBe(true);
    expect(serialized["__proto__"]).toEqual({ id: "P" });
    expect(serialized.a).toEqual({ id: "A" });
    expect(serialized.c).toEqual({ id: "C" });
  });

  /**
   * Migrates legacy data whose workspace and sidebar maps contain own __proto__ keys.
   * Expects either a clean throw (corrupt) or own-key preservation through serialization and active lookup.
   */
  test("migrateOmuxData rejects or preserves own __proto__ workspace and preset keys", () => {
    const raw = JSON.parse(`{
      "version": 1,
      "workspaces": {
        "active": "__proto__",
        "items": {
          "__proto__": {
            "surfaces": {
              "main": {
                "root": {
                  "type": "split",
                  "direction": "vertical",
                  "children": [
                    {
                      "type": "tabs",
                      "currentTab": 0,
                      "children": [
                        {
                          "type": "leaf",
                          "id": "leaf-proto",
                          "viewType": "markdown",
                          "viewState": { "type": "markdown", "state": { "file": "A.md" } }
                        }
                      ]
                    }
                  ]
                }
              }
            }
          },
          "normal": {
            "surfaces": {
              "main": {
                "root": {
                  "type": "split",
                  "direction": "vertical",
                  "children": [
                    {
                      "type": "tabs",
                      "children": [
                        { "type": "leaf", "viewType": "markdown", "viewState": { "type": "markdown", "state": { "file": "B.md" } } }
                      ]
                    }
                  ]
                }
              }
            }
          }
        }
      },
      "sidebars": {
        "active": "__proto__",
        "presets": {
          "__proto__": {
            "surfaces": {
              "left": {
                "root": {
                  "type": "split",
                  "direction": "horizontal",
                  "children": [
                    {
                      "type": "tabs",
                      "children": [{ "type": "leaf", "id": "side-proto", "viewType": "outline" }]
                    }
                  ]
                }
              },
              "right": { "root": { "type": "split", "direction": "horizontal", "children": [] } }
            }
          },
          "normal": {
            "surfaces": {
              "left": { "root": { "type": "split", "direction": "horizontal", "children": [] } },
              "right": { "root": { "type": "split", "direction": "horizontal", "children": [] } }
            }
          }
        }
      }
    }`) as unknown;

    // 1. Migrate owned keys and accept a clean Error as corrupt-data rejection.
    let migrated: OmuxData | null = null;
    let thrown: unknown = null;
    try {
      migrated = migrateOmuxData(raw);
    } catch (err) {
      thrown = err;
    }

    if (thrown !== null) {
      expect(thrown).toBeInstanceOf(Error);
      return;
    }

    // 2. Verify own-key preservation and prototype safety in memory and JSON persistence.
    const workspaces = migrated!.workspaces!;
    expect(protoSafe(workspaces.items)).toBe(true);
    expect(Object.keys(workspaces.items)).toContain("__proto__");
    expect(Object.prototype.hasOwnProperty.call(workspaces.items, "__proto__")).toBe(true);
    expect(workspaces.active).toBe("__proto__");
    expect(workspaces.items["__proto__"]).toBeDefined();
    const savedWorkspaces = JSON.parse(JSON.stringify(migrated!)) as {
      workspaces: { active: string; items: Record<string, unknown> };
    };
    expect(Object.prototype.hasOwnProperty.call(savedWorkspaces.workspaces.items, "__proto__")).toBe(true);
    expect(savedWorkspaces.workspaces.active).toBe("__proto__");

    const sidebars = migrated!.sidebars!;
    expect(protoSafe(sidebars.presets)).toBe(true);
    expect(Object.keys(sidebars.presets)).toContain("__proto__");
    expect(Object.prototype.hasOwnProperty.call(sidebars.presets, "__proto__")).toBe(true);
    expect(sidebars.active).toBe("__proto__");
    expect(sidebars.presets["__proto__"]).toBeDefined();
    const savedSidebars = JSON.parse(JSON.stringify(migrated!)) as {
      sidebars: { active: string; presets: Record<string, unknown> };
    };
    expect(Object.prototype.hasOwnProperty.call(savedSidebars.sidebars.presets, "__proto__")).toBe(true);
    expect(savedSidebars.sidebars.active).toBe("__proto__");
  });
});
