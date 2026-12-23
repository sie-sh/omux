import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createE2EHarness, ROOT, sleep } from "../../e2e/harness.mjs";
import { generateWorkspaceSwitchFixture } from "../../support/fixtures.mjs";
import { CDP_METRIC_NAMES, connectObsidianCdp, diffMetrics, findFreePort } from "./cdp.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const METHODS_DIR = path.join(DIR, "methods");
const RENDERER_PATH = path.join(DIR, "renderer.js");
const ARTIFACT_DIR = path.join(ROOT, "artifacts", "workspace-switch");
const BENCH_DIR_REL = ".obsidian/omux-bench";
const DROPPED_FRAME_THRESHOLD_MS = Number(((1000 / 60) * 2).toFixed(2));

let activeCtx = null;
function cleanupActiveCtx() {
  if (!activeCtx) return;
  try { activeCtx.cleanup(false); } catch {}
  activeCtx = null;
}
process.once("SIGINT", () => { cleanupActiveCtx(); process.exit(130); });
process.once("SIGTERM", () => { cleanupActiveCtx(); process.exit(143); });
process.on("exit", () => cleanupActiveCtx());

const DEFAULTS = {
  runs: 3,
  warmup: 1,
  seed: 1,
  seeds: null,
  fixture: "standard",
  viewport: "1600x900",
  reset: "warm",
  cpuThrottle: 1,
  artifactDetail: "compact",
  methodTimeoutMs: 10000,
  settleTimeoutMs: 2500,
  animationQuietMs: 50,
  scrollIdleMs: 80,
  stableFrames: 2,
  quietMs: 40,
  maxTraceEvents: 300,
};

function usage() {
  return [
    "Usage: bun tests/bench/workspace-switch/run.mjs --method <name> [options]",
    "       bun tests/bench/workspace-switch/run.mjs --all [options]",
    "       bun tests/bench/workspace-switch/run.mjs --list",
    "",
    "Options: --fixture standard|stress|all (default standard), --seeds 1,2 (or repeatable --seed),",
    "         --runs N, --warmup N, --viewport WxH (default 1600x900), --reset warm|cold,",
    "         --cpu-throttle N (default 1), --artifact-detail compact|full, --max-trace-events N,",
    "         --animation-quiet MS, --scroll-idle MS.",
    "Methods live side by side under tests/bench/workspace-switch/methods/*.mjs.",
    "--method may be repeated or comma-separated. --all runs every discovered method.",
    "Each sample switches through every fixture workspace in order and returns to the start.",
    "Each method profile gets a fresh temporary vault/profile; samples reset via Omux reload (warm) or fresh process (cold).",
  ].join("\n");
}

/**
 * Parses CLI options into benchmark settings, validating numeric/viewport values and deduping
 * seeds (`--seed`/`--seeds`). Pure except for reading argv; throws on malformed or unknown flags
 * before any fixture or process is created.
 */
function parseArgs(argv) {
  const opts = { ...DEFAULTS, methods: [], all: false, list: false, seedList: [] };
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
      const match = /^(\d+)x(\d+)$/.exec(value);
      if (!match) throw new Error("--viewport must look like 1600x900");
      opts.viewport = value;
    } else if (arg === "--reset") {
      const value = argv[++index];
      if (!["warm", "cold"].includes(value)) throw new Error("--reset must be warm or cold");
      opts.reset = value;
    } else if (arg === "--cpu-throttle") {
      const value = argv[++index];
      const rate = Number(value);
      if (!Number.isFinite(rate) || rate < 1) throw new Error("--cpu-throttle must be a number >= 1");
      opts.cpuThrottle = rate;
    } else if (arg === "--artifact-detail") {
      const value = argv[++index];
      if (!["compact", "full"].includes(value)) throw new Error("--artifact-detail must be compact or full");
      opts.artifactDetail = value;
    } else if (arg === "--max-trace-events") {
      opts.maxTraceEvents = parseNonNegativeInt(argv[++index], "--max-trace-events");
    } else if (arg === "--animation-quiet") {
      opts.animationQuietMs = parseNonNegativeInt(argv[++index], "--animation-quiet");
    } else if (arg === "--scroll-idle") {
      opts.scrollIdleMs = parseNonNegativeInt(argv[++index], "--scroll-idle");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.seedList.length > 0) {
    opts.seeds = [...new Set(opts.seedList)];
    opts.seed = opts.seeds[0];
  } else {
    opts.seeds = [opts.seed];
  }
  return opts;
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

function discoverMethods() {
  if (!fs.existsSync(METHODS_DIR)) return [];
  return fs.readdirSync(METHODS_DIR)
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => file.slice(0, -4))
    .filter((name) => /^[A-Za-z0-9._-]+$/.test(name))
    .sort();
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function round2(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function fmt(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function sum(values) {
  return values.reduce((total, value) => total + (typeof value === "number" && Number.isFinite(value) ? value : 0), 0);
}

function maxOf(values) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  return nums.length > 0 ? Math.max(...nums) : 0;
}

function minOf(values) {
  const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  return nums.length > 0 ? Math.min(...nums) : 0;
}

function numericStats(values) {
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
    `return await globalThis.__omuxBench.waitQuiet({ stableFrames: 2, quietMs: 30, timeoutMs: 1500 });`,
    5000,
  );
}

