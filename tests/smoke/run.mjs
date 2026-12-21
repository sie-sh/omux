import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ELECTRON = fs.existsSync("/usr/lib/electron43/electron") ? "/usr/lib/electron43/electron" : "electron";
const APP_ASAR = "/usr/lib/obsidian/app.asar";
const OBSIDIAN_CLI = "/usr/bin/obsidian";
const VAULT_ID = "0123456789abcdef";
const OLD_DATA = process.env.OMUX_OLD_DATA ||
  "/home/sisi/o/sisi2/.obsidian/plugins/omux/backups/data.json.backup-20261221-014056";
const OLD_WORKSPACES = process.env.OMUX_OLD_WORKSPACES || "/home/sisi/o/sisi2/.obsidian/workspaces.json";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omux-smoke-"));
const VAULT = path.join(tmp, "vault");
const profile = path.join(tmp, "profile");
const rt = path.join(tmp, "rt");
const home = path.join(tmp, "home");
const logPath = path.join(tmp, "launch.log");
fs.mkdirSync(path.join(VAULT, ".obsidian", "plugins", "omux"), { recursive: true });
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(rt, { recursive: true });
fs.mkdirSync(home, { recursive: true });

for (const file of ["manifest.json", "main.js", "styles.css"]) {
  const src = path.join(ROOT, file);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(VAULT, ".obsidian", "plugins", "omux", file));
}
fs.copyFileSync(OLD_DATA, path.join(VAULT, ".obsidian", "plugins", "omux", "data.json"));
fs.copyFileSync(OLD_WORKSPACES, path.join(VAULT, ".obsidian", "workspaces.json"));
fs.writeFileSync(path.join(VAULT, ".obsidian", "app.json"), "{}\n");
fs.writeFileSync(path.join(VAULT, ".obsidian", "community-plugins.json"), JSON.stringify(["omux"]));

const updated = fs.existsSync(path.join(os.homedir(), ".config", "obsidian"))
  ? fs.readdirSync(path.join(os.homedir(), ".config", "obsidian")).filter((f) => /^obsidian-.*\.asar$/.test(f)).sort().pop()
  : null;
if (updated) fs.copyFileSync(path.join(os.homedir(), ".config", "obsidian", updated), path.join(profile, updated));
fs.writeFileSync(
  path.join(profile, "obsidian.json"),
  JSON.stringify({ vaults: { [VAULT_ID]: { path: VAULT, ts: Date.now(), open: true } }, cli: true }),
);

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
const launchArgs = [APP_ASAR, `--user-data-dir=${profile}`, ...platformArgs];
const logFd = fs.openSync(logPath, "a");
const child = spawn(ELECTRON, launchArgs, { env: childEnv, detached: true, stdio: ["ignore", logFd, logFd] });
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
    const stderr = err?.stderr?.toString?.().trim();
    throw new Error(stderr || err?.message || String(err));
  }
}

function evalJs(body) {
  const code = `(async()=>{ ${body} })()`;
  const out = cli(["eval", `code=${code}`]);
  if (/^Error:/.test(out)) throw new Error(out);
  const idx = out.lastIndexOf("=> ");
  if (idx < 0) return out;
  const raw = out.slice(idx + 3).trim();
  try { return JSON.parse(raw); } catch { return raw; }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForSocket() {
  const socket = path.join(rt, ".obsidian-cli.sock");
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    if (fs.existsSync(socket)) return;
    await sleep(150);
  }
  throw new Error("Obsidian CLI socket did not appear");
}

async function main() {
  await waitForSocket();
  await sleep(400);
  try {
    const mode = cli(["plugins:restrict"]);
    if (mode === "on") {
      cli(["plugins:restrict", "off"]);
      await sleep(1500);
    }
  } catch {}
  const deadline = Date.now() + 45000;
  let last = null;
  let result = null;
  while (Date.now() < deadline) {
    try {
      const state = evalJs(`
        const p = app.plugins.plugins.omux;
        if (!p) {
          let loadError = null;
          const methods = {
            loadPlugin: typeof app.plugins.loadPlugin,
            enablePlugin: typeof app.plugins.enablePlugin,
            enablePluginAndSave: typeof app.plugins.enablePluginAndSave,
            loadManifests: typeof app.plugins.loadManifests,
            loadInstalledPlugins: typeof app.plugins.loadInstalledPlugins,
          };
          try {
            if (typeof app.plugins.enablePlugin === "function") await app.plugins.enablePlugin("omux");
            else if (typeof app.plugins.loadPlugin === "function") await app.plugins.loadPlugin("omux");
          } catch (e) { loadError = String(e?.stack || e); }
          return {
            exists: false,
            loadError,
            methods,
            loadedPlugins: Object.keys(app.plugins.plugins ?? {}),
            enabledPlugins: [...(app.plugins.enabledPlugins ?? [])],
            manifests: Object.keys(app.plugins.manifests ?? {}),
            pluginApi: Object.keys(app.plugins ?? {}),
          };
        }
        const bundle = typeof p.getErrorBundle === "function" ? JSON.parse(p.getErrorBundle()) : null;
        return {
          exists: true,
          initialized: !!p.initialized,
          workspaces: p.workspaces?.names ?? [],
          activeWorkspace: p.workspaces?.activeName ?? "",
          presets: p.sidebars?.presetNames ?? [],
          activePreset: p.sidebars?.activePresetName ?? "",
          liveMainLeaves: (() => { const walk = (n) => !n ? 0 : n.type === "leaf" ? 1 : (n.children ?? []).reduce((a, c) => a + walk(c), 0); return walk(app.workspace.rootSplit); })(),
          errors: bundle ? bundle.entries.filter((e) => e.level === "error") : [],
        };
      `);
      last = state;
      if (state.exists && state.initialized) {
        result = state;
        break;
      }
    } catch (err) {
      last = { error: String(err) };
    }
    await sleep(300);
  }
  if (!result) {
    const fullLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "";
    const relevant = fullLog.split("\n").filter((line) => /omux|error|Error|failed|Failed|ReferenceError|TypeError/.test(line)).slice(-80).join("\n");
    const log = relevant || fullLog.slice(-4000);
    throw new Error(`Omux did not initialize. last=${JSON.stringify(last)}\n--- launch log ---\n${log.slice(-1200)}`);
  }
  if (result.errors.length > 0) {
    throw new Error(`Omux logged errors during smoke run:\n${JSON.stringify(result.errors, null, 2)}`);
  }
  if (result.workspaces.length === 0) throw new Error("No workspaces loaded from old data");
  if (result.presets.length === 0) throw new Error("No sidebar presets loaded from old data");
  console.log(JSON.stringify(result, null, 2));
  console.log("SMOKE OK");
}

try {
  await main();
} finally {
  try { process.kill(-child.pid, "SIGTERM"); } catch {}
  await sleep(500);
  try { process.kill(-child.pid, "SIGKILL"); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
