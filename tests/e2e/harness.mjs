import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureFiles, generateFixture } from "../support/fixtures.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ELECTRON = fs.existsSync("/usr/lib/electron43/electron") ? "/usr/lib/electron43/electron" : "electron";
const APP_ASAR = "/usr/lib/obsidian/app.asar";
const PACKAGED_OBSIDIAN = process.env.OMUX_OBSIDIAN_BIN
  || (fs.existsSync("/opt/Obsidian/obsidian") ? "/opt/Obsidian/obsidian" : "");
const OBSIDIAN_CLI = process.env.OMUX_OBSIDIAN_CLI
  || (fs.existsSync("/usr/bin/obsidian") ? "/usr/bin/obsidian" : PACKAGED_OBSIDIAN);
const VAULT_ID = "0123456789abcdef";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function createE2EHarness(options = {}) {
  const fixture = options.fixture ?? generateFixture({ randomize: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omux-e2e-"));
  const vault = path.join(tmp, "vault");
  const profile = path.join(tmp, "profile");
  const rt = path.join(tmp, "rt");
  const home = path.join(tmp, "home");
  const logPath = path.join(tmp, "launch.log");
  const artifactsDir = path.join(ROOT, "artifacts");
  fs.mkdirSync(path.join(vault, ".obsidian", "plugins", "omux"), { recursive: true });
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(rt, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });

  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    const src = path.join(ROOT, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(vault, ".obsidian", "plugins", "omux", file));
  }
  fs.writeFileSync(path.join(vault, ".obsidian", "app.json"), "{}\n");
  fs.writeFileSync(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["omux"]));
  for (const file of fixtureFiles(fixture)) {
    fs.writeFileSync(path.join(vault, file.path), file.content);
  }
  fs.writeFileSync(
    path.join(vault, ".obsidian", "plugins", "omux", "data.json"),
    JSON.stringify(fixture.data, null, 2),
  );
  const updated = fs.existsSync(path.join(os.homedir(), ".config", "obsidian"))
    ? fs.readdirSync(path.join(os.homedir(), ".config", "obsidian")).filter((f) => /^obsidian-.*\.asar$/.test(f)).sort().pop()
    : null;
  if (updated) fs.copyFileSync(path.join(os.homedir(), ".config", "obsidian", updated), path.join(profile, updated));
  fs.writeFileSync(path.join(profile, "obsidian.json"), JSON.stringify({
    vaults: { [VAULT_ID]: { path: vault, ts: Date.now(), open: true } },
    cli: true,
  }));

  const childEnv = {
    PATH: process.env.PATH || "/usr/bin:/bin",
    HOME: home,
    USER: process.env.USER || "sisi",
    LOGNAME: process.env.USER || "sisi",
    LANG: process.env.LANG || "C.UTF-8",
    TERM: "dumb",
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_RUNTIME_DIR: rt,
    ELECTRON_IS_DEV: "0",
    ELECTRON_FORCE_IS_PACKAGED: "true",
  };
  const platformArgs = ["--ozone-platform=headless", "--disable-gpu"];
  const extraLaunchArgs = Array.isArray(options.launchArgs)
    ? options.launchArgs.filter((arg) => typeof arg === "string" && arg.length > 0)
    : [];
  const logFd = fs.openSync(logPath, "a");
  const launchCommand = PACKAGED_OBSIDIAN || ELECTRON;
  const launchArgs = PACKAGED_OBSIDIAN
    ? [`--user-data-dir=${profile}`, ...platformArgs, ...extraLaunchArgs]
    : [APP_ASAR, `--user-data-dir=${profile}`, ...platformArgs, ...extraLaunchArgs];
  const child = spawn(launchCommand, launchArgs, {
    env: childEnv,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  child.unref();

  function cli(args, timeout = 20000) {
    try {
      return execFileSync(OBSIDIAN_CLI, [`--user-data-dir=${profile}`, ...platformArgs, `vault=${VAULT_ID}`, ...args], {
        env: childEnv,
        encoding: "utf8",
        timeout,
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch (err) {
      throw new Error(err?.stderr?.toString?.().trim() || err?.message || String(err));
    }
  }

  function evalJs(body) {
    const code = `(async()=>{ if (typeof activeWindow !== "undefined" && typeof window !== "undefined" && activeWindow !== window) activeWindow = window; ${body} })()`;
    const out = cli(["eval", `code=${code}`]);
    if (/^Error:/.test(out)) throw new Error(out);
    const idx = out.lastIndexOf("=> ");
    if (idx < 0) return out;
    const raw = out.slice(idx + 3).trim();
    try { return JSON.parse(raw); } catch { return raw; }
  }

  async function waitFor(fn, timeoutMs, label) {
    const end = Date.now() + timeoutMs;
    let lastErr = null;
    while (Date.now() < end) {
      try {
        const value = await fn();
        if (value) return value;
      } catch (err) {
        lastErr = err;
      }
      await sleep(150);
    }
    throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`);
  }

  async function waitForPluginReady() {
    return waitFor(async () => {
      const state = evalJs(`
        const p = app.plugins.plugins.omux;
        if (!p?.initialized) return null;
        return {
          active: p.workspaces.activeName,
          workspaces: p.workspaces.names,
          presets: p.sidebars.presetNames,
          activePreset: p.sidebars.activePresetName,
        };
      `);
      return state && state.active && state.workspaces.length > 0 && state.presets.length > 0 ? state : null;
    }, 45000, "Omux initialized");
  }

  async function runCommand(id) {
    const out = cli(["command", `id=${id}`]);
    if (!out.includes(`Executed: ${id}`)) throw new Error(`unexpected command output for ${id}: ${out}`);
    return out;
  }

  const timings = [];
  let currentTest = null;
  async function time(name, fn) {
    const start = performance.now();
    const previous = currentTest;
    currentTest = name;
    try {
      const value = await fn();
      timings.push({ kind: "test", name, ms: Math.round((performance.now() - start) * 100) / 100, status: "pass" });
      return value;
    } catch (err) {
      timings.push({ kind: "test", name, ms: Math.round((performance.now() - start) * 100) / 100, status: "fail", error: String(err) });
      throw err;
    } finally {
      currentTest = previous;
    }
  }
  async function actionEval(name, body) {
    const start = performance.now();
    try {
      const payload = await evalJs(`
        const __t0 = performance.now();
        const __result = await (async () => { ${body} })();
        return { __ms: performance.now() - __t0, __result };
      `);
      timings.push({
        kind: "action",
        parent: currentTest,
        name,
        ms: Math.round(payload.__ms * 100) / 100,
        roundTripMs: Math.round((performance.now() - start) * 100) / 100,
        status: "pass",
      });
      return payload.__result;
    } catch (err) {
      timings.push({
        kind: "action",
        parent: currentTest,
        name,
        ms: Math.round((performance.now() - start) * 100) / 100,
        status: "fail",
        error: String(err),
      });
      throw err;
    }
  }

  async function action(name, fn) {
    const start = performance.now();
    try {
      const value = await fn();
      timings.push({
        kind: "action",
        parent: currentTest,
        name,
        ms: Math.round((performance.now() - start) * 100) / 100,
        status: "pass",
      });
      return value;
    } catch (err) {
      timings.push({
        kind: "action",
        parent: currentTest,
        name,
        ms: Math.round((performance.now() - start) * 100) / 100,
        status: "fail",
        error: String(err),
      });
      throw err;
    }
  }

  function cleanup(keep = false) {
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    try { process.kill(-child.pid, "SIGKILL"); } catch {}
    if (!keep) {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  }

  const socket = path.join(rt, ".obsidian-cli.sock");
  await waitFor(() => fs.existsSync(socket), 30000, "Obsidian CLI socket");
  await sleep(400);
  try {
    const trusted = evalJs(`
      const button = Array.from(document.querySelectorAll("button"))
        .find((el) => (el.textContent ?? "").includes("Trust author and enable plugins"));
      if (!button) return false;
      button.click();
      return true;
    `);
    if (trusted === true || trusted === "true") await sleep(2500);
  } catch {}
  try {
    const mode = cli(["plugins:restrict"]);
    if (mode === "on") {
      cli(["plugins:restrict", "off"]);
      await sleep(1500);
    }
  } catch {}

  return {
    ROOT,
    tmp,
    vault,
    fixture,
    seed: fixture.seed,
    fixtureData: fixture.data,
    logPath,
    artifactsDir,
    cli,
    evalJs,
    waitFor,
    sleep,
    runCommand,
    waitForPluginReady,
    time,
    action,
    actionEval,
    timings,
    cleanup,
    fixture,
    profile,
    childPid: child.pid,
  };
}
