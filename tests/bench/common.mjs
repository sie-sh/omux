import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createE2EHarness, ROOT, sleep } from "../e2e/harness.mjs";
import { connectObsidianCdp, findFreePort } from "./workspace-switch/cdp.mjs";

export const BENCH_DIR_REL = ".obsidian/omux-bench";
const COMMON_RENDERER_PATH = fileURLToPath(new URL("./common-renderer.js", import.meta.url));

export function parsePositiveInt(value, label) {
  if (value === undefined) throw new Error(`${label} needs a value`);
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} must be a positive integer`);
  return number;
}

export function parseNonNegativeInt(value, label) {
  if (value === undefined) throw new Error(`${label} needs a value`);
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(`${label} must be a non-negative integer`);
  return number;
}

export function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value ?? ""));
  if (!match) throw new Error(`Invalid viewport: ${value}`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * Parses the options shared by both switch harnesses. Runner-specific flags are supplied as
 * handlers keyed by flag name; each handler receives the option object and the next argv value.
 */
export function parseCommonArgs(argv, defaults, extraFlags = {}) {
  const opts = { ...defaults, methods: [], all: false, list: false, seedList: [], help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--list") {
      opts.list = true;
    } else if (arg === "--all") {
      opts.all = true;
    } else if (arg === "--method") {
      const value = argv[++index];
      if (!value) throw new Error("--method needs a method name");
      opts.methods.push(...value.split(",").map((name) => name.trim()).filter(Boolean));
    } else if (arg === "--runs") {
      opts.runs = parsePositiveInt(argv[++index], "--runs");
    } else if (arg === "--warmup") {
      opts.warmup = parseNonNegativeInt(argv[++index], "--warmup");
    } else if (arg === "--seed") {
      opts.seedList.push(parsePositiveInt(argv[++index], "--seed"));
    } else if (arg === "--seeds") {
      const value = argv[++index];
      if (!value) throw new Error("--seeds needs a comma-separated list");
      for (const entry of value.split(",")) opts.seedList.push(parsePositiveInt(entry.trim(), "--seeds"));
    } else if (arg === "--fixture") {
      const value = argv[++index];
      if (!["standard", "stress", "all"].includes(value)) throw new Error("--fixture must be standard, stress, or all");
      opts.fixture = value;
    } else if (arg === "--viewport") {
      const value = argv[++index];
      if (!value) throw new Error("--viewport needs WIDTHxHEIGHT");
      if (!/^(\d+)x(\d+)$/.test(String(value))) throw new Error("--viewport must look like 1600x900");
      opts.viewport = value;
    } else if (arg === "--reset") {
      const value = argv[++index];
      if (!["warm", "cold"].includes(value)) throw new Error("--reset must be warm or cold");
      opts.reset = value;
    } else if (arg === "--cpu-throttle") {
      const rate = Number(argv[++index]);
      if (!Number.isFinite(rate) || rate < 1) throw new Error("--cpu-throttle must be a number >= 1");
      opts.cpuThrottle = rate;
    } else if (arg === "--artifact-detail") {
      const value = argv[++index];
      if (!["compact", "full"].includes(value)) throw new Error("--artifact-detail must be compact or full");
      opts.artifactDetail = value;
    } else {
      const handler = extraFlags[arg];
      if (!handler) throw new Error(`Unknown argument: ${arg}`);
      handler(opts, argv[++index]);
    }
  }
  opts.seeds = opts.seedList.length > 0 ? [...new Set(opts.seedList)] : [opts.seed];
  opts.seed = opts.seeds[0];
  return opts;
}

export function discoverMethods(methodsDir) {
  if (!fs.existsSync(methodsDir)) return [];
  return fs.readdirSync(methodsDir)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => file.slice(0, -4))
    .filter((name) => /^[A-Za-z0-9._-]+$/.test(name))
    .sort();
}

export function percentile(values, p) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const index = Math.min(nums.length - 1, Math.max(0, Math.ceil((p / 100) * nums.length) - 1));
  return nums[index];
}


export function round2(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

export function fmt(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function sum(values) {
  return values.reduce((total, value) => total + (typeof value === "number" && Number.isFinite(value) ? value : 0), 0);
}

export function maxOf(values) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  return nums.length > 0 ? Math.max(...nums) : 0;
}

export function minOf(values) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  return nums.length > 0 ? Math.min(...nums) : 0;
}

export function numericStats(values) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (nums.length === 0) return { count: 0, min: null, median: null, p95: null, max: null };
  return {
    count: nums.length,
    min: round2(minOf(nums)),
    median: round2(percentile(nums, 50)),
    p95: round2(percentile(nums, 95)),
    max: round2(maxOf(nums)),
  };
}

export function evalInRenderer(ctx, body, timeoutMs = 15000) {
  const code = `(async()=>{ ${body} })()`;
  let out;
  try {
    out = ctx.cli(["eval", `code=${code}`], timeoutMs);
  } catch (err) {
    const message = err?.stderr?.toString?.().trim() || err?.message || String(err);
    throw new Error(`renderer eval failed: ${message}`);
  }
  if (/^Error:/.test(out)) throw new Error(out);
  const idx = out.lastIndexOf("=> ");
  if (idx < 0) return out;
  const raw = out.slice(idx + 3).trim();
  try { return JSON.parse(raw); } catch { return raw; }
}

export function createWaitQuiet(evalBody) {
  return (ctx) => evalInRenderer(ctx, evalBody, 5000);
}

export function createBenchLifecycle() {
  let activeCtx = null;
  let transientCleanup = null;

  function clearTransientCleanup() {
    transientCleanup = null;
  }

  function runTransientCleanup() {
    const hook = transientCleanup;
    transientCleanup = null;
    try { hook?.(); } catch {}
  }

  function cleanup() {
    runTransientCleanup();
    if (!activeCtx) return;
    try { activeCtx.cleanup(false); } catch {}
    activeCtx = null;
  }

  process.once("SIGINT", () => { cleanup(); process.exit(130); });
  process.once("SIGTERM", () => { cleanup(); process.exit(143); });
  process.on("exit", () => cleanup());

  return {
    setActive(ctx) { activeCtx = ctx; },
    clearActive(ctx) { if (activeCtx === ctx) activeCtx = null; },
    setTransientCleanup(hook) { transientCleanup = hook; },
    clearTransientCleanup,
    cleanup,
  };
}

/**
 * Launches one isolated Obsidian harness process, applies CDP viewport/performance/throttle
 * setup, injects the shared renderer prelude plus renderer/method files, and waits for ready.
 * Optional experimentalMainPath replaces root main.js only until the harness copies it; the
 * override is restored immediately afterward or by cleanup on failure.
 */
export async function launchBenchPack(options) {
  const {
    fixture,
    opts,
    rendererSource,
    methodSource,
    extraFiles = [],
    evalFiles = ["renderer.js"],
    experimentalMainPath = null,
    mainJsPath = null,
    waitQuiet,
    lifecycle,
  } = options;
  const viewport = parseViewport(opts.viewport);
  const port = await findFreePort();
  let ctx = null;
  let cdp = null;
  let cdpError = null;
  let restoreMain = null;

  function restoreMainSafe() {
    const hook = restoreMain;
    restoreMain = null;
    lifecycle?.clearTransientCleanup();
    try { hook?.(); } catch {}
  }

  try {
    if (experimentalMainPath) {
      if (!mainJsPath) throw new Error("mainJsPath is required for experimentalMainPath");
      const originalMain = fs.readFileSync(mainJsPath);
      fs.copyFileSync(experimentalMainPath, mainJsPath);
      restoreMain = () => { fs.writeFileSync(mainJsPath, originalMain); };
      lifecycle?.setTransientCleanup(restoreMainSafe);
    }
    ctx = await createE2EHarness({ fixture, launchArgs: [`--remote-debugging-port=${port}`] });
    if (restoreMain) restoreMainSafe();
    lifecycle?.setActive(ctx);
    try {
      cdp = await connectObsidianCdp(port, { timeoutMs: 15000 });
      const viewResult = await cdp.setViewport(viewport.width, viewport.height);
      if (!viewResult.ok) cdpError = viewResult.error;
      await cdp.enablePerformance();
      if (opts.cpuThrottle !== 1) {
        const throttleResult = await cdp.setCpuThrottle(opts.cpuThrottle);
        if (!throttleResult.ok) cdpError = throttleResult.error;
      }
    } catch (err) {
      cdpError = String(err?.message ?? err);
      if (cdp) { try { cdp.close(); } catch {} }
      cdp = null;
    }
    await ctx.waitForPluginReady();
    const benchDir = path.join(ctx.vault, BENCH_DIR_REL);
    fs.mkdirSync(benchDir, { recursive: true });
    const files = [
      { name: "common-renderer.js", source: fs.readFileSync(COMMON_RENDERER_PATH, "utf8") },
      ...extraFiles,
      { name: "renderer.js", source: rendererSource },
      { name: "method.js", source: methodSource },
    ];
    for (const file of files) fs.writeFileSync(path.join(benchDir, file.name), file.source);
    const scriptNames = ["common-renderer.js", ...evalFiles];
    const evalBody = `${scriptNames.map((name, index) =>
      `const source${index} = await app.vault.adapter.read(${JSON.stringify(`${BENCH_DIR_REL}/${name}`)});\n(0, eval)(source${index});`,
    ).join("\n")}\nreturn true;`;
    await evalInRenderer(ctx, evalBody, 15000);
    if (waitQuiet) await waitQuiet(ctx);
    if (cdp && opts.cpuThrottle !== 1) await cdp.setCpuThrottle(opts.cpuThrottle);
    let actualViewport = null;
    try {
      actualViewport = await evalInRenderer(
        ctx,
        `return {
          width: innerWidth,
          height: innerHeight,
          devicePixelRatio: devicePixelRatio,
          rootRect: (() => {
            const r = document.querySelector(".workspace-split.mod-root")?.getBoundingClientRect();
            return r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null;
          })(),
        };`,
        5000,
      );
    } catch {}
    const capabilities = {
      connected: !!cdp,
      viewportOverride: cdp?.capabilities?.viewportOverride === true,
      cpuThrottling: cdp?.capabilities?.cpuThrottling === true,
      performanceMetrics: cdp?.capabilities?.performanceMetrics === true,
      errors: [...(cdp?.capabilities?.errors ?? []), ...(cdpError ? [cdpError] : [])],
    };
    return { ctx, cdp, cdpError, port, actualViewport, capabilities, lifecycle, restoreMain: restoreMainSafe };
  } catch (err) {
    restoreMainSafe();
    try { if (cdp) { await cdp.setCpuThrottle(1); await cdp.clearViewport(); cdp.close(); } } catch {}
    if (ctx) {
      try { ctx.cleanup(true); } catch {}
      lifecycle?.clearActive(ctx);
    }
    throw new Error(`${err?.message ?? err}${ctx ? ` (tmp kept: ${ctx.tmp})` : ""}`);
  }
}

export async function closeBenchPack(pack, keep = false) {
  pack?.restoreMain?.();
  if (!pack) return;
  try {
    if (pack.cdp) {
      await pack.cdp.setCpuThrottle(1);
      await pack.cdp.clearViewport();
      pack.cdp.close();
    }
  } catch {}
  pack.lifecycle?.clearActive(pack.ctx);
  try { pack.ctx.cleanup(keep); } catch {}
}

/**
 * Warm-sample reset boundary: disables Omux, lets its unload save settle, restores pristine
 * plugin data, removes the native layout files, re-enables Omux, and waits for ready+quiet.
 */
export async function resetBenchEnvironment(ctx, pristineData, options = {}) {
  const { settleMs = 120, removeFiles = ["workspaces.json"], waitQuiet } = options;
  const disabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.disablePlugin();`, 15000);
  if (!disabled || disabled.has) throw new Error("Failed to disable Omux plugin for reset");
  await sleep(settleMs);
  fs.writeFileSync(path.join(ctx.vault, ".obsidian", "plugins", "omux", "data.json"), pristineData);
  for (const file of removeFiles) {
    try { fs.rmSync(path.join(ctx.vault, ".obsidian", file), { force: true }); } catch {}
  }
  const enabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.enablePlugin();`, 20000);
  if (!enabled || !enabled.has) throw new Error("Failed to enable Omux plugin for reset");
  await ctx.waitForPluginReady();
  if (waitQuiet) await waitQuiet(ctx);
}

export function appendSummaryFooter(lines, artifact, selected, outPath, anyFailed) {
  lines.push(`Artifact: ${path.relative(ROOT, outPath)}`);
  if (anyFailed) {
    for (const name of selected) {
      const record = artifact.methods[name];
      if (record.status === "failed") {
        const firstLine = String(record.error ?? "failed").split("\n")[0];
        lines.push(`FAILED ${name}: ${firstLine}${record.tmpDir ? ` (tmp kept: ${record.tmpDir})` : ""}`);
      }
    }
  }
}
