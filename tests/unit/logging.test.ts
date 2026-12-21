import { describe, expect, test } from "bun:test";
import { logger, setDebugLogging, debugLog, logError } from "../../src/logging";

describe("session logging", () => {
  test("records errors when debug is off and verbose events only when enabled", () => {
    logger.configure({});
    setDebugLogging(false);
    debugLog("test", "hidden");
    logError("test", "failure", { reason: "boom" });
    expect(logger.getEntries().map((entry) => entry.event)).toEqual(["failure"]);
    setDebugLogging(true);
    debugLog("test", "visible", () => ({ value: 1 }));
    const entries = logger.getEntries();
    expect(entries.at(-1)).toMatchObject({
      level: "debug",
      scope: "test",
      event: "visible",
      details: { value: 1 },
    });
    const bundle = JSON.parse(logger.buildErrorBundle()) as { entries: unknown[] };
    expect(bundle.entries).toHaveLength(2);
  });
});
