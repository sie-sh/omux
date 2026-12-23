import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createE2EHarness, ROOT, sleep } from "../../e2e/harness.mjs";
import { generateSidebarSwitchFixture } from "./fixture.mjs";
import { CDP_METRIC_NAMES, connectObsidianCdp, diffMetrics, findFreePort } from "../workspace-switch/cdp.mjs";
import { buildExperimentalMain } from "./experiments/experimental-strategies.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const METHODS_DIR = path.join(DIR, "methods");
const STRATEGIES_PATH = path.join(DIR, "strategies.js");
const RENDERER_PATH = path.join(DIR, "renderer.js");
const ARTIFACT_DIR = path.join(ROOT, "artifacts", "sidebar-switch");
const BENCH_DIR_REL = ".obsidian/omux-bench";
const MAIN_JS = path.join(ROOT, "main.js");

const DEFAULTS = {
  runs: 2,
  warmup: 1,
  seed: 1,
  seeds: null,
  fixture: "standard",
  viewport: "1600x900",
  reset: "warm",
  cpuThrottle: 1,
  artifactDetail: "compact",
  methodTimeoutMs: 10000,
  stressMethodTimeoutMs: 120000,
  settleTimeoutMs: 2500,
  quietMs: 40,
  stableFrames: 2,
  stressSwitches: 200,
};

let activeCtx = null;
let restoreMainJs = null;
function restoreMainJsSafe() {
  if (!restoreMainJs) return;
  const hook = restoreMainJs;
  restoreMainJs = null;
  try { hook(); } catch {}
}
function cleanupActiveCtx() {
  restoreMainJsSafe();
  if (!activeCtx) return;
  try { activeCtx.cleanup(false); } catch {}
  activeCtx = null;
}
process.once("SIGINT", () => { cleanupActiveCtx(); process.exit(130); });
process.once("SIGTERM", () => { cleanupActiveCtx(); process.exit(143); });
process.on("exit", () => cleanupActiveCtx());

function usage() {
  return [
    "Usage: bun tests/bench/sidebar-switch/run.mjs --method <name> [options]",
    "       bun tests/bench/sidebar-switch/run.mjs --all [options]",
    "       bun tests/bench/sidebar-switch/run.mjs --list",
    "",
    "Options: --fixture standard|stress|all (default standard), --seeds 1,2 (or repeatable --seed),",
    "         --runs N (default 2), --warmup N (default 1), --viewport WxH (default 1600x900),",
    "         --reset warm|cold (default warm), --cpu-throttle N, --artifact-detail compact|full,",
    "         --method-timeout MS, --stress-method-timeout MS, --settle-timeout MS,",
    "         --quiet-ms MS, --stable-frames N, --stress-switches N (default 200).",
    "Methods live under tests/bench/sidebar-switch/methods/*.mjs.",
    "Candidate methods marked `// sidebar-experiment: <strategy>` run against a benchmark-only",
    "bundle built from src via experiments/experimental-strategies.mjs; baseline runs on main.js.",
    "Stress methods marked `// sidebar-stress: <mode>` exercise high-volume select/cycle batches.",
  ].join("\n");
}

