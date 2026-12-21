#!/usr/bin/env node
// Headless, isolated, CLI-driven end-to-end tests for Omux.
// Launches Obsidian with its own profile, HOME, runtime dir and vault; never touches the user's vault.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODE = process.env.E2E_LAUNCH || "headless";
if (!["headless", "visible"].includes(MODE)) throw new Error(`bad E2E_LAUNCH=${MODE}`);
const ARTIFACTS = path.join(ROOT, "artifacts");
fs.mkdirSync(ARTIFACTS, { recursive: true });

const ELECTRON = fs.existsSync("/usr/lib/electron43/electron")
  ? "/usr/lib/electron43/electron"
  : "electron";
const APP_ASAR = "/usr/lib/obsidian/app.asar";
const OBSIDIAN_CLI = "/usr/bin/obsidian";
const PLUGIN_ID = "omux";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function pass(msg, evidence) {
  results.push({ ok: true, msg });
  console.log(`PASS ${msg}${evidence ? ` — ${evidence}` : ""}`);
}
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omux-obs-e2e-"));
const VAULT = process.env.VAULT || path.join(tmp, "vault");
const usingTempVault = !process.env.VAULT;
const VAULT_ID = process.env.VAULT_ID || "0123456789abcdef";
const profile = path.join(tmp, "profile");
const rt = path.join(tmp, "rt");
const home = path.join(tmp, "home");
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(rt, { recursive: true });
fs.mkdirSync(home, { recursive: true });

if (usingTempVault) {
  fs.mkdirSync(path.join(VAULT, ".obsidian", "plugins", PLUGIN_ID), { recursive: true });
  fs.writeFileSync(path.join(VAULT, ".obsidian", "app.json"), "{}\n");
  for (const name of ["Welcome", "Alpha", "Beta", "Gamma", "Delta"]) {
    fs.writeFileSync(path.join(VAULT, `${name}.md`), `# ${name}\n\nBody of ${name}.\n`);
  }
}
const pluginDir = path.join(VAULT, ".obsidian", "plugins", PLUGIN_ID);
fs.mkdirSync(pluginDir, { recursive: true });
copyPlugin(VAULT);

function copyPlugin(vault) {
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

// Reuse the installed app asar read-only (copy), if present.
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
const platformArgs = MODE === "headless"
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
  assert(out.includes(`Executed: ${id}`), `unexpected command output for ${id}: ${out}`);
  return out;
}

