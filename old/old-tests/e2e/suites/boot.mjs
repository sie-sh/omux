export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, cli, readJsonFile, waitForPluginReady } = ctx;
  const PLUGIN_ID = "omux";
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

}