function parsePositiveInt(value, label) {
  if (value === undefined) throw new Error(`${label} needs a value`);
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} must be a positive integer`);
  return number;
}

function parseNonNegativeInt(value, label) {
  if (value === undefined) throw new Error(`${label} needs a value`);
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new Error(`${label} must be a non-negative integer`);
  return number;
}

function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value ?? ""));
  if (!match) throw new Error(`Invalid viewport: ${value}`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * Parses CLI options into benchmark settings, validating numeric/viewport values and deduping
 * seeds before any fixture or process exists. Throws on malformed or unknown flags.
 */
function parseArgs(argv) {
  const opts = { ...DEFAULTS, methods: [], all: false, list: false, seedList: [], help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--all") opts.all = true;
    else if (arg === "--method") {
      const value = argv[++index];
      if (!value) throw new Error("--method needs a method name");
      opts.methods.push(...value.split(",").map((name) => name.trim()).filter(Boolean));
    } else if (arg === "--runs") opts.runs = parsePositiveInt(argv[++index], "--runs");
    else if (arg === "--warmup") opts.warmup = parseNonNegativeInt(argv[++index], "--warmup");
    else if (arg === "--seed") opts.seedList.push(parsePositiveInt(argv[++index], "--seed"));
    else if (arg === "--seeds") {
      const value = argv[++index];
      if (!value) throw new Error("--seeds needs a comma-separated list");
      for (const entry of value.split(",")) opts.seedList.push(parsePositiveInt(entry.trim(), "--seeds"));
    } else if (arg === "--fixture") {
      const value = argv[++index];
      if (!["standard", "stress", "all"].includes(value)) throw new Error("--fixture must be standard, stress, or all");
      opts.fixture = value;
    } else if (arg === "--viewport") {
      const value = argv[++index];
      if (!/^(\d+)x(\d+)$/.test(String(value ?? ""))) throw new Error("--viewport must look like 1600x900");
      opts.viewport = value;
    } else if (arg === "--reset") {
      const value = argv[++index];
      if (!["warm", "cold"].includes(value)) throw new Error("--reset must be warm or cold");
      opts.reset = value;
    } else if (arg === "--cpu-throttle") {
      const value = Number(argv[++index]);
      if (!Number.isFinite(value) || value < 1) throw new Error("--cpu-throttle must be a number >= 1");
      opts.cpuThrottle = value;
    } else if (arg === "--artifact-detail") {
      const value = argv[++index];
      if (!["compact", "full"].includes(value)) throw new Error("--artifact-detail must be compact or full");
      opts.artifactDetail = value;
    } else if (arg === "--method-timeout") opts.methodTimeoutMs = parsePositiveInt(argv[++index], "--method-timeout");
    else if (arg === "--stress-method-timeout") opts.stressMethodTimeoutMs = parsePositiveInt(argv[++index], "--stress-method-timeout");
    else if (arg === "--settle-timeout") opts.settleTimeoutMs = parsePositiveInt(argv[++index], "--settle-timeout");
    else if (arg === "--quiet-ms") opts.quietMs = parseNonNegativeInt(argv[++index], "--quiet-ms");
    else if (arg === "--stable-frames") opts.stableFrames = parsePositiveInt(argv[++index], "--stable-frames");
    else if (arg === "--stress-switches") opts.stressSwitches = parsePositiveInt(argv[++index], "--stress-switches");
    else throw new Error(`Unknown argument: ${arg}`);
  }
  opts.seeds = opts.seedList.length > 0 ? [...new Set(opts.seedList)] : [opts.seed];
  opts.seed = opts.seeds[0];
  return opts;
}

function discoverMethods() {
  if (!fs.existsSync(METHODS_DIR)) return [];
  return fs.readdirSync(METHODS_DIR)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => file.slice(0, -4))
    .filter((name) => /^[A-Za-z0-9._-]+$/.test(name))
    .sort();
}

function readMethodMeta(name) {
  const source = fs.readFileSync(path.join(METHODS_DIR, `${name}.mjs`), "utf8");
  const strategy = /^\/\/ sidebar-experiment:\s*(\S+)/m.exec(source)?.[1] ?? null;
  const stressMode = /^\/\/ sidebar-stress:\s*(\S+)/m.exec(source)?.[1] ?? null;
  return { name, source, strategy, stressMode, experimental: strategy !== null };
}

function percentile(values, p) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const index = Math.min(nums.length - 1, Math.max(0, Math.ceil((p / 100) * nums.length) - 1));
  return nums[index];
}

function median(values) {
  return percentile(values, 50);
}

function sum(values) {
  return values.reduce((total, value) => total + (typeof value === "number" && Number.isFinite(value) ? value : 0), 0);
}

function round2(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function fmt(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function evalInRenderer(ctx, body, timeoutMs = 15000) {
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

async function waitQuiet(ctx) {
  return evalInRenderer(
    ctx,
    `return await globalThis.__omuxBench.waitForSettle(app.workspace, { stableFrames: 2, quietMs: 30, settleTimeoutMs: 1500 });`,
    5000,
  );
}

/**
 * Launches one isolated headless Obsidian process with optional benchmark-only main.js override,
 * applies CDP viewport/performance/throttle setup, injects renderer/strategy/method files, and
 * waits for Omux readiness + visual quiet. Restores temporary main.js override in finally.
 */
async function launchPack(fixture, opts, meta, experimentalMainPath) {
  const viewport = parseViewport(opts.viewport);
  const port = await findFreePort();
  let ctx = null;
  let cdp = null;
  let cdpError = null;
  let mainOverrideApplied = false;
  const originalMain = experimentalMainPath ? fs.readFileSync(MAIN_JS) : null;
  try {
    if (experimentalMainPath) {
      fs.copyFileSync(experimentalMainPath, MAIN_JS);
      mainOverrideApplied = true;
      restoreMainJs = () => {
        if (originalMain) fs.writeFileSync(MAIN_JS, originalMain);
      };
    }
    ctx = await createE2EHarness({ fixture, launchArgs: [`--remote-debugging-port=${port}`] });
    if (mainOverrideApplied) {
      restoreMainJsSafe();
      mainOverrideApplied = false;
    }
    activeCtx = ctx;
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
    fs.writeFileSync(path.join(benchDir, "renderer.js"), fs.readFileSync(RENDERER_PATH, "utf8"));
    fs.writeFileSync(path.join(benchDir, "strategies.js"), fs.readFileSync(STRATEGIES_PATH, "utf8"));
    fs.writeFileSync(path.join(benchDir, "method.js"), meta.source);
    await evalInRenderer(
      ctx,
      `const strategies = await app.vault.adapter.read(${JSON.stringify(`${BENCH_DIR_REL}/strategies.js`)});
       (0, eval)(strategies);
       const source = await app.vault.adapter.read(${JSON.stringify(`${BENCH_DIR_REL}/renderer.js`)});
       (0, eval)(source);
       return true;`,
      15000,
    );
    await waitQuiet(ctx);
    if (cdp && opts.cpuThrottle !== 1) await cdp.setCpuThrottle(opts.cpuThrottle);
    let actualViewport = null;
    try {
      actualViewport = await evalInRenderer(
        ctx,
        `return { width: innerWidth, height: innerHeight, devicePixelRatio: devicePixelRatio,
          rootRect: (() => { const r = document.querySelector(".workspace-split.mod-root")?.getBoundingClientRect();
          return r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null; })() };`,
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
    return { ctx, cdp, cdpError, port, actualViewport, capabilities };
  } catch (err) {
    restoreMainJsSafe();
    try { if (cdp) { await cdp.setCpuThrottle(1); await cdp.clearViewport(); cdp.close(); } } catch {}
    if (ctx) {
      try { ctx.cleanup(true); } catch {}
    }
    if (activeCtx === ctx) activeCtx = null;
    throw new Error(`${err?.message ?? err}${ctx ? ` (tmp kept: ${ctx.tmp})` : ""}`);
  }
}

async function closePack(pack, keep = false) {
  restoreMainJsSafe();
  if (!pack) return;
  try {
    if (pack.cdp) {
      await pack.cdp.setCpuThrottle(1);
      await pack.cdp.clearViewport();
      pack.cdp.close();
    }
  } catch {}
  if (activeCtx === pack.ctx) activeCtx = null;
  try { pack.ctx.cleanup(keep); } catch {}
}

/**
 * Warm-sample reset boundary: disables Omux, lets unload save settle, restores pristine fixture
 * data, removes native workspaces.json mirror, re-enables Omux, and waits for ready+quiet.
 */
async function resetEnvironment(ctx, pristineData) {
  const disabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.disablePlugin();`, 15000);
  if (!disabled || disabled.has) throw new Error("Failed to disable Omux plugin for reset");
  await sleep(150);
  fs.writeFileSync(path.join(ctx.vault, ".obsidian", "plugins", "omux", "data.json"), pristineData);
  try { fs.rmSync(path.join(ctx.vault, ".obsidian", "workspaces.json"), { force: true }); } catch {}
  try { fs.rmSync(path.join(ctx.vault, ".obsidian", "workspace.json"), { force: true }); } catch {}
  const enabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.enablePlugin();`, 20000);
  if (!enabled || !enabled.has) throw new Error("Failed to enable Omux plugin for reset");
  await ctx.waitForPluginReady();
  await waitQuiet(ctx);
}

function methodTimeoutFor(meta, opts) {
  return meta.stressMode ? opts.stressMethodTimeoutMs : opts.methodTimeoutMs;
}

function summarizeStress(steps) {
  const metas = steps.map((step) => step.meta).filter((meta) => meta && typeof meta === "object" && meta.mode);
  if (metas.length === 0) return null;
  const totals = {
    modes: [...new Set(metas.map((meta) => meta.mode))],
    requestedTotal: sum(metas.map((meta) => meta.totalRequested ?? 0)),
    callsTotal: sum(metas.map((meta) => meta.totalCalls ?? 0)),
    selectCallsTotal: sum(metas.map((meta) => meta.totalSelectCalls ?? 0)),
    cycleCallsTotal: sum(metas.map((meta) => meta.totalCycleCalls ?? 0)),
    applyCallsTotal: sum(metas.map((meta) => meta.applyCalls ?? 0)),
    batchesTotal: sum(metas.map((meta) => (meta.batches?.length ?? 0))),
    batchesOk: sum(metas.map((meta) => (meta.batches ?? []).filter((batch) => batch.ok === true).length)),
    expectedFailuresTotal: sum(metas.map((meta) => meta.expectedFailures ?? 0)),
    expectedFailureObserved: metas.some((meta) => meta.mode === "injected-failure")
      ? metas.filter((meta) => meta.mode === "injected-failure").every((meta) => meta.expectedFailureObserved === true)
      : null,
    expectedPluginErrorsTotal: sum(metas.map((meta) => meta.expectedPluginErrors ?? 0)),
    unexpectedPluginErrorsTotal: sum(metas.map((meta) => meta.unexpectedPluginErrors ?? 0)),
    falseReturnsTotal: sum(metas.map((meta) => meta.falseReturns ?? 0)),
    rejectedTotal: sum(metas.map((meta) => meta.rejected ?? 0)),
    coalescedBatches: sum(metas.map((meta) => (meta.batches ?? []).filter((batch) => batch.coalesced === true).length)),
    allBatchesOk: metas.every((meta) => meta.allBatchesOk === true),
  };
  const maxBatchMs = Math.max(0, ...metas.flatMap((meta) => (meta.batches ?? []).map((batch) => batch.elapsedMs ?? 0)));
  return { ...totals, maxBatchElapsedMs: round2(maxBatchMs) };
}

/**
 * Aggregates measured samples into comparison medians/totals for one method.
 */
function summarizeMethod(samples) {
  const steps = samples.flatMap((sample) => sample.steps ?? []);
  const okSamples = samples.filter((sample) => sample.ok === true).length;
  const stepMed = (getter) => round2(median(steps.map(getter)));
  const stepSum = (getter) => round2(sum(steps.map(getter)));
  const sampleSumMedian = (getter) => round2(median(samples.map((sample) => sum((sample.steps ?? []).map(getter)))));
  const leakMax = (key) => Math.max(0, ...samples.map((sample) => Math.abs(sample.leaks?.[key] ?? 0)));
  const stress = summarizeStress(steps);
  const openSteps = steps.filter((step) => step.openChange?.any === true);
  const steadySteps = steps.filter((step) => step.openChange?.any === false);
  const medianOf = (list, getter) => list.length > 0 ? round2(median(list.map(getter))) : null;
  const waapiAtResolve = (step) => step.waapi?.atMethodResolve ?? {};
  const waapiAtSettle = (step) => step.waapi?.atSettle ?? {};
  const sidedock = {
    openSteps: openSteps.length,
    steadySteps: steadySteps.length,
    openStepsMethodMsMedian: medianOf(openSteps, (step) => step.timing?.methodMs ?? 0),
    openStepsApplyMsMedian: medianOf(openSteps, (step) => step.timing?.applyMs ?? 0),
    openStepsSettleMsMedian: medianOf(openSteps, (step) => step.timing?.settleMs ?? 0),
    openStepsApplyMsMean: openSteps.length > 0 ? round2(sum(openSteps.map((step) => step.timing?.applyMs ?? 0)) / openSteps.length) : null,
    openStepsSettleMsMean: openSteps.length > 0 ? round2(sum(openSteps.map((step) => step.timing?.settleMs ?? 0)) / openSteps.length) : null,
    openStepsSettleMsMin: openSteps.length > 0 ? round2(Math.min(...openSteps.map((step) => step.timing?.settleMs ?? 0))) : null,
    openStepsSettleMsMax: openSteps.length > 0 ? round2(Math.max(...openSteps.map((step) => step.timing?.settleMs ?? 0))) : null,
    steadyStepsMethodMsMedian: medianOf(steadySteps, (step) => step.timing?.methodMs ?? 0),
    steadyStepsApplyMsMedian: medianOf(steadySteps, (step) => step.timing?.applyMs ?? 0),
    steadyStepsSettleMsMedian: medianOf(steadySteps, (step) => step.timing?.settleMs ?? 0),
    steadyStepsApplyMsMean: steadySteps.length > 0 ? round2(sum(steadySteps.map((step) => step.timing?.applyMs ?? 0)) / steadySteps.length) : null,
    steadyStepsSettleMsMean: steadySteps.length > 0 ? round2(sum(steadySteps.map((step) => step.timing?.settleMs ?? 0)) / steadySteps.length) : null,
    openStepsAnimationBlockedFramesMedian: medianOf(openSteps, (step) => step.settle?.animationBlockedFrames ?? 0),
    waapiCallsTotal: stepSum((step) => step.waapi?.atMethodResolve?.calls ?? 0),
    waapiSidebarRootCallsTotal: stepSum((step) => waapiAtResolve(step).sidebarRootCalls ?? 0),
    waapiSidebarRootCallsForOpenSteps: sum(openSteps.map((step) => waapiAtResolve(step).sidebarRootCalls ?? 0)),
    waapiSidebarRootCallsForSteadySteps: sum(steadySteps.map((step) => waapiAtResolve(step).sidebarRootCalls ?? 0)),
    stepsWithSidebarWaapi: steps.filter((step) => (waapiAtResolve(step).sidebarRootCalls ?? 0) > 0).length,
    openStepsWithSidebarWaapi: openSteps.filter((step) => (waapiAtResolve(step).sidebarRootCalls ?? 0) > 0).length,
    sidebarDurationMinMs: steps.length > 0 && steps.some((step) => typeof waapiAtResolve(step).durationMin === "number")
      ? Math.min(...steps.map((step) => waapiAtResolve(step).durationMin).filter((value) => typeof value === "number"))
      : null,
    sidebarDurationMaxMs: steps.length > 0 && steps.some((step) => typeof waapiAtResolve(step).durationMax === "number")
      ? Math.max(...steps.map((step) => waapiAtResolve(step).durationMax).filter((value) => typeof value === "number"))
      : null,
    noTransitionAtCallEvents: stepSum((step) => waapiAtResolve(step).noTransitionAtCallEvents ?? 0),
    stepsWithNoTransitionAtCall: steps.filter((step) => (waapiAtResolve(step).noTransitionAtCallEvents ?? 0) > 0).length,
    noTransitionAtResolveSteps: steps.filter((step) => step.noTransition?.atMethodResolve === true).length,
    runningAtMethodResolveTotal: stepSum((step) => waapiAtResolve(step).animations?.running ?? 0),
    activeAtMethodResolveTotal: stepSum((step) => waapiAtResolve(step).animations?.active ?? 0),
    finishedAtMethodResolveTotal: stepSum((step) => waapiAtResolve(step).animations?.finished ?? 0),
    stepsWithActiveAnimationAtResolve: steps.filter((step) => (waapiAtResolve(step).animations?.active ?? 0) > 0).length,
    openStepsWithActiveAnimationAtResolve: openSteps.filter((step) => (waapiAtResolve(step).animations?.active ?? 0) > 0).length,
    activeAtSettleTotal: stepSum((step) => waapiAtSettle(step).animations?.active ?? 0),
    finishedAtSettleTotal: stepSum((step) => waapiAtSettle(step).animations?.finished ?? 0),
    settleAnimationBlockedFramesTotal: stepSum((step) => step.settle?.animationBlockedFrames ?? 0),
  };
  return {
    runs: samples.length,
    okSamples,
    failedSamples: samples.length - okSamples,
    stepCount: samples[0]?.stepCount ?? 0,
    timing: {
      methodMsMedian: round2(median(steps.map((step) => step.timing?.methodMs ?? 0))),
      methodMsP95: round2(percentile(steps.map((step) => step.timing?.methodMs ?? 0), 95)),
      applyMsMedian: round2(median(steps.map((step) => step.timing?.applyMs ?? 0))),
      captureMsMedian: round2(median(steps.map((step) => step.timing?.captureMs ?? 0))),
      settleMsMedian: round2(median(steps.map((step) => step.timing?.settleMs ?? 0))),
      stepTotalMsMedian: round2(median(steps.map((step) => step.timing?.totalMs ?? 0))),
      sampleTotalMsMedian: round2(median(samples.map((sample) => sum((sample.steps ?? []).map((step) => step.timing?.totalMs ?? 0))))),
    },
    calls: {
      createSidebarLeafMedian: stepMed((step) => step.calls?.createSidebarLeaf ?? 0),
      createLeafInParentMedian: stepMed((step) => step.calls?.createLeafInParent ?? 0),
      detachMedian: stepMed((step) => step.calls?.detach ?? 0),
      requestResizeMedian: stepMed((step) => step.calls?.requestResize ?? 0),
      workspaceRequestResizeMedian: stepMed((step) => step.calls?.workspaceRequestResize ?? 0),
      saveNativeLayoutMedian: stepMed((step) => step.calls?.saveNativeLayout ?? 0),
      createSidebarLeafTotal: stepSum((step) => step.calls?.createSidebarLeaf ?? 0),
      detachTotal: stepSum((step) => step.calls?.detach ?? 0),
      requestResizeTotal: stepSum((step) => step.calls?.requestResize ?? 0),
      workspaceRequestResizeTotal: stepSum((step) => step.calls?.workspaceRequestResize ?? 0),
      saveNativeLayoutTotal: stepSum((step) => step.calls?.saveNativeLayout ?? 0),
    },
    sidedock,
    identity: {
      leafReusedMedian: sampleSumMedian((step) => (step.identity?.left?.leaves?.reused ?? 0) + (step.identity?.right?.leaves?.reused ?? 0)),
      leafCreatedMedian: sampleSumMedian((step) => (step.identity?.left?.leaves?.created ?? 0) + (step.identity?.right?.leaves?.created ?? 0)),
      leafRemovedMedian: sampleSumMedian((step) => (step.identity?.left?.leaves?.removed ?? 0) + (step.identity?.right?.leaves?.removed ?? 0)),
      headerReusedMedian: sampleSumMedian((step) => (step.identity?.left?.headers?.reused ?? 0) + (step.identity?.right?.headers?.reused ?? 0)),
      headerCreatedMedian: sampleSumMedian((step) => (step.identity?.left?.headers?.created ?? 0) + (step.identity?.right?.headers?.created ?? 0)),
      containerReusedMedian: sampleSumMedian((step) => (step.identity?.left?.containers?.reused ?? 0) + (step.identity?.right?.containers?.reused ?? 0)),
      containerCreatedMedian: sampleSumMedian((step) => (step.identity?.left?.containers?.created ?? 0) + (step.identity?.right?.containers?.created ?? 0)),
      leftLeafReusedMedian: stepMed((step) => step.identity?.left?.leaves?.reused ?? 0),
      rightLeafReusedMedian: stepMed((step) => step.identity?.right?.leaves?.reused ?? 0),
    },
    mutations: {
      sidebarRecordsMedian: stepMed((step) => (step.mutations?.left?.records ?? 0) + (step.mutations?.right?.records ?? 0)),
      sidebarAddedMedian: stepMed((step) => (step.mutations?.left?.addedElements ?? 0) + (step.mutations?.right?.addedElements ?? 0)),
      sidebarRemovedMedian: stepMed((step) => (step.mutations?.left?.removedElements ?? 0) + (step.mutations?.right?.removedElements ?? 0)),
      sidebarAttributesMedian: stepMed((step) => (step.mutations?.left?.attributeChanges ?? 0) + (step.mutations?.right?.attributeChanges ?? 0)),
      mainRecordsMedian: stepMed((step) => step.mutations?.main?.records ?? 0),
      mainRecordsTotal: stepSum((step) => step.mutations?.main?.records ?? 0),
    },
    validation: {
      allStepsMatch: samples.length > 0 && samples.every((sample) => sample.allStepsMatch === true),
      finalMatch: samples.length > 0 && samples.every((sample) => sample.finalValidation?.targetMatch === true),
      mainPreserved: samples.length > 0 && samples.every((sample) => sample.main?.preserved === true),
      focusRetained: samples.length > 0 && samples.every((sample) => sample.main?.focusRetained === true),
      paneRestored: samples.length > 0 && samples.every((sample) => sample.paneState?.restored === true),
      paneChecks: samples.flatMap((sample) => sample.paneState?.checks ?? []).map((check) => ({
        tag: check.tag,
        restored: check.restored,
        checkedEntries: check.checkedEntries,
        historyChecked: check.historyChecked,
        scrollChecked: check.scrollChecked,
        fileExplorerChecked: check.fileExplorerChecked,
        diffs: check.diffs,
      })),
      mainPaneRestored: samples.length > 0 && samples.every((sample) => sample.main?.pane?.restored !== false),
      persistedOk: samples.length > 0 && samples.every((sample) => sample.persisted?.ok === true),
      widthChecks: steps.every((step) => step.width?.left !== false && step.width?.right !== false),
    },
    leaks: {
      leafDeltaMax: leakMax("leafCountDelta"),
      headerDeltaMax: leakMax("headerCountDelta"),
      containerDeltaMax: leakMax("containerCountDelta"),
      documentElementDeltaMax: Math.max(0, ...samples.map((sample) => sample.leaks?.documentElementDelta ?? 0)),
      sidebarDomElementDeltaMax: Math.max(0, ...samples.map((sample) => sample.leaks?.sidebarDomElementDelta ?? 0)),
    },
    cleanup: {
      hooksRestored: steps.every((step) => step.hooksRestored === true),
      hooksRestoredSteps: steps.filter((step) => step.hooksRestored === true).length,
      stepCount: steps.length,
    },
    errors: {
      total: sum(samples.map((sample) => sample.errorCount ?? 0)),
      expectedInjectedFailures: sum(steps.map((step) => step.expectedPluginErrors ?? 0)),
      unexpectedPluginErrors: sum(samples.map((sample) => sample.errors?.plugin?.length ?? 0)),
      windowErrors: sum(samples.map((sample) => sample.errors?.window?.length ?? 0)),
      cleanupErrors: sum(samples.map((sample) => sample.errors?.cleanup?.length ?? 0)),
    },
    stress,
    sampleErrors: samples.map((sample) => sample.error).filter(Boolean).slice(0, 3),
  };
}

async function runMethod(meta, opts, fixture, pristineData, experimentalMainPath) {
  const record = {
    name: meta.name,
    strategy: meta.strategy,
    stressMode: meta.stressMode,
    profile: fixture.profile,
    seed: fixture.seed,
    resetMode: opts.reset,
    cpuThrottle: opts.cpuThrottle,
    status: "running",
    error: null,
    warmup: [],
    samples: [],
    summary: null,
  };
  let pack = null;
  let failed = false;
  let keptTmp = null;
  const isStress = meta.stressMode !== null;
  const effectiveMethodTimeoutMs = Math.round(methodTimeoutFor(meta, opts) * Math.max(1, opts.cpuThrottle));
  const effectiveSettleTimeoutMs = Math.round(opts.settleTimeoutMs * Math.max(1, opts.cpuThrottle));
  const iterations = [
    ...Array.from({ length: opts.warmup }, (_, index) => ({ measured: false, index })),
    ...Array.from({ length: opts.runs }, (_, index) => ({ measured: true, index })),
  ];
  const presetSequence = isStress ? [fixture.startPreset] : fixture.sequence.slice();
  const fixtureInfo = {
    profile: fixture.profile,
    seed: fixture.seed,
    noteCount: fixture.notes.length,
    presetCount: fixture.presetNames.length,
    presetNames: fixture.presetNames,
    startPreset: fixture.startPreset,
    sequence: fixture.sequence,
    longNotes: fixture.profile === "stress",
  };

  const runIteration = async (iteration, currentPack) => {
    if (currentPack.cdp) await currentPack.cdp.setCpuThrottle(opts.cpuThrottle);
    const perfBefore = currentPack.cdp ? await currentPack.cdp.getMetrics() : { ok: false, error: currentPack.cdpError, metrics: {} };
    const cpuBefore = process.cpuUsage();
    const wallBefore = performance.now();
    const params = {
      methodName: meta.name,
      sampleIndex: iteration.index,
      measured: iteration.measured,
      startPreset: fixture.startPreset,
      presetSequence,
      presets: fixture.data.sidebars.presets,
      fixtureInfo,
      stressMode: meta.stressMode,
      stressSwitches: opts.stressSwitches,
      profile: fixture.profile,
      seed: fixture.seed,
      resetMode: opts.reset,
      cpuThrottle: opts.cpuThrottle,
      viewportRequested: parseViewport(opts.viewport),
      methodTimeoutMs: effectiveMethodTimeoutMs,
      settleTimeoutMs: effectiveSettleTimeoutMs,
      quietMs: opts.quietMs,
      stableFrames: opts.stableFrames,
      artifactDetail: opts.artifactDetail,
    };
    const benchDir = path.join(currentPack.ctx.vault, BENCH_DIR_REL);
    const resultFile = path.join(benchDir, "result.json");
    try { fs.rmSync(resultFile, { force: true }); } catch {}
    const evalTimeout = effectiveMethodTimeoutMs * 2 + effectiveSettleTimeoutMs * 2 + 20000;
    const response = await evalInRenderer(
      currentPack.ctx,
      `return await globalThis.__omuxBench.runSample(${JSON.stringify(params)});`,
      evalTimeout,
    );
    const wallMs = performance.now() - wallBefore;
    const cpuDelta = process.cpuUsage(cpuBefore);
    const perfAfter = currentPack.cdp ? await currentPack.cdp.getMetrics() : { ok: false, error: currentPack.cdpError, metrics: {} };
    let result;
    try {
      result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    } catch (err) {
      throw new Error(`Sample result missing after renderer call: ${err?.message ?? err}; response=${JSON.stringify(response)}`);
    }
    const cdpSupported = perfBefore.ok === true && perfAfter.ok === true;
    const pickMetrics = (metrics) => {
      const out = {};
      for (const key of CDP_METRIC_NAMES) if (typeof metrics?.[key] === "number") out[key] = metrics[key];
      return out;
    };
    result.runner = {
      cpu: {
        supported: true,
        userMs: round2(cpuDelta.user / 1000),
        systemMs: round2(cpuDelta.system / 1000),
        totalMs: round2((cpuDelta.user + cpuDelta.system) / 1000),
        wallMs: round2(wallMs),
      },
      cdp: {
        supported: cdpSupported,
        delta: cdpSupported ? diffMetrics(perfBefore.metrics, perfAfter.metrics) : null,
        error: cdpSupported ? null : (perfBefore.error ?? perfAfter.error ?? "CDP metrics unavailable"),
        capabilities: currentPack.capabilities,
      },
      throttle: {
        requested: opts.cpuThrottle,
        applied: opts.cpuThrottle === 1 || currentPack.capabilities?.cpuThrottling === true,
      },
      resetMode: opts.reset,
      viewport: { requested: parseViewport(opts.viewport), actual: currentPack.actualViewport },
      artifactDetail: opts.artifactDetail,
    };
    if (iteration.measured) record.samples.push(result);
    else record.warmup.push(result);
    if (result.ok !== true || response?.ok === false) {
      const message = result.error?.message ?? result.error ?? response?.error ?? "sample failed";
      throw new Error(`${iteration.measured ? "measured" : "warmup"} sample ${iteration.index} failed: ${message}`);
    }
  };

  try {
    if (opts.reset === "cold") {
      for (const iteration of iterations) {
        pack = await launchPack(fixture, opts, meta, experimentalMainPath);
        let iterationFailed = false;
        try {
          await runIteration(iteration, pack);
        } catch (err) {
          iterationFailed = true;
          throw err;
        } finally {
          if (iterationFailed) keptTmp = pack.ctx.tmp;
          await closePack(pack, iterationFailed);
          pack = null;
        }
      }
    } else {
      pack = await launchPack(fixture, opts, meta, experimentalMainPath);
      let first = true;
      for (const iteration of iterations) {
        if (!first) await resetEnvironment(pack.ctx, pristineData);
        first = false;
        if (pack.cdp) await pack.cdp.setCpuThrottle(opts.cpuThrottle);
        await runIteration(iteration, pack);
      }
    }
    record.summary = summarizeMethod(record.samples);
    record.status = "ok";
  } catch (err) {
    failed = true;
    record.status = "failed";
    record.error = String(err?.stack || err);
    record.summary = summarizeMethod(record.samples);
    if (pack?.ctx?.tmp) keptTmp = pack.ctx.tmp;
  } finally {
    if (pack) {
      record.tmpDir = pack.ctx.tmp;
      await closePack(pack, failed);
      keptTmp = failed ? pack.ctx.tmp : null;
      pack = null;
    }
    if (failed && keptTmp) record.tmpDir = keptTmp;
  }
  return { record, failed };
}

function formatExtras(record) {
  const s = record.summary;
  if (!s) return [];
  const lines = [];
  lines.push(
    `  timing(ms): applyMed=${fmt(s.timing.applyMsMedian)} captureMed=${fmt(s.timing.captureMsMedian)} settleMed=${fmt(s.timing.settleMsMedian)} stepTotalMed=${fmt(s.timing.stepTotalMsMedian)} | ` +
    `callsMed createLeaf=${fmt(s.calls.createSidebarLeafMedian)} createInParent=${fmt(s.calls.createLeafInParentMedian)} detach=${fmt(s.calls.detachMedian)} resize=${fmt(s.calls.requestResizeMedian)} wsResize=${fmt(s.calls.workspaceRequestResizeMedian)} saveNative=${fmt(s.calls.saveNativeLayoutMedian)}`,
  );
  const sd = s.sidedock ?? {};
  lines.push(
    `  sidedock: openSteps=${fmt(sd.openSteps)} steadySteps=${fmt(sd.steadySteps)} openApplyMean=${fmt(sd.openStepsApplyMsMean)} openSettleMean/Min/Max=${fmt(sd.openStepsSettleMsMean)}/${fmt(sd.openStepsSettleMsMin)}/${fmt(sd.openStepsSettleMsMax)} ` +
    `steadyApplyMean=${fmt(sd.steadyStepsApplyMsMean)} steadySettleMean=${fmt(sd.steadyStepsSettleMsMean)} openAnimBlockedMed=${fmt(sd.openStepsAnimationBlockedFramesMedian)} | ` +
    `waapi rootCalls=${fmt(sd.waapiSidebarRootCallsTotal)} openRootCalls=${fmt(sd.waapiSidebarRootCallsForOpenSteps)} stepsWithWaapi=${fmt(sd.stepsWithSidebarWaapi)} openStepsWithWaapi=${fmt(sd.openStepsWithSidebarWaapi)} ` +
    `durMin/Max=${fmt(sd.sidebarDurationMinMs)}/${fmt(sd.sidebarDurationMaxMs)} noTransitionAtCall=${fmt(sd.noTransitionAtCallEvents)} noTransResolveSteps=${fmt(sd.noTransitionAtResolveSteps)} ` +
    `activeAtResolve=${fmt(sd.activeAtMethodResolveTotal)} finishedAtResolve=${fmt(sd.finishedAtMethodResolveTotal)} stepsActiveAtResolve=${fmt(sd.stepsWithActiveAnimationAtResolve)} openStepsActiveAtResolve=${fmt(sd.openStepsWithActiveAnimationAtResolve)} ` +
    `activeAtSettle=${fmt(sd.activeAtSettleTotal)} finishedAtSettle=${fmt(sd.finishedAtSettleTotal)} animBlockedFrames=${fmt(sd.settleAnimationBlockedFramesTotal)}`,
  );
  lines.push(
    `  churnMed leaves R/C/Rm=${fmt(s.identity.leafReusedMedian)}/${fmt(s.identity.leafCreatedMedian)}/${fmt(s.identity.leafRemovedMedian)} ` +
    `headers R/C=${fmt(s.identity.headerReusedMedian)}/${fmt(s.identity.headerCreatedMedian)} ` +
    `containers R/C=${fmt(s.identity.containerReusedMedian)}/${fmt(s.identity.containerCreatedMedian)} | ` +
    `sidebarMut med rec=${fmt(s.mutations.sidebarRecordsMedian)} add/rem=${fmt(s.mutations.sidebarAddedMedian)}/${fmt(s.mutations.sidebarRemovedMedian)} ` +
    `attr=${fmt(s.mutations.sidebarAttributesMedian)} mainMutMed/total=${fmt(s.mutations.mainRecordsMedian)}/${fmt(s.mutations.mainRecordsTotal)}`,
  );
  lines.push(
    `  checks: stepsMatch=${s.validation.allStepsMatch ? "yes" : "no"} main=${s.validation.mainPreserved ? "yes" : "no"} focus=${s.validation.focusRetained ? "yes" : "no"} ` +
    `pane=${s.validation.paneRestored ? "yes" : "no"} mainPane=${s.validation.mainPaneRestored ? "yes" : "no"} persisted=${s.validation.persistedOk ? "yes" : "no"} ` +
    `width=${s.validation.widthChecks ? "yes" : "no"} hooks=${s.cleanup.hooksRestored ? "yes" : "no"} leaks leaf/header/container/docMax=${fmt(s.leaks.leafDeltaMax)}/${fmt(s.leaks.headerDeltaMax)}/${fmt(s.leaks.containerDeltaMax)}/${fmt(s.leaks.documentElementDeltaMax)} | ` +
    `errors total=${fmt(s.errors.total)} unexpectedPlugin=${fmt(s.errors.unexpectedPluginErrors)} expectedInjected=${fmt(s.errors.expectedInjectedFailures)} window=${fmt(s.errors.windowErrors)} cleanup=${fmt(s.errors.cleanupErrors)}`,
  );
  const paneChecks = (s.validation.paneChecks ?? []).map((check) => `${check.tag}:${check.restored ? "ok" : "fail"}[h${check.historyChecked}/s${check.scrollChecked}/f${check.fileExplorerChecked}]`).join(",");
  if (paneChecks) lines.push(`  paneChecks: ${paneChecks}`);
  if (s.stress) {
    const st = s.stress;
    lines.push(
      `  stress: modes=${st.modes.join(",")} requested=${fmt(st.requestedTotal)} calls=${fmt(st.callsTotal)} (select=${fmt(st.selectCallsTotal)} cycle=${fmt(st.cycleCallsTotal)}) ` +
      `applyCalls=${fmt(st.applyCallsTotal)} batches=${fmt(st.batchesOk)}/${fmt(st.batchesTotal)} coalesced=${fmt(st.coalescedBatches)} maxBatchMs=${fmt(st.maxBatchElapsedMs)} ` +
      `expectedFailures=${fmt(st.expectedFailuresTotal)} observed=${st.expectedFailureObserved === null ? "-" : st.expectedFailureObserved ? "yes" : "no"} expectedPluginErrors=${fmt(st.expectedPluginErrorsTotal)} unexpectedPluginErrors=${fmt(st.unexpectedPluginErrorsTotal)} falseReturns=${fmt(st.falseReturnsTotal)} rejected=${fmt(st.rejectedTotal)} allBatchesOk=${st.allBatchesOk ? "yes" : "no"}`,
    );
  }
  if (s.sampleErrors?.length) lines.push(`  sampleErrors: ${s.sampleErrors.join(" | ").slice(0, 1000)}`);
  return lines;
}

function buildSummaryLines(artifact, selected, opts, outPath, anyFailed) {
  const lines = [];
  const h = artifact.harness;
  lines.push(
    `sidebar-switch bench: profile=${h.profile} seed=${h.seed} start=${h.startPreset} sequence=${h.sequence.join("->")} ` +
    `viewport=${opts.viewport} reset=${opts.reset} throttle=${opts.cpuThrottle} warmup=${opts.warmup} runs=${opts.runs} stressSwitches=${opts.stressSwitches}`,
  );
  const header = [
    "method".padEnd(26),
    "st".padStart(3),
    "runs".padStart(4),
    "ok".padStart(3),
    "method".padStart(7),
    "apply".padStart(7),
    "settle".padStart(7),
    "leafR/C/Rm".padStart(11),
    "hdrR/C".padStart(8),
    "sbMut".padStart(6),
    "resz".padStart(5),
    "save".padStart(5),
    "pane".padStart(4),
    "main".padStart(4),
    "leak".padStart(4),
    "errs".padStart(4),
  ].join(" ");
  lines.push(header);
  for (const name of selected) {
    const record = artifact.methods[name];
    const s = record.summary ?? summarizeMethod(record.samples);
    const leaf = `${fmt(s.identity.leafReusedMedian)}/${fmt(s.identity.leafCreatedMedian)}/${fmt(s.identity.leafRemovedMedian)}`;
    const hdr = `${fmt(s.identity.headerReusedMedian)}/${fmt(s.identity.headerCreatedMedian)}`;
    lines.push([
      name.padEnd(26),
      record.status === "failed" ? "FAIL".padStart(3) : (record.stressMode ? "STR" : "OK").padStart(3),
      String(s.runs).padStart(4),
      String(s.okSamples).padStart(3),
      fmt(s.timing.methodMsMedian).padStart(7),
      fmt(s.timing.applyMsMedian).padStart(7),
      fmt(s.timing.settleMsMedian).padStart(7),
      leaf.padStart(11),
      hdr.padStart(8),
      fmt(s.mutations.sidebarRecordsMedian).padStart(6),
      fmt(s.calls.requestResizeMedian).padStart(5),
      fmt(s.calls.saveNativeLayoutMedian).padStart(5),
      (s.validation.paneRestored ? "yes" : "no").padStart(4),
      (s.validation.mainPreserved && s.validation.focusRetained ? "yes" : "no").padStart(4),
      (s.leaks.leafDeltaMax === 0 && s.leaks.headerDeltaMax === 0 && s.leaks.containerDeltaMax === 0 ? "ok" : "LEAK").padStart(4),
      String(s.errors.total).padStart(4),
    ].join(" "));
    lines.push(...formatExtras(record));
  }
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
  return lines;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const available = discoverMethods();
  if (opts.help) {
    console.log(usage());
    console.log(`Available methods: ${available.join(", ") || "(none)"}`);
    return;
  }
  if (opts.list) {
    console.log(available.join("\n"));
    return;
  }
  if (!opts.all && opts.methods.length === 0) {
    console.error(usage());
    console.error(`Available methods: ${available.join(", ") || "(none)"}`);
    process.exitCode = 1;
    return;
  }
  const selected = opts.all ? available : [...new Set(opts.methods)];
  if (selected.length === 0) {
    console.error("No methods selected.");
    process.exitCode = 1;
    return;
  }
  for (const name of selected) {
    if (!available.includes(name)) {
      console.error(`Unknown method "${name}". Available: ${available.join(", ") || "(none)"}`);
      process.exitCode = 1;
      return;
    }
  }
  if (!fs.existsSync(MAIN_JS)) {
    console.error("main.js is missing; run `bun run build` before the benchmark.");
    process.exitCode = 1;
    return;
  }
  const metas = new Map(selected.map((name) => [name, readMethodMeta(name)]));
  const needsExperiment = selected.some((name) => metas.get(name).experimental);
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  let experimentalMainPath = null;
  let experimentalBuildError = null;
  if (needsExperiment) {
    experimentalMainPath = path.join(ARTIFACT_DIR, "experimental-main.js");
    try {
      await buildExperimentalMain(experimentalMainPath);
    } catch (err) {
      experimentalBuildError = String(err?.stack || err);
    }
  }
  const profiles = opts.fixture === "all" ? ["standard", "stress"] : [opts.fixture];
  let anyFailed = false;
  for (const profile of profiles) {
    for (const seed of opts.seeds) {
      const fixture = generateSidebarSwitchFixture({ profile, seed });
      const pristineData = `${JSON.stringify(fixture.data, null, 2)}`;
      const artifact = {
        generatedAt: new Date().toISOString(),
        harness: {
          root: ROOT,
          profile,
          seed,
          startPreset: fixture.startPreset,
          sequence: fixture.sequence,
          presetNames: fixture.presetNames,
          notes: fixture.notes,
          fixture: {
            profile,
            seed,
            noteCount: fixture.notes.length,
            presetCount: fixture.presetNames.length,
            presetNames: fixture.presetNames,
            startPreset: fixture.startPreset,
            sequence: fixture.sequence,
          },
          config: {
            runs: opts.runs,
            warmup: opts.warmup,
            seeds: opts.seeds,
            viewport: opts.viewport,
            reset: opts.reset,
            cpuThrottle: opts.cpuThrottle,
            artifactDetail: opts.artifactDetail,
            methodTimeoutMs: opts.methodTimeoutMs,
            stressMethodTimeoutMs: opts.stressMethodTimeoutMs,
            settleTimeoutMs: opts.settleTimeoutMs,
            quietMs: opts.quietMs,
            stableFrames: opts.stableFrames,
            stressSwitches: opts.stressSwitches,
          },
          methods: Object.fromEntries(selected.map((name) => [name, {
            strategy: metas.get(name).strategy,
            stressMode: metas.get(name).stressMode,
            experimental: metas.get(name).experimental,
          }])),
          experimentalBuildError,
        },
        methods: {},
      };
      let profileFailed = false;
      for (const name of selected) {
        const meta = metas.get(name);
        const mainPath = meta.experimental ? experimentalMainPath : null;
        if (meta.experimental && !mainPath) {
          artifact.methods[name] = {
            name,
            strategy: meta.strategy,
            stressMode: meta.stressMode,
            status: "failed",
            error: `Experimental bundle unavailable: ${experimentalBuildError}`,
            warmup: [],
            samples: [],
            summary: null,
          };
          profileFailed = true;
          anyFailed = true;
          continue;
        }
        const { record, failed } = await runMethod(meta, opts, fixture, pristineData, mainPath);
        artifact.methods[name] = record;
        if (failed) {
          profileFailed = true;
          anyFailed = true;
        }
      }
      const firstSample = selected.map((name) => artifact.methods[name]?.samples?.[0]).find(Boolean) ?? null;
      artifact.harness.viewport = firstSample?.runner?.viewport ?? null;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const outPath = path.join(ARTIFACT_DIR, `sidebar-switch-${profile}-seed${seed}-${stamp}.json`);
      fs.writeFileSync(outPath, `${JSON.stringify(artifact, null, 2)}\n`);
      const lines = buildSummaryLines(artifact, selected, opts, outPath, profileFailed);
      console.log(lines.join("\n"));
    }
  }
  if (anyFailed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`sidebar-switch bench failed: ${err?.stack || err}`);
  process.exitCode = 1;
});