async function ensureDebugger() {
  if (debuggerAttached) return;
  const out = cli(["dev:debug", "on"]);
  assert(/Debugger attached|already attached/.test(out), `unexpected dev:debug output: ${out}`);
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
  const out = path.join(ARTIFACTS, name);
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
      return { active: p?.workspaces?.activeName ?? "", names: p?.workspaces?.names ?? [] ?? [] };
    `);
    return state.active === name ? state : null;
  }, timeoutMs, `active workspace ${name}`);
}

try {
  startObsidian();
  await waitFor(async () => fs.existsSync(path.join(rt, ".obsidian-cli.sock")), 30000, "Obsidian CLI socket");
  await sleep(400);

  // Wait for CLI and enable community plugins.
  const before = await waitFor(async () => {
    try {
      const out = cli(["plugins:restrict"]);
      return out === "on" || out === "off" ? out : null;
    } catch { return null; }
  }, 30000, "Obsidian CLI ready");
  if (before === "on") {
    const out = cli(["plugins:restrict", "off"]);
    assert(/Restricted mode disabled/.test(out), `unexpected plugins:restrict off output: ${out}`);
    pass("CLI enabled community plugins", JSON.stringify(out));
    await sleep(1500);
  }

  const pluginInfo = await waitFor(async () => {
    try {
      const info = cli(["plugin", `id=${PLUGIN_ID}`]);
      if (!/(^|\n)enabled\ttrue(\n|$)/.test(info)) return null;
      const commands = cli(["commands", `filter=${PLUGIN_ID}`]);
      return commands.includes("omux:workspace:open-picker") ? info : null;
    } catch { return null; }
  }, 30000, "omux plugin loaded");
  pass("Plugin omux loaded with commands", pluginInfo.replace(/\n/g, " | "));
  const commandNames = await evalJs(`
    const c = app.commands.commands;
    const name = (id) => c[id]?.name ?? "";
    return {
      globalOpen: name("omux:go-anywhere:open-picker"),
      wsOpen: name("omux:workspace:open-picker"),
      wsNext: name("omux:workspace:next"),
      wsPrevious: name("omux:workspace:previous"),
      wsRecent: name("omux:workspace:recent"),
      wsNew: name("omux:workspace:new"),
      wsRename: name("omux:workspace:rename"),
      wsClose: name("omux:workspace:close"),
      wsMove: name("omux:workspace:move-tab"),
      sidebarOpen: name("omux:sidebar:open-preset-picker"),
      sidebarNew: name("omux:sidebar:new"),
      sidebarNext: name("omux:sidebar:next"),
      sidebarPrevious: name("omux:sidebar:previous"),
      paneOpen: name("omux:pane:open-picker"),
      commands: name("omux:commands"),
    };
  `);
  assert(commandNames.globalOpen === "Omux: Open…" && commandNames.commands === "Omux: Commands…", `global command names wrong: ${JSON.stringify(commandNames)}`);
  assert(commandNames.wsOpen === "Omux: Open Workspace…" && commandNames.wsNext === "Omux: Next Workspace" && commandNames.wsPrevious === "Omux: Previous Workspace", `workspace command names wrong: ${JSON.stringify(commandNames)}`);
  assert(commandNames.wsRecent === "Omux: Recent Workspace" && commandNames.wsNew === "Omux: New Workspace" && commandNames.wsRename === "Omux: Rename Workspace" && commandNames.wsClose === "Omux: Close Workspace" && commandNames.wsMove === "Omux: Move Tab to Workspace…", `workspace command names wrong: ${JSON.stringify(commandNames)}`);
  assert(commandNames.sidebarOpen === "Omux: Open Sidebar…" && commandNames.sidebarNew === "Omux: New Sidebar Preset…" && commandNames.sidebarNext === "Omux: Next Sidebar" && commandNames.sidebarPrevious === "Omux: Previous Sidebar" && commandNames.paneOpen === "Omux: Open Pane…", `sidebar/pane command names wrong: ${JSON.stringify(commandNames)}`);
  pass("Command names use action-first Capitalized labels; ellipsis on menu-opening commands", JSON.stringify(commandNames));

  const ready = await waitForPluginReady();
  assert(ready.active === "default", `expected initial active workspace default, got ${ready.active}`);
  assert(Object.hasOwn(ready.sidebars.presets, "default"), "default sidebar preset exists");
  pass("Essentials initialized", JSON.stringify({
    active: ready.active,
    workspaces: ready.workspaces,
    sidebarActive: ready.sidebars.active,
    sidebarPreset: ready.sidebars.presets.default,
  }));

  const coreState = await evalJs(`
    const p = app.plugins.plugins.omux;
    return {
      active: p.state.workspaces?.active ?? "",
      names: Object.keys(p.state.workspaces?.items ?? {}),
      builtinEnabled: !!app.internalPlugins.getPluginById("workspaces")?.enabled,
    };
  `);
  assert(coreState.names.includes("default") && coreState.active === "default", `own workspace state missing default: ${JSON.stringify(coreState)}`);
  const ws0 = await readJsonFile("workspaces.json");
  assert(ws0?.workspaces?.default && ws0.active === "default", "workspaces.json copy populated with default");
  pass("Own workspace store is source of truth; native workspaces.json kept as copy", JSON.stringify({ builtinEnabled: coreState.builtinEnabled, keys: coreState.names, active: coreState.active, copyActive: ws0.active }));

  // Deterministic tabs in current workspace.
  await evalJs(`
    const files = ["Alpha.md", "Beta.md"];
    for (const name of files) {
      const leaf = app.workspace.getLeaf("tab");
      const file = app.vault.getAbstractFileByPath(name);
      await leaf.openFile(file, { active: true });
    }
    const first = app.workspace.getLeavesOfType("markdown").find(l => l.getViewState().state?.file === "Alpha.md");
    if (first) app.workspace.setActiveLeaf(first, { focus: true });
    return true;
  `);
  await sleep(900);
  const wsAfterOpen = await waitFor(async () => {
    const ws = await readJsonFile("workspaces.json");
    return ws?.workspaces?.default?.main ? ws : null;
  }, 5000, "workspaces.json after opening tabs");
  const defaultTabs = await evalJs(`return app.plugins.plugins.omux.workspaces.getTabs("default");`);
  const defaultTitles = defaultTabs.map((t) => t.title);
  assert(defaultTitles.includes("Alpha") && defaultTitles.includes("Beta"), `default workspace tabs not saved: ${JSON.stringify(defaultTabs)}`);
  pass("Workspace autosaved open tabs", JSON.stringify(defaultTitles));

  // Workspace picker: rows show tabs, fallback creates a typed workspace with Enter.
  await runCommand("omux:workspace:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-workspace-row").length;`)) > 0, 5000, "workspace picker rows");
  const rowsText = await evalJs(`return [...document.querySelectorAll(".omux-workspace-row")].map(e => e.innerText.replace(/\\n/g, " | "));`);
  assert(rowsText.some((t) => t.includes("default") && t.includes("Alpha")), `picker rows missing tabs: ${JSON.stringify(rowsText)}`);
  pass("Workspace picker lists workspaces with open tabs", JSON.stringify(rowsText));
  const pickerShot = await screenshot("workspace-picker.png");
  await setPromptValue("research");
  await sleep(200);
  const fallbackHint = await evalJs(`return [...document.querySelectorAll(".suggestion-item")].map(e => e.innerText.trim()).find(t => t.includes('Create workspace "research"')) ?? "";`);
  assert(fallbackHint.includes('Create workspace "research"'), `fallback suggestion missing: ${fallbackHint}`);
  await pressKey("Enter", "Enter", 13);
  const afterCreate = await waitWorkspace("research");
  assert(afterCreate.names.includes("research") && afterCreate.names.includes("default"), `research not created: ${JSON.stringify(afterCreate)}`);
  const wsResearch = await readJsonFile("workspaces.json");
  assert(wsResearch.active === "research", "workspaces.json active is research");
  pass("Picker fallback Enter creates and activates workspace", `${JSON.stringify(fallbackHint)}; screenshot=${path.relative(ROOT, pickerShot)}`);

  // Autosave isolation: modify research only.
  await evalJs(`
    const leaf = app.workspace.getLeaf("tab");
    const file = app.vault.getAbstractFileByPath("Gamma.md");
    await leaf.openFile(file, { active: true });
    return true;
  `);
  await sleep(900);
  const researchTabs = await evalJs(`return app.plugins.plugins.omux.workspaces.getTabs("research").map(t => t.title);`);
  const defaultTabsNow = await evalJs(`return app.plugins.plugins.omux.workspaces.getTabs("default").map(t => t.title);`);
  assert(researchTabs.includes("Gamma"), `research didn't autosave Gamma: ${JSON.stringify(researchTabs)}`);
  assert(!defaultTabsNow.includes("Gamma"), `default leaked Gamma: ${JSON.stringify(defaultTabsNow)}`);
  pass("Workspaces autosave independently", JSON.stringify({ research: researchTabs, default: defaultTabsNow }));

  // Next/previous workspace cycling restores layouts.
  await runCommand("omux:workspace:next");
  await waitWorkspace("default");
  await sleep(400);
  const layoutAtDefault = await evalJs(`return app.plugins.plugins.omux.workspaces.getTabs("default").map(t => t.title);`);
  assert(layoutAtDefault.includes("Alpha") && !layoutAtDefault.includes("Gamma"), `default layout after switch: ${JSON.stringify(layoutAtDefault)}`);
  await runCommand("omux:workspace:previous");
  await waitWorkspace("research");
  await sleep(400);
  const layoutAtResearch = await evalJs(`return app.plugins.plugins.omux.workspaces.getTabs("research").map(t => t.title);`);
  assert(layoutAtResearch.includes("Gamma"), `research layout after switch: ${JSON.stringify(layoutAtResearch)}`);
  pass("Next/previous workspace switches layouts", JSON.stringify({ default: layoutAtDefault, research: layoutAtResearch }));

  // New workspace command creates an auto-named workspace immediately, without a prompt.
  await runCommand("omux:workspace:new");
  await waitWorkspace("workspace 1");
  const autoPrompt = await evalJs(`return !!document.querySelector(".omux-name-input");`);
  assert(!autoPrompt, "new workspace should not open a name prompt");
  const newState = await evalJs(`
    const p = app.plugins.plugins.omux;
    return {
      tabs: p.workspaces.getTabs("workspace 1"),
      oldTabs: p.workspaces.getTabs("research").map(t => t.title),
      activeType: app.workspace.activeLeaf?.getViewType?.() ?? "",
    };
  `);
  assert(newState.tabs.length === 0, `new workspace should clear all tabs: ${JSON.stringify(newState)}`);
  assert(newState.oldTabs.includes("Gamma"), `previous workspace tabs should stay saved: ${JSON.stringify(newState.oldTabs)}`);

  // Rename current workspace via command/modal.
  await runCommand("omux:workspace:rename");
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".omux-name-input");`)), 5000, "rename workspace modal");
  const renameInitial = await evalJs(`return document.querySelector(".omux-name-input").value;`);
  assert(renameInitial === "workspace 1", `rename modal should start with current name: ${renameInitial}`);
  await evalJs(`const input=document.querySelector(".omux-name-input"); input.value="build"; input.dispatchEvent(new Event("input",{bubbles:true})); document.querySelector(".modal-button-container .mod-cta").click(); return true;`);
  await waitWorkspace("build");
  const renamed = await evalJs(`const p=app.plugins.plugins.omux; return { names:p.workspaces.names, tabs:p.workspaces.getTabs("build").map(t=>t.title) };`);
  assert(!renamed.names.includes("workspace 1") && renamed.tabs.length === 0, `rename failed: ${JSON.stringify(renamed)}`);
  pass("New workspace is promptless and clears tabs; rename command renames active workspace", JSON.stringify({ renamed: "build", tabs: renamed.tabs }));

  // Close current workspace via command switches to another intact workspace.
  await runCommand("omux:workspace:close");
  await waitFor(async () => {
    const state = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.workspaces.activeName,names:p.workspaces.names};`);
    return !state.names.includes("build") && state.active !== "build" ? state : null;
  }, 10000, "closing build workspace");
  const afterClose = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.workspaces.activeName,names:p.workspaces.names};`);
  assert(afterClose.names.includes("default") && afterClose.names.includes("research"), `workspaces lost after close: ${JSON.stringify(afterClose)}`);
  pass("Close current workspace deletes it and loads neighbor", JSON.stringify(afterClose));

  // Picker per-row close button removes a non-active workspace.
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.create("scratch"); return true;`);
  await waitWorkspace("scratch");
  await runCommand("omux:workspace:next");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.workspaces.activeName !== "scratch";`)), 5000, "switching away from scratch");
  await runCommand("omux:workspace:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-workspace-row").length;`)) > 0, 5000, "workspace picker rows for delete");
  const deletedByButton = await evalJs(`
    const rows = [...document.querySelectorAll(".omux-workspace-row")];
    const row = rows.find(r => r.querySelector(".omux-workspace-title span")?.textContent === "scratch");
    if (!row) return false;
    row.querySelector(".omux-workspace-close").click();
    return true;
  `);
  assert(deletedByButton, "scratch row close button not found");
  await waitFor(async () => {
    const names = await evalJs(`return app.plugins.plugins.omux.workspaces.names;`);
    return !names.includes("scratch");
  }, 8000, "scratch removed via picker button");
  await evalJs(`document.querySelector(".prompt-input")?.focus(); return true;`);
  await pressKey("Escape", "Escape", 27);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "workspace picker closed");
  pass("Picker row close action deletes highlighted workspace", "scratch removed");

  // Move current tab to another workspace via picker action.
  await evalJs(`
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(app.vault.getAbstractFileByPath("Delta.md"), { active: true });
    return true;
  `);
  await sleep(250);
  await runCommand("omux:workspace:move-tab");
  await waitFor(async () => (await evalJs(`return document.querySelector(".prompt-input")?.placeholder?.includes("Move current tab to workspace") ?? false;`)), 5000, "move tab picker");
  await setPromptValue("research");
  await sleep(250);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => {
    const s = await evalJs(`
      const p=app.plugins.plugins.omux;
      return {
        active:p.workspaces.activeName,
        defaultTabs:p.workspaces.getTabs("default").map(t=>t.title),
        researchTabs:p.workspaces.getTabs("research").map(t=>t.title),
      };
    `);
    return s.active === "default" && !s.defaultTabs.includes("Delta") && s.researchTabs.includes("Delta") ? s : null;
  }, 10000, "tab moved to research");
  pass("Move current tab to workspace action moves tab between workspaces", "Delta moved default -> research");

  // Picker keyboard actions: Alt+Up/Down reorder, Ctrl+R rename, Ctrl+Backspace delete (workspace + preset pickers).
  await evalJs(`
    const p = app.plugins.plugins.omux;
    await p.workspaces.create("aaatest");
    await p.workspaces.load("default");
    return true;
  `);
  await waitWorkspace("default");
  await runCommand("omux:workspace:open-picker");
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "workspace picker for keyboard actions");
  await setPromptValue("");
  await sleep(200);
  const recentOrder = await evalJs(`return [...document.querySelectorAll(".omux-workspace-row .omux-workspace-title span:first-child")].map(e => e.textContent.trim());`);
  assert(recentOrder.slice(0, 3).join(",") === "default,aaatest,research", `picker should sort recent first: ${JSON.stringify(recentOrder)}`);
  await pressKey("e", "KeyE", 69, 1);
  await waitFor(async () => {
    const order = await evalJs(`return [...document.querySelectorAll(".omux-workspace-row .omux-workspace-title span:first-child")].map(e => e.textContent.trim());`);
    return order.slice(0, 3).join(",") === "aaatest,default,research" ? order : null;
  }, 5000, "Alt+E alphabetical sort in workspace picker");
  await pressKey("e", "KeyE", 69, 1);
  await waitFor(async () => {
    const order = await evalJs(`return [...document.querySelectorAll(".omux-workspace-row .omux-workspace-title span:first-child")].map(e => e.textContent.trim());`);
    return order.slice(0, 3).join(",") === "default,aaatest,research" ? order : null;
  }, 5000, "Alt+E recent sort in workspace picker");
  await pressKey("ArrowDown", "ArrowDown", 40);
  await sleep(150);
  const selectedForReorder = await evalJs(`return document.querySelector(".suggestion-item.is-selected")?.innerText ?? "";`);
  assert(selectedForReorder.includes("aaatest"), `expected aaatest selected before reorder, got ${selectedForReorder}`);
  await pressKey("ArrowUp", "ArrowUp", 38, 1);
  await waitFor(async () => {
    const recent = await evalJs(`return app.plugins.plugins.omux.workspaces.recentNames;`);
    return recent.join(",") === "aaatest,default,research" ? recent : null;
  }, 5000, "Alt+ArrowUp reordered recent workspaces");
  await pressKey("ArrowDown", "ArrowDown", 40, 1);
  await waitFor(async () => {
    const recent = await evalJs(`return app.plugins.plugins.omux.workspaces.recentNames;`);
    return recent.join(",") === "default,aaatest,research" ? recent : null;
  }, 5000, "Alt+ArrowDown reordered recent workspaces");
  await pressKey("r", "KeyR", 82, 2);
  await waitFor(async () => (await evalJs(`return document.querySelector(".omux-name-input")?.value ?? "";`)) === "aaatest", 5000, "Ctrl+R workspace rename modal");
  await evalJs(`const input=document.querySelector(".omux-name-input"); input.value="pickle2"; input.dispatchEvent(new Event("input",{bubbles:true})); document.querySelector(".modal-button-container .mod-cta").click(); return true;`);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {names:p.workspaces.names, picker:!!document.querySelector(".prompt-input"), focused:document.activeElement?.classList?.contains("prompt-input")};`);
    return s.names.join(",") === "default,research,pickle2" && s.picker && s.focused ? s : null;
  }, 6000, "Ctrl+R renamed focused workspace and returned to picker");
  await pressKey("Backspace", "Backspace", 8, 2);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {names:p.workspaces.names, picker:!!document.querySelector(".prompt-input")};`);
    return s.names.join(",") === "default,research" && s.picker ? s : null;
  }, 6000, "Ctrl+Backspace deleted focused workspace");
  await pressKey("Escape", "Escape", 27);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "workspace picker closed after keyboard actions");

  await evalJs(`
    const p = app.plugins.plugins.omux;
    await p.sidebars.create("tmpA");
    await p.sidebars.create("tmpB");
    await p.sidebars.select("default");
    return true;
  `);
  await runCommand("omux:sidebar:open-preset-picker");
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "preset picker for keyboard actions");
  await setPromptValue("");
  await sleep(200);
  const recentPresets = await evalJs(`return app.plugins.plugins.omux.sidebars.recentPresetNames;`);
  assert(recentPresets.slice(0, 3).join(",") === "default,tmpB,tmpA", `preset recency order wrong: ${JSON.stringify(recentPresets)}`);
  await pressKey("ArrowDown", "ArrowDown", 40);
  await pressKey("ArrowDown", "ArrowDown", 40);
  await sleep(150);
  const selectedPreset = await evalJs(`return document.querySelector(".suggestion-item.is-selected")?.innerText ?? "";`);
  assert(selectedPreset.includes("tmpA"), `expected tmpA selected before reorder, got ${selectedPreset}`);
  await pressKey("ArrowUp", "ArrowUp", 38, 1);
  await waitFor(async () => {
    const recent = await evalJs(`return app.plugins.plugins.omux.sidebars.recentPresetNames;`);
    return recent.join(",") === "default,tmpA,tmpB" ? recent : null;
  }, 5000, "Alt+ArrowUp reordered recent presets");
  await pressKey("ArrowDown", "ArrowDown", 40, 1);
  await waitFor(async () => {
    const recent = await evalJs(`return app.plugins.plugins.omux.sidebars.recentPresetNames;`);
    return recent.join(",") === "default,tmpB,tmpA" ? recent : null;
  }, 5000, "Alt+ArrowDown reordered recent presets");
  await pressKey("r", "KeyR", 82, 2);
  await waitFor(async () => (await evalJs(`return document.querySelector(".omux-name-input")?.value ?? "";`)) === "tmpA", 5000, "Ctrl+R preset rename modal");
  await evalJs(`const input=document.querySelector(".omux-name-input"); input.value="tmparenamed"; input.dispatchEvent(new Event("input",{bubbles:true})); document.querySelector(".modal-button-container .mod-cta").click(); return true;`);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {names:p.sidebars.presetNames, picker:!!document.querySelector(".prompt-input"), focused:document.activeElement?.classList?.contains("prompt-input")};`);
    return s.names.join(",") === "default,tmparenamed,tmpB" && s.picker && s.focused ? s : null;
  }, 6000, "Ctrl+R renamed focused preset and returned to picker");
  await pressKey("Backspace", "Backspace", 8, 2);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {names:p.sidebars.presetNames, picker:!!document.querySelector(".prompt-input")};`);
    return s.names.join(",") === "default,tmpB" && s.picker ? s : null;
  }, 6000, "Ctrl+Backspace deleted focused preset");
  await pressKey("Escape", "Escape", 27);
  await evalJs(`const p=app.plugins.plugins.omux; await p.sidebars.delete("tmpB"); return true;`);
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.presetNames.join(",");`)) === "default", 5000, "temporary presets cleaned up");
  pass("Picker keyboard actions reorder, rename, and delete focused item", "workspaces + sidebar presets");

  // Command switches to the most recent other workspace.
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.create("journal-test"); await p.workspaces.load("default"); return true;`);
  await waitWorkspace("default");
  await runCommand("omux:workspace:recent");
  await waitWorkspace("journal-test");
  await runCommand("omux:workspace:recent");
  await waitWorkspace("default");
  await evalJs(`await app.plugins.plugins.omux.workspaces.delete("journal-test"); return true;`);
  await waitFor(async () => {
    const names = await evalJs(`return app.plugins.plugins.omux.workspaces.names;`);
    return !names.includes("journal-test") && names.includes("default") && names.includes("research") ? names : null;
  }, 5000, "recent-test workspace cleanup");
  pass("Command switches to most recent workspace", "default <-> journal-test");

  // Scroll and cursor position survive workspace switching.
  await evalJs(`
    const lines = [];
    for (let i = 0; i < 220; i++) lines.push("Line " + i + " with enough text to make the editor scrollable and wrap across the pane width comfortably.");
    const content = lines.join(String.fromCharCode(10));
    let file = app.vault.getAbstractFileByPath("Long.md");
    if (file) await app.vault.modify(file, content); else file = await app.vault.create("Long.md", content);
    const p = app.plugins.plugins.omux;
    await p.workspaces.create("scroll-test");
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(file, { active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise(r => setTimeout(r, 350));
    const ed = leaf.view.editor;
    ed.setCursor({ line: 150, ch: 4 });
    ed.scrollTo(0, 900);
    await new Promise(r => setTimeout(r, 500));
    return true;
  `);
  await waitWorkspace("scroll-test");
  const scrollBefore = await evalJs(`
    const leaf = app.workspace.activeLeaf;
    const view = leaf?.view;
    const eph = leaf?.getEphemeralState?.() ?? {};
    return { file: view?.file?.path ?? null, cursor: eph.cursor, scroll: view?.scroll, domScroll: view?.editor?.cm?.scrollDOM?.scrollTop ?? null };
  `);
  assert(scrollBefore.file === "Long.md" && scrollBefore.cursor?.from?.line === 150 && scrollBefore.cursor?.from?.ch === 4 && scrollBefore.domScroll > 500, `scroll test setup failed: ${JSON.stringify(scrollBefore)}`);
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("default"); return true;`);
  await waitWorkspace("default");
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("scroll-test"); return true;`);
  await sleep(1000);
  const scrollAfter = await evalJs(`
    const leaf = app.workspace.activeLeaf;
    const view = leaf?.view;
    const eph = leaf?.getEphemeralState?.() ?? {};
    return {
      active: app.plugins.plugins.omux.workspaces.activeName,
      file: view?.file?.path ?? null,
      cursor: eph.cursor,
      scroll: view?.scroll,
      domScroll: view?.editor?.cm?.scrollDOM?.scrollTop ?? null,
    };
  `);
  assert(scrollAfter.active === "scroll-test" && scrollAfter.file === "Long.md", `scroll workspace restore failed: ${JSON.stringify(scrollAfter)}`);
  assert(scrollAfter.cursor?.from?.line === 150 && scrollAfter.cursor?.from?.ch === 4, `cursor position not preserved across workspaces: ${JSON.stringify(scrollAfter)}`);
  assert(scrollAfter.domScroll > 500, `scroll position not preserved across workspaces: ${JSON.stringify(scrollAfter)}`);
  pass("Workspace switch preserves scroll and cursor position", JSON.stringify({ before: scrollBefore, after: scrollAfter }));
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("default"); return true;`);
  await waitWorkspace("default");
  await evalJs(`await app.plugins.plugins.omux.workspaces.delete("scroll-test"); return true;`);

  // Stacked tab groups preserve the focused tab across workspace switches (even with shared files).
  const openStackedWorkspace = async (workspaceName, activeFile) => {
    await evalJs(`
      const p = app.plugins.plugins.omux;
      await p.workspaces.create(${JSON.stringify(workspaceName)});
      for (const name of ["Gamma.md", "Alpha.md", "Beta.md"]) {
        const leaf = app.workspace.getLeaf("tab");
        await leaf.openFile(app.vault.getAbstractFileByPath(name), { active: true });
        await new Promise(r => setTimeout(r, 120));
      }
      const leaves = app.workspace.getLeavesOfType("markdown").filter(l => l.getRoot() === app.workspace.rootSplit);
      const target = leaves.find(l => l.view?.file?.path === ${JSON.stringify(activeFile)});
      const tabs = target.parent;
      tabs.setStacked(true);
      await new Promise(r => setTimeout(r, 350));
      app.workspace.setActiveLeaf(target, { focus: true });
      await new Promise(r => setTimeout(r, 450));
      return true;
    `);
    await waitWorkspace(workspaceName);
  };
  const readStackedState = async () => evalJs(`
    const leaf = app.workspace.activeLeaf;
    const tabs = leaf?.parent;
    const children = tabs?.children ?? [];
    return {
      activeName: app.plugins.plugins.omux.workspaces.activeName,
      activeId: leaf?.id ?? null,
      activeFile: leaf?.view?.file?.path ?? null,
      activeIndex: children.indexOf(leaf),
      currentTab: tabs?.currentTab ?? null,
      isStacked: tabs?.isStacked === true,
      childCount: children.length,
      childFiles: children.map(l => l.view?.file?.path ?? null),
    };
  `);
  await openStackedWorkspace("stacked-test", "Alpha.md");
  await evalJs(`
    const leaves = app.workspace.getLeavesOfType("markdown").filter(l => l.getRoot() === app.workspace.rootSplit);
    const beta = leaves.find(l => l.view?.file?.path === "Beta.md");
    if (beta?.view?.editor) beta.view.editor.setCursor({ line: 0, ch: 3 });
    return true;
  `);
  const stackedBefore = await readStackedState();
  assert(stackedBefore.isStacked && stackedBefore.activeFile === "Alpha.md" && stackedBefore.childCount === 3 && stackedBefore.activeIndex === stackedBefore.currentTab, `stacked setup failed: ${JSON.stringify(stackedBefore)}`);
  const stackedIndex = stackedBefore.activeIndex;
  await openStackedWorkspace("stacked-other", "Beta.md");
  const stackedOtherBefore = await readStackedState();
  assert(stackedOtherBefore.isStacked && stackedOtherBefore.activeFile === "Beta.md" && stackedOtherBefore.activeIndex === stackedOtherBefore.currentTab, `second stacked setup failed: ${JSON.stringify(stackedOtherBefore)}`);
  const stackedOtherIndex = stackedOtherBefore.activeIndex;
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("stacked-test"); return true;`);
  await sleep(1000);
  const stackedAfter = await readStackedState();
  assert(stackedAfter.isStacked && stackedAfter.activeFile === "Alpha.md", `stacked focused tab not restored: ${JSON.stringify(stackedAfter)}`);
  assert(stackedAfter.currentTab === stackedIndex && stackedAfter.activeIndex === stackedIndex, `stacked tab index not preserved: expected ${stackedIndex}, got ${JSON.stringify(stackedAfter)}`);
  const inactiveCursor = await evalJs(`
    const leaves = app.workspace.getLeavesOfType("markdown").filter(l => l.getRoot() === app.workspace.rootSplit);
    const beta = leaves.find(l => l.view?.file?.path === "Beta.md");
    return beta?.view?.editor?.getCursor?.() ?? null;
  `);
  assert(inactiveCursor?.line === 0 && inactiveCursor?.ch === 3, `inactive stacked tab cursor not preserved: ${JSON.stringify(inactiveCursor)}`);
  const stackedDom = await evalJs(`
    const tabs = app.workspace.activeLeaf?.parent;
    const root = tabs?.containerEl;
    const headers = [...(root?.querySelectorAll(".workspace-tab-header") ?? [])];
    return {
      headerCount: headers.length,
      childCount: tabs?.children?.length ?? 0,
      innerHeaderCount: root?.querySelectorAll(".workspace-tab-header-container-inner .workspace-tab-header")?.length ?? 0,
      titles: headers.map(h => h.querySelector(".workspace-tab-header-inner-title")?.textContent ?? ""),
    };
  `);
  assert(stackedDom.headerCount === stackedDom.childCount && stackedDom.innerHeaderCount === 0, `stale previous-workspace tab headers left in stacked view: ${JSON.stringify(stackedDom)}`);
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("stacked-other"); return true;`);
  await sleep(1000);
  const stackedOtherAfter = await readStackedState();
  assert(stackedOtherAfter.isStacked && stackedOtherAfter.activeFile === "Beta.md", `second stacked focused tab not restored: ${JSON.stringify(stackedOtherAfter)}`);
  assert(stackedOtherAfter.currentTab === stackedOtherIndex && stackedOtherAfter.activeIndex === stackedOtherIndex, `second stacked tab index not preserved: expected ${stackedOtherIndex}, got ${JSON.stringify(stackedOtherAfter)}`);
  pass("Stacked tab groups preserve the focused tab across workspace switches", JSON.stringify({ stackedTest: { index: stackedAfter.currentTab, file: stackedAfter.activeFile }, stackedOther: { index: stackedOtherAfter.currentTab, file: stackedOtherAfter.activeFile } }));
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("default"); return true;`);
  await waitWorkspace("default");
  await runCommand("omux:go-anywhere:open-picker");
  await setPromptValue("stacked-test");
  const stackedPicker = await waitFor(async () => {
    const state = await evalJs(`
      const wsRow = [...document.querySelectorAll(".omux-go-workspace")].find(r => r.querySelector(".omux-go-label")?.textContent === "stacked-test");
      if (!wsRow) return null;
      const tabs = [...document.querySelectorAll(".omux-go-tab")];
      return {
        workspaceStacked: wsRow.querySelector(".omux-go-stacked")?.textContent ?? "",
        tabStacked: tabs.some(r => r.querySelector(".omux-go-stacked") || /stacked/i.test(r.innerText)),
        tabCount: tabs.length,
      };
    `);
    return state && state.tabCount > 0 ? state : null;
  }, 5000, "stacked marker on workspace row in picker");
  assert(stackedPicker.workspaceStacked === "stacked" && !stackedPicker.tabStacked, `stacked annotation should be on workspace row only: ${JSON.stringify(stackedPicker)}`);
  await pressKey("Escape", "Escape", 27);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "stacked picker closed");
  pass("Go-anywhere picker shows stacked marker on workspace row, not tabs", JSON.stringify(stackedPicker));
  await evalJs(`
    const p = app.plugins.plugins.omux;
    await p.workspaces.delete("stacked-test");
    await p.workspaces.delete("stacked-other");
    return true;
  `);
  await waitFor(async () => {
    const names = await evalJs(`return app.plugins.plugins.omux.workspaces.names;`);
    return !names.includes("stacked-test") && !names.includes("stacked-other") && !names.includes("scroll-test") ? names : null;
  }, 5000, "workspace state test cleanup");

  // Go-anywhere picker: workspaces with their tabs indented underneath.
  await runCommand("omux:go-anywhere:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-go-row").length;`)) > 0, 5000, "go-anywhere rows");
  const goState = await evalJs(`
    const rows = [...document.querySelectorAll(".omux-go-row")];
    const workspaceRow = rows.find(r => r.classList.contains("omux-go-workspace"));
    const tabRow = rows.find(r => r.classList.contains("omux-go-tab"));
    return {
      workspaceCount: rows.filter(r => r.classList.contains("omux-go-workspace")).length,
      tabCount: rows.filter(r => r.classList.contains("omux-go-tab")).length,
      workspaceLabels: rows.filter(r => r.classList.contains("omux-go-workspace")).map(r => r.querySelector(".omux-go-label")?.textContent ?? ""),
      tabLabels: rows.filter(r => r.classList.contains("omux-go-tab")).map(r => r.querySelector(".omux-go-label")?.textContent ?? ""),
      indentWorkspace: workspaceRow ? parseFloat(workspaceRow.style.paddingLeft) : null,
      indentTab: tabRow ? parseFloat(tabRow.style.paddingLeft) : null,
      hasOldFilters: !!document.querySelector(".omux-go-filters"),
      hasOldHeadings: rows.some(r => r.querySelector(".omux-go-heading-badge")),
    };
  `);
  assert(goState.workspaceCount >= 2 && goState.tabCount >= 3, `go-anywhere should list workspaces and tabs: ${JSON.stringify(goState)}`);
  assert(goState.workspaceLabels.includes("default") && goState.workspaceLabels.includes("research"), `go-anywhere workspaces missing: ${JSON.stringify(goState.workspaceLabels)}`);
  assert(goState.tabLabels.includes("Alpha") && goState.tabLabels.includes("Gamma"), `go-anywhere tabs missing: ${JSON.stringify(goState.tabLabels)}`);
  assert(goState.indentTab !== null && goState.indentWorkspace !== null && goState.indentTab > goState.indentWorkspace, `go-anywhere tabs should indent under workspaces: ${JSON.stringify(goState)}`);
  assert(!goState.hasOldFilters && !goState.hasOldHeadings, "go-anywhere should only list workspaces and tabs");
  await evalJs(`
    const row = [...document.querySelectorAll(".omux-go-workspace")].find(r => r.querySelector(".omux-go-label")?.textContent === "research");
    if (row) row.click();
    return true;
  `);
  await waitWorkspace("research");
  await runCommand("omux:go-anywhere:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-go-tab").length;`)) > 0, 5000, "go-anywhere tabs after switch");
  await evalJs(`
    const rows = [...document.querySelectorAll(".omux-go-tab")];
    const row = rows.find(r => r.querySelector(".omux-go-label")?.textContent === "Alpha");
    if (row) row.click();
    return true;
  `);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.workspaces.activeName, file:app.workspace.activeLeaf?.view?.file?.path ?? null};`);
    return s.active === "default" && s.file === "Alpha.md" ? s : null;
  }, 10000, "go-anywhere tab switched workspace and focused tab");
  pass("Go-anywhere picker lists workspaces with indented tabs and opens selected tab", JSON.stringify({ workspaces: goState.workspaceLabels, tabs: goState.tabLabels, indentWorkspace: goState.indentWorkspace, indentTab: goState.indentTab }));

  // Closing the last open tab closes the active workspace and switches to the next one.
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.create("autoclose-test"); return true;`);
  await waitWorkspace("autoclose-test");
  await evalJs(`
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(app.vault.getAbstractFileByPath("Alpha.md"), { active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    return true;
  `);
  await sleep(700);
  await evalJs(`
    const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
    if (leaf) leaf.detach();
    return true;
  `);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.workspaces.activeName,names:p.workspaces.names};`);
    return !s.names.includes("autoclose-test") && s.active !== "autoclose-test" ? s : null;
  }, 8000, "workspace auto-closed after last tab closed");
  pass("Closing the last open tab closes the workspace and switches to the next", await evalJs(`return app.plugins.plugins.omux.workspaces.activeName;`));
  // Status bar UI + presets.
  const sidebar0 = await evalJs(`
    const p = app.plugins.plugins.omux;
    const available = p.sidebars.getAvailablePanes().map(x => x.type);
    const registry = Object.keys(app.viewRegistry.viewByType);
    return {
      hasSidebarControls: !!document.querySelector(".omux-sidebar-controls"),
      workspaceText: document.querySelector(".omux-status-workspace")?.textContent?.trim() ?? "",
      sidebarText: document.querySelector(".omux-status-sidebar")?.textContent?.trim() ?? "",
      active: p.sidebars.activePresetName,
      preset: p.sidebars.getPresetViews("default"),
      available,
      registry,
    };
  `);
  assert(!sidebar0.hasSidebarControls, "sidebar header controls should be removed");
  assert(sidebar0.workspaceText.includes("default") && sidebar0.sidebarText.includes("default"), `status bar items missing: ${JSON.stringify(sidebar0)}`);
  assert(sidebar0.preset.left.length > 0 && sidebar0.preset.right.length > 0, `default preset empty: ${JSON.stringify(sidebar0.preset)}`);
  assert(sidebar0.available.includes("graph") && sidebar0.available.includes("outline"), `available panes missing core views: ${JSON.stringify(sidebar0.available)}`);
  pass("Status bar workspace + sidebar preset items and available panes", JSON.stringify({
    workspace: sidebar0.workspaceText,
    sidebar: sidebar0.sidebarText,
    defaultPreset: sidebar0.preset,
    availableCount: sidebar0.available.length,
  }));

  // Status bar entry right-click submenu opens a rename modal with real mouse events.
  const openRenameFromStatusMenu = async (statusSelector, openLabel, entryName, submenuTitle) => {
    await evalJs(`document.querySelector(${JSON.stringify(statusSelector)}).click(); return true;`);
    await waitFor(async () => (await evalJs(`return [...document.querySelectorAll(".menu > .menu-scroll .menu-item")].some(i => i.querySelector(".menu-item-title")?.textContent?.trim() === ${JSON.stringify(entryName)});`)), 5000, `status menu for ${entryName}`);
    const menuTitles = await evalJs(`return [...document.querySelectorAll(".menu > .menu-scroll .menu-item-title")].map(t => t.textContent.trim());`);
    assert(menuTitles.includes(openLabel), `status menu should include ${openLabel}: ${JSON.stringify(menuTitles)}`);
    await evalJs(`
      const item = [...document.querySelectorAll(".menu > .menu-scroll .menu-item")].find(i => i.querySelector(".menu-item-title")?.textContent?.trim() === ${JSON.stringify(entryName)});
      item.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      return true;
    `);
    await waitFor(async () => (await evalJs(`return [...document.querySelectorAll(".menu-item-title")].some(t => t.textContent.trim() === ${JSON.stringify(submenuTitle)});`)), 5000, `submenu ${submenuTitle}`);
    await evalJs(`
      const items = [...document.querySelectorAll(".menu > .menu-scroll .menu-item")];
      for (const item of items) item.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
      return true;
    `);
    await sleep(350);
    const stillOpen = await evalJs(`return [...document.querySelectorAll(".menu-item-title")].some(t => t.textContent.trim() === ${JSON.stringify(submenuTitle)});`);
    assert(stillOpen, `status submenu closed after hover: ${submenuTitle}`);
    const pos = await evalJs(`
      const menus = [...document.querySelectorAll(".menu")];
      const sub = menus[menus.length - 1];
      const item = [...sub.querySelectorAll(".menu-item")].find(i => i.querySelector(".menu-item-title")?.textContent?.trim() === ${JSON.stringify(submenuTitle)});
      const r = item.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `);
    await realClick(pos.x, pos.y);
    await waitFor(async () => (await evalJs(`return document.querySelector(".omux-name-input")?.value ?? "";`)) === entryName, 5000, `rename modal for ${entryName}`);
    const title = await evalJs(`return document.querySelector(".modal-title")?.textContent ?? "";`);
    await evalJs(`const modal = document.querySelector(".omux-name-input")?.closest(".modal"); if (!modal) throw new Error("modal missing"); modal.querySelector(".modal-button-container button:not(.mod-cta)").click(); return true;`);
    await waitFor(async () => !(await evalJs(`return !!document.querySelector(".omux-name-input");`)), 5000, `rename modal closed for ${entryName}`);
    return title;
  };
  const wsRenameTitle = await openRenameFromStatusMenu(".omux-status-workspace", "Open Workspace Picker…", "default", "Rename workspace…");
  const presetRenameTitle = await openRenameFromStatusMenu(".omux-status-sidebar", "Open Sidebar Picker…", "default", "Rename sidebar preset…");
  assert(wsRenameTitle.includes("Rename workspace") && presetRenameTitle.includes("Rename sidebar preset"), `status bar rename modal titles wrong: ${JSON.stringify({ wsRenameTitle, presetRenameTitle })}`);
  pass("Status bar right-click submenu Rename opens workspace and sidebar preset modals", JSON.stringify({ wsRenameTitle, presetRenameTitle }));

  // Create side preset "work" from current sidebars through picker fallback.
  await runCommand("omux:sidebar:open-preset-picker");
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "sidebar preset picker");
  await setPromptValue("work");
  await sleep(200);
  const presetHint = await evalJs(`return [...document.querySelectorAll(".suggestion-item")].map(e => e.innerText.trim()).find(t => t.includes('Create sidebar preset "work"')) ?? "";`);
  assert(presetHint.includes('Create sidebar preset "work"'), `preset fallback suggestion: ${presetHint}`);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName === "work";`)), 5000, "work preset active");
  pass("Sidebar preset picker fallback creates preset", JSON.stringify(presetHint));

  // Add graph pane: pane picker command -> side picker (recent side first).
  const focusBeforePane = await evalJs(`
    const leaf = app.workspace.activeLeaf;
    return { id: leaf?.id ?? "", type: leaf?.getViewState?.().type ?? "", main: leaf?.getRoot() === app.workspace.rootSplit };
  `);
  await runCommand("omux:pane:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelector(".prompt-input")?.placeholder?.includes("sidebar pane") ?? false;`)), 5000, "pane picker");
  await setPromptValue("graph");
  await sleep(300);
  const paneSuggestions = await evalJs(`return [...document.querySelectorAll(".suggestion-item")].map(e => e.innerText.replace(/\\n/g, " | "));`);
  assert(paneSuggestions.some((t) => /Graph view/i.test(t)), `graph not in pane picker: ${JSON.stringify(paneSuggestions)}`);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => (await evalJs(`return document.querySelector(".prompt-input")?.placeholder?.includes("which sidebar") ?? false;`)), 5000, "side picker");
  const sideChoices = await evalJs(`return [...document.querySelectorAll(".suggestion-item")].map(e => e.innerText.trim());`);
  assert(sideChoices[0]?.includes("Right sidebar"), `recent side should be first: ${JSON.stringify(sideChoices)}`);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => {
    const state = await evalJs(`const p=app.plugins.plugins.omux; return {right:p.sidebars.getPresetViews("work").right, leaves:app.workspace.getLeavesOfType("graph").length};`);
    return state.right.includes("graph") && state.leaves > 0 ? state : null;
  }, 10000, "graph pane added to work preset");
  const workPresetWithGraph = await evalJs(`return app.plugins.plugins.omux.sidebars.getPresetViews("work");`);
  const focusAfterPane = await evalJs(`
    const leaf = app.workspace.activeLeaf;
    return { id: leaf?.id ?? "", type: leaf?.getViewState?.().type ?? "", main: leaf?.getRoot() === app.workspace.rootSplit };
  `);
  assert(focusAfterPane.id === focusBeforePane.id && focusAfterPane.type === focusBeforePane.type && focusAfterPane.main, `picking a pane should keep focus on the note: before=${JSON.stringify(focusBeforePane)} after=${JSON.stringify(focusAfterPane)}`);
  pass("Add pane picker -> side picker (most recent side first)", JSON.stringify({ right: workPresetWithGraph.right, sideChoices, focus: focusAfterPane.type }));

  // Side recency updates after adding to a side; focus stays on the note.
  const focusBeforeOutline = await evalJs(`const leaf=app.workspace.activeLeaf; return {id:leaf?.id??"", type:leaf?.getViewState?.().type??""};`);
  await evalJs(`await app.plugins.plugins.omux.sidebars.addPane("left", "outline"); return true;`);
  const focusAfterOutline = await evalJs(`const leaf=app.workspace.activeLeaf; return {id:leaf?.id??"", type:leaf?.getViewState?.().type??""};`);
  assert(focusAfterOutline.id === focusBeforeOutline.id && focusAfterOutline.type === focusBeforeOutline.type && focusAfterOutline.type !== "outline", `adding a pane should keep focus on the note, got ${JSON.stringify(focusAfterOutline)}`);
  const recency = await evalJs(`return app.plugins.plugins.omux.sidebars.getOrderedSides();`);
  assert(recency[0] === "left", `side recency did not update: ${JSON.stringify(recency)}`);
  pass("Side picker order follows most recent add", JSON.stringify(recency));

  // Unique Sidebar Panes: picking an existing pane focuses it instead of creating a duplicate.
  const uniqueOn = await evalJs(`const p=app.plugins.plugins.omux; return {enabled:p.sidebars.getUniqueSidebarPanes(), order:p.sidebars.getOrderedSides()};`);
  assert(uniqueOn.enabled && uniqueOn.order[0] === "left", `unique setting/recency wrong: ${JSON.stringify(uniqueOn)}`);
  const focusBeforeUnique = await evalJs(`const leaf=app.workspace.activeLeaf; return {id:leaf?.id??"", type:leaf?.getViewState?.().type??""};`);
  const pickedExisting = await evalJs(`
    const p = app.plugins.plugins.omux;
    const handled = await p.sidebars.pickOrFocusPane("graph");
    const leaf = app.workspace.activeLeaf;
    return {
      handled,
      preset: p.sidebars.activePresetName,
      right: p.sidebars.getPresetViews("work").right,
      graphLeaves: app.workspace.getLeavesOfType("graph").length,
      activeId: leaf?.id ?? "",
      activeType: leaf?.getViewState?.().type ?? "",
    };
  `);
  assert(pickedExisting.handled && pickedExisting.preset === "work" && pickedExisting.right.join(",") === "graph" && pickedExisting.graphLeaves === 1 && pickedExisting.activeId === focusBeforeUnique.id, `existing pane should be revealed without duplicate or focus change: ${JSON.stringify({ pickedExisting, focusBeforeUnique })}`);

  const pickedOtherPreset = await evalJs(`
    const p = app.plugins.plugins.omux;
    const handled = await p.sidebars.pickOrFocusPane("file-explorer");
    const leaf = app.workspace.activeLeaf;
    return {
      handled,
      preset: p.sidebars.activePresetName,
      activeId: leaf?.id ?? "",
      activeType: leaf?.getViewState?.().type ?? "",
      workTabs: p.sidebars.getPresetViews("work"),
    };
  `);
  assert(pickedOtherPreset.handled && pickedOtherPreset.preset === "default" && pickedOtherPreset.activeId === focusBeforeUnique.id, `pane in another preset should select that preset without changing note focus: ${JSON.stringify({ pickedOtherPreset, focusBeforeUnique })}`);
  assert(pickedOtherPreset.workTabs.left.join(",") === "outline" && pickedOtherPreset.workTabs.right.join(",") === "graph", `work preset changed unexpectedly: ${JSON.stringify(pickedOtherPreset.workTabs)}`);

  await evalJs(`await app.plugins.plugins.omux.sidebars.setUniqueSidebarPanes(false); return true;`);
  const offHandled = await evalJs(`return await app.plugins.plugins.omux.sidebars.pickOrFocusPane("graph");`);
  assert(offHandled === false, "disabled unique panes should allow adding a duplicate");
  await evalJs(`await app.plugins.plugins.omux.sidebars.setUniqueSidebarPanes(true); return true;`);
  await switchSidebarPresetViaStatusBar("work");
  pass("Unique Sidebar Panes focuses existing pane / switches to preset with pane", JSON.stringify({ pickedExisting, pickedOtherPreset: { ...pickedOtherPreset, workTabs: undefined } }));

  // Switch sidebar presets via status bar click picker -> graph removed/restored.
  await switchSidebarPresetViaStatusBar("default");
  const sDefault = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName, graphs:app.workspace.getLeavesOfType("graph").length};`);
  assert(sDefault.graphs === 0, `default sidebar preset should remove graph: ${JSON.stringify(sDefault)}`);
  await switchSidebarPresetViaStatusBar("work");
  const sWork = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName, graphs:app.workspace.getLeavesOfType("graph").length};`);
  assert(sWork.graphs > 0, `work sidebar preset should restore graph: ${JSON.stringify(sWork)}`);
  pass("Status bar sidebar picker switches presets both ways", "default -> no graph; work -> graph restored");

  // Next/previous sidebar preset commands cycle.
  await runCommand("omux:sidebar:next");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName === "default";`)), 8000, "sidebar:next -> default");
  await runCommand("omux:sidebar:previous");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName === "work";`)), 8000, "sidebar:previous -> work");
  pass("Next/previous sidebar preset commands cycle", "work -> default -> work");

  // Alternating next/previous sidebar cycles always apply the matching live preset.
  const sidebarCycleParity = await evalJs(`
    const p = app.plugins.plugins.omux;
    const names = p.sidebars.presetNames;
    const liveTypes = (node) => {
      if (!node) return [];
      if (node.type === "leaf") return [node.view?.getViewType?.() ?? ""];
      return (node.children ?? []).flatMap((child) => liveTypes(child));
    };
    const snapshot = () => {
      const active = p.sidebars.activePresetName;
      const expected = p.sidebars.getPresetViews(active);
      return {
        active,
        ok: JSON.stringify(liveTypes(app.workspace.leftSplit)) === JSON.stringify(expected.left)
          && JSON.stringify(liveTypes(app.workspace.rightSplit)) === JSON.stringify(expected.right),
        left: liveTypes(app.workspace.leftSplit),
        right: liveTypes(app.workspace.rightSplit),
        expected,
      };
    };
    const start = p.sidebars.activePresetName;
    const sequentialDeltas = [1, -1, 1, 1, -1, 1, -1];
    const log = [];
    let idx = names.indexOf(start);
    for (const delta of sequentialDeltas) {
      await p.sidebars.cycle(delta);
      idx = (idx + delta + names.length) % names.length;
      const snap = snapshot();
      log.push({ delta, expectedName: names[idx], ...snap });
      if (snap.active !== names[idx] || !snap.ok) break;
    }
    await p.sidebars.select("work");
    const rapidDeltas = [1, -1, 1, 1, -1];
    await Promise.all(rapidDeltas.map((delta) => p.sidebars.cycle(delta)));
    let rapidIndex = names.indexOf("work");
    for (const delta of rapidDeltas) rapidIndex = (rapidIndex + delta + names.length) % names.length;
    const rapidSnap = snapshot();
    const result = {
      names,
      log,
      sequentialOk: log.length === sequentialDeltas.length && log.every((entry) => entry.active === entry.expectedName && entry.ok),
      rapidExpected: names[rapidIndex],
      rapidOk: rapidSnap.active === names[rapidIndex] && rapidSnap.ok,
      rapidSnap,
    };
    await p.sidebars.select("work");
    return result;
  `);
  assert(sidebarCycleParity.sequentialOk, `sidebar next/previous drifted or did not apply live layout: ${JSON.stringify(sidebarCycleParity)}`);
  assert(sidebarCycleParity.rapidOk, `rapid sidebar next/previous did not apply live layout: ${JSON.stringify(sidebarCycleParity)}`);
  pass("Alternating and rapid sidebar next/previous cycles apply the right live preset", JSON.stringify({ names: sidebarCycleParity.names, rapidExpected: sidebarCycleParity.rapidExpected }));

  // Decoupling: switching workspaces keeps active sidebar preset (graph stays).
  const workspaceBefore = await evalJs(`return app.plugins.plugins.omux.workspaces.activeName;`);
  await runCommand("omux:workspace:next");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.workspaces.activeName !== ${JSON.stringify(workspaceBefore)};`)), 5000, "workspace switch for sidebar decouple");
  await sleep(500);
  const decoupled = await evalJs(`const p=app.plugins.plugins.omux; return {sidebar:p.sidebars.activePresetName, graphs:app.workspace.getLeavesOfType("graph").length, workspace:p.workspaces.activeName};`);
  assert(decoupled.sidebar === "work" && decoupled.graphs > 0, `sidebar not decoupled from workspace switch: ${JSON.stringify(decoupled)}`);
  pass("Sidebar configuration survives workspace switching", JSON.stringify(decoupled));

  // Auto-sync native sidebar edits into active preset.
  await evalJs(`const leaves=app.workspace.getLeavesOfType("graph"); for (const l of leaves) l.detach(); return true;`);
  await waitFor(async () => {
    const p = await evalJs(`return app.plugins.plugins.omux.sidebars.getPresetViews("work");`);
    return !p.right.includes("graph") ? p : null;
  }, 5000, "preset autosync after native detach");
  const synced = await evalJs(`return app.plugins.plugins.omux.sidebars.getPresetViews("work");`);
  assert(!synced.right.includes("graph"), `work preset still has graph: ${JSON.stringify(synced)}`);
  pass("Native sidebar edits auto-save into active preset", JSON.stringify(synced));

  // Data persisted in plugin data.json?
  const dataJson = JSON.parse(fs.readFileSync(path.join(pluginDir, "data.json"), "utf8"));
  assert(dataJson.sidebars?.presets?.work && dataJson.sidebars?.presets?.default, `data.json missing presets: ${JSON.stringify(dataJson)}`);
  pass("Plugin data.json persists sidebar presets", JSON.stringify(Object.keys(dataJson.sidebars.presets)));

  await evalJs(`await app.plugins.plugins.omux.sidebars.addPane("right", "backlink"); return true;`);

  // Right-only layout: left sidebar can be empty while right keeps panes.
  const detachedLeft = await evalJs(`
    const ws = app.workspace;
    const leaves = [];
    ws.iterateLeaves(ws.leftSplit, (leaf) => { leaves.push(leaf); });
    for (const leaf of leaves) leaf.detach();
    return leaves.length;
  `);
  assert(detachedLeft > 0, "expected left sidebar leaves to detach");
  await waitFor(async () => {
    const p = await evalJs(`return app.plugins.plugins.omux.sidebars.getPresetViews("work");`);
    return p.left.length === 0 ? p : null;
  }, 5000, "work preset saved with empty left sidebar");
  await switchSidebarPresetViaStatusBar("default");
  await waitFor(async () => {
    const s = await evalJs(`
      const ws = app.workspace;
      const p = app.plugins.plugins.omux;
      let left = 0;
      ws.iterateLeaves(ws.leftSplit, () => { left += 1; });
      return { active: p.sidebars.activePresetName, left };
    `);
    return s.active === "default" && s.left > 0 ? s : null;
  }, 8000, "default preset restores left sidebar");
  await switchSidebarPresetViaStatusBar("work");
  await waitFor(async () => {
    const s = await evalJs(`
      const ws = app.workspace;
      const p = app.plugins.plugins.omux;
      let left = 0;
      let right = 0;
      ws.iterateLeaves(ws.leftSplit, () => { left += 1; });
      ws.iterateLeaves(ws.rightSplit, () => { right += 1; });
      return { active: p.sidebars.activePresetName, left, right };
    `);
    return s.active === "work" && s.left === 0 && s.right > 0 ? s : null;
  }, 8000, "work preset with right-only sidebar applied");
  pass("Right-only preset works (empty left sidebar, right panes intact)", "left=0, right>0");

  // Structural persistence: split/tab groups, duplicate panes, order, and currentTab.
  await evalJs(`await app.plugins.plugins.omux.sidebars.create("complex"); return true;`);
  await evalJs(`
    const mkId = () => Math.random().toString(16).slice(2, 18).padEnd(16, "0");
    const leaf = (type) => ({ id: mkId(), type: "leaf", state: { type, state: {} } });
    const tabs = (types, currentTab) => ({ id: mkId(), type: "tabs", children: types.map(leaf), ...(currentTab ? { currentTab } : {}) });
    const cur = app.workspace.getLayout();
    const next = JSON.parse(JSON.stringify(cur));
    next.left = { id: mkId(), type: "split", direction: "horizontal", width: cur.left?.width ?? 300, children: [tabs(["file-explorer", "bookmarks"], 1)] };
    next.right = { id: mkId(), type: "split", direction: "horizontal", width: cur.right?.width ?? 300, children: [tabs(["outline", "search", "search"], 2), tabs(["bookmarks", "outline"], 1)] };
    await app.workspace.changeLayout(next);
    return true;
  `);
  await sleep(900);
  const complexPreset = await evalJs(`
    const p = app.plugins.plugins.omux.sidebars.getPreset("complex");
    return p && {
      leftGroups: p.left?.children?.length,
      leftTabs: p.left?.children?.[0]?.children?.map((c) => c.viewType),
      leftCurrentTab: p.left?.children?.[0]?.currentTab,
      rightGroups: p.right?.children?.length,
      rightTabs0: p.right?.children?.[0]?.children?.map((c) => c.viewType),
      rightTabs0Current: p.right?.children?.[0]?.currentTab,
      rightTabs1: p.right?.children?.[1]?.children?.map((c) => c.viewType),
      rightTabs1Current: p.right?.children?.[1]?.currentTab,
    };
  `);
  assert(complexPreset.leftGroups === 1 && complexPreset.leftTabs.join(",") === "file-explorer,bookmarks" && complexPreset.leftCurrentTab === 1, `complex left not captured: ${JSON.stringify(complexPreset)}`);
  assert(complexPreset.rightGroups === 2 && complexPreset.rightTabs0.join(",") === "outline,search,search" && complexPreset.rightTabs0Current === 2 && complexPreset.rightTabs1.join(",") === "bookmarks,outline" && complexPreset.rightTabs1Current === 1, `complex right not captured: ${JSON.stringify(complexPreset)}`);

  // Switch away to default and back to complex via status bar picker; verify structure restores.
  await switchSidebarPresetViaStatusBar("default");
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName, groups:app.workspace.getLayout().right?.children?.length};`);
    return s.groups === 1 ? s : null;
  }, 8000, "complex -> default");
  await switchSidebarPresetViaStatusBar("complex");
  const restoredComplex = await waitFor(async () => {
    const s = await evalJs(`
      const p=app.plugins.plugins.omux;
      const w=app.workspace.getLayout();
      const typesOf=(node)=>node?.children?.map((c)=>c?.state?.type ?? c?.viewType) ?? [];
      return {
        active:p.sidebars.activePresetName,
        leftGroups:w.left?.children?.length,
        leftTabs:typesOf(w.left?.children?.[0]),
        leftCurrent:w.left?.children?.[0]?.currentTab,
        rightGroups:w.right?.children?.length,
        rightTabs0:typesOf(w.right?.children?.[0]),
        rightCurrent0:w.right?.children?.[0]?.currentTab,
        rightTabs1:typesOf(w.right?.children?.[1]),
        rightCurrent1:w.right?.children?.[1]?.currentTab,
      };
    `);
    return s.active === "complex" && s.rightGroups === 2 && s.rightTabs0.join(",") === "outline,search,search" && s.rightCurrent0 === 2 && s.rightTabs1.join(",") === "bookmarks,outline" && s.rightCurrent1 === 1 ? s : null;
  }, 10000, "complex structure restored");
  assert(restoredComplex.leftGroups === 1 && restoredComplex.leftTabs.join(",") === "file-explorer,bookmarks" && restoredComplex.leftCurrent === 1, `complex left not restored: ${JSON.stringify(restoredComplex)}`);
  pass("Sidebar preset persists splits, tab groups, duplicates, order, and currentTab", JSON.stringify(restoredComplex));

  // Reference-conformance checks: active sidebar leaf follows target leaf identity,
  // old active leaves never override target currentTab, and sidebar operations serialize.
  const focusPresetSetup = await evalJs(`
    const p = app.plugins.plugins.omux;
    const mkLeaf = (viewType) => ({ type: "leaf", viewType });
    const mkTree = (views, currentTab) => ({
      left: null,
      right: {
        type: "split",
        direction: "horizontal",
        children: [{
          type: "tabs",
          ...(currentTab ? { currentTab } : {}),
          children: views.map(mkLeaf),
        }],
      },
    });
    p.state.sidebars.presets["focus-a"] = mkTree(["outline", "file-properties"], 0);
    p.state.sidebars.presets["focus-b"] = mkTree(["outline", "file-properties"], 1);
    p.state.sidebars.presets["focus-c"] = mkTree(["bookmarks", "outline"], 0);
    await p.sidebars.select("focus-a");
    if (app.workspace.rightSplit.collapsed) app.workspace.rightSplit.expand?.();
    const ws = app.workspace;
    const outline = ws.getLeavesOfType("outline").find((leaf) => leaf.getRoot() === ws.rightSplit);
    if (!outline) throw new Error("outline sidebar leaf missing");
    ws.setActiveLeaf(outline, { focus: true });
    return { active: p.sidebars.activePresetName, focused: ws.activeLeaf?.view?.getViewType?.() ?? ws.activeLeaf?.getViewState?.().type ?? "" };
  `);
  assert(focusPresetSetup.active === "focus-a" && focusPresetSetup.focused === "outline", `focus setup wrong: ${JSON.stringify(focusPresetSetup)}`);

  const focusSwitch = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const types = (root) => {
      const out = [];
      const walk = (node) => {
        if (!node) return;
        if (node.type === "leaf") { out.push(node.view?.getViewType?.() ?? ""); return; }
        for (const child of node.children ?? []) walk(child);
      };
      walk(root);
      return out;
    };
    const rightLeaves = () => (ws.getLeavesOfType("outline")
      .concat(ws.getLeavesOfType("file-properties"), ws.getLeavesOfType("bookmarks"))
      .filter((leaf) => leaf.getRoot() === ws.rightSplit));
    const visibleRight = () => rightLeaves()
      .filter((leaf) => typeof leaf.isVisible === "function" ? leaf.isVisible() : leaf.containerEl?.style?.display !== "none")
      .map((leaf) => leaf.getViewType?.() ?? leaf.view?.getViewType?.() ?? "")
      .sort();
    await p.sidebars.select("focus-b");
    const activeAfterB = ws.activeLeaf;
    const resultB = {
      activePreset: p.sidebars.activePresetName,
      activeType: activeAfterB?.getViewType?.() ?? activeAfterB?.view?.getViewType?.() ?? "",
      activeInRight: activeAfterB?.getRoot?.() === ws.rightSplit,
      visibleRight: visibleRight(),
      currentTab: p.sidebars.getPreset("focus-b").right.children[0].currentTab,
    };
    await p.sidebars.select("focus-c");
    const activeAfterC = ws.activeLeaf;
    const resultC = {
      activePreset: p.sidebars.activePresetName,
      activeType: activeAfterC?.getViewType?.() ?? activeAfterC?.view?.getViewType?.() ?? "",
      activeInRight: activeAfterC?.getRoot?.() === ws.rightSplit,
      rightTypes: types(ws.rightSplit),
      visibleRight: visibleRight(),
    };
    const mainLeaf = ws.getLeavesOfType("markdown").find((leaf) => leaf.getRoot() === ws.rootSplit);
    ws.setActiveLeaf(mainLeaf, { focus: true });
    const mainId = mainLeaf.id;
    await p.sidebars.select("focus-a");
    const resultMain = {
      activePreset: p.sidebars.activePresetName,
      sameMain: ws.activeLeaf?.id === mainId && ws.activeLeaf?.getRoot?.() === ws.rootSplit,
      activeType: ws.activeLeaf?.view?.getViewType?.() ?? "",
      visibleRight: visibleRight(),
    };
    return { resultB, resultC, resultMain };
  `);
  assert(focusSwitch.resultB.activePreset === "focus-b" && focusSwitch.resultB.activeType === "file-properties" && focusSwitch.resultB.activeInRight && focusSwitch.resultB.visibleRight.join(",") === "file-properties", `sidebar switch with focused sidebar leaf did not activate target tab: ${JSON.stringify(focusSwitch)}`);
  assert(focusSwitch.resultC.activePreset === "focus-c" && focusSwitch.resultC.activeType === "bookmarks" && focusSwitch.resultC.activeInRight && focusSwitch.resultC.rightTypes.join(",") === "bookmarks,outline" && focusSwitch.resultC.visibleRight.join(",") === "bookmarks", `sidebar switch with detached old active did not activate target tab: ${JSON.stringify(focusSwitch)}`);
  assert(focusSwitch.resultMain.activePreset === "focus-a" && focusSwitch.resultMain.sameMain && focusSwitch.resultMain.visibleRight.join(",") === "outline", `sidebar switch stole main focus: ${JSON.stringify(focusSwitch)}`);
  pass("Sidebar switches track target leaf/currentTab and preserve focus", JSON.stringify(focusSwitch));

  const concurrentSidebar = await evalJs(`
    const p = app.plugins.plugins.omux;
    const host = p.sidebars.host;
    const original = host.applySidebarPreset;
    let calls = 0;
    host.applySidebarPreset = async function(preset) {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return original.call(this, preset);
    };
    try {
      const first = p.sidebars.select("focus-c");
      const second = p.sidebars.select("focus-b");
      const [firstOk, secondOk] = await Promise.all([first, second]);
      const tree = p.state.sidebars.presets["focus-b"].right;
      const ws = app.workspace;
      const visible = ws.getLeavesOfType("file-properties").filter((leaf) => leaf.getRoot() === ws.rightSplit && leaf.isVisible?.()).length;
      return {
        firstOk,
        secondOk,
        calls,
        active: p.sidebars.activePresetName,
        currentTab: tree.children[0].currentTab,
        visible,
        activeType: ws.activeLeaf?.view?.getViewType?.() ?? "",
      };
    } finally {
      host.applySidebarPreset = original;
    }
  `);
  assert(concurrentSidebar.firstOk && concurrentSidebar.secondOk && concurrentSidebar.active === "focus-b" && concurrentSidebar.calls === 2 && concurrentSidebar.currentTab === 1 && concurrentSidebar.visible === 1, `overlapping sidebar selects were not serialized/applied correctly: ${JSON.stringify(concurrentSidebar)}`);
  pass("Overlapping sidebar selects are serialized and applied in order", JSON.stringify(concurrentSidebar));

  const hudFailure = await evalJs(`
    const p = app.plugins.plugins.omux;
    const host = p.sidebars.host;
    const original = host.applySidebarPreset;
    const before = p.sidebars.activePresetName;
    host.applySidebarPreset = async () => false;
    try {
      await p.cycleSidebar(1);
      const el = document.querySelector(".omux-navigation-hud");
      return {
        before,
        after: p.sidebars.activePresetName,
        visible: !!el?.classList?.contains("is-visible"),
        live: app.workspace.getLeavesOfType("file-properties").filter((leaf) => leaf.getRoot() === app.workspace.rightSplit && leaf.isVisible?.()).length,
      };
    } finally {
      host.applySidebarPreset = original;
    }
  `);
  assert(hudFailure.before === "focus-b" && hudFailure.after === "focus-b" && hudFailure.visible === false && hudFailure.live === 1, `failed sidebar cycle left predictive HUD or changed live preset: ${JSON.stringify(hudFailure)}`);
  pass("Failed sidebar cycle retracts HUD and leaves active/live preset unchanged", JSON.stringify(hudFailure));

  await evalJs(`
    const p = app.plugins.plugins.omux;
    await p.sidebars.select("complex");
    for (const name of ["focus-a", "focus-b", "focus-c"]) await p.sidebars.delete(name);
    return true;
  `);
  await waitFor(async () => {
    const result = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName,names:p.sidebars.presetNames};`);
    return result.active === "complex" && !result.names.some((name) => name.startsWith("focus-")) ? result : null;
  }, 8000, "focus presets cleaned up");

  await switchSidebarPresetViaStatusBar("work");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName === "work";`)), 8000, "restore work preset before shutdown tests");

  // Native disable/enable keeps workspaces intact.
  await evalJs(`await app.plugins.disablePlugin("omux"); return true;`);
  await sleep(500);
  const wsAfterDisable = await readJsonFile("workspaces.json");
  assert(wsAfterDisable?.workspaces?.default && wsAfterDisable?.workspaces?.research, `workspaces lost on disable: ${JSON.stringify(wsAfterDisable && Object.keys(wsAfterDisable.workspaces))}`);
  await evalJs(`await app.plugins.enablePlugin("omux"); return true;`);
  const readyAgain = await waitForPluginReady();
  assert(readyAgain.workspaces.includes("default") && readyAgain.workspaces.includes("research"), `workspaces lost after re-enable: ${JSON.stringify(readyAgain.workspaces)}`);
  pass("Disable/enable plugin keeps workspaces intact", JSON.stringify({ workspaces: readyAgain.workspaces, active: readyAgain.active }));

  // Restart app: native restore + workspace state preserved.
  stopObsidian();
  await sleep(500);
  copyPlugin(VAULT);
  startObsidian();
  await waitFor(async () => fs.existsSync(path.join(rt, ".obsidian-cli.sock")), 30000, "Obsidian restart CLI socket");
  await sleep(400);
  await waitFor(async () => { try { return cli(["version"]).includes("1.16"); } catch { return false; } }, 30000, "Obsidian restart CLI");
  const restored = await waitForPluginReady();
  assert(restored.workspaces.includes("default") && restored.workspaces.includes("research"), `workspaces missing after restart: ${JSON.stringify(restored.workspaces)}`);
  assert(restored.sidebars.active === "work", `sidebar preset not restored: ${restored.sidebars.active}`);
  pass("Restart restores active workspace and sidebar preset", JSON.stringify({ active: restored.active, workspaces: restored.workspaces, sidebar: restored.sidebars.active }));

  // Unified picker: base go anywhere, symbol modes, backspace, symbols hint, actions, pane picker customs.
  const breadcrumb = async () => evalJs(`return document.querySelector(".omux-picker-breadcrumb-path")?.textContent ?? "";`);
  const closePrompt = async () => {
    await evalJs(`document.querySelector(".prompt-input")?.focus(); return true;`);
    await pressKey("Escape", "Escape", 27);
    await waitFor(async () => !(await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "prompt closed");
  };
  await runCommand("omux:go-anywhere:open-picker");
  await waitFor(async () => (await breadcrumb()).includes("base - go anywhere"), 5000, "base picker breadcrumb");
  const baseMode = await evalJs(`
    return {
      breadcrumb: document.querySelector(".omux-picker-breadcrumb-path")?.textContent ?? "",
      symbols: [...document.querySelectorAll(".omux-picker-symbol")].map(e => ({
        symbol: e.querySelector(".omux-picker-symbol-char")?.textContent ?? "",
        label: e.querySelector(".omux-picker-symbol-label")?.textContent ?? "",
      })),
      workspaces: document.querySelectorAll(".omux-go-workspace").length,
      tabs: document.querySelectorAll(".omux-go-tab").length,
      presets: document.querySelectorAll(".omux-go-sidebar-preset").length,
      panes: document.querySelectorAll(".omux-go-sidebar-pane").length,
      instructions: document.querySelector(".prompt-instructions")?.innerText ?? "",
      closeOpacity: (() => {
        const close = document.querySelector(".omux-workspace-close");
        return close ? getComputedStyle(close).opacity : null;
      })(),
    };
  `);
  assert(baseMode.breadcrumb === "base - go anywhere" && baseMode.workspaces > 0 && baseMode.tabs > 0 && baseMode.presets > 0 && baseMode.panes > 0, `unified base go anywhere rows wrong: ${JSON.stringify(baseMode)}`);
  assert(baseMode.symbols.map((entry) => entry.symbol).join("") === ">@!", `available base picker symbols should be at far right of picker text: ${JSON.stringify(baseMode.symbols)}`);
  assert(baseMode.symbols.every((entry) => entry.label && !/\s/.test(entry.label)), `picker symbol annotations should be one word: ${JSON.stringify(baseMode.symbols)}`);
  assert(baseMode.instructions.includes("sort: recent") && baseMode.instructions.includes("reorder") && baseMode.instructions.includes("rename") && baseMode.instructions.includes("delete"), `base go anywhere should include picker binds: ${baseMode.instructions}`);
  assert(baseMode.closeOpacity === "0", `row close x should stay hidden until hover: ${baseMode.closeOpacity}`);
  await setPromptValue("Gamma");
  const searchFocus = await waitFor(async () => {
    const state = await evalJs(`
      const selected = document.querySelector(".suggestion-item.is-selected");
      return {
        selectedClasses: selected?.className ?? "",
        selectedLabel: selected?.querySelector(".omux-go-label")?.textContent ?? "",
        workspaceRows: [...document.querySelectorAll(".omux-go-workspace")].map(r => r.querySelector(".omux-go-label")?.textContent ?? ""),
      };
    `);
    return state.selectedClasses.includes("omux-go-tab") && state.selectedLabel === "Gamma" ? state : null;
  }, 5000, "search focuses matching tab over context workspace row");
  assert(searchFocus.workspaceRows.includes("research"), `matching tab search should keep parent workspace row visible: ${JSON.stringify(searchFocus)}`);
  await setPromptValue("");
  await setPromptValue("@");
  await waitFor(async () => (await breadcrumb()) === "base - @ workspace", 5000, "workspace trigger");
  const workspaceMode = await evalJs(`return {
    value: document.querySelector(".prompt-input")?.value ?? "x",
    workspaces: document.querySelectorAll(".omux-workspace-row").length,
    tabs: document.querySelectorAll(".omux-go-tab").length,
    symbols: [...document.querySelectorAll(".omux-picker-symbol")].map(e => ({
      symbol: e.querySelector(".omux-picker-symbol-char")?.textContent ?? "",
      label: e.querySelector(".omux-picker-symbol-label")?.textContent ?? "",
    })),
  };`);
  assert(workspaceMode.value === "" && workspaceMode.workspaces > 0 && workspaceMode.tabs > 0, `workspace mode wrong: ${JSON.stringify(workspaceMode)}`);
  assert(workspaceMode.symbols.length === 1 && workspaceMode.symbols[0].symbol === "#" && workspaceMode.symbols[0].label === "workspaces", `workspace mode should offer nested workspaces-only symbol: ${JSON.stringify(workspaceMode.symbols)}`);
  await setPromptValue("#");
  await waitFor(async () => (await breadcrumb()) === "base - @ workspace - # workspaces only", 5000, "workspaces-only trigger nested under workspace");
  const workspaceOnlyMode = await evalJs(`return { value: document.querySelector(".prompt-input")?.value ?? "x", workspaces: document.querySelectorAll(".omux-workspace-row").length, tabs: document.querySelectorAll(".omux-go-tab").length, presets: document.querySelectorAll(".omux-preset-row").length, panes: document.querySelectorAll(".omux-go-sidebar-pane").length };`);
  assert(workspaceOnlyMode.value === "" && workspaceOnlyMode.workspaces > 0 && workspaceOnlyMode.tabs === 0 && workspaceOnlyMode.presets === 0 && workspaceOnlyMode.panes === 0, `workspaces only mode wrong: ${JSON.stringify(workspaceOnlyMode)}`);
  await pressKey("Backspace", "Backspace", 8);
  await waitFor(async () => (await breadcrumb()) === "base - @ workspace" && (await evalJs(`return document.querySelectorAll(".omux-go-tab").length;`)) > 0, 5000, "backspace pops workspaces-only to workspace");
  await pressKey("Backspace", "Backspace", 8);
  await waitFor(async () => (await breadcrumb()) === "base - go anywhere", 5000, "backspace pops workspace mode to base");
  await setPromptValue("!");
  await waitFor(async () => (await breadcrumb()) === "base - ! sidebar", 5000, "sidebar trigger");
  const sidebarMode = await evalJs(`return {
    value: document.querySelector(".prompt-input")?.value ?? "x",
    presets: document.querySelectorAll(".omux-preset-row").length,
    panes: document.querySelectorAll(".omux-go-sidebar-pane").length,
    symbols: [...document.querySelectorAll(".omux-picker-symbol")].map(e => ({
      symbol: e.querySelector(".omux-picker-symbol-char")?.textContent ?? "",
      label: e.querySelector(".omux-picker-symbol-label")?.textContent ?? "",
    })),
  };`);
  assert(sidebarMode.value === "" && sidebarMode.presets > 0 && sidebarMode.panes > 0, `sidebar mode wrong: ${JSON.stringify(sidebarMode)}`);
  assert(sidebarMode.symbols.length === 1 && sidebarMode.symbols[0].symbol === "$" && sidebarMode.symbols[0].label === "individual", `sidebar mode should offer individual pane symbol: ${JSON.stringify(sidebarMode.symbols)}`);
  await setPromptValue("$");
  await waitFor(async () => (await breadcrumb()) === "base - ! sidebar - $ individual", 5000, "individual pane trigger nested under sidebar");
  const individualMode = await evalJs(`return { value: document.querySelector(".prompt-input")?.value ?? "x", panes: document.querySelectorAll(".omux-pane-row").length, placeholder: document.querySelector(".prompt-input")?.placeholder ?? "", symbols: document.querySelectorAll(".omux-picker-symbol").length };`);
  assert(individualMode.value === "" && individualMode.panes > 0 && individualMode.placeholder.includes("sidebar pane") && individualMode.symbols === 0, `individual pane mode wrong: ${JSON.stringify(individualMode)}`);
  await pressKey("Backspace", "Backspace", 8);
  await waitFor(async () => (await breadcrumb()) === "base - ! sidebar", 5000, "backspace pops individual pane mode to sidebar");
  await pressKey("Backspace", "Backspace", 8);
  await waitFor(async () => (await breadcrumb()) === "base - go anywhere", 5000, "backspace pops sidebar mode to base");
  await setPromptValue(">");
  await waitFor(async () => (await breadcrumb()) === "base - > omux actions", 5000, "actions trigger");
  const actionsState = await evalJs(`return { value: document.querySelector(".prompt-input")?.value ?? "x", count: document.querySelectorAll(".omux-action-row").length, text: [...document.querySelectorAll(".omux-action-row")].map(e=>e.innerText.trim()) };`);
  assert(actionsState.value === "" && actionsState.count > 0 && actionsState.text.includes("Next Workspace") && actionsState.text.includes("Open Sidebar…") && actionsState.text.includes("New Sidebar Preset…") && actionsState.text.includes("Commands…"), `omux actions mode wrong: ${JSON.stringify(actionsState)}`);
  await pressKey("Backspace", "Backspace", 8);
  await waitFor(async () => (await breadcrumb()) === "base - go anywhere", 5000, "backspace pops actions mode");
  await closePrompt();
  await runCommand("omux:commands");
  await waitFor(async () => (await breadcrumb()) === "base - > omux actions", 5000, "omux:commands opens actions mode");
  await closePrompt();
  const keybindSetting = await evalJs(`
    const p = app.plugins.plugins.omux;
    const before = p.getPickerKeybind("delete");
    await p.setPickerKeybind("delete", "alt-x");
    const changed = p.getPickerKeybind("delete");
    return { before, changed };
  `);
  assert(keybindSetting.before === "ctrl-backspace" && keybindSetting.changed === "alt-x", `picker keybind setting did not update: ${JSON.stringify(keybindSetting)}`);
  await runCommand("omux:go-anywhere:open-picker");
  const changedInstructions = await waitFor(async () => {
    const text = await evalJs(`return document.querySelector(".prompt-instructions")?.innerText ?? "";`);
    return text.includes("alt x") && !text.includes("ctrl ⌫") ? text : null;
  }, 5000, "cursor keybind instructions reflect configured delete binding");
  await closePrompt();
  await evalJs(`await app.plugins.plugins.omux.setPickerKeybind("delete", "ctrl-backspace"); return true;`);
  const settingsSubmenu = await evalJs(`
    const setting = app.setting;
    setting.openTabById("omux");
    await new Promise((resolve) => setTimeout(resolve, 250));
    const scope = setting.modalEl ?? document;
    const details = scope.querySelector(".omux-settings-submenu");
    const selects = details
      ? [...details.querySelectorAll("select")].filter((select) => !select.classList.contains("is-measuring"))
      : [];
    const state = {
      exists: !!details,
      summary: details?.querySelector("summary")?.textContent ?? "",
      selectCount: selects.length,
      deleteOptions: selects[2] ? [...selects[2].options].map((option) => option.textContent) : [],
      deleteValue: selects[2]?.value ?? "",
    };
    setting.close();
    return state;
  `);
  assert(settingsSubmenu.exists && settingsSubmenu.summary === "Picker keybinds" && settingsSubmenu.selectCount === 5, `settings picker keybinds submenu wrong: ${JSON.stringify(settingsSubmenu)}`);
  assert(settingsSubmenu.deleteOptions.includes("Alt+X") && settingsSubmenu.deleteOptions.includes("Ctrl+Backspace") && settingsSubmenu.deleteValue === "ctrl-backspace", `delete keybind options/default wrong: ${JSON.stringify(settingsSubmenu)}`);
  const beforeSearchRoute = await evalJs(`
    const p = app.plugins.plugins.omux;
    const activeSidebar = p.sidebars.activePresetName;
    return {
      activeSidebar,
      activeWs: p.workspaces.activeName,
      target: p.sidebars.findPresetWithPane("search", activeSidebar) ?? "",
      activeHasSearch: p.sidebars.presetHasType(p.sidebars.getPreset(activeSidebar), "search"),
    };
  `);
  assert(beforeSearchRoute.activeSidebar === "work" && !beforeSearchRoute.activeHasSearch && beforeSearchRoute.target, `search route test setup wrong: ${JSON.stringify(beforeSearchRoute)}`);
  await runCommand("global-search:open");
  const searchRouted = await waitFor(async () => {
    const state = await evalJs(`
      const p = app.plugins.plugins.omux;
      const leaf = app.workspace.activeLeaf;
      return {
        activeSidebar: p.sidebars.activePresetName,
        activeWs: p.workspaces.activeName,
        activeView: leaf?.view?.getViewType?.() ?? leaf?.getViewType?.() ?? "",
        searchLeaves: app.workspace.getLeavesOfType("search").length,
        workHasSearch: p.sidebars.presetHasType(p.sidebars.getPreset("work"), "search"),
      };
    `);
    return state.activeSidebar === beforeSearchRoute.target && state.activeView === "search" ? state : null;
  }, 10000, "global search opens in preset containing Search");
  assert(searchRouted.activeWs === beforeSearchRoute.activeWs && searchRouted.searchLeaves >= 1 && !searchRouted.workHasSearch, `search shortcut mutated active preset or workspace: ${JSON.stringify({ beforeSearchRoute, searchRouted })}`);
  await evalJs(`await app.plugins.plugins.omux.sidebars.select("work"); return true;`);
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName;`)) === "work", 8000, "restore work sidebar after search route");
  pass("Global search shortcut opens Search in the preset containing it without mutating the active preset", JSON.stringify({ from: beforeSearchRoute.activeSidebar, to: searchRouted.activeSidebar, activeView: searchRouted.activeView, workspace: searchRouted.activeWs }));
  pass("Unified picker supports base/actions/workspace/sidebar/workspace-preset/individual modes with symbols and backspace breadcrumbs", JSON.stringify({ base: { symbols: baseMode.symbols, closeOpacity: baseMode.closeOpacity }, searchFocus, keybindSetting, keybindSubmenu: { summary: settingsSubmenu.summary, selectCount: settingsSubmenu.selectCount, deleteOptions: settingsSubmenu.deleteOptions, deleteValue: settingsSubmenu.deleteValue }, workspaceMode, workspaceOnlyMode, sidebarMode, individualMode, actions: { count: actionsState.count }, changedInstructions: changedInstructions.split("\n").slice(-3) }));

  // Picker tab actions: Alt+Up/Down moves tabs across workspaces; row x closes tab or deletes workspace.
  await evalJs(`
    const p = app.plugins.plugins.omux;
    if (!app.vault.getAbstractFileByPath("TabOne.md")) await app.vault.create("TabOne.md", "# TabOne\\n");
    if (!app.vault.getAbstractFileByPath("TabTwo.md")) await app.vault.create("TabTwo.md", "# TabTwo\\n");
    await p.workspaces.create("pick-a");
    const leafA = app.workspace.getLeaf("tab");
    await leafA.openFile(app.vault.getAbstractFileByPath("TabOne.md"), { active: true });
    await p.workspaces.create("pick-b");
    const leafB = app.workspace.getLeaf("tab");
    await leafB.openFile(app.vault.getAbstractFileByPath("TabTwo.md"), { active: true });
    await p.workspaces.load("research");
    return true;
  `);
  await waitWorkspace("research");
  const tempTabs = await evalJs(`const p=app.plugins.plugins.omux; return {a:p.workspaces.getTabs("pick-a").map(t=>t.title), b:p.workspaces.getTabs("pick-b").map(t=>t.title)};`);
  assert(tempTabs.a.join(",") === "TabOne" && tempTabs.b.join(",") === "TabTwo", `temp tab workspaces setup failed: ${JSON.stringify(tempTabs)}`);
  await evalJs(`await app.plugins.plugins.omux.setPickerKeybind("delete", "alt-x"); return true;`);
  await runCommand("omux:go-anywhere:open-picker");
  await setPromptValue("@");
  await waitFor(async () => (await breadcrumb()) === "base - @ workspace", 5000, "workspace mode for tab actions");
  const selectTabRow = async (label) => {
    for (let i = 0; i < 40; i += 1) {
      const current = await evalJs(`return document.querySelector(".suggestion-item.is-selected.omux-go-tab .omux-go-label")?.textContent ?? "";`);
      if (current === label) return;
      await pressKey("ArrowDown", "ArrowDown", 40);
    }
    throw new Error(`could not select tab row ${label}`);
  };
  await selectTabRow("TabOne");
  await pressKey("ArrowUp", "ArrowUp", 38, 1);
  await waitFor(async () => {
    const state = await evalJs(`const p=app.plugins.plugins.omux; return {a:p.workspaces.getTabs("pick-a").map(t=>t.title), b:p.workspaces.getTabs("pick-b").map(t=>t.title)};`);
    return state.a.length === 0 && state.b.join(",") === "TabOne,TabTwo" ? state : null;
  }, 8000, "Alt+Up moved tab into previous workspace");
  const movedSelected = await evalJs(`return document.querySelector(".suggestion-item.is-selected.omux-go-tab .omux-go-label")?.textContent ?? "";`);
  assert(movedSelected === "TabOne", `moved tab should stay selected: ${movedSelected}`);
  await pressKey("ArrowDown", "ArrowDown", 40, 1);
  await waitFor(async () => {
    const titles = await evalJs(`const p=app.plugins.plugins.omux; return p.workspaces.getTabs("pick-b").map(t=>t.title);`);
    return titles.join(",") === "TabTwo,TabOne" ? titles : null;
  }, 8000, "Alt+Down reordered tab after next tab");
  const selectedAfterMove = await evalJs(`return document.querySelector(".suggestion-item.is-selected.omux-go-tab .omux-go-label")?.textContent ?? "";`);
  assert(selectedAfterMove === "TabOne", `tab should still be selected before x: ${selectedAfterMove}`);
  await pressKey("x", "KeyX", 88, 1);
  await waitFor(async () => {
    const titles = await evalJs(`const p=app.plugins.plugins.omux; return p.workspaces.getTabs("pick-b").map(t=>t.title);`);
    return titles.join(",") === "TabTwo" ? titles : null;
  }, 8000, "Alt+X closed selected tab");
  await setPromptValue("pick-a");
  await waitFor(async () => (await evalJs(`return document.querySelector(".suggestion-item.is-selected.omux-workspace-row")?.innerText.includes("pick-a") ?? false;`)), 5000, "pick-a workspace selected");
  await evalJs(`document.querySelector(".suggestion-item.is-selected.omux-workspace-row .omux-workspace-close")?.click(); return true;`);
  await waitFor(async () => {
    const names = await evalJs(`return app.plugins.plugins.omux.workspaces.names;`);
    return !names.includes("pick-a") ? names : null;
  }, 8000, "workspace row x deleted workspace");
  await closePrompt();
  await evalJs(`const p=app.plugins.plugins.omux; await p.setPickerKeybind("delete", "ctrl-backspace"); if (p.workspaces.names.includes("pick-b")) await p.workspaces.delete("pick-b"); await p.workspaces.load("research"); return true;`);
  await waitWorkspace("research");
  pass("Picker Alt+Up/Down moves tabs across workspaces; Alt+X override closes tab, row x deletes workspace", JSON.stringify({ moved: "TabOne", remainingPickB: "TabTwo" }));

  // Pane picker mode: recency sort + Alt+Up/Down reorder, no rename/delete.
  await runCommand("omux:pane:open-picker");
  await waitFor(async () => (await breadcrumb()) === "base - ! sidebar - $ individual", 5000, "pane picker initial mode");
  const paneModeState = async () => evalJs(`
    const p = app.plugins.plugins.omux;
    const recent = p.sidebars.getOrderedAvailablePanes("recent");
    return {
      recent: recent.map((pane) => pane.label),
      recentTypes: recent.map((pane) => pane.type),
      alpha: p.sidebars.getOrderedAvailablePanes("alphabetical").map((pane) => pane.label),
      rows: [...document.querySelectorAll(".suggestion-item")].map((el) => el.innerText.trim()).filter(Boolean),
      instructions: document.querySelector(".prompt-instructions")?.innerText ?? "",
      storedRecency: p.state.paneRecency ?? null,
    };
  `);
  const paneStart = await paneModeState();
  assert(paneStart.instructions.includes("sort: recent") && paneStart.instructions.includes("reorder"), `pane picker should show sort/reorder hints: ${paneStart.instructions}`);
  assert(!/rename|delete/i.test(paneStart.instructions), `pane picker instructions should not mention rename/delete: ${paneStart.instructions}`);
  assert(paneStart.rows[0] === paneStart.recent[0], `pane picker default should use recent order: ${JSON.stringify(paneStart)}`);
  await pressKey("e", "KeyE", 69, 1);
  await waitFor(async () => {
    const s = await paneModeState();
    return s.rows[0] === s.alpha[0] ? s : null;
  }, 5000, "pane picker Alt+E alphabetical sort");
  await pressKey("e", "KeyE", 69, 1);
  await waitFor(async () => {
    const s = await paneModeState();
    return s.rows[0] === s.recent[0] ? s : null;
  }, 5000, "pane picker Alt+E recent sort");
  const paneBeforeMove = await paneModeState();
  assert(paneBeforeMove.recent.length >= 2, `pane picker needs at least two panes: ${JSON.stringify(paneBeforeMove)}`);
  const [firstPaneLabel, firstPaneType] = [paneBeforeMove.recent[0], paneBeforeMove.recentTypes[0]];
  const secondPaneType = paneBeforeMove.recentTypes[1];
  const secondPaneLabel = paneBeforeMove.recent[1];
  await pressKey("ArrowDown", "ArrowDown", 40);
  await pressKey("ArrowUp", "ArrowUp", 38, 1);
  await waitFor(async () => {
    const s = await paneModeState();
    return s.recentTypes[0] === secondPaneType && s.rows[0] === secondPaneLabel ? s : null;
  }, 5000, "pane picker Alt+Up reorder");
  await closePrompt();
  pass("Pane picker follows picker conventions with recent/alphabetical sort and Alt+Up/Down reorder, no rename/delete", JSON.stringify({ before: [firstPaneType, secondPaneType], afterFirst: secondPaneLabel, sortHints: true }));

  // Navigation HUD: workspace + sidebar cycling, geometry, settings toggle.
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.create("hud-test"); await p.workspaces.load("research"); return true;`);
  await waitWorkspace("research");
  const readHud = async () => evalJs(`
    const el = document.querySelector(".omux-navigation-hud");
    if (!el) return null;
    const root = app.workspace.rootSplit?.containerEl;
    const r = el.getBoundingClientRect();
    const m = root?.getBoundingClientRect();
    const prev = el.querySelector(".omux-navigation-hud-previous");
    const cur = el.querySelector(".omux-navigation-hud-current");
    const next = el.querySelector(".omux-navigation-hud-next");
    const colorOf = (name) => {
      const probe = document.createElement("div");
      probe.style.color = "var(" + name + ")";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const backgroundColorOf = (name) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(" + name + ")";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    };
    const radiusProbe = document.createElement("div");
    radiusProbe.style.borderRadius = "var(--radius-m)";
    document.body.appendChild(radiusProbe);
    const outerRadius = getComputedStyle(radiusProbe).borderRadius;
    radiusProbe.remove();
    return {
      kind: el.dataset.kind ?? "",
      prev: prev?.textContent ?? "",
      current: cur?.textContent ?? "",
      next: next?.textContent ?? "",
      prevClass: prev?.className ?? "",
      currentClass: cur?.className ?? "",
      nextClass: next?.className ?? "",
      centerDiff: r && m ? Math.abs((r.left + r.width / 2) - (m.left + m.width / 2)) : null,
      bottomDiff: r && m ? Math.abs((m.bottom - 96) - r.bottom) : null,
      currentColor: cur ? getComputedStyle(cur).color : null,
      prevColor: prev ? getComputedStyle(prev).color : null,
      nextColor: next ? getComputedStyle(next).color : null,
      accentColor: colorOf("--text-accent"),
      normalColor: colorOf("--text-normal"),
      faintColor: colorOf("--text-faint"),
      containerBackground: getComputedStyle(el).backgroundColor,
      primaryBackground: backgroundColorOf("--background-primary"),
      prevBackground: prev ? getComputedStyle(prev).backgroundColor : null,
      currentBackground: cur ? getComputedStyle(cur).backgroundColor : null,
      nextBackground: next ? getComputedStyle(next).backgroundColor : null,
      borderRadius: getComputedStyle(el).borderRadius,
      outerRadius,
    };
  `);
  await runCommand("omux:workspace:next");
  const hudNext = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "workspace" && s.current === "hud-test" ? s : null;
  }, 5000, "workspace next HUD");
  assert(hudNext.prev === "research" && hudNext.current === "hud-test" && hudNext.next === "default", `workspace HUD labels wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.currentClass.includes("is-current") && hudNext.prevClass.includes("is-exited"), `workspace HUD classes wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.centerDiff !== null && hudNext.centerDiff <= 2 && hudNext.bottomDiff !== null && hudNext.bottomDiff <= 2, `HUD geometry wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.currentColor === hudNext.accentColor, `HUD current should use accent: ${JSON.stringify(hudNext)}`);
  assert(hudNext.prevColor === hudNext.faintColor, `HUD exited row should use deeper/faint text: ${JSON.stringify(hudNext)}`);
  assert(hudNext.nextColor === hudNext.normalColor, `HUD next row should use normal primary text: ${JSON.stringify(hudNext)}`);
  assert(hudNext.containerBackground === hudNext.primaryBackground, `HUD container should use the theme background: ${JSON.stringify(hudNext)}`);
  const rowBackgrounds = [hudNext.prevBackground, hudNext.currentBackground, hudNext.nextBackground];
  assert(rowBackgrounds.every((bg) => bg === "rgba(0, 0, 0, 0)" || bg === "transparent"), `HUD rows should have no separate backgrounds: ${JSON.stringify(hudNext)}`);
  assert(hudNext.borderRadius === hudNext.outerRadius, `HUD outer rounding should use next radius step: ${JSON.stringify(hudNext)}`);
  const immediate = await evalJs(`
    const p = app.plugins.plugins.omux;
    window.__omuxOriginalLoad = p.workspaces.load;
    p.workspaces.load = async function(name) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return window.__omuxOriginalLoad.call(this, name);
    };
    void p.cycleWorkspace(1);
    const el = document.querySelector(".omux-navigation-hud.is-visible");
    const first = {
      visible: !!el,
      kind: el?.dataset.kind ?? "",
      current: el?.querySelector(".omux-navigation-hud-current")?.textContent ?? "",
      activeName: p.workspaces.activeName,
      node: el ?? null,
    };
    window.__omuxHudNode = el;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stillVisible = !!document.querySelector(".omux-navigation-hud.is-visible");
    const sameNode = window.__omuxHudNode === document.querySelector(".omux-navigation-hud");
    const transition = getComputedStyle(document.querySelector(".omux-navigation-hud")).transitionDuration;
    return { ...first, node: undefined, stillVisible, sameNode, transition };
  `);
  assert(immediate.visible && immediate.kind === "workspace" && immediate.current === "default" && immediate.activeName === "hud-test", `HUD should appear immediately before load completes: ${JSON.stringify(immediate)}`);
  assert(immediate.stillVisible === false && immediate.sameNode === true, `HUD should fade out after 400ms and reuse one element: ${JSON.stringify(immediate)}`);
  assert(immediate.transition === "0.1s", `HUD out animation should be 100ms: ${JSON.stringify(immediate)}`);
  await waitWorkspace("default", 15000);
  await evalJs(`const p=app.plugins.plugins.omux; p.workspaces.load = window.__omuxOriginalLoad; await p.workspaces.load("hud-test"); return true;`);
  await waitWorkspace("hud-test");
  const repeatResult = await evalJs(`
    const p = app.plugins.plugins.omux;
    const original = p.workspaces.load;
    window.__omuxRepeatOriginalLoad = original;
    p.workspaces.load = async function(name) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return original.call(this, name);
    };
    void p.cycleWorkspace(1);
    void p.cycleWorkspace(1);
    return true;
  `);
  void repeatResult;
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.workspaces.activeName;`)) === "research", 10000, "two rapid workspace next hits processed");
  const repeatState = await evalJs(`
    const p = app.plugins.plugins.omux;
    p.workspaces.load = window.__omuxRepeatOriginalLoad;
    const el = document.querySelector(".omux-navigation-hud");
    return {
      active: p.workspaces.activeName,
      current: el?.querySelector(".omux-navigation-hud-current")?.textContent ?? "",
      previous: el?.querySelector(".omux-navigation-hud-previous")?.textContent ?? "",
    };
  `);
  assert(repeatState.active === "research" && repeatState.current === "research" && repeatState.previous === "default", `second rapid workspace next hit should not be dropped: ${JSON.stringify(repeatState)}`);
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("hud-test"); return true;`);
  await waitWorkspace("hud-test");
  await runCommand("omux:workspace:previous");
  const hudPrev = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "workspace" && s.current === "research" && s.prev === "default" && s.next === "hud-test" ? s : null;
  }, 5000, "workspace previous HUD");
  assert(hudPrev.nextClass.includes("is-exited"), `workspace previous HUD exited row wrong: ${JSON.stringify(hudPrev)}`);
  assert(hudPrev.nextColor === hudPrev.faintColor && hudPrev.prevColor === hudPrev.normalColor, `workspace previous HUD text colors wrong: ${JSON.stringify(hudPrev)}`);
  await runCommand("omux:sidebar:next");
  const hudSidebarNext = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "sidebar" && s.prev === "work" && s.current === "complex" ? s : null;
  }, 5000, "sidebar next HUD");
  assert(hudSidebarNext.next === "default" && hudSidebarNext.prevClass.includes("is-exited"), `sidebar HUD labels wrong: ${JSON.stringify(hudSidebarNext)}`);
  await runCommand("omux:sidebar:previous");
  const hudSidebarPrev = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "sidebar" && s.prev === "default" && s.current === "work" && s.next === "complex" ? s : null;
  }, 5000, "sidebar previous HUD");
  assert(hudSidebarPrev.nextClass.includes("is-exited"), `sidebar previous HUD exited row wrong: ${JSON.stringify(hudSidebarPrev)}`);
  pass("Navigation HUD appears immediately, sits 96px above main workspace, uses theme background, accent/primary/faint text, and no row backgrounds", JSON.stringify({ workspace: { prev: hudNext.prev, current: hudNext.current, next: hudNext.next, centerDiff: hudNext.centerDiff, bottomDiff: hudNext.bottomDiff, immediate: immediate.current }, sidebar: { prev: hudSidebarNext.prev, current: hudSidebarNext.current, next: hudSidebarNext.next } }));

  await evalJs(`await app.plugins.plugins.omux.setNavigationHudEnabled(false); return true;`);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".omux-navigation-hud.is-visible");`)), 5000, "HUD hidden after disabling");
  const hudDisabled = await evalJs(`
    const p = app.plugins.plugins.omux;
    void p.cycleWorkspace(1);
    const visible = !!document.querySelector(".omux-navigation-hud.is-visible");
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { enabled: p.getNavigationHudEnabled(), visible };
  `);
  assert(hudDisabled.enabled === false && hudDisabled.visible === false, `HUD toggle should suppress HUD: ${JSON.stringify(hudDisabled)}`);
  await waitWorkspace("hud-test");
  await evalJs(`await app.plugins.plugins.omux.setNavigationHudEnabled(true); return true;`);
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.load("research"); await p.workspaces.delete("hud-test"); return true;`);
  await waitFor(async () => (await evalJs(`const p=app.plugins.plugins.omux; return !p.workspaces.names.includes("hud-test") && p.workspaces.activeName === "research" && p.getNavigationHudEnabled();`)), 5000, "HUD test cleanup");
  pass("Navigation HUD has a settings toggle that suppresses it", JSON.stringify(hudDisabled));

  // Mobile emulation: Obsidian dev:mobile reloads the UI with Platform.isMobile.
  const desktopPresetsBefore = await evalJs(`return JSON.parse(JSON.stringify(app.plugins.plugins.omux.state.sidebars.presets));`);
  const mobileOnOut = cli(["dev:mobile", "on"]);
  assert(/Mobile emulation/.test(mobileOnOut), `dev:mobile on failed: ${mobileOnOut}`);
  await sleep(2500);
  await waitFor(async () => { try { return cli(["version"]).includes("1.16"); } catch { return false; } }, 30000, "CLI after mobile emulation reload");
  await waitForPlatformMode(true);
  await sleep(500);
  const treeTypes = (node) => {
    if (!node) return [];
    if (node.type === "leaf") return [node.viewType];
    if (Array.isArray(node.children)) return node.children.flatMap(treeTypes);
    return [];
  };
  const mobileSnapshot = async () => evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const liveTypes = (root) => {
      const out = [];
      ws.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() === root) out.push(leaf.view?.getViewType?.() ?? "");
      });
      return out;
    };
    return {
      emulate: document.body.classList.contains("emulate-mobile"),
      activePreset: p.sidebars.activePresetName,
      mobilePreset: p.state.sidebars.mobile,
      presets: p.state.sidebars.presets,
      drawerType: ws.leftSplit?.type ?? "",
      leftLive: liveTypes(ws.leftSplit),
      rightLive: liveTypes(ws.rightSplit),
      commands: app.commands.listCommands().filter(c => c.id.startsWith("omux:")).map(c => c.id).sort(),
      status: !!document.querySelector(".omux-status-workspace"),
      sidebarControls: !!document.querySelector(".omux-sidebar-controls"),
      activeWorkspace: p.workspaces.activeName,
      hudEnabled: p.getNavigationHudEnabled(),
    };
  `);
  const mobileInitial = await mobileSnapshot();
  assert(mobileInitial.emulate && mobileInitial.activePreset === "mobile" && mobileInitial.drawerType === "mobile-drawer", `mobile mode state wrong: ${JSON.stringify(mobileInitial)}`);
  assert(mobileInitial.leftLive.length > 0 && mobileInitial.rightLive.length > 0, `mobile drawers should have panes: ${JSON.stringify(mobileInitial)}`);
  assert(JSON.stringify(treeTypes(mobileInitial.mobilePreset?.left)) === JSON.stringify(mobileInitial.leftLive), `mobile left preset not captured: ${JSON.stringify(mobileInitial)}`);
  assert(JSON.stringify(treeTypes(mobileInitial.mobilePreset?.right)) === JSON.stringify(mobileInitial.rightLive), `mobile right preset not captured: ${JSON.stringify(mobileInitial)}`);
  assert(JSON.stringify(mobileInitial.presets) === JSON.stringify(desktopPresetsBefore), "mobile mode must not alter desktop presets");
  assert(JSON.stringify(mobileInitial.commands) === JSON.stringify(["omux:commands", "omux:go-anywhere:open-picker", "omux:workspace:close", "omux:workspace:move-tab", "omux:workspace:new", "omux:workspace:next", "omux:workspace:open-picker", "omux:workspace:previous", "omux:workspace:recent", "omux:workspace:rename"]), `mobile commands wrong: ${JSON.stringify(mobileInitial.commands)}`);
  assert(mobileInitial.status === false && mobileInitial.sidebarControls === false, "mobile status/sidebar controls should stay hidden");
  pass("Mobile emulation keeps mobile preset, workspace commands, and no desktop sidebar UI", JSON.stringify({ activePreset: mobileInitial.activePreset, left: mobileInitial.leftLive, right: mobileInitial.rightLive, activeWorkspace: mobileInitial.activeWorkspace }));

  const removedMobile = await evalJs(`
    const ws = app.workspace;
    const leaves = [];
    ws.iterateAllLeaves((leaf) => {
      if (leaf.getRoot() === ws.rightSplit) leaves.push(leaf);
    });
    const target = ws.rightSplit.children?.[ws.rightSplit.currentTab ?? 0] ?? leaves[0];
    const type = target.view?.getViewType?.() ?? "";
    target.detach();
    return { removedType: type, remaining: leaves.length - 1 };
  `);
  await waitFor(async () => {
    const s = await mobileSnapshot();
    return !s.rightLive.includes(removedMobile.removedType) ? s : null;
  }, 5000, "mobile drawer native edit");
  await sleep(350);
  const mobileAfterEdit = await mobileSnapshot();
  assert(!treeTypes(mobileAfterEdit.mobilePreset?.right).includes(removedMobile.removedType), `mobile preset did not auto-save native drawer edit: ${JSON.stringify(mobileAfterEdit.mobilePreset)}`);
  assert(JSON.stringify(mobileAfterEdit.presets) === JSON.stringify(desktopPresetsBefore), "mobile drawer edit must not alter desktop presets");
  const persistedMobileAfterEdit = JSON.parse(fs.readFileSync(path.join(pluginDir, "data.json"), "utf8")).sidebars?.mobile;
  assert(!treeTypes(persistedMobileAfterEdit?.right).includes(removedMobile.removedType), "mobile preset auto-save was not persisted");

  const driftTarget = mobileAfterEdit.rightLive[0];
  assert(driftTarget, "no remaining mobile right pane to drift");
  await evalJs(`await app.plugins.disablePlugin("omux"); return true;`);
  await sleep(500);
  const drift = await evalJs(`
    const ws = app.workspace;
    const leaves = [];
    ws.iterateAllLeaves((leaf) => {
      if (leaf.getRoot() === ws.rightSplit) leaves.push(leaf);
    });
    const target = leaves.find((leaf) => (leaf.view?.getViewType?.() ?? "") === ${JSON.stringify(driftTarget)}) ?? leaves[0];
    const type = target.view?.getViewType?.() ?? "";
    target.detach();
    return { driftType: type };
  `);
  await sleep(350);
  await evalJs(`await app.plugins.enablePlugin("omux"); return true;`);
  await waitForPlatformMode(true);
  const mobileReapplied = await waitFor(async () => {
    const s = await mobileSnapshot();
    return s.rightLive.includes(drift.driftType) ? s : null;
  }, 10000, "mobile preset re-applied after enable");
  assert(!mobileReapplied.rightLive.includes(removedMobile.removedType), `mobile preset reapply should not restore the earlier detached pane: ${JSON.stringify(mobileReapplied)}`);
  assert(JSON.stringify(mobileReapplied.presets) === JSON.stringify(desktopPresetsBefore), "mobile preset reapply must not alter desktop presets");
  pass("Mobile native drawer edits auto-save and saved mobile preset re-applies on enable", JSON.stringify({ removed: removedMobile.removedType, restored: drift.driftType, right: mobileReapplied.rightLive }));

  const mobileBeforeSwitch = await mobileSnapshot();
  await runCommand("omux:workspace:next");
  await waitFor(async () => {
    const s = await mobileSnapshot();
    return s.activeWorkspace !== mobileBeforeSwitch.activeWorkspace ? s : null;
  }, 8000, "mobile workspace switch");
  await sleep(400);
  const mobileAfterSwitch = await mobileSnapshot();
  assert(mobileAfterSwitch.activePreset === "mobile" && JSON.stringify(mobileAfterSwitch.leftLive) === JSON.stringify(mobileBeforeSwitch.leftLive) && JSON.stringify(mobileAfterSwitch.rightLive) === JSON.stringify(mobileBeforeSwitch.rightLive), `mobile workspace switch changed sidebar panes: ${JSON.stringify({ before: mobileBeforeSwitch, after: mobileAfterSwitch })}`);
  pass("Mobile workspace switching preserves reserved sidebar panes", JSON.stringify({ active: mobileAfterSwitch.activeWorkspace, right: mobileAfterSwitch.rightLive }));

  const mobilePresetSaved = JSON.parse(JSON.stringify((await mobileSnapshot()).mobilePreset));
  const mobileOffOut = cli(["dev:mobile", "off"]);
  assert(/Mobile emulation/.test(mobileOffOut), `dev:mobile off failed: ${mobileOffOut}`);
  await sleep(2500);
  await waitFor(async () => { try { return cli(["version"]).includes("1.16"); } catch { return false; } }, 30000, "CLI after desktop emulation reload");
  await waitForPlatformMode(false);
  await sleep(500);
  const desktopAfterMobile = await evalJs(`
    const p = app.plugins.plugins.omux;
    return {
      emulate: document.body.classList.contains("emulate-mobile"),
      activePreset: p.sidebars.activePresetName,
      presets: p.state.sidebars.presets,
      mobilePreset: p.state.sidebars.mobile,
      commands: app.commands.listCommands().filter(c => c.id.startsWith("omux:")).map(c => c.id).sort(),
      status: !!document.querySelector(".omux-status-workspace"),
    };
  `);
  assert(desktopAfterMobile.emulate === false && desktopAfterMobile.activePreset === "work", `desktop mode not restored: ${JSON.stringify(desktopAfterMobile)}`);
  assert(JSON.stringify(desktopAfterMobile.presets) === JSON.stringify(desktopPresetsBefore), "desktop presets changed after mobile emulation");
  assert(JSON.stringify(desktopAfterMobile.mobilePreset) === JSON.stringify(mobilePresetSaved), "mobile preset changed on returning to desktop");
  assert(desktopAfterMobile.commands.includes("omux:sidebar:open-preset-picker") && desktopAfterMobile.commands.includes("omux:pane:open-picker") && desktopAfterMobile.status === true, `desktop commands/status not restored: ${JSON.stringify(desktopAfterMobile)}`);
  pass("Leaving mobile emulation restores desktop UI and keeps desktop and mobile presets separate", JSON.stringify({ activePreset: desktopAfterMobile.activePreset, mobilePresetLeft: treeTypes(desktopAfterMobile.mobilePreset?.left).length, mobilePresetRight: treeTypes(desktopAfterMobile.mobilePreset?.right).length }));

  fs.copyFileSync(logPath, path.join(ARTIFACTS, "obsidian-e2e.log"));
  console.log(`\nE2E OK (${results.length} checks, ${MODE}). Artifacts in ${path.relative(ROOT, ARTIFACTS)}/`);
} catch (err) {
  console.error(`E2E FAILED: ${err?.stack || err}`);
  try {
    if (child) {
      const ui = await evalJs(`return [...document.querySelectorAll(".modal, .prompt, .notice, .menu")].map(e => e.innerText).slice(0, 12);`);
      console.error("Visible UI text:", JSON.stringify(ui));
      await evalJs(`return {mode: app.plugins.plugins.omux ? "plugin" : "no-plugin", errors: true};`).catch(() => {});
      const shot = await screenshot("failure.png");
      console.error("Screenshot:", shot);
    }
  } catch {}
  console.error("Temp dir kept for debugging:", tmp);
  process.exitCode = 1;
} finally {
  stopObsidian();
  if (!process.exitCode && fs.existsSync(tmp)) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
