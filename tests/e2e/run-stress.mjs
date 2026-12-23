/**
 * Standalone workspace stress runner: builds fresh main.js, boots one isolated headless vault
 * with the deterministic complex workspace fixture, runs next/previous stress scenarios, and
 * writes bounded results. Success removes the temp vault; failures write diagnostics and keep it.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createE2EHarness, ROOT } from "./harness.mjs";
import { generateWorkspaceSwitchFixture } from "../support/fixtures.mjs";
import { run as stress } from "./suites/stress.mjs";
import { captureFailureDiagnostics } from "./diagnostics.ts";

// 1. Build so the harness never runs a stale bundle.
if (process.env.OMUX_SKIP_BUILD !== "1") {
  execFileSync("bun", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
}

let ctx;
let exitCode = 0;
let keepTemp = false;
try {
  // 2. Boot the isolated harness with the 10-workspace complex stress fixture.
  const fixture = generateWorkspaceSwitchFixture({ profile: "stress", seed: 1 });
  ctx = await createE2EHarness({ fixture });
  await ctx.waitForPluginReady();
  await ctx.sleep(120);
  const results = await stress(ctx);
  const passed = results.filter((result) => result.status === "pass").length;
  const failed = results.length - passed;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.mkdirSync(ctx.artifactsDir, { recursive: true });
  const out = path.join(ctx.artifactsDir, `e2e-stress-${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify({
    generatedAt: new Date().toISOString(),
    fixtureSeed: ctx.seed,
    passed,
    failed,
    results,
    timings: ctx.timings,
  }, null, 2));
  for (const result of results) {
    console.log(`${result.status === "pass" ? "PASS" : "FAIL"} ${result.name} (${result.ms}ms)`);
    if (result.error) console.log(`  ${result.error.split("\n")[0]}`);
  }
  console.log(`Workspace stress: ${passed} passed, ${failed} failed. Artifact: ${path.relative(ROOT, out)}`);
  if (failed > 0) {
    exitCode = 1;
    keepTemp = true;
    const first = results.find((result) => result.error);
    const diagnosticsPath = captureFailureDiagnostics(ctx, new Error(first?.error ?? "workspace stress scenario failed"));
    if (diagnosticsPath) console.error("Failure diagnostics:", path.relative(ROOT, diagnosticsPath));
  }
} catch (err) {
  console.error(`WORKSPACE STRESS RUNNER FAILED: ${err?.stack || err}`);
  exitCode = 1;
  keepTemp = true;
  if (ctx) {
    const diagnosticsPath = captureFailureDiagnostics(ctx, err);
    if (diagnosticsPath) console.error("Failure diagnostics:", path.relative(ROOT, diagnosticsPath));
  }
} finally {
  if (ctx) {
    if (keepTemp) console.error("Temp dir kept for debugging:", ctx.tmp);
    ctx.cleanup(keepTemp);
  }
}
process.exitCode = exitCode;