function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/.exec(String(value ?? ""));
  if (!match) throw new Error(`Invalid viewport: ${value}`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * Launches one isolated Obsidian harness process, applies the CDP viewport/performance/throttle
 * setup, injects renderer + method files into the temp vault, and waits for ready + quiet.
 * Returns a pack owning the process and CDP socket. On setup failure, closes CDP, keeps the temp
 * dir for debugging, and throws with its path; otherwise the caller owns cleanup via closePack().
 */
async function launchPack(fixture, opts, methodSource) {
  const viewport = parseViewport(opts.viewport);
  const port = await findFreePort();
  const ctx = await createE2EHarness({ fixture, launchArgs: [`--remote-debugging-port=${port}`] });
  activeCtx = ctx;
  let cdp = null;
  let cdpError = null;
  try {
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
    const rendererSource = fs.readFileSync(RENDERER_PATH, "utf8");
    const benchDir = path.join(ctx.vault, BENCH_DIR_REL);
    fs.mkdirSync(benchDir, { recursive: true });
    fs.writeFileSync(path.join(benchDir, "renderer.js"), rendererSource);
    fs.writeFileSync(path.join(benchDir, "method.js"), methodSource);
    await evalInRenderer(
      ctx,
      `const source = await app.vault.adapter.read(${JSON.stringify(`${BENCH_DIR_REL}/renderer.js`)});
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
    return { ctx, cdp, cdpError, port, actualViewport, capabilities };
  } catch (err) {
    try { if (cdp) { await cdp.setCpuThrottle(1); await cdp.clearViewport(); cdp.close(); } } catch {}
    try { ctx.cleanup(true); } catch {}
    if (activeCtx === ctx) activeCtx = null;
    throw new Error(`${err?.message ?? err} (tmp kept: ${ctx.tmp})`);
  }
}

/** Restores CDP throttle/viewport, closes the CDP socket, and terminates/removes the pack's process; keep retains the temp dir on failure. */
async function closePack(pack, keep = false) {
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
 * Warm-sample reset boundary: disables Omux, lets its unload save settle, restores pristine
 * plugin data, removes the native workspace mirror, re-enables Omux, and waits for ready+quiet.
 * Throws if disable/enable fails; the caller aborts the method and closes the isolated process.
 */
async function resetEnvironment(ctx, pristineData) {
  const disabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.disablePlugin();`, 15000);
  if (!disabled || disabled.has) throw new Error("Failed to disable Omux plugin for reset");
  // WorkspaceManager.onUnload starts an async persist; let it finish before replacing data.json.
  await sleep(120);
  fs.writeFileSync(path.join(ctx.vault, ".obsidian", "plugins", "omux", "data.json"), pristineData);
  try { fs.rmSync(path.join(ctx.vault, ".obsidian", "workspaces.json"), { force: true }); } catch {}
  const enabled = await evalInRenderer(ctx, `return await globalThis.__omuxBench.enablePlugin();`, 20000);
  if (!enabled || !enabled.has) throw new Error("Failed to enable Omux plugin for reset");
  await ctx.waitForPluginReady();
  await waitQuiet(ctx);
}

const PHASE_NAMES = [
  "firstDomMutationMs",
  "firstTargetLeafVisibleMs",
  "firstTargetActiveLeafVisibleMs",
  "targetActivationCompleteMs",
  "allTargetHeadersLeavesPresentMs",
  "targetFocusCompleteMs",
  "methodSettledMs",
  "visualStableMs",
  "visualSettleAfterMethodMs",
  "quietSettledMs",
  "settleAfterMethodMs",
];

const TRANSIENT_NAMES = [
  "emptyMain",
  "zeroVisibleLeaf",
  "headerMismatch",
  "duplicateHeader",
  "leafMismatch",
  "activeModelMismatch",
  "activeDomMismatch",
  "focusOutsideMainLeaf",
  "anyIssue",
];

/**
 * Pure aggregation of measured samples into the per-method comparison summary: timing/phases,
 * frame/transient health, animations/WAAPI/scroll, sidebar/pane/cleanup state, CPU/CDP metrics,
 * and errors. Tolerates empty/partial samples for failed runs; never mutates samples.
 */
function summarizeMethod(samples) {
  const seqOf = (sample) => sample.sequenceSummary ?? {};
  const stepsOf = (sample) => (Array.isArray(sample.steps) ? sample.steps : []);
  const allSteps = samples.flatMap(stepsOf);
  // 1. Timing, phases, transient/frame health, animation, motion, and leak aggregates.
  const sampleSeqMethod = samples.map((sample) => seqOf(sample).timing?.totalMethodMs ?? sample.timing?.totalMethodMs);
  const sampleSeqSettle = samples.map((sample) => seqOf(sample).timing?.totalSettleMs ?? sample.timing?.totalSettleMs);
  const sampleSeqVisualSettle = samples.map((sample) => seqOf(sample).timing?.totalVisualSettleMs ?? sample.timing?.totalVisualSettleMs ?? sample.timing?.totalSettleMs);
  const sampleSeqTotal = samples.map((sample) => seqOf(sample).timing?.totalMs ?? sample.timing?.totalMs);
  const stepMethodValues = allSteps.map((step) => step.timing?.methodMs);
  const stepSettleValues = allSteps.map((step) => step.timing?.settleMs);

  const phaseStats = {};
  for (const name of PHASE_NAMES) {
    phaseStats[name] = numericStats(allSteps.map((step) => step.phases?.[name]));
  }

  const transient = {};
  for (const name of TRANSIENT_NAMES) {
    const frameValues = samples.map((sample) => seqOf(sample).transient?.[name]?.frames ?? 0);
    const totalMsValues = samples.map((sample) => seqOf(sample).transient?.[name]?.totalMs ?? 0);
    const peakMsValues = samples.map((sample) => seqOf(sample).transient?.[name]?.peakMs ?? 0);
    transient[name] = {
      framesMedian: round2(percentile(frameValues, 50)),
      framesMax: maxOf(frameValues),
      framesTotal: sum(frameValues),
      totalMsMedian: round2(percentile(totalMsValues, 50)),
      peakMsMax: round2(maxOf(peakMsValues)),
    };
  }

  const frameHealthSamples = samples.map((sample) => seqOf(sample).frameHealth ?? {});
  const animationSamples = samples.map((sample) => seqOf(sample).animation ?? {});
  const motionSamples = samples.map((sample) => seqOf(sample).motion ?? {});
  const leakSamples = samples.map((sample) => seqOf(sample).leaks ?? {});
  const persistedSamples = samples.map((sample) => seqOf(sample).persistedModel ?? {});
  const validationSamples = samples.map((sample) => seqOf(sample).validation ?? {});
  const sidebarSamples = samples.map((sample) => seqOf(sample).sidebars ?? {});
  const sampleSidebarMutations = samples.map((sample) => {
    const total = { left: 0, right: 0, added: 0, removed: 0, attributes: 0, characterData: 0 };
    for (const step of stepsOf(sample)) {
      const m = step.sidebars?.mutations;
      if (!m) continue;
      total.left += m.left?.records ?? 0;
      total.right += m.right?.records ?? 0;
      total.added += (m.left?.addedElements ?? 0) + (m.right?.addedElements ?? 0);
      total.removed += (m.left?.removedElements ?? 0) + (m.right?.removedElements ?? 0);
      total.attributes += (m.left?.attributeChanges ?? 0) + (m.right?.attributeChanges ?? 0);
      total.characterData += (m.left?.characterDataChanges ?? 0) + (m.right?.characterDataChanges ?? 0);
    }
    return total;
  });
  const cleanupSamples = samples.map((sample) => seqOf(sample).cleanup ?? {});
  const paneSamples = samples.map((sample) => seqOf(sample).paneState ?? {});
  const waapiSamples = samples.map((sample) => seqOf(sample).waapi ?? {});
  const nativeScrollSamples = samples.map((sample) => seqOf(sample).nativeScroll ?? {});
  const animationTraceSamples = samples.map((sample) => seqOf(sample).animationTrace ?? {});
  const lateMutationSamples = samples.map((sample) => seqOf(sample).lateMutations ?? {});
  const settlingSamples = samples.map((sample) => seqOf(sample).settling ?? {});
  const metaSamples = samples.map((sample) => seqOf(sample).metaAggregates ?? {});
  const runnerSamples = samples.map((sample) => sample.runner ?? {});

  const mergeByKey = (getter) => {
    const out = {};
    for (const sample of samples) {
      const entries = getter(seqOf(sample)) ?? {};
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === "number") out[key] = (out[key] ?? 0) + value;
      }
    }
    return out;
  };
  const animationSamplesTyped = animationSamples.map((item) => item ?? {});
  const animations = {
    startTotal: sum(animationSamplesTyped.map((item) => item.animations?.start ?? 0)),
    endTotal: sum(animationSamplesTyped.map((item) => item.animations?.end ?? 0)),
    cancelTotal: sum(animationSamplesTyped.map((item) => item.animations?.cancel ?? 0)),
    pendingAtStepEndTotal: sum(animationSamplesTyped.map((item) => item.animations?.pendingAtStepEnd ?? 0)),
    totalDurationMsMedian: round2(percentile(animationSamplesTyped.map((item) => item.animations?.totalDurationMs ?? 0), 50)),
    maxDurationMsMax: round2(maxOf(animationSamplesTyped.map((item) => item.animations?.maxDurationMs ?? 0))),
    byNameTotal: mergeByKey((seq) => seq.animation?.animations?.byName),
  };
  const transitions = {
    runTotal: sum(animationSamplesTyped.map((item) => item.transitions?.run ?? 0)),
    startTotal: sum(animationSamplesTyped.map((item) => item.transitions?.start ?? 0)),
    endTotal: sum(animationSamplesTyped.map((item) => item.transitions?.end ?? 0)),
    cancelTotal: sum(animationSamplesTyped.map((item) => item.transitions?.cancel ?? 0)),
    pendingAtStepEndTotal: sum(animationSamplesTyped.map((item) => item.transitions?.pendingAtStepEnd ?? 0)),
    totalDurationMsMedian: round2(percentile(animationSamplesTyped.map((item) => item.transitions?.totalDurationMs ?? 0), 50)),
    maxDurationMsMax: round2(maxOf(animationSamplesTyped.map((item) => item.transitions?.maxDurationMs ?? 0))),
    byPropertyTotal: mergeByKey((seq) => seq.animation?.transitions?.byProperty),
  };

  const motionSamplesTyped = motionSamples.map((item) => item ?? {});
  const motion = {
    geometryFramesChangedMedian: round2(percentile(motionSamplesTyped.map((item) => item.geometry?.framesChanged ?? 0), 50)),
    geometryChangesMedian: round2(percentile(motionSamplesTyped.map((item) => item.geometry?.changes ?? 0), 50)),
    geometryMaxDeltaPxMax: round2(maxOf(motionSamplesTyped.map((item) => item.geometry?.maxDeltaPx ?? 0))),
    scrollFramesChangedMedian: round2(percentile(motionSamplesTyped.map((item) => item.scroll?.framesChanged ?? 0), 50)),
    scrollChangesMedian: round2(percentile(motionSamplesTyped.map((item) => item.scroll?.changes ?? 0), 50)),
    scrollMaxAbsDeltaPxMax: round2(maxOf(motionSamplesTyped.map((item) => item.scroll?.maxAbsDeltaPx ?? 0))),
    transformFramesChangedMedian: round2(percentile(motionSamplesTyped.map((item) => item.transform?.framesChanged ?? 0), 50)),
    transformChangesMedian: round2(percentile(motionSamplesTyped.map((item) => item.transform?.changes ?? 0), 50)),
    scrollIntoViewCallsTotal: sum(samples.map((sample) => seqOf(sample).scrollIntoView?.calls ?? 0)),
    scrollIntoViewCallsMedian: round2(percentile(samples.map((sample) => seqOf(sample).scrollIntoView?.calls ?? 0), 50)),
  };

  const frameHealthSamplesTyped = frameHealthSamples.map((item) => item ?? {});
  const frameHealth = {
    frameCountMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.frameCount ?? 0), 50)),
    meanIntervalMsMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.meanIntervalMs ?? 0), 50)),
    maxIntervalMsMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.maxIntervalMs ?? 0), 50)),
    maxIntervalMsMax: round2(maxOf(frameHealthSamplesTyped.map((item) => item.maxIntervalMs ?? 0))),
    p95IntervalMsMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.p95IntervalMs ?? 0), 50)),
    p95IntervalMsMax: round2(maxOf(frameHealthSamplesTyped.map((item) => item.p95IntervalMs ?? 0))),
    droppedFramesMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.droppedFrames ?? 0), 50)),
    droppedFramesTotal: sum(frameHealthSamplesTyped.map((item) => item.droppedFrames ?? 0)),
    droppedFrameThresholdMs: frameHealthSamplesTyped.find((item) => typeof item.droppedFrameThresholdMs === "number")?.droppedFrameThresholdMs ?? DROPPED_FRAME_THRESHOLD_MS,
    longTaskCountTotal: sum(samples.map((sample) => seqOf(sample).longTasks?.count ?? 0)),
    longTaskTotalMsMax: round2(maxOf(samples.map((sample) => seqOf(sample).longTasks?.totalMs ?? 0))),
    longTaskSupported: samples.some((sample) => seqOf(sample).longTasks?.supported === true),
  };

  const leakSamplesTyped = leakSamples.map((item) => item ?? {});
  const emptyWorkspacesUnion = [...new Set(leakSamplesTyped.flatMap((item) => item.emptyWorkspaces ?? []))];
  const leaks = {
    samplesWithLeaks: leakSamplesTyped.filter((item) =>
      (item.leafCountDelta ?? 0) !== 0 ||
      (item.headerCountDelta ?? 0) !== 0 ||
      (item.leafContainerCountDelta ?? 0) !== 0 ||
      (item.emptyWorkspaces?.length ?? 0) > 0).length,
    leafCountDeltaMin: round2(minOf(leakSamplesTyped.map((item) => item.leafCountDelta ?? 0))),
    leafCountDeltaMax: round2(maxOf(leakSamplesTyped.map((item) => item.leafCountDelta ?? 0))),
    headerCountDeltaMin: round2(minOf(leakSamplesTyped.map((item) => item.headerCountDelta ?? 0))),
    headerCountDeltaMax: round2(maxOf(leakSamplesTyped.map((item) => item.headerCountDelta ?? 0))),
    leafContainerCountDeltaMax: round2(maxOf(leakSamplesTyped.map((item) => item.leafContainerCountDelta ?? 0))),
    domElementCountDeltaMax: round2(maxOf(leakSamplesTyped.map((item) => item.domElementCountDelta ?? 0))),
    finalLeavesNotInInitialIdsMax: round2(maxOf(leakSamplesTyped.map((item) => item.finalLeavesNotInInitialIds ?? 0))),
    finalHeadersNotInitialMax: round2(maxOf(leakSamplesTyped.map((item) => item.finalHeadersNotInitialElements ?? 0))),
    emptyWorkspacesUnion,
  };

  // 2. Persisted-model and per-sample error/return-state summaries.
  const persistedSamplesTyped = persistedSamples.map((item) => item ?? {});
  const persistedModel = {
    staleSamples: persistedSamplesTyped.filter((item) => item.stale === true).length,
    staleFlagsUnion: [...new Set(persistedSamplesTyped.flatMap((item) => item.staleFlags ?? []))],
    activePathMatchesSamples: persistedSamplesTyped.filter((item) => item.pluginActivePathMatchesSequence === true).length,
    activeItemMatchesLiveSamples: persistedSamplesTyped.filter((item) => item.pluginActiveItemMatchesLive === true).length,
    dataJsonMatchesModelSamples: persistedSamplesTyped.filter((item) => item.dataJson?.matchesModelActive === true).length,
    nativeMatchesModelSamples: persistedSamplesTyped.filter((item) => item.nativeWorkspaces?.matchesModelActive === true).length,
    emptyWorkspacesUnion: [...new Set(persistedSamplesTyped.flatMap((item) => item.emptyWorkspaces ?? []))],
  };

  // 3. Preservation and cleanup state: sidebars, pane-state, instrumentation restoration.
  const sidebars = {
    preserved: samples.length > 0 && sidebarSamples.every((item) => item.preserved === true),
    preservedSamples: sidebarSamples.filter((item) => item.preserved === true).length,
    stepsPreservedTotal: sum(sidebarSamples.map((item) => item.stepsPreserved ?? 0)),
    stepCountTotal: sum(sidebarSamples.map((item) => item.stepCount ?? 0)),
    left: {
      leafReuseMedian: round2(percentile(sidebarSamples.map((item) => item.left?.leaves?.totalReused ?? 0), 50)),
      leafCreatedMedian: round2(percentile(sidebarSamples.map((item) => item.left?.leaves?.totalCreated ?? 0), 50)),
      leafRemovedMedian: round2(percentile(sidebarSamples.map((item) => item.left?.leaves?.totalRemoved ?? 0), 50)),
      headerCreatedMedian: round2(percentile(sidebarSamples.map((item) => item.left?.headers?.totalCreated ?? 0), 50)),
      mutationsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.left), 50)),
      addedElementsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.added), 50)),
    },
    right: {
      leafReuseMedian: round2(percentile(sidebarSamples.map((item) => item.right?.leaves?.totalReused ?? 0), 50)),
      leafCreatedMedian: round2(percentile(sidebarSamples.map((item) => item.right?.leaves?.totalCreated ?? 0), 50)),
      leafRemovedMedian: round2(percentile(sidebarSamples.map((item) => item.right?.leaves?.totalRemoved ?? 0), 50)),
      headerCreatedMedian: round2(percentile(sidebarSamples.map((item) => item.right?.headers?.totalCreated ?? 0), 50)),
      mutationsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.right), 50)),
      removedElementsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.removed), 50)),
    },
    mutations: {
      leftMedian: round2(percentile(sampleSidebarMutations.map((item) => item.left), 50)),
      rightMedian: round2(percentile(sampleSidebarMutations.map((item) => item.right), 50)),
      addedElementsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.added), 50)),
      removedElementsMedian: round2(percentile(sampleSidebarMutations.map((item) => item.removed), 50)),
      attributeChangesMedian: round2(percentile(sampleSidebarMutations.map((item) => item.attributes), 50)),
      characterDataChangesMedian: round2(percentile(sampleSidebarMutations.map((item) => item.characterData), 50)),
    },
  };

  const cleanup = {
    validSamples: samples.filter((sample) => sample.cleanup?.valid === true && seqOf(sample).cleanupValid === true).length,
    valid: samples.length > 0 && samples.every((sample) => sample.cleanup?.valid === true && seqOf(sample).cleanupValid === true),
    hooksRestoredSamples: cleanupSamples.filter((item) => item.hooksRestored === true).length,
    observerRestoredSamples: cleanupSamples.filter((item) => item.observerRestored === true).length,
    pendingWaapiTotal: sum(cleanupSamples.map((item) => item.pendingWaapiTotal ?? 0)),
    pendingFiniteTotal: sum(cleanupSamples.map((item) => item.pendingFiniteTotal ?? 0)),
    invalidStepCount: sum(cleanupSamples.map((item) => item.invalidSteps?.length ?? 0)),
    sidebarsPreserved: sidebars.preserved,
  };

  const paneState = {
    appliedSamples: paneSamples.filter((item) => item.applied === true).length,
    applicableSamples: paneSamples.filter((item) => item.applicable === true).length,
    restoredSamples: paneSamples.filter((item) => item.restored === true).length,
    allApplicableRestored: samples.length > 0 && paneSamples.every((item) => item.applicable !== true || item.restored === true),
    mainScrollRestoredSamples: paneSamples.filter((item) => item.main?.scrollRestored === true).length,
    mainScrollApplicableSamples: paneSamples.filter((item) => item.main?.scrollable === true && item.main?.scrollRestored !== null).length,
    mainCursorRestoredSamples: paneSamples.filter((item) => item.main?.cursorRestored === true).length,
    mainCursorApplicableSamples: paneSamples.filter((item) => item.main?.cursorRestored !== null).length,
    fileExplorerScrollRestoredSamples: paneSamples.filter((item) => item.fileExplorer?.scrollRestored === true).length,
    fileExplorerScrollApplicableSamples: paneSamples.filter((item) => item.fileExplorer?.scrollRestored !== null).length,
    fileExplorerFoldersRestoredSamples: paneSamples.filter((item) => item.fileExplorer?.foldersRestored === true).length,
    fileExplorerFoldersApplicableSamples: paneSamples.filter((item) => item.fileExplorer?.foldersRestored !== null).length,
    mainScrollableSamples: paneSamples.filter((item) => item.main?.scrollable === true).length,
    fileExplorerScrollableSamples: paneSamples.filter((item) => item.fileExplorer?.scrollable === true).length,
  };

  const waapi = {
    callsTotal: sum(waapiSamples.map((item) => item.calls ?? 0)),
    callsMedian: round2(percentile(waapiSamples.map((item) => item.calls ?? 0), 50)),
    durationMsTotalMedian: round2(percentile(waapiSamples.map((item) => item.durationMsTotal ?? 0), 50)),
    durationMsTotalMax: round2(maxOf(waapiSamples.map((item) => item.durationMsTotal ?? 0))),
    callsByMethodTotal: {
      play: sum(waapiSamples.map((item) => item.callsByMethod?.play ?? 0)),
      pause: sum(waapiSamples.map((item) => item.callsByMethod?.pause ?? 0)),
      finish: sum(waapiSamples.map((item) => item.callsByMethod?.finish ?? 0)),
      cancel: sum(waapiSamples.map((item) => item.callsByMethod?.cancel ?? 0)),
    },
    trackedTotalMedian: round2(percentile(waapiSamples.map((item) => item.trackedTotal ?? 0), 50)),
    pendingTrackedMedian: round2(percentile(waapiSamples.map((item) => item.pendingTracked ?? 0), 50)),
    pendingTrackedMax: round2(maxOf(waapiSamples.map((item) => item.pendingTracked ?? 0))),
    maxConcurrentWaapiMedian: round2(percentile(animationTraceSamples.map((item) => item.maxConcurrentWaapi ?? 0), 50)),
    framesWithWaapiRunningMedian: round2(percentile(animationTraceSamples.map((item) => item.framesWithWaapiRunning ?? 0), 50)),
  };

  const nativeScroll = {
    scrollToCallsMedian: round2(percentile(nativeScrollSamples.map((item) => item.scrollToCalls ?? 0), 50)),
    scrollToCallsTotal: sum(nativeScrollSamples.map((item) => item.scrollToCalls ?? 0)),
    smoothScrollToCallsTotal: sum(nativeScrollSamples.map((item) => item.smoothScrollToCalls ?? 0)),
    smoothScrollToCallsMedian: round2(percentile(nativeScrollSamples.map((item) => item.smoothScrollToCalls ?? 0), 50)),
    instantScrollToCallsTotal: sum(nativeScrollSamples.map((item) => item.instantScrollToCalls ?? 0)),
    tabsScrollIntoCallsTotal: sum(nativeScrollSamples.map((item) => item.tabsScrollIntoCalls ?? 0)),
    tabsScrollIntoCallsMedian: round2(percentile(nativeScrollSamples.map((item) => item.tabsScrollIntoCalls ?? 0), 50)),
    tabsScrollIntoViewSmoothCallsTotal: sum(nativeScrollSamples.map((item) => item.tabsScrollIntoViewSmoothCalls ?? 0)),
    scrollEventsTotal: sum(nativeScrollSamples.map((item) => item.scrollEvents ?? 0)),
    scrollEventsMedian: round2(percentile(nativeScrollSamples.map((item) => item.scrollEvents ?? 0), 50)),
  };

  const settling = {
    stepsSettledTotal: sum(settlingSamples.map((item) => item.stepsSettled ?? 0)),
    stepsQuietSettledTotal: sum(settlingSamples.map((item) => item.stepsQuietSettled ?? 0)),
    stepsTimedOutTotal: sum(settlingSamples.map((item) => item.stepsTimedOut ?? 0)),
    stepsSettledWhileAnimatingTotal: sum(settlingSamples.map((item) => item.stepsSettledWhileAnimating ?? 0)),
    stepsAnimationQuietTotal: sum(settlingSamples.map((item) => item.stepsAnimationQuiet ?? 0)),
    stepsScrollIdleTotal: sum(settlingSamples.map((item) => item.stepsScrollIdle ?? 0)),
    pendingAtFinishFiniteTotal: sum(settlingSamples.map((item) => item.pendingAtFinishFiniteTotal ?? 0)),
    pendingAtFinishWaapiTotal: sum(settlingSamples.map((item) => item.pendingAtFinishWaapiTotal ?? 0)),
  };

  const lateMutations = {
    afterMethodMedian: round2(percentile(lateMutationSamples.map((item) => item.afterMethod ?? 0), 50)),
    afterMethodTotal: sum(lateMutationSamples.map((item) => item.afterMethod ?? 0)),
    afterVisualStableMedian: round2(percentile(lateMutationSamples.map((item) => item.afterVisualStable ?? 0), 50)),
    afterVisualStableTotal: sum(lateMutationSamples.map((item) => item.afterVisualStable ?? 0)),
    lastAfterMethodAtMsMax: round2(maxOf(lateMutationSamples.map((item) => item.lastAfterMethodAtMs ?? 0))),
    lastAfterVisualStableAtMsMax: round2(maxOf(lateMutationSamples.map((item) => item.lastAfterVisualStableAtMs ?? 0))),
  };

  const frameHealthExtended = {
    framesWithAnyRunningMedian: round2(percentile(animationTraceSamples.map((item) => item.framesWithAnyRunning ?? 0), 50)),
    framesWithFiniteRunningMedian: round2(percentile(animationTraceSamples.map((item) => item.framesWithFiniteRunning ?? 0), 50)),
    maxConcurrentRunningMedian: round2(percentile(animationTraceSamples.map((item) => item.maxConcurrentRunning ?? 0), 50)),
    maxConcurrentFiniteMedian: round2(percentile(animationTraceSamples.map((item) => item.maxConcurrentFinite ?? 0), 50)),
  };

  const metaAggregates = { numericSums: {}, booleanTrueCounts: {} };
  for (const item of metaSamples) {
    for (const [key, value] of Object.entries(item.numericSums ?? {})) {
      if (typeof value === "number") metaAggregates.numericSums[key] = round2((metaAggregates.numericSums[key] ?? 0) + value);
    }
    for (const [key, value] of Object.entries(item.booleanTrueCounts ?? {})) {
      if (typeof value === "number") metaAggregates.booleanTrueCounts[key] = (metaAggregates.booleanTrueCounts[key] ?? 0) + value;
    }
  }

  // 4. Runner-side measurements: process CPU, CDP performance counters, viewport, and throttle.
  const rendererCpuSamples = samples.map((sample) => seqOf(sample).cpu ?? {}).filter((item) => item.supported === true);
  const runnerCpuSamples = runnerSamples.map((item) => item.cpu).filter((item) => item?.supported === true);
  const cpu = {
    rendererSupported: rendererCpuSamples.length > 0,
    rendererSamples: rendererCpuSamples.length,
    rendererUserMsMedian: round2(percentile(rendererCpuSamples.map((item) => item.userMs ?? 0), 50)),
    rendererSystemMsMedian: round2(percentile(rendererCpuSamples.map((item) => item.systemMs ?? 0), 50)),
    rendererTotalMsMedian: round2(percentile(rendererCpuSamples.map((item) => item.totalMs ?? 0), 50)),
    rendererWallMsMedian: round2(percentile(rendererCpuSamples.map((item) => item.wallMs ?? 0), 50)),
    rendererCpuWallRatioMedian: round2(percentile(rendererCpuSamples.map((item) => item.cpuWallRatio ?? 0), 50)),
    runnerSupported: runnerCpuSamples.length > 0,
    runnerUserMsMedian: round2(percentile(runnerCpuSamples.map((item) => item.userMs ?? 0), 50)),
    runnerSystemMsMedian: round2(percentile(runnerCpuSamples.map((item) => item.systemMs ?? 0), 50)),
    runnerTotalMsMedian: round2(percentile(runnerCpuSamples.map((item) => item.totalMs ?? 0), 50)),
    runnerWallMsMedian: round2(percentile(runnerCpuSamples.map((item) => item.wallMs ?? 0), 50)),
    runnerCpuWallRatioMedian: round2(percentile(runnerCpuSamples.map((item) => item.cpuWallRatio ?? 0), 50)),
  };

  const cdpSamples = runnerSamples.map((item) => item.cdp).filter(Boolean);
  const cdpSupportedSamples = cdpSamples.filter((item) => item.supported === true);
  const cdpMetrics = {};
  for (const metric of CDP_METRIC_NAMES) {
    const values = cdpSupportedSamples.map((item) => item.delta?.[metric]).filter((value) => typeof value === "number");
    if (values.length > 0) {
      cdpMetrics[metric] = {
        median: round2(percentile(values, 50)),
        p95: round2(percentile(values, 95)),
        max: round2(maxOf(values)),
      };
    }
  }
  const cdp = {
    supported: cdpSupportedSamples.length > 0,
    supportedSamples: cdpSupportedSamples.length,
    totalSamples: samples.length,
    metrics: cdpMetrics,
    capabilities: cdpSamples[0]?.capabilities ?? null,
    error: cdpSamples.find((item) => item.supported !== true)?.error ?? null,
    units: "CDP durations are seconds deltas; LayoutCount/RecalcStyleCount are deltas; JSHeapUsedSize/Nodes/Documents/Frames/EventListeners are end-of-sample gauges (with *Delta in artifact samples)",
  };

  const viewportSamples = samples.map((sample) => sample.runner?.viewport ?? null).filter(Boolean);
  const viewport = {
    requested: viewportSamples[0]?.requested ?? null,
    actual: viewportSamples[0]?.actual ?? samples[0]?.viewport?.initial ?? null,
    overrideApplied: samples.some((sample) => sample.runner?.viewport?.overrideApplied === true),
  };
  const throttleSamples = samples.map((sample) => sample.runner?.throttle ?? null).filter(Boolean);
  const throttle = {
    requested: throttleSamples[0]?.requested ?? null,
    applied: samples.some((sample) => sample.runner?.throttle?.applied === true) || (throttleSamples[0]?.requested ?? 1) === 1,
    effectiveMethodTimeoutMs: throttleSamples[0]?.effectiveMethodTimeoutMs ?? null,
    effectiveSettleTimeoutMs: throttleSamples[0]?.effectiveSettleTimeoutMs ?? null,
  };

  const errorCount = samples.reduce((total, sample) => {
    if (typeof sample.errorCount === "number") return total + sample.errorCount;
    return total + (sample.errors?.method ? 1 : 0) +
      (sample.errors?.window?.length ?? 0) +
      (sample.errors?.plugin?.length ?? 0) +
      (sample.errors?.instrumentation?.length ?? 0);
  }, 0);

  return {
    runs: samples.length,
    stepCount: samples[0]?.stepCount ?? 0,
    okRuns: samples.filter((sample) => sample.ok === true).length,
    failedRuns: samples.filter((sample) => sample.ok === false).length,
    medianMs: round2(percentile(sampleSeqMethod, 50)),
    p95Ms: round2(percentile(sampleSeqMethod, 95)),
    stepMedianMs: round2(percentile(stepMethodValues, 50)),
    stepP95Ms: round2(percentile(stepMethodValues, 95)),
    settleMedianMs: round2(percentile(sampleSeqSettle, 50)),
    visualSettleMedianMs: round2(percentile(sampleSeqVisualSettle, 50)),
    totalMedianMs: round2(percentile(sampleSeqTotal, 50)),
    stepSettleMedianMs: round2(percentile(stepSettleValues, 50)),
    framesMedian: round2(percentile(frameHealthSamplesTyped.map((item) => item.frameCount ?? 0), 50)),
    changedFramesMedian: round2(percentile(samples.map((sample) => sum(stepsOf(sample).map((step) => step.frames?.changedCount ?? 0))), 50)),
    framesToFinalMedian: round2(percentile(samples.map((sample) => sum(stepsOf(sample).map((step) => step.frames?.framesToFinal ?? 0))), 50)),
    mutationsMedian: round2(percentile(samples.map((sample) => seqOf(sample).mutations?.records ?? 0), 50)),
    addedNodesMedian: round2(percentile(samples.map((sample) => seqOf(sample).mutations?.addedElements ?? 0), 50)),
    attributeChangesMedian: round2(percentile(samples.map((sample) => seqOf(sample).mutations?.attributeChanges ?? 0), 50)),
    leafReuseMedian: round2(percentile(samples.map((sample) => seqOf(sample).leaves?.totalReused ?? 0), 50)),
    leafCreatedMedian: round2(percentile(samples.map((sample) => seqOf(sample).leaves?.totalCreated ?? 0), 50)),
    leafRemovedMedian: round2(percentile(samples.map((sample) => seqOf(sample).leaves?.totalRemoved ?? 0), 50)),
    headerReuseMedian: round2(percentile(samples.map((sample) => seqOf(sample).headers?.totalReused ?? 0), 50)),
    headerCreatedMedian: round2(percentile(samples.map((sample) => seqOf(sample).headers?.totalCreated ?? 0), 50)),
    targetMatchCount: validationSamples.filter((item) => item.targetMatch === true).length,
    targetMatch: validationSamples.length > 0 && validationSamples.every((item) => item.targetMatch === true),
    allStepsMatchCount: validationSamples.filter((item) => item.allStepsMatch === true).length,
    returnToStartCount: validationSamples.filter((item) => item.returnToStart?.targetMatch === true).length,
    returnToStart: samples.length > 0 && validationSamples.every((item) => item.returnToStart?.targetMatch === true),
    restoredToInitialCount: validationSamples.filter((item) => item.restoredToInitial === true).length,
    restoredToInitial: samples.length > 0 && validationSamples.every((item) => item.restoredToInitial === true),
    stabilityTimeouts: sum(samples.map((sample) => stepsOf(sample).filter((step) => step.stability?.timedOut === true).length)),
    sidebarChangedCount: samples.filter((sample) => seqOf(sample).sidebarChanged === true).length,
    phases: phaseStats,
    transient,
    frameHealth,
    frameHealthExtended,
    animation: { animations, transitions },
    waapi,
    nativeScroll,
    settling,
    lateMutations,
    metaAggregates,
    motion,
    leaks,
    sidebars,
    sidebarsPreserved: sidebars.preserved,
    cleanup,
    paneState,
    cpu,
    cdp,
    viewport,
    throttle,
    persistedModel,
    errorCount,
  };
}

