import assert from "node:assert/strict";
import { mod } from "./support/mock-obsidian.mjs";

// Picker keybind options resolve defaults and validate fallbacks.
const deleteBind = mod.resolvePickerKeybind("delete", "");
assert.equal(deleteBind.id, "ctrl-backspace");
assert.deepEqual(
  deleteBind.specs.map((spec) => `${spec.modifiers.join("+")}:${spec.key}`),
  ["Ctrl:Backspace"],
);
assert.equal(mod.resolvePickerKeybind("delete", "missing").id, "ctrl-backspace");
assert.equal(mod.resolvePickerKeybind("delete", "alt-x").hint, "alt x");

