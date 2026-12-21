import { createE2EHarness } from "./harness.mjs";
import { run as boot } from "./suites/boot.mjs";
import { run as workspaces } from "./suites/workspaces.mjs";
import { run as sidebar } from "./suites/sidebar.mjs";
import { run as picker } from "./suites/picker.mjs";
import { run as hud } from "./suites/hud.mjs";
import { run as mobile } from "./suites/mobile.mjs";

let ctx;
try {
  ctx = await createE2EHarness();
  await boot(ctx);
  await workspaces(ctx);
  await sidebar(ctx);
  await picker(ctx);
  await hud(ctx);
  await mobile(ctx);
  ctx.fs.copyFileSync(ctx.logPath, ctx.path.join(ctx.artifactsDir, "obsidian-e2e.log"));
  console.log(`\nE2E OK (${ctx.results.length} checks, ${ctx.mode}). Artifacts in ${ctx.path.relative(ctx.ROOT, ctx.artifactsDir)}/`);
  ctx.cleanup(false);
} catch (err) {
  console.error(`E2E FAILED: ${err?.stack || err}`);
  if (ctx) {
    try {
      const ui = await ctx.evalJs(`return [...document.querySelectorAll(".modal, .prompt, .notice, .menu")].map(e => e.innerText).slice(0, 12);`);
      console.error("Visible UI text:", JSON.stringify(ui));
      const shot = await ctx.screenshot("failure.png");
      console.error("Screenshot:", shot);
    } catch {}
    console.error("Temp dir kept for debugging:", ctx.tmp);
    ctx.stopObsidian();
  }
  process.exitCode = 1;
}