/**
 * Runs one method script across warmup + measured iterations in isolated process(es): warm mode
 * reuses one process with Omux resets between samples, cold mode launches fresh per sample.
 * Returns { record, failed }; a failed iteration stops the method, records the error, and keeps
 * the active temp dir for debugging while successful runs always clean up.
 */
async function runMethod(name, opts, fixture, startName, sequence, pristineData, fixtureInfo) {
  const methodPath = path.join(METHODS_DIR, `${name}.mjs`);
  const source = fs.readFileSync(methodPath, "utf8");
  const record = {
    name,
    sourcePath: path.relative(ROOT, methodPath),
    profile: opts.profile ?? opts.fixture,
    seed: opts.seed,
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
  const viewport = parseViewport(opts.viewport);
  const throttleFactor = Math.max(1, Number(opts.cpuThrottle) || 1);
  const effectiveMethodTimeoutMs = Math.round(opts.methodTimeoutMs * throttleFactor);
  const effectiveSettleTimeoutMs = Math.round(opts.settleTimeoutMs * throttleFactor);
  const iterations = [
    ...Array.from({ length: opts.warmup }, (_, index) => ({ measured: false, index })),
    ...Array.from({ length: opts.runs }, (_, index) => ({ measured: true, index })),
  ];

  /**
   * Captures runner CPU + CDP metric boundaries around one renderer sample call, attaches the
   * runner-side metrics, and appends the sample to warmup/samples. Throws on missing result or
   * sample failure; no cleanup here (runMethod owns the pack lifecycle).
   */
  async function runIteration(iteration, currentPack) {
    if (currentPack.cdp) await currentPack.cdp.setCpuThrottle(opts.cpuThrottle);
    const perfBefore = currentPack.cdp
      ? await currentPack.cdp.getMetrics()
      : { ok: false, error: currentPack.cdpError ?? "CDP unavailable", metrics: {} };
    const cpuBefore = process.cpuUsage();
    const wallBefore = performance.now();
    const params = {
      methodName: name,
      sampleIndex: iteration.index,
      measured: iteration.measured,
      startName,
      sequence,
      fixtureInfo,
      profile: opts.profile ?? opts.fixture,
      seed: opts.seed,
      resetMode: opts.reset,
      cpuThrottle: opts.cpuThrottle,
      viewportRequested: viewport,
      viewportActual: currentPack.actualViewport,
      methodTimeoutMs: effectiveMethodTimeoutMs,
      settleTimeoutMs: effectiveSettleTimeoutMs,
      animationQuietMs: opts.animationQuietMs,
      scrollIdleMs: opts.scrollIdleMs,
      stableFrames: opts.stableFrames,
      quietMs: opts.quietMs,
      maxTraceEvents: opts.maxTraceEvents,
      droppedFrameThresholdMs: DROPPED_FRAME_THRESHOLD_MS,
      artifactDetail: opts.artifactDetail,
    };
    const benchDir = path.join(currentPack.ctx.vault, BENCH_DIR_REL);
    const resultFile = path.join(benchDir, "result.json");
    try { fs.rmSync(resultFile, { force: true }); } catch {}
    const evalTimeout = effectiveMethodTimeoutMs * 2 + effectiveSettleTimeoutMs + 20000;
    const response = await evalInRenderer(
      currentPack.ctx,
      `return await globalThis.__omuxBench.runSample(${JSON.stringify(params)});`,
      evalTimeout,
    );
    const wallMs = performance.now() - wallBefore;
    const cpuDelta = process.cpuUsage(cpuBefore);
    const perfAfter = currentPack.cdp
      ? await currentPack.cdp.getMetrics()
      : { ok: false, error: currentPack.cdpError ?? "CDP unavailable", metrics: {} };
    let result;
    try {
      result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    } catch (err) {
      throw new Error(`Sample result missing after renderer call: ${err?.message ?? err}; response=${JSON.stringify(response)}`);
    }
    const runnerCpuTotalMs = (cpuDelta.user + cpuDelta.system) / 1000;
    const cdpSupported = perfBefore.ok === true && perfAfter.ok === true;
    const pickMetrics = (metrics) => {
      const out = {};
      for (const key of CDP_METRIC_NAMES) if (typeof metrics?.[key] === "number") out[key] = metrics[key];
      return out;
    };
    result.runner = {
      cpu: {
        supported: true,
        scope: "benchmark-runner-process",
        userMs: round2(cpuDelta.user / 1000),
        systemMs: round2(cpuDelta.system / 1000),
        totalMs: round2(runnerCpuTotalMs),
        wallMs: round2(wallMs),
        cpuWallRatio: wallMs > 0 ? round2(runnerCpuTotalMs / wallMs) : null,
      },
      cdp: {
        supported: cdpSupported,
        metricNames: CDP_METRIC_NAMES,
        units: "CDP durations are seconds deltas; LayoutCount/RecalcStyleCount are deltas; JSHeapUsedSize/Nodes/Documents/Frames/EventListeners are end-of-sample gauges (with *Delta in artifact samples)",
        delta: cdpSupported ? diffMetrics(perfBefore.metrics, perfAfter.metrics) : null,
        before: cdpSupported ? pickMetrics(perfBefore.metrics) : null,
        after: cdpSupported ? pickMetrics(perfAfter.metrics) : null,
        error: cdpSupported ? null : (perfBefore.error ?? perfAfter.error ?? "CDP metrics unavailable"),
        capabilities: currentPack.capabilities,
      },
      throttle: {
        requested: opts.cpuThrottle,
        applied: opts.cpuThrottle === 1 || currentPack.capabilities?.cpuThrottling === true,
        effectiveMethodTimeoutMs,
        effectiveSettleTimeoutMs,
        baseMethodTimeoutMs: opts.methodTimeoutMs,
        baseSettleTimeoutMs: opts.settleTimeoutMs,
      },
      viewport: {
        requested: viewport,
        actual: currentPack.actualViewport,
        overrideApplied: currentPack.capabilities?.viewportOverride === true,
      },
      resetMode: opts.reset,
    };
    if (iteration.measured) record.samples.push(result);
    else record.warmup.push(result);
    if (result.ok !== true || response?.ok === false) {
      const message = result.error?.message ?? response?.error ?? "sample failed";
      throw new Error(`${iteration.measured ? "measured" : "warmup"} sample ${iteration.index} failed: ${message}`);
    }
  }

  try {
    if (opts.reset === "cold") {
      for (const iteration of iterations) {
        pack = await launchPack(fixture, opts, source);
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
      pack = await launchPack(fixture, opts, source);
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

/** Formats compact secondary stdout lines from a method summary; pure formatting. */
function formatExtras(record) {
  const s = record.summary;
  if (!s) return [];
  const phase = (name) => fmt(s.phases?.[name]?.median);
  const tr = (name) => `${fmt(s.transient?.[name]?.framesMedian)}/${fmt(s.transient?.[name]?.framesMax)}`;
  const leaks = s.leaks ?? {};
  const pm = s.persistedModel ?? {};
  const anim = s.animation?.animations ?? {};
  const trans = s.animation?.transitions ?? {};
  const motion = s.motion ?? {};
  const health = s.frameHealth ?? {};
  const sidebars = s.sidebars ?? {};
  const cleanup = s.cleanup ?? {};
  const pane = s.paneState ?? {};
  const waapi = s.waapi ?? {};
  const nscroll = s.nativeScroll ?? {};
  const cpu = s.cpu ?? {};
  const cdp = s.cdp ?? {};
  const settling = s.settling ?? {};
  const late = s.lateMutations ?? {};
  const meta = s.metaAggregates?.numericSums ?? {};
  const metaText = Object.entries(meta).slice(0, 8).map(([key, value]) => `${key}=${fmt(value)}`).join(" ");
  const cdpText = ["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "LayoutCount", "RecalcStyleCount", "JSHeapUsedSize", "Nodes"]
    .filter((key) => cdp.metrics?.[key])
    .map((key) => `${key}=${fmt(cdp.metrics[key].median)}`)
    .join(" ");
  return [
    `  phases med(ms): firstMut=${phase("firstDomMutationMs")} firstTarget=${phase("firstTargetLeafVisibleMs")} activeTarget=${phase("firstTargetActiveLeafVisibleMs")} activate=${phase("targetActivationCompleteMs")} allPresent=${phase("allTargetHeadersLeavesPresentMs")} focus=${phase("targetFocusCompleteMs")} settled=${phase("methodSettledMs")} visual=${phase("visualStableMs")} quiet=${phase("quietSettledMs")} settleAfter=${phase("settleAfterMethodMs")}`,
    `  checks: transient med/max frames empty=${tr("emptyMain")} zeroVis=${tr("zeroVisibleLeaf")} hdrMis=${tr("headerMismatch")} dupHdr=${tr("duplicateHeader")} leafMis=${tr("leafMismatch")} activeModel=${tr("activeModelMismatch")} activeDom=${tr("activeDomMismatch")} focusOut=${tr("focusOutsideMainLeaf")} any=${tr("anyIssue")} | health p95/max=${fmt(health.p95IntervalMsMedian)}/${fmt(health.maxIntervalMsMax)} droppedTotal=${fmt(health.droppedFramesTotal)} long=${fmt(health.longTaskCountTotal)} | css anim s/e/c=${fmt(anim.startTotal)}/${fmt(anim.endTotal)}/${fmt(anim.cancelTotal)} trans r/s/e/c=${fmt(trans.runTotal)}/${fmt(trans.startTotal)}/${fmt(trans.endTotal)}/${fmt(trans.cancelTotal)} durMax=${fmt(Math.max(anim.maxDurationMsMax ?? 0, trans.maxDurationMsMax ?? 0))}`,
    `  sidebars=${s.sidebarsPreserved ? "yes" : "no"} steps=${fmt(sidebars.stepsPreservedTotal)}/${fmt(sidebars.stepCountTotal)} leftCreated=${fmt(sidebars.left?.leafCreatedMedian)} rightCreated=${fmt(sidebars.right?.leafCreatedMedian)} sbMut=${fmt(sidebars.mutations?.leftMedian)}+${fmt(sidebars.mutations?.rightMedian)} sbAdd/rem=${fmt(sidebars.mutations?.addedElementsMedian)}/${fmt(sidebars.mutations?.removedElementsMedian)} | cleanup=${s.cleanup?.valid ? "yes" : "no"} hooks=${fmt(cleanup.hooksRestoredSamples)}/${s.runs} pendingWaapi=${fmt(cleanup.pendingWaapiTotal)} pendingFinite=${fmt(cleanup.pendingFiniteTotal)} | paneState=${s.paneState?.applicableSamples > 0 ? `${s.paneState.restoredSamples}/${s.paneState.applicableSamples}` : "n/a"} scroll=${fmt(pane.mainScrollRestoredSamples)}/${fmt(pane.mainScrollApplicableSamples)} cursor=${fmt(pane.mainCursorRestoredSamples)}/${fmt(pane.mainCursorApplicableSamples)} feScroll=${fmt(pane.fileExplorerScrollRestoredSamples)}/${fmt(pane.fileExplorerScrollApplicableSamples)} feFolders=${fmt(pane.fileExplorerFoldersRestoredSamples)}/${fmt(pane.fileExplorerFoldersApplicableSamples)}`,
    `  waapi calls=${fmt(waapi.callsTotal)} durMsMed=${fmt(waapi.durationMsTotalMedian)} finish/cancel=${fmt(waapi.callsByMethodTotal?.finish)}/${fmt(waapi.callsByMethodTotal?.cancel)} runningWaapi=${fmt(waapi.maxConcurrentWaapiMedian)} | nativeScroll scrollTo=${fmt(nscroll.scrollToCallsTotal)} smooth=${fmt(nscroll.smoothScrollToCallsTotal)} instant=${fmt(nscroll.instantScrollToCallsTotal)} tabsSIV=${fmt(nscroll.tabsScrollIntoCallsTotal)} smoothTabsSIV=${fmt(nscroll.tabsScrollIntoViewSmoothCallsTotal)} scrollEvents=${fmt(nscroll.scrollEventsTotal)} | settledWhileAnim=${fmt(settling.stepsSettledWhileAnimatingTotal)} quietSteps=${fmt(settling.stepsQuietSettledTotal)} timedOut=${fmt(settling.stepsTimedOutTotal)} lateMut afterM/vis=${fmt(late.afterMethodMedian)}/${fmt(late.afterVisualStableMedian)} | motion scrollChg=${fmt(motion.scrollChangesMedian)} transformChg=${fmt(motion.transformChangesMedian)} geomChg=${fmt(motion.geometryChangesMedian)} | leaks leafΔ=${fmt(leaks.leafCountDeltaMax)} hdrΔ=${fmt(leaks.headerCountDeltaMax)} domΔ=${fmt(leaks.domElementCountDeltaMax)} emptyWs=${leaks.emptyWorkspacesUnion?.length ?? 0}`,
    `  validation: return=${s.returnToStart ? "yes" : "no"} restored=${s.restoredToInitial ? "yes" : "no"} stale=${fmt(pm.staleSamples)} [${(pm.staleFlagsUnion ?? []).join(",")}] sidebarChanged=${s.sidebarChangedCount} | cpu renderer=${fmt(cpu.rendererTotalMsMedian)}ms/${fmt(cpu.rendererWallMsMedian)}ms ratio=${fmt(cpu.rendererCpuWallRatioMedian)} runner=${fmt(cpu.runnerTotalMsMedian)}ms | cdp supported=${s.cdp?.supportedSamples ?? 0}/${s.runs} ${cdpText} | meta: ${metaText}`,
  ].map((line) => line.length > 1500 ? `${line.slice(0, 1500)}…` : line);
}

/**
 * Formats the stdout table, secondary metrics, artifact path, and failure lines for one profile
 * run from a written artifact. Pure formatting; does not mutate the artifact.
 */
function buildSummaryLines(artifact, selected, opts, outPath, anyFailed) {
  const lines = [];
  const harness = artifact.harness;
  const actualVp = harness.viewport?.actual;
  lines.push(`workspace-switch bench: profile=${harness.profile} seed=${harness.seed} start=${harness.start} sequence=${harness.sequence.length} switches viewport=${actualVp ? `${actualVp.width}x${actualVp.height}` : opts.viewport} reset=${opts.reset} throttle=${opts.cpuThrottle} warmup=${opts.warmup} runs=${opts.runs} detail=${opts.artifactDetail}`);
  const header = [
    "method".padEnd(28),
    "runs".padStart(4),
    "st".padStart(3),
    "medSeqMs".padStart(8),
    "p95SeqMs".padStart(8),
    "stepMed".padStart(7),
    "settle".padStart(7),
    "visStl".padStart(7),
    "frames".padStart(6),
    "chgFr".padStart(6),
    "badFr".padStart(6),
    "churn".padStart(6),
    "leafR/C".padStart(9),
    "hdrR/C".padStart(7),
    "sb".padStart(3),
    "cln".padStart(3),
    "match".padStart(5),
    "errs".padStart(4),
  ].join(" ");
  lines.push(header);
  for (const name of selected) {
    const record = artifact.methods[name];
    const s = record.summary ?? summarizeMethod(record.samples);
    const leaf = `${fmt(s.leafReuseMedian)}/${fmt(s.leafCreatedMedian)}`;
    const hdr = `${fmt(s.headerReuseMedian)}/${fmt(s.headerCreatedMedian)}`;
    lines.push([
      name.padEnd(28),
      String(s.runs).padStart(4),
      String(s.stepCount).padStart(3),
      fmt(s.medianMs).padStart(8),
      fmt(s.p95Ms).padStart(8),
      fmt(s.stepMedianMs).padStart(7),
      fmt(s.settleMedianMs).padStart(7),
      fmt(s.visualSettleMedianMs).padStart(7),
      fmt(s.framesMedian).padStart(6),
      fmt(s.changedFramesMedian).padStart(6),
      fmt(s.transient?.anyIssue?.framesMedian).padStart(6),
      fmt(s.mutationsMedian).padStart(6),
      leaf.padStart(9),
      hdr.padStart(7),
      (s.sidebarsPreserved ? "yes" : "no").padStart(3),
      (s.cleanup?.valid ? "yes" : "no").padStart(3),
      (s.targetMatch ? "yes" : "no").padStart(5),
      String(s.errorCount).padStart(4),
      record.status === "failed" ? "FAILED" : "",
    ].join(" ").trimEnd());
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

/**
 * Builds one deterministic fixture for profile+seed, runs each selected method in its own
 * isolated process(es), writes one detailed artifact, and prints the compact summary.
 * Returns whether any method failed; each method's process/temp cleanup happens in runMethod().
 */
async function runProfileSeed(profile, seed, opts, selected) {
  const optsFor = { ...opts, profile, seed, fixture: profile };
  const fixture = generateWorkspaceSwitchFixture({
    seed,
    profile,
    noteCount: profile === "stress" ? 40 : 14,
    presetCount: 3,
  });
  const startName = fixture.activeWorkspace;
  const sequence = [...fixture.workspaceNames.filter((name) => name !== startName), startName];
  const pristineData = `${JSON.stringify(fixture.data, null, 2)}`;
  const fixtureInfo = {
    profile,
    seed: fixture.seed,
    workspaceCount: fixture.workspaceNames.length,
    noteCount: fixture.notes.length,
    presetCount: fixture.presetNames.length,
    longNotes: profile === "stress",
    workspaceNames: fixture.workspaceNames,
    spaces: fixture.spaces,
    notes: fixture.notes,
  };
  const requestedViewport = parseViewport(opts.viewport);
  const throttleFactor = Math.max(1, Number(opts.cpuThrottle) || 1);
  const artifact = {
    generatedAt: new Date().toISOString(),
    harness: {
      root: ROOT,
      profile,
      seed,
      start: startName,
      sequence,
      fixture: fixtureInfo,
      config: {
        runs: opts.runs,
        warmup: opts.warmup,
        seed,
        seeds: opts.seeds,
        profile,
        viewport: opts.viewport,
        viewportRequested: requestedViewport,
        reset: opts.reset,
        cpuThrottle: opts.cpuThrottle,
        artifactDetail: opts.artifactDetail,
        methodTimeoutMs: opts.methodTimeoutMs,
        settleTimeoutMs: opts.settleTimeoutMs,
        effectiveMethodTimeoutMs: Math.round(opts.methodTimeoutMs * throttleFactor),
        effectiveSettleTimeoutMs: Math.round(opts.settleTimeoutMs * throttleFactor),
        animationQuietMs: opts.animationQuietMs,
        scrollIdleMs: opts.scrollIdleMs,
        stableFrames: opts.stableFrames,
        quietMs: opts.quietMs,
        maxTraceEvents: opts.maxTraceEvents,
        droppedFrameThresholdMs: DROPPED_FRAME_THRESHOLD_MS,
      },
      isolation: opts.reset === "cold"
        ? "Fresh isolated headless Obsidian process per sample (cold reset), with isolated temp vault/profile/HOME/XDG dirs and remote-debugging CDP viewport/throttle applied per process."
        : "Fresh isolated headless Obsidian process per method profile. Between samples, Omux is disabled, fixture data.json is restored, native workspaces.json is removed, and Omux is enabled and initialized before timing (warm reset). Within a sample, each switch is measured separately and the sequence ends back at the start workspace.",
    },
    methods: {},
  };
  let anyFailed = false;
  for (const name of selected) {
    const { record, failed } = await runMethod(name, optsFor, fixture, startName, sequence, pristineData, fixtureInfo);
    artifact.methods[name] = record;
    if (failed) anyFailed = true;
  }
  const firstSample = selected.map((name) => artifact.methods[name]?.samples?.[0]).find(Boolean) ?? null;
  const firstWarmup = selected.map((name) => artifact.methods[name]?.warmup?.[0]).find(Boolean) ?? null;
  artifact.harness.viewport = {
    requested: requestedViewport,
    actual: firstSample?.runner?.viewport?.actual ?? firstSample?.viewport?.initial ?? firstWarmup?.viewport?.initial ?? null,
    overrideApplied: selected.some((name) => (artifact.methods[name]?.samples ?? []).some((sample) => sample.runner?.viewport?.overrideApplied === true)),
  };
  artifact.harness.throttle = {
    requested: opts.cpuThrottle,
    applied: selected.some((name) => (artifact.methods[name]?.samples ?? []).some((sample) => sample.runner?.throttle?.applied === true)),
    effectiveMethodTimeoutMs: artifact.harness.config.effectiveMethodTimeoutMs,
    effectiveSettleTimeoutMs: artifact.harness.config.effectiveSettleTimeoutMs,
  };
  artifact.harness.cdpCapabilities = firstSample?.runner?.cdp?.capabilities ?? firstWarmup?.runner?.cdp?.capabilities ?? null;

  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = path.join(ARTIFACT_DIR, `workspace-switch-${profile}-seed${seed}-${stamp}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(artifact, null, 2)}\n`);
  const lines = buildSummaryLines(artifact, selected, optsFor, outPath, anyFailed);
  console.log(lines.join("\n"));
  return anyFailed;
}

/**
 * Parses CLI args, validates selected method names, and runs every requested profile/seed
 * combination sequentially. Each profile/seed owns its artifact and process isolation; sets a
 * nonzero exitCode if any method failed. Top-level errors reject to the final catch.
 */
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    console.log(`Available methods: ${discoverMethods().join(", ") || "(none)"}`);
    return;
  }
  const available = discoverMethods();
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
    console.error("No methods selected. Add a method under tests/bench/workspace-switch/methods/.");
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
  const profiles = opts.fixture === "all" ? ["standard", "stress"] : [opts.fixture];
  const seeds = opts.seeds.length > 0 ? opts.seeds : [opts.seed];
  let anyFailed = false;
  for (const profile of profiles) {
    for (const seed of seeds) {
      const failed = await runProfileSeed(profile, seed, opts, selected);
      if (failed) anyFailed = true;
    }
  }
  if (anyFailed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`workspace-switch bench failed: ${err?.stack || err}`);
  process.exitCode = 1;
});
