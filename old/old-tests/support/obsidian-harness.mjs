import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const ELECTRON = fs.existsSync("/usr/lib/electron43/electron")
  ? "/usr/lib/electron43/electron"
  : "electron";
const APP_ASAR = "/usr/lib/obsidian/app.asar";
const OBSIDIAN_CLI = "/usr/bin/obsidian";
const PLUGIN_ID = "omux";

export function createObsidianHarness(options = {}) {
  const {
    tempPrefix = "omux-test-",
    vaultId = "0123456789abcdef",
    mode = "headless",
    prepareVault,
  } = options;
  if (!["headless", "visible"].includes(mode)) throw new Error(`bad launch mode=${mode}`);
  const artifactsDir = path.join(ROOT, "artifacts");
  fs.mkdirSync(artifactsDir, { recursive: true });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), tempPrefix));
  const VAULT = process.env.VAULT || path.join(tmp, "vault");
  const usingTempVault = !process.env.VAULT;
  const VAULT_ID = process.env.VAULT_ID || vaultId;
  const profile = path.join(tmp, "profile");
  const rt = path.join(tmp, "rt");
  const home = path.join(tmp, "home");
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(rt, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  if (usingTempVault) fs.mkdirSync(VAULT, { recursive: true });
  const pluginDir = path.join(VAULT, ".obsidian", "plugins", PLUGIN_ID);

  function copyPlugin(vault = VAULT) {
    const dest = path.join(vault, ".obsidian", "plugins", PLUGIN_ID);
    fs.mkdirSync(dest, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      const src = path.join(ROOT, file);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dest, file));
    }
    const enabledPath = path.join(vault, ".obsidian", "community-plugins.json");
    let enabled = [];
    try { enabled = JSON.parse(fs.readFileSync(enabledPath, "utf8")); } catch {}
    if (!Array.isArray(enabled)) enabled = [];
    if (!enabled.includes(PLUGIN_ID)) enabled.push(PLUGIN_ID);
    fs.writeFileSync(enabledPath, JSON.stringify(enabled));
  }

  if (prepareVault) {
    prepareVault({ vault: VAULT, usingTempVault, pluginDir, copyPlugin, root: ROOT, tmp });
  } else {
    fs.writeFileSync(path.join(VAULT, ".obsidian", "app.json"), "{}\n");
    copyPlugin(VAULT);
  }

  const cfgDir = path.join(home, ".config", "obsidian");
  const origCfgDir = path.join(os.homedir(), ".config", "obsidian");
  const updated = fs.existsSync(origCfgDir)
    ? fs.readdirSync(origCfgDir).filter((f) => /^obsidian-.*\.asar$/.test(f)).sort().pop()
    : null;
  if (updated) fs.copyFileSync(path.join(origCfgDir, updated), path.join(profile, updated));
  fs.writeFileSync(
    path.join(profile, "obsidian.json"),
    JSON.stringify({ vaults: { [VAULT_ID]: { path: VAULT, ts: Date.now(), open: true } }, cli: true }),
  );

  const user = process.env.USER || "sisi";
  const childEnv = {
    PATH: process.env.PATH || "/usr/bin:/bin",
    HOME: home,
    USER: user,
    LOGNAME: user,
    LANG: process.env.LANG || "C.UTF-8",
    TERM: "dumb",
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_RUNTIME_DIR: rt,
    ELECTRON_IS_DEV: "0",
    ELECTRON_FORCE_IS_PACKAGED: "true",
  };
  const platformArgs = mode === "headless"
    ? ["--ozone-platform=headless", "--disable-gpu"]
    : (process.env.DISPLAY ? ["--ozone-platform=x11"] : []);
  const launchArgs = [APP_ASAR, `--user-data-dir=${profile}`, ...platformArgs];
  const logPath = path.join(tmp, "launch.log");

  let child = null;
  let debuggerAttached = false;

  function startObsidian() {
    const logFd = fs.openSync(logPath, "a");
    child = spawn(ELECTRON, launchArgs, { env: childEnv, detached: true, stdio: ["ignore", logFd, logFd] });
    child.unref();
  }
  function stopObsidian() {
    if (!child?.pid) return;
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      try { process.kill(-child.pid, 0); } catch { break; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    try { process.kill(-child.pid, "SIGKILL"); } catch {}
    child = null;
    debuggerAttached = false;
  }

  function cli(args, timeout = 20000) {
    try {
      return execFileSync(OBSIDIAN_CLI, [`--user-data-dir=${profile}`, ...platformArgs, `vault=${VAULT_ID}`, ...args], {
        env: childEnv,
        encoding: "utf8",
        timeout,
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch (err) {
      const stderr = err?.stderr?.toString?.().trim();
      const msg = stderr || err?.message || String(err);
      throw new Error(`CLI ${JSON.stringify(args)} failed: ${msg}`);
    }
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

  async function evalJs(body) {
    const code = `(async()=>{ ${body} })()`;
    const out = cli(["eval", `code=${code}`]);
    if (/^Error:/.test(out)) throw new Error(`eval error: ${out}`);
    const idx = out.lastIndexOf("=> ");
    if (idx < 0) return out;
    const raw = out.slice(idx + 3).trim();
    try { return JSON.parse(raw); } catch { return raw; }
  }

  async function runCommand(id) {
    const out = cli(["command", `id=${id}`]);
    if (!out.includes(`Executed: ${id}`)) throw new Error(`unexpected command output for ${id}: ${out}`);
    return out;
  }

  async function ensureDebugger() {
    if (debuggerAttached) return;
    const out = cli(["dev:debug", "on"]);
    if (!/Debugger attached|already attached/.test(out)) throw new Error(`unexpected dev:debug output: ${out}`);
    debuggerAttached = true;
  }

  async function cdp(method, params) {
    await ensureDebugger();
    const out = cli(["dev:cdp", `method=${method}`, `params=${JSON.stringify(params)}`]);
    try { return JSON.parse(out); } catch { return out; }
  }

  async function pressKey(key, code, vk, modifiers = 0) {
    await ensureDebugger();
    await cdp("Page.bringToFront", {});
    for (const type of ["keyDown", "keyUp"]) {
      await cdp("Input.dispatchKeyEvent", {
        type,
        key,
        code,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
        modifiers,
      });
    }
  }

  async function realClick(x, y) {
    await ensureDebugger();
    await cdp("Page.bringToFront", {});
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  async function screenshot(name) {
    const out = path.join(artifactsDir, name);
    try { fs.rmSync(out, { force: true }); } catch {}
    cli(["dev:screenshot", `path=${out}`]);
    return out;
  }

  async function readJsonFile(name) {
    try { return JSON.parse(fs.readFileSync(path.join(VAULT, ".obsidian", name), "utf8")); }
    catch { return null; }
  }

  async function waitForPluginReady() {
    return waitFor(async () => {
      const state = await evalJs(`
        const p = app.plugins.plugins.omux;
        return {
          exists: !!p,
          initialized: !!p?.initialized,
          active: p?.workspaces?.activeName ?? "",
          workspaces: p?.workspaces?.names ?? [],
          sidebars: p?.state?.sidebars ?? null,
        };
      `);
      return state.exists && state.initialized && state.workspaces.length > 0 && state.sidebars?.active ? state : null;
    }, 30000, "Omux plugin initialized");
  }

  async function waitForPlatformMode(mobile) {
    return waitFor(async () => {
      const state = await waitForPluginReady();
      const checks = await evalJs(`
        const p = app.plugins.plugins.omux;
        return {
          emulate: document.body.classList.contains("emulate-mobile"),
          activePreset: p.sidebars.activePresetName,
        };
      `);
      return checks.emulate === mobile && (mobile ? checks.activePreset === "mobile" : checks.activePreset !== "mobile")
        ? { state, checks }
        : null;
    }, 30000, mobile ? "mobile emulation ready" : "desktop emulation ready");
  }

  async function setPromptValue(value) {
    return evalJs(`
      const input = document.querySelector(".prompt-input");
      if (!input) throw new Error("prompt input not found");
      input.focus();
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.value;
    `);
  }

  async function switchSidebarPresetViaStatusBar(name) {
    await evalJs(`document.querySelector(".omux-status-sidebar").click(); return true;`);
    await waitFor(async () => (await evalJs(`return [...document.querySelectorAll(".menu-item")].some(e => e.querySelector(".menu-item-title")?.textContent?.trim() === ${JSON.stringify(name)});`)), 5000, `statusbar sidebar menu entry for ${name}`);
    await evalJs(`[...document.querySelectorAll(".menu-item")].find(e => e.querySelector(".menu-item-title")?.textContent?.trim() === ${JSON.stringify(name)}).click(); return true;`);
    await waitFor(async () => {
      const s = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName, text:document.querySelector(".omux-status-sidebar")?.textContent ?? ""};`);
      return s.active === name && s.text.includes(name) ? s : null;
    }, 10000, `statusbar sidebar preset ${name}`);
  }

  async function waitWorkspace(name, timeoutMs = 15000) {
    return waitFor(async () => {
      const state = await evalJs(`
        const p = app.plugins.plugins.omux;
        return { active: p?.workspaces?.activeName ?? "", names: p?.workspaces?.names ?? [] };
      `);
      return state.active === name ? state : null;
    }, timeoutMs, `active workspace ${name}`);
  }

  function cleanup(keepTemp = false) {
    stopObsidian();
    if (!keepTemp) {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  }

  return {
    ROOT,
    tmp,
    VAULT,
    VAULT_ID,
    profile,
    rt,
    home,
    pluginDir,
    artifactsDir,
    logPath,
    MODE: mode,
    startObsidian,
    stopObsidian,
    cli,
    evalJs,
    waitFor,
    sleep,
    copyPlugin,
    readJsonFile,
    screenshot,
    runCommand,
    ensureDebugger,
    cdp,
    pressKey,
    realClick,
    waitForPluginReady,
    waitForPlatformMode,
    setPromptValue,
    switchSidebarPresetViaStatusBar,
    waitWorkspace,
    cleanup,
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
