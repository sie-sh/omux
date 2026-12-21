import { createSidebarHarness } from "./harness.mjs";
import { run as settings } from "./suites/settings.mjs";
import { run as switching } from "./suites/switching.mjs";
import { run as openState } from "./suites/open-state.mjs";
import { run as cycling } from "./suites/cycling.mjs";
import { run as faults } from "./suites/faults.mjs";
import { run as management } from "./suites/management.mjs";

let ctx;
try {
  ctx = await createSidebarHarness();
  await settings(ctx);
  await switching(ctx);
  await openState(ctx);
  await cycling(ctx);
  await faults(ctx);
  await management(ctx);
  const failed = ctx.results.filter((result) => !result.ok);
  if (failed.length > 0) {
    console.error(`\nSIDEBAR VERIFY FAILED (${failed.length} failures)`);
    console.error("trace tail:", JSON.stringify(await ctx.evalJs(`return window.__trace.slice(-30);`), null, 2).slice(0, 4000));
    process.exitCode = 1;
  } else {
    console.log(`\nSIDEBAR VERIFY OK (${ctx.results.length} checks, headless).`);
  }
} catch (err) {
  console.error(`SIDEBAR VERIFY ERROR: ${err?.stack || err}`);
  if (ctx) {
    console.error("launch log tail:", ctx.logPath && (await import("node:fs")).existsSync(ctx.logPath)
      ? (await import("node:fs")).readFileSync(ctx.logPath, "utf8").slice(-2000)
      : "none");
  }
  process.exitCode = 1;
} finally {
  ctx?.cleanup();
}
