import assert from "node:assert/strict";
import { createPlugin, mod } from "./support/mock-obsidian.mjs";

const plugin = createPlugin();
assert.equal(plugin.getDebugLoggingEnabled(), false);
assert.equal(mod.isDebugLoggingEnabled(), false);

await plugin.setDebugLoggingEnabled(true);
assert.equal(plugin.getDebugLoggingEnabled(), true);
assert.equal(mod.isDebugLoggingEnabled(), true);

const captured = [];
const originalLog = console.log;
console.log = (...args) => captured.push(args);
try {
  mod.debugLog("test", "event", () => ({ value: 42 }));
} finally {
  console.log = originalLog;
}
assert.ok(
  captured.some((args) => typeof args[0] === "string" && args[0].includes("[omux:debug] test: event")),
  "debug log emits prefixed console output when enabled",
);
assert.deepEqual(captured.at(-1)?.[1], { value: 42 });

await plugin.setDebugLoggingEnabled(false);
assert.equal(plugin.getDebugLoggingEnabled(), false);
assert.equal(mod.isDebugLoggingEnabled(), false);
captured.length = 0;
console.log = (...args) => captured.push(args);
try {
  mod.debugLog("test", "disabled");
} finally {
  console.log = originalLog;
}
assert.equal(captured.length, 0, "debug log is silent when disabled");
