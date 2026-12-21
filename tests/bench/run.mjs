import fs from "node:fs";
import path from "node:path";
import { createE2EHarness, ROOT } from "../e2e/harness.mjs";
import { generateFixture } from "../support/fixtures.mjs";

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

const fixture = generateFixture({
  seed: 1,
  workspaceCount: 8,
  tabsPerWorkspace: 6,
  presetCount: 3,
  noteCount: 12,
});

let ctx;
try {
  ctx = await createE2EHarness({ fixture });
  await ctx.waitForPluginReady();
  const workspaceResults = await ctx.evalJs(`
    const p = app.plugins.plugins.omux;
    const names = p.workspaces.names.filter((name) => name !== p.workspaces.activeName);
    const results = [];
    for (const name of names) {
      const start = performance.now();
      await p.workspaces.load(name);
      results.push({ name, ms: performance.now() - start });
    }
    return results;
  `);
  const sidebarResults = await ctx.evalJs(`
    const p = app.plugins.plugins.omux;
    const names = p.sidebars.presetNames.filter((name) => name !== p.sidebars.activePresetName);
    const results = [];
    for (const name of names) {
      const start = performance.now();
      await p.sidebars.select(name);
      results.push({ name, ms: performance.now() - start });
    }
    return results;
  `);
  const errors = await ctx.evalJs(`const p=app.plugins.plugins.omux; return JSON.parse(p.getErrorBundle()).entries.filter(e=>e.level==="error");`);
  const workspaceMs = workspaceResults.map((entry) => entry.ms);
  const sidebarMs = sidebarResults.map((entry) => entry.ms);
  const payload = {
    generatedAt: new Date().toISOString(),
    fixture: {
      seed: fixture.seed,
      workspaces: fixture.workspaceNames.length,
      tabsPerWorkspace: 6,
      presets: fixture.presetNames.length,
      notes: fixture.notes.length,
    },
    workspace: {
      samples: workspaceResults,
      medianMs: Math.round(percentile(workspaceMs, 50) * 100) / 100,
      p95Ms: Math.round(percentile(workspaceMs, 95) * 100) / 100,
    },
    sidebar: {
      samples: sidebarResults,
      medianMs: Math.round(percentile(sidebarMs, 50) * 100) / 100,
      p95Ms: Math.round(percentile(sidebarMs, 95) * 100) / 100,
    },
    errors,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(ctx.artifactsDir, `bench-${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  const logPath = path.join(ctx.artifactsDir, "bench.log");
  const lines = [
    `=== ${payload.generatedAt} seed=${fixture.seed} ===`,
    ...workspaceResults.map((entry) => `workspace ${entry.name} ${entry.ms.toFixed(2)}ms`),
    ...sidebarResults.map((entry) => `sidebar ${entry.name} ${entry.ms.toFixed(2)}ms`),
    `workspace median=${payload.workspace.medianMs}ms p95=${payload.workspace.p95Ms}ms`,
    `sidebar median=${payload.sidebar.medianMs}ms p95=${payload.sidebar.p95Ms}ms`,
    `errors=${errors.length}`,
  ];
  fs.appendFileSync(logPath, `${lines.join("\n")}\n`);
  console.log(lines.join("\n"));
  console.log(`BENCH OK. Artifact: ${path.relative(ROOT, out)} | log: ${path.relative(ROOT, logPath)}`);
  ctx.cleanup(false);
} catch (err) {
  console.error(`BENCH FAILED: ${err?.stack || err}`);
  if (ctx) ctx.cleanup(true);
  process.exitCode = 1;
}
