import fs from "node:fs";
import path from "node:path";
import { createE2EHarness, ROOT } from "./harness.mjs";
import { generateCanonicalFixture } from "../support/fixtures.mjs";
import { captureFailureDiagnostics } from "./diagnostics.ts";
import { run as core } from "./suites/core.mjs";
import { run as startup } from "./suites/startup.mjs";

let ctx;
try {
  ctx = await createE2EHarness({ fixture: generateCanonicalFixture() });
  await core(ctx);
  await startup(ctx);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(ctx.artifactsDir, `e2e-timings-${stamp}.json`);
  const totalMs = Math.round(ctx.timings.reduce((sum, entry) => sum + entry.ms, 0) * 100) / 100;
  const payload = {
    generatedAt: new Date().toISOString(),
    fixtureSeed: ctx.seed,
    timings: ctx.timings,
    totalMs,
  };
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  const logPath = path.join(ctx.artifactsDir, "e2e-timings.log");
  const lines = [
    `=== ${payload.generatedAt} seed=${ctx.seed} total=${totalMs}ms ===`,
    ...ctx.timings.map((entry) => entry.kind === "action"
      ? `  action ${entry.status} ${entry.ms}ms ${entry.parent} / ${entry.name}`
      : `test ${entry.status} ${entry.ms}ms ${entry.name}`),
  ];
  fs.appendFileSync(logPath, `${lines.join("\n")}\n`);
  for (const entry of ctx.timings) {
    if (entry.kind === "action") console.log(`TIME action ${entry.status} ${entry.ms}ms ${entry.parent} / ${entry.name}`);
    else console.log(`TIME test ${entry.status} ${entry.ms}ms ${entry.name}`);
  }
  console.log(`E2E OK (${ctx.timings.filter((entry) => entry.kind === "test").length} tests). Timings: ${path.relative(ROOT, out)} | log: ${path.relative(ROOT, logPath)}`);
  ctx.cleanup(false);
} catch (err) {
  console.error(`E2E FAILED: ${err?.stack || err}`);
  if (ctx) {
    for (const entry of ctx.timings) {
      console.log(entry.kind === "action"
        ? `TIME action ${entry.status} ${entry.ms}ms ${entry.parent} / ${entry.name}`
        : `TIME test ${entry.status} ${entry.ms}ms ${entry.name}`);
    }
    const diagnosticsPath = captureFailureDiagnostics(ctx, err);
    if (diagnosticsPath) console.error("Failure diagnostics:", path.relative(ROOT, diagnosticsPath));
    else console.error("Failure diagnostics: unavailable");
    console.error("Temp dir kept for debugging:", ctx.tmp);
    ctx.cleanup(true);
  }
  process.exitCode = 1;
}
