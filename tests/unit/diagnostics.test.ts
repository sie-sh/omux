import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DIAGNOSTIC_LIMITS,
  buildFailureReport,
  captureFailureDiagnostics,
} from "../e2e/diagnostics";
import { logger, setDebugLogging, debugLog, logError } from "../../src/logging";
import { runCases } from "../support/cases";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omux-diag-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("diagnostics and logging contracts", () => {
  test("failure reports stay bounded and artifacts record probe success/failure safely", async () => {
    await runCases([
      ["bounds error, probe state, timings, and launch log", () => {
        const cyclic: Record<string, unknown> = {};
        cyclic.self = cyclic;
        const report = buildFailureReport({
          generatedAt: "2026-12-22T00:00:00.000Z",
          error: Object.assign(new Error("x".repeat(10000)), { stack: "s".repeat(20000) }),
          fixtureSeed: 424242,
          paths: {
            tmp: "/tmp/omux-e2e-abc",
            vault: "/tmp/omux-e2e-abc/vault",
            launchLog: "/tmp/omux-e2e-abc/launch.log",
          },
          timings: [
            { kind: "test", name: "boot", ms: 12.5, status: "pass" },
            { kind: "test", name: "fails", ms: 3, status: "fail", error: "boom" },
            { kind: "action", name: "workspace.read", parent: "fails", ms: 1, status: "fail", error: "boom" },
          ],
          probe: {
            ok: true,
            state: {
              plugin: {
                present: true,
                initialized: true,
                workspace: { active: "ws-1", names: ["ws-1", "ws-2"] },
                sidebars: { active: "preset-1", names: ["preset-1"] },
                errorBundle: {
                  available: true,
                  totalEntries: 1,
                  entries: [{ level: "error", message: "y".repeat(5000) }],
                },
              },
              dom: {
                activeElement: { tag: "div", className: "workspace-leaf" },
                bodyClasses: "z".repeat(5000),
                huge: Array.from({ length: 100 }, (_, index) => `item-${index}`),
                cyclic,
              },
            },
          },
          launchLog: {
            available: true,
            path: "/tmp/log",
            bytes: 50000,
            bytesRead: 8000,
            readTruncated: true,
            text: "line\n".repeat(1000),
            totalChars: 5000,
            totalLines: 1000,
            truncated: true,
          },
        });
        expect(report.schemaVersion).toBe(1);
        expect(report.fixtureSeed).toBe(424242);
        expect(report.error.message.startsWith("xxx")).toBe(true);
        expect(report.error.message.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.message + 30);
        expect(report.error.stack.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.stack + 30);
        expect(report.timings.tests).toEqual({ total: 2, passed: 1, failed: 1 });
        expect(report.timings.actions).toEqual({ total: 1, passed: 0, failed: 1 });
        expect(report.timings.failed.map((entry) => entry.name)).toEqual(["fails", "workspace.read"]);
        expect(report.timings.failed[0]?.error).toBe("boom");
        const state = report.probe.state as {
          plugin: { errorBundle: { entries: Array<{ message: string }> } };
          dom: { bodyClasses: string; huge: unknown[]; cyclic: { self: string } };
        };
        expect(state.plugin.errorBundle.entries[0]?.message.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.string + 30);
        expect(state.dom.bodyClasses.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.string + 30);
        expect(state.dom.huge.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.array + 1);
        expect(state.dom.cyclic.self).toBe("[circular]");
        expect(report.launchLogTail.available).toBe(true);
        if (report.launchLogTail.available) {
          expect(report.launchLogTail.truncated).toBe(true);
          expect(report.launchLogTail.text.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMITS.logChars);
        }
      }],
      ["writes safe probe-error marker and bounded log tail when probe fails", () => {
        const dir = tempDir();
        const logPath = path.join(dir, "launch.log");
        fs.writeFileSync(logPath, Array.from({ length: 500 }, (_, index) => `log line ${index}`).join("\n"));
        const artifactPath = captureFailureDiagnostics({
          seed: 7,
          tmp: dir,
          vault: path.join(dir, "vault"),
          logPath,
          artifactsDir: path.join(dir, "artifacts"),
          timings: [{ kind: "test", name: "first", ms: 1, status: "pass" }],
          cli: () => { throw new Error("renderer hung"); },
        }, new Error("controlled failure"), { now: new Date("2026-12-22T01:02:03.456Z") });
        expect(artifactPath).toBeTruthy();
        expect(artifactPath!).toBe(path.join(dir, "artifacts", "e2e-failures", "failure-2026-12-22T01-02-03-456Z.json"));
        const report = JSON.parse(fs.readFileSync(artifactPath!, "utf8"));
        expect(report.error.message).toBe("controlled failure");
        expect(report.probe).toEqual({ ok: false, error: "renderer hung", state: null });
        expect(report.paths.tmp).toBe(dir);
        expect(report.fixtureSeed).toBe(7);
        expect(report.launchLogTail.available).toBe(true);
        expect(report.launchLogTail.truncated).toBe(true);
        expect(report.launchLogTail.text).toContain("log line 499");
        expect(report.launchLogTail.text).not.toContain("log line 0");
      }],
      ["reports probe state from live eval and returns null when writing fails", () => {
        const dir = tempDir();
        const logPath = path.join(dir, "launch.log");
        fs.writeFileSync(logPath, "launch ok\n");
        const okPath = captureFailureDiagnostics({
          seed: 9,
          tmp: dir,
          vault: path.join(dir, "vault"),
          logPath,
          artifactsDir: path.join(dir, "artifacts"),
          timings: [],
          cli: () => `=> ${JSON.stringify({
            plugin: {
              present: true,
              initialized: true,
              workspace: { active: "ws-a", names: ["ws-a"] },
              sidebars: { active: "preset-a", names: ["preset-a"] },
              errorBundle: { available: true, totalEntries: 0, entries: [] },
            },
            dom: { activeElement: null },
          })}`,
        }, new Error("assertion failed"));
        expect(okPath).toBeTruthy();
        const report = JSON.parse(fs.readFileSync(okPath!, "utf8"));
        expect(report.probe.ok).toBe(true);
        expect(report.probe.state.plugin.workspace.active).toBe("ws-a");
        expect(report.probe.state.plugin.sidebars.active).toBe("preset-a");
        expect(report.launchLogTail.text).toBe("launch ok\n");
        const blocker = path.join(dir, "not-a-dir");
        fs.writeFileSync(blocker, "file");
        expect(captureFailureDiagnostics({
          tmp: dir,
          artifactsDir: blocker,
          cli: () => "=> {}",
        }, new Error("write should fail"))).toBeNull();
      }],
    ]);
  });

  test("session logging records errors when debug is off and verbose events when enabled", () => {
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
    setDebugLogging(false);
  });
});
