import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

// Pure helpers
assert.equal(mod.uniqueName(["default"], "default"), "default 2");
assert.equal(mod.uniqueName(["default", "default 2"], "default"), "default 3");
assert.equal(mod.nextWorkspaceName([], "workspace"), "workspace 1");
const swapped = mod.swapRecordKeys({ a: 1, b: 2, c: 3 }, "a", "c");
assert.deepEqual(Object.keys(swapped), ["c", "b", "a"]);
assert.deepEqual(Object.values(swapped), [1, 2, 3]);
assert.deepEqual(Object.keys(mod.swapRecordKeys({ a: 1, b: 2 }, "a", "missing")), ["a", "b"]);

// deepClone(undefined) stays undefined instead of throwing.
assert.equal(mod.deepClone(undefined), undefined);
