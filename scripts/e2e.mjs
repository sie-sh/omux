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
        active: p?.sessions?.activeName ?? "",
        sessions: p?.sessions?.names ?? [],
        sidebars: p?.state?.sidebars ?? null,
      };
    `);
    return state.exists && state.initialized && state.sessions.length > 0 && state.sidebars?.active ? state : null;
  }, 30000, "Omux plugin initialized");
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
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, `statusbar sidebar picker for ${name}`);
  await setPromptValue(name);
  await sleep(250);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => {
    const s = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sidebars.activePresetName, text:document.querySelector(".omux-status-sidebar")?.textContent ?? ""};`);
    return s.active === name && s.text.includes(name) ? s : null;
  }, 10000, `statusbar sidebar preset ${name}`);
}

async function waitSession(name) {
  return waitFor(async () => {
    const state = await evalJs(`
      const p = app.plugins.plugins.omux;
      return { active: p?.sessions?.activeName ?? "", names: p?.sessions?.names ?? [] ?? [] };
    `);
    return state.active === name ? state : null;
  }, 15000, `active session ${name}`);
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
      return commands.includes("omux:session:open-picker") ? info : null;
    } catch { return null; }
  }, 30000, "omux plugin loaded");
  pass("Plugin omux loaded with commands", pluginInfo.replace(/\n/g, " | "));

  const ready = await waitForPluginReady();
  assert(ready.active === "default", `expected initial active session default, got ${ready.active}`);
  assert(Object.hasOwn(ready.sidebars.presets, "default"), "default sidebar preset exists");
  pass("Essentials initialized", JSON.stringify({
    active: ready.active,
    sessions: ready.sessions,
    sidebarActive: ready.sidebars.active,
    sidebarPreset: ready.sidebars.presets.default,
  }));

  const coreState = await evalJs(`
    const core = app.internalPlugins.getPluginById("workspaces");
    return { enabled: !!core?.enabled, active: core?.instance?.activeWorkspace, names: Object.keys(core?.instance?.workspaces ?? {}) };
  `);
  assert(coreState.enabled, "built-in workspaces plugin auto-enabled");
  assert(coreState.names.includes("default"), "built-in workspace default exists");
  const ws0 = await readJsonFile("workspaces.json");
  assert(ws0?.workspaces?.default && ws0.active === "default", "workspaces.json populated with default");
  pass("Built-in Workspaces used as session storage", JSON.stringify({ enabled: coreState.enabled, keys: Object.keys(ws0.workspaces), active: ws0.active }));

  // Deterministic tabs in current session.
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
  const defaultTabs = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("default");`);
  const defaultTitles = defaultTabs.map((t) => t.title);
  assert(defaultTitles.includes("Alpha") && defaultTitles.includes("Beta"), `default session tabs not saved: ${JSON.stringify(defaultTabs)}`);
  pass("Session autosaved open tabs", JSON.stringify(defaultTitles));

  // Session picker: rows show tabs, fallback creates a typed session with Enter.
  await runCommand("omux:session:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-session-row").length;`)) > 0, 5000, "session picker rows");
  const rowsText = await evalJs(`return [...document.querySelectorAll(".omux-session-row")].map(e => e.innerText.replace(/\\n/g, " | "));`);
  assert(rowsText.some((t) => t.includes("default") && t.includes("Alpha")), `picker rows missing tabs: ${JSON.stringify(rowsText)}`);
  pass("Session picker lists sessions with open tabs", JSON.stringify(rowsText));
  const pickerShot = await screenshot("session-picker.png");
  await setPromptValue("research");
  await sleep(200);
  const fallbackHint = await evalJs(`return [...document.querySelectorAll(".suggestion-item")].map(e => e.innerText.trim()).find(t => t.includes('Create session "research"')) ?? "";`);
  assert(fallbackHint.includes('Create session "research"'), `fallback suggestion missing: ${fallbackHint}`);
  await pressKey("Enter", "Enter", 13);
  const afterCreate = await waitSession("research");
  assert(afterCreate.names.includes("research") && afterCreate.names.includes("default"), `research not created: ${JSON.stringify(afterCreate)}`);
  const wsResearch = await readJsonFile("workspaces.json");
  assert(wsResearch.active === "research", "workspaces.json active is research");
  pass("Picker fallback Enter creates and activates session", `${JSON.stringify(fallbackHint)}; screenshot=${path.relative(ROOT, pickerShot)}`);

  // Autosave isolation: modify research only.
  await evalJs(`
    const leaf = app.workspace.getLeaf("tab");
    const file = app.vault.getAbstractFileByPath("Gamma.md");
    await leaf.openFile(file, { active: true });
    return true;
  `);
  await sleep(900);
  const researchTabs = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("research").map(t => t.title);`);
  const defaultTabsNow = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("default").map(t => t.title);`);
  assert(researchTabs.includes("Gamma"), `research didn't autosave Gamma: ${JSON.stringify(researchTabs)}`);
  assert(!defaultTabsNow.includes("Gamma"), `default leaked Gamma: ${JSON.stringify(defaultTabsNow)}`);
  pass("Sessions autosave independently", JSON.stringify({ research: researchTabs, default: defaultTabsNow }));

  // Next/previous session cycling restores layouts.
  await runCommand("omux:session:next");
  await waitSession("default");
  await sleep(400);
  const layoutAtDefault = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("default").map(t => t.title);`);
  assert(layoutAtDefault.includes("Alpha") && !layoutAtDefault.includes("Gamma"), `default layout after switch: ${JSON.stringify(layoutAtDefault)}`);
  await runCommand("omux:session:previous");
  await waitSession("research");
  await sleep(400);
  const layoutAtResearch = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("research").map(t => t.title);`);
  assert(layoutAtResearch.includes("Gamma"), `research layout after switch: ${JSON.stringify(layoutAtResearch)}`);
  pass("Next/previous session switches layouts", JSON.stringify({ default: layoutAtDefault, research: layoutAtResearch }));

  // New session command creates an auto-named session immediately, without a prompt.
  await runCommand("omux:session:new");
  await waitSession("session 1");
  const autoPrompt = await evalJs(`return !!document.querySelector(".omux-name-input");`);
  assert(!autoPrompt, "new session should not open a name prompt");
  const newTabs = await evalJs(`return app.plugins.plugins.omux.sessions.getTabs("session 1").map(t => t.title);`);
  assert(newTabs.includes("Gamma"), `new session snapshot missing Gamma: ${JSON.stringify(newTabs)}`);

  // Rename current session via command/modal.
  await runCommand("omux:session:rename");
  await waitFor(async () => (await evalJs(`return !!document.querySelector(".omux-name-input");`)), 5000, "rename session modal");
  const renameInitial = await evalJs(`return document.querySelector(".omux-name-input").value;`);
  assert(renameInitial === "session 1", `rename modal should start with current name: ${renameInitial}`);
  await evalJs(`const input=document.querySelector(".omux-name-input"); input.value="build"; input.dispatchEvent(new Event("input",{bubbles:true})); document.querySelector(".modal-button-container .mod-cta").click(); return true;`);
  await waitSession("build");
  const renamed = await evalJs(`const p=app.plugins.plugins.omux; return { names:p.sessions.names, tabs:p.sessions.getTabs("build").map(t=>t.title) };`);
  assert(!renamed.names.includes("session 1") && renamed.tabs.includes("Gamma"), `rename failed: ${JSON.stringify(renamed)}`);
  pass("New session is promptless; rename command renames active session", JSON.stringify({ renamed: "build", tabs: renamed.tabs }));

  // Close current session via command switches to another intact session.
  await runCommand("omux:session:close");
  await waitFor(async () => {
    const state = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sessions.activeName,names:p.sessions.names};`);
    return !state.names.includes("build") && state.active !== "build" ? state : null;
  }, 10000, "closing build session");
  const afterClose = await evalJs(`const p=app.plugins.plugins.omux; return {active:p.sessions.activeName,names:p.sessions.names};`);
  assert(afterClose.names.includes("default") && afterClose.names.includes("research"), `sessions lost after close: ${JSON.stringify(afterClose)}`);
  pass("Close current session deletes it and loads neighbor", JSON.stringify(afterClose));

  // Picker per-row close button removes a non-active session.
  await evalJs(`const p=app.plugins.plugins.omux; await p.sessions.create("scratch"); return true;`);
  await waitSession("scratch");
  await runCommand("omux:session:next");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sessions.activeName !== "scratch";`)), 5000, "switching away from scratch");
  await runCommand("omux:session:open-picker");
  await waitFor(async () => (await evalJs(`return document.querySelectorAll(".omux-session-row").length;`)) > 0, 5000, "session picker rows for delete");
  const deletedByButton = await evalJs(`
    const rows = [...document.querySelectorAll(".omux-session-row")];
    const row = rows.find(r => r.querySelector(".omux-session-title span")?.textContent === "scratch");
    if (!row) return false;
    row.querySelector(".omux-session-close").click();
    return true;
  `);
  assert(deletedByButton, "scratch row close button not found");
  await waitFor(async () => {
    const names = await evalJs(`return app.plugins.plugins.omux.sessions.names;`);
    return !names.includes("scratch");
  }, 8000, "scratch removed via picker button");
  await evalJs(`document.querySelector(".prompt-input")?.focus(); return true;`);
  await pressKey("Escape", "Escape", 27);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".prompt-input");`)), 5000, "session picker closed");
  pass("Picker row close action deletes highlighted session", "scratch removed");

  // Move current tab to another session via picker action.
  await evalJs(`
    const leaf = app.workspace.getLeaf("tab");
    await leaf.openFile(app.vault.getAbstractFileByPath("Delta.md"), { active: true });
    return true;
  `);
  await sleep(250);
  await runCommand("omux:session:move-tab");
  await waitFor(async () => (await evalJs(`return document.querySelector(".prompt-input")?.placeholder?.includes("Move current tab to session") ?? false;`)), 5000, "move tab picker");
  await setPromptValue("research");
  await sleep(250);
  await pressKey("Enter", "Enter", 13);
  await waitFor(async () => {
    const s = await evalJs(`
      const p=app.plugins.plugins.omux;
      return {
        active:p.sessions.activeName,
        defaultTabs:p.sessions.getTabs("default").map(t=>t.title),
        researchTabs:p.sessions.getTabs("research").map(t=>t.title),
      };
    `);
    return s.active === "default" && !s.defaultTabs.includes("Delta") && s.researchTabs.includes("Delta") ? s : null;
  }, 10000, "tab moved to research");
  pass("Move current tab to session action moves tab between sessions", "Delta moved default -> research");

  // Status bar UI + presets.
  const sidebar0 = await evalJs(`
    const p = app.plugins.plugins.omux;
    const available = p.sidebars.getAvailablePanes().map(x => x.type);
    const registry = Object.keys(app.viewRegistry.viewByType);
    return {
      hasSidebarControls: !!document.querySelector(".omux-sidebar-controls"),
      sessionText: document.querySelector(".omux-status-session")?.textContent?.trim() ?? "",
      sidebarText: document.querySelector(".omux-status-sidebar")?.textContent?.trim() ?? "",
      active: p.sidebars.activePresetName,
      preset: p.sidebars.getPresetViews("default"),
      available,
      registry,
    };
  `);
  assert(!sidebar0.hasSidebarControls, "sidebar header controls should be removed");
  assert(sidebar0.sessionText.includes("default") && sidebar0.sidebarText.includes("default"), `status bar items missing: ${JSON.stringify(sidebar0)}`);
  assert(sidebar0.preset.left.length > 0 && sidebar0.preset.right.length > 0, `default preset empty: ${JSON.stringify(sidebar0.preset)}`);
  assert(sidebar0.available.includes("graph") && sidebar0.available.includes("outline"), `available panes missing core views: ${JSON.stringify(sidebar0.available)}`);
  pass("Status bar session + sidebar preset items and available panes", JSON.stringify({
    session: sidebar0.sessionText,
    sidebar: sidebar0.sidebarText,
    defaultPreset: sidebar0.preset,
    availableCount: sidebar0.available.length,
  }));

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

  // Add graph pane: statusbar context menu -> pane picker -> side picker (recent side first).
  await evalJs(`
    const el = document.querySelector(".omux-status-sidebar");
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, screenX: 20, screenY: 20 }));
    return true;
  `);
  await waitFor(async () => (await evalJs(`return [...document.querySelectorAll(".menu-item")].some(e => e.innerText.includes("Open sidebar pane picker"));`)), 5000, "add pane context menu");
  await evalJs(`
    const item = [...document.querySelectorAll(".menu-item")].find(e => e.innerText.includes("Open sidebar pane picker"));
    item.click();
    return true;
  `);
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
  const focusedGraph = await evalJs(`return app.workspace.activeLeaf?.getViewState?.().type ?? "";`);
  assert(focusedGraph === "graph", `newly added graph pane should receive keyboard focus, got ${focusedGraph}`);
  pass("Add pane picker -> side picker (most recent side first)", JSON.stringify({ right: workPresetWithGraph.right, sideChoices }));

  // Side recency updates after adding to a side; picked pane receives focus.
  await evalJs(`await app.plugins.plugins.omux.sidebars.addPane("left", "outline"); return true;`);
  const focusedOutline = await evalJs(`return app.workspace.activeLeaf?.getViewState?.().type ?? "";`);
  assert(focusedOutline === "outline", `newly added outline pane should receive keyboard focus, got ${focusedOutline}`);
  const recency = await evalJs(`return app.plugins.plugins.omux.sidebars.getOrderedSides();`);
  assert(recency[0] === "left", `side recency did not update: ${JSON.stringify(recency)}`);
  pass("Side picker order follows most recent add", JSON.stringify(recency));

  // Unique Sidebar Panes: picking an existing pane focuses it instead of creating a duplicate.
  const uniqueOn = await evalJs(`const p=app.plugins.plugins.omux; return {enabled:p.sidebars.getUniqueSidebarPanes(), order:p.sidebars.getOrderedSides()};`);
  assert(uniqueOn.enabled && uniqueOn.order[0] === "left", `unique setting/recency wrong: ${JSON.stringify(uniqueOn)}`);
  const pickedExisting = await evalJs(`
    const p = app.plugins.plugins.omux;
    const handled = await p.sidebars.pickOrFocusPane("graph");
    return {
      handled,
      preset: p.sidebars.activePresetName,
      right: p.sidebars.getPresetViews("work").right,
      graphLeaves: app.workspace.getLeavesOfType("graph").length,
      activeType: app.workspace.activeLeaf?.getViewState?.().type ?? "",
    };
  `);
  assert(pickedExisting.handled && pickedExisting.preset === "work" && pickedExisting.right.join(",") === "graph" && pickedExisting.graphLeaves === 1 && pickedExisting.activeType === "graph", `existing pane should be focused without duplicate: ${JSON.stringify(pickedExisting)}`);

  const pickedOtherPreset = await evalJs(`
    const p = app.plugins.plugins.omux;
    const handled = await p.sidebars.pickOrFocusPane("file-explorer");
    return {
      handled,
      preset: p.sidebars.activePresetName,
      activeType: app.workspace.activeLeaf?.getViewState?.().type ?? "",
      workTabs: p.sidebars.getPresetViews("work"),
    };
  `);
  assert(pickedOtherPreset.handled && pickedOtherPreset.preset === "default" && pickedOtherPreset.activeType === "file-explorer", `pane in another preset should select that preset and focus it: ${JSON.stringify(pickedOtherPreset)}`);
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

  // Decoupling: switching sessions keeps active sidebar preset (graph stays).
  const sessionBefore = await evalJs(`return app.plugins.plugins.omux.sessions.activeName;`);
  await runCommand("omux:session:next");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sessions.activeName !== ${JSON.stringify(sessionBefore)};`)), 5000, "session switch for sidebar decouple");
  await sleep(500);
  const decoupled = await evalJs(`const p=app.plugins.plugins.omux; return {sidebar:p.sidebars.activePresetName, graphs:app.workspace.getLeavesOfType("graph").length, session:p.sessions.activeName};`);
  assert(decoupled.sidebar === "work" && decoupled.graphs > 0, `sidebar not decoupled from session switch: ${JSON.stringify(decoupled)}`);
  pass("Sidebar configuration survives session switching", JSON.stringify(decoupled));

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
  await switchSidebarPresetViaStatusBar("work");
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.sidebars.activePresetName === "work";`)), 8000, "restore work preset before shutdown tests");

  // Native disable/enable keeps sessions intact.
  await evalJs(`await app.plugins.disablePlugin("omux"); return true;`);
  await sleep(500);
  const wsAfterDisable = await readJsonFile("workspaces.json");
  assert(wsAfterDisable?.workspaces?.default && wsAfterDisable?.workspaces?.research, `sessions lost on disable: ${JSON.stringify(wsAfterDisable && Object.keys(wsAfterDisable.workspaces))}`);
  await evalJs(`await app.plugins.enablePlugin("omux"); return true;`);
  const readyAgain = await waitForPluginReady();
  assert(readyAgain.sessions.includes("default") && readyAgain.sessions.includes("research"), `sessions lost after re-enable: ${JSON.stringify(readyAgain.sessions)}`);
  pass("Disable/enable plugin keeps sessions intact", JSON.stringify({ sessions: readyAgain.sessions, active: readyAgain.active }));

  // Restart app: native restore + session state preserved.
  stopObsidian();
  await sleep(500);
  copyPlugin(VAULT);
  startObsidian();
  await waitFor(async () => fs.existsSync(path.join(rt, ".obsidian-cli.sock")), 30000, "Obsidian restart CLI socket");
  await sleep(400);
  await waitFor(async () => { try { return cli(["version"]).includes("1.16"); } catch { return false; } }, 30000, "Obsidian restart CLI");
  const restored = await waitForPluginReady();
  assert(restored.sessions.includes("default") && restored.sessions.includes("research"), `sessions missing after restart: ${JSON.stringify(restored.sessions)}`);
  assert(restored.sidebars.active === "work", `sidebar preset not restored: ${restored.sidebars.active}`);
  pass("Restart restores active session and sidebar preset", JSON.stringify({ active: restored.active, sessions: restored.sessions, sidebar: restored.sidebars.active }));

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
