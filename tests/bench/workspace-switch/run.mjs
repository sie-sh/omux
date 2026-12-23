import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createE2EHarness, ROOT, sleep } from "../../e2e/harness.mjs";
import { generateWorkspaceSwitchFixture } from "../../support/fixtures.mjs";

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
  methodTimeoutMs: 10000,
  settleTimeoutMs: 2500,
  stableFrames: 2,
  quietMs: 40,
  maxTraceEvents: 2000,
};

function usage() {
  return [
    "Usage: bun tests/bench/workspace-switch/run.mjs --method <name> [--runs N] [--warmup N] [--seed N]",
    "       bun tests/bench/workspace-switch/run.mjs --all [--runs N] [--warmup N] [--seed N]",
    "       bun tests/bench/workspace-switch/run.mjs --list",
    "",
    "Methods live side by side under tests/bench/workspace-switch/methods/*.mjs.",
    "--method may be repeated or comma-separated. --all runs every discovered method in its own isolated process.",
    "Each sample switches through every fixture workspace in order (all tab counts 1..10, stacked tabs, multi-split) and returns to the start.",
    "Each method process gets a fresh temporary vault/profile; Omux is reloaded from pristine fixture data between samples.",
  ].join("\n");
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS, methods: [], all: false, list: false };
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
      opts.seed = parsePositiveInt(argv[++index], "--seed");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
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

function summarizeMethod(samples) {
  const seqOf = (sample) => sample.sequenceSummary ?? {};
  const stepsOf = (sample) => (Array.isArray(sample.steps) ? sample.steps : []);
  const allSteps = samples.flatMap(stepsOf);
  const sampleSeqMethod = samples.map((sample) => seqOf(sample).timing?.totalMethodMs ?? sample.timing?.totalMethodMs);
  const sampleSeqSettle = samples.map((sample) => seqOf(sample).timing?.totalSettleMs ?? sample.timing?.totalSettleMs);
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
    animation: { animations, transitions },
    motion,
    leaks,
    persistedModel,
    errorCount,
  };
}

