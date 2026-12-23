/**
 * Standalone fault acceptance runner: builds fresh main.js, boots one isolated headless
 * Obsidian vault with a deterministic fixture, runs every fault scenario, and writes an artifact.
 * Success/cleanup contract: always kill the child process group and delete the temp dir;
 * exit nonzero when any scenario fails.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createE2EHarness, ROOT } from "./harness.mjs";
import { generateFixture } from "../support/fixtures.mjs";
import { run as faults } from "./suites/faults.mjs";

// 1. Build so the harness never runs a stale bundle.
if (process.env.OMUX_SKIP_BUILD !== "1") {
  execFileSync("bun", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
}

let ctx;
let exitCode = 0;
try {
  // 2. Boot the isolated harness and run all fault scenarios against one fixture.
  const fixture = generateFixture({
    seed: 1,
    workspaceCount: 4,
    tabsPerWorkspace: 3,
    presetCount: 3,
    noteCount: 12,
  });
  ctx = await createE2EHarness({ fixture });
  await ctx.waitForPluginReady();
  const results = await faults(ctx);
  const passed = results.filter((result) => result.status === "pass").length;
  const failed = results.length - passed;
  // 3. Persist bounded results and print a concise pass/fail summary.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.mkdirSync(ctx.artifactsDir, { recursive: true });
  const out = path.join(ctx.artifactsDir, `fault-e2e-${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify({
    generatedAt: new Date().toISOString(),
    seed: ctx.seed,
    passed,
    failed,
    results,
    timings: ctx.timings,
  }, null, 2));
  for (const result of results) {
    console.log(`${result.status === "pass" ? "PASS" : "FAIL"} ${result.name} (${result.ms}ms)`);
    if (result.error) console.log(`  ${result.error.split("\n")[0]}`);
    if (result.cleanupError) console.log(`  cleanup: ${result.cleanupError.split("\n")[0]}`);
  }
  console.log(`Fault acceptance: ${passed} passed, ${failed} failed. Artifact: ${path.relative(ROOT, out)}`);
  if (failed > 0) exitCode = 1;
} catch (err) {
  console.error(`FAULT E2E RUNNER FAILED: ${err?.stack || err}`);
  exitCode = 1;
} finally {
  // 4. Rollback/cleanup: always remove the isolated process group and temp vault/profile.
  if (ctx) ctx.cleanup(false);
}
process.exitCode = exitCode;