async function runMethod(name, opts, fixture, startName, sequence, pristineData, fixtureInfo) {
  const methodPath = path.join(METHODS_DIR, `${name}.mjs`);
  const source = fs.readFileSync(methodPath, "utf8");
  const record = {
    name,
    sourcePath: path.relative(ROOT, methodPath),
    status: "running",
    error: null,
    warmup: [],
    samples: [],
    summary: null,
  };
  let ctx = null;
  let failed = false;
  try {
    ctx = await createE2EHarness({ fixture });
    activeCtx = ctx;
    await ctx.waitForPluginReady();
    const rendererSource = fs.readFileSync(RENDERER_PATH, "utf8");
    await evalInRenderer(ctx, `${rendererSource}\nreturn true;`, 15000);
    const benchDir = path.join(ctx.vault, BENCH_DIR_REL);
    fs.mkdirSync(benchDir, { recursive: true });
    fs.writeFileSync(path.join(benchDir, "method.js"), source);
    await waitQuiet(ctx);

    const iterations = [
      ...Array.from({ length: opts.warmup }, (_, index) => ({ measured: false, index })),
      ...Array.from({ length: opts.runs }, (_, index) => ({ measured: true, index })),
    ];
    let first = true;
    for (const iteration of iterations) {
      if (!first) await resetEnvironment(ctx, pristineData);
      first = false;
      const params = {
        methodName: name,
        sampleIndex: iteration.index,
        measured: iteration.measured,
        startName,
        sequence,
        fixtureInfo,
        methodTimeoutMs: opts.methodTimeoutMs,
        settleTimeoutMs: opts.settleTimeoutMs,
        stableFrames: opts.stableFrames,
        quietMs: opts.quietMs,
        maxTraceEvents: opts.maxTraceEvents,
        droppedFrameThresholdMs: DROPPED_FRAME_THRESHOLD_MS,
      };
      const resultFile = path.join(benchDir, "result.json");
      try { fs.rmSync(resultFile, { force: true }); } catch {}
      const evalTimeout = opts.methodTimeoutMs * 2 + opts.settleTimeoutMs + 15000;
      const response = await evalInRenderer(
        ctx,
        `return await globalThis.__omuxBench.runSample(${JSON.stringify(params)});`,
        evalTimeout,
      );
      let result;
      try {
        result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
      } catch (err) {
        throw new Error(`Sample result missing after renderer call: ${err?.message ?? err}; response=${JSON.stringify(response)}`);
      }
      if (iteration.measured) record.samples.push(result);
      else record.warmup.push(result);
      if (result.ok !== true || response?.ok === false) {
        const message = result.error?.message ?? response?.error ?? "sample failed";
        throw new Error(`${iteration.measured ? "measured" : "warmup"} sample ${iteration.index} failed: ${message}`);
      }
    }
    record.summary = summarizeMethod(record.samples);
    record.status = "ok";
  } catch (err) {
    failed = true;
    record.status = "failed";
    record.error = String(err?.stack || err);
    record.summary = summarizeMethod(record.samples);
  } finally {
    if (ctx) {
      if (failed) record.tmpDir = ctx.tmp;
      ctx.cleanup(failed);
      if (activeCtx === ctx) activeCtx = null;
    }
  }
  return { record, failed };
}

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
  return [
    `  phases med(ms): firstMut=${phase("firstDomMutationMs")} firstTarget=${phase("firstTargetLeafVisibleMs")} activeTarget=${phase("firstTargetActiveLeafVisibleMs")} activate=${phase("targetActivationCompleteMs")} allPresent=${phase("allTargetHeadersLeavesPresentMs")} focus=${phase("targetFocusCompleteMs")} settled=${phase("methodSettledMs")} stable=${phase("visualStableMs")} settleAfter=${phase("settleAfterMethodMs")}`,
    `  checks: transient med/max frames empty=${tr("emptyMain")} zeroVis=${tr("zeroVisibleLeaf")} hdrMis=${tr("headerMismatch")} dupHdr=${tr("duplicateHeader")} leafMis=${tr("leafMismatch")} activeModel=${tr("activeModelMismatch")} activeDom=${tr("activeDomMismatch")} focusOut=${tr("focusOutsideMainLeaf")} any=${tr("anyIssue")} | health p95/max=${fmt(health.p95IntervalMsMedian)}/${fmt(health.maxIntervalMsMax)} droppedTotal=${fmt(health.droppedFramesTotal)} long=${fmt(health.longTaskCountTotal)} | anim s/e/c=${fmt(anim.startTotal)}/${fmt(anim.endTotal)}/${fmt(anim.cancelTotal)} trans r/s/e/c=${fmt(trans.runTotal)}/${fmt(trans.startTotal)}/${fmt(trans.endTotal)}/${fmt(trans.cancelTotal)} durMax=${fmt(Math.max(anim.maxDurationMsMax ?? 0, trans.maxDurationMsMax ?? 0))} | motion scrollChg=${fmt(motion.scrollChangesMedian)} transformChg=${fmt(motion.transformChangesMedian)} geomChg=${fmt(motion.geometryChangesMedian)} scrollIntoView=${fmt(motion.scrollIntoViewCallsTotal)} | leaks leafΔ=${fmt(leaks.leafCountDeltaMax)} hdrΔ=${fmt(leaks.headerCountDeltaMax)} domΔ=${fmt(leaks.domElementCountDeltaMax)} emptyWs=${leaks.emptyWorkspacesUnion?.length ?? 0} | return=${s.returnToStart ? "yes" : "no"} restored=${s.restoredToInitial ? "yes" : "no"} stale=${fmt(pm.staleSamples)} [${(pm.staleFlagsUnion ?? []).join(",")}] | sidebarChanged=${s.sidebarChangedCount}`,
  ].map((line) => line.length > 1200 ? `${line.slice(0, 1200)}…` : line);
}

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

  const fixture = generateWorkspaceSwitchFixture({
    seed: opts.seed,
    noteCount: 14,
    presetCount: 3,
  });
  const startName = fixture.activeWorkspace;
  const sequence = [...fixture.workspaceNames.filter((name) => name !== startName), startName];
  const pristineData = `${JSON.stringify(fixture.data, null, 2)}`;
  const fixtureInfo = {
    seed: fixture.seed,
    workspaceCount: fixture.workspaceNames.length,
    noteCount: fixture.notes.length,
    presetCount: fixture.presetNames.length,
    workspaceNames: fixture.workspaceNames,
    spaces: fixture.spaces,
    notes: fixture.notes,
  };

  const artifact = {
    generatedAt: new Date().toISOString(),
    harness: {
      root: ROOT,
      start: startName,
      sequence,
      fixture: fixtureInfo,
      config: {
        runs: opts.runs,
        warmup: opts.warmup,
        seed: opts.seed,
        methodTimeoutMs: opts.methodTimeoutMs,
        settleTimeoutMs: opts.settleTimeoutMs,
        stableFrames: opts.stableFrames,
        quietMs: opts.quietMs,
        maxTraceEvents: opts.maxTraceEvents,
        droppedFrameThresholdMs: DROPPED_FRAME_THRESHOLD_MS,
      },
      isolation: "Fresh isolated headless Obsidian process per method. Between samples, Omux is disabled, fixture data.json is restored, native workspaces.json is removed, and Omux is enabled and initialized before timing. Within a sample, each switch is measured separately and the sequence ends back at the start workspace.",
    },
    methods: {},
  };
  let anyFailed = false;
  for (const name of selected) {
    const { record, failed } = await runMethod(name, opts, fixture, startName, sequence, pristineData, fixtureInfo);
    artifact.methods[name] = record;
    if (failed) anyFailed = true;
  }

  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = path.join(ARTIFACT_DIR, `workspace-switch-${stamp}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(artifact, null, 2)}\n`);

  const lines = [];
  lines.push(`workspace-switch bench: start=${startName} sequence=${sequence.length} switches (all spaces, return to start) seed=${fixture.seed} warmup=${opts.warmup} runs=${opts.runs}`);
  const header = [
    "method".padEnd(20),
    "runs".padStart(4),
    "st".padStart(3),
    "medSeqMs".padStart(8),
    "p95SeqMs".padStart(8),
    "stepMed".padStart(7),
    "settle".padStart(7),
    "frames".padStart(6),
    "chgFr".padStart(6),
    "badFr".padStart(6),
    "churn".padStart(6),
    "leafR/C".padStart(9),
    "hdrR/C".padStart(7),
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
      name.padEnd(20),
      String(s.runs).padStart(4),
      String(s.stepCount).padStart(3),
      fmt(s.medianMs).padStart(8),
      fmt(s.p95Ms).padStart(8),
      fmt(s.stepMedianMs).padStart(7),
      fmt(s.settleMedianMs).padStart(7),
      fmt(s.framesMedian).padStart(6),
      fmt(s.changedFramesMedian).padStart(6),
      fmt(s.transient?.anyIssue?.framesMedian).padStart(6),
      fmt(s.mutationsMedian).padStart(6),
      leaf.padStart(9),
      hdr.padStart(7),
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
  console.log(lines.join("\n"));
  if (anyFailed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`workspace-switch bench failed: ${err?.stack || err}`);
  process.exitCode = 1;
});
