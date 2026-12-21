export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, cli, runCommand, waitForPlatformMode, stopObsidian, startObsidian, copyPlugin, fs, path, pluginDir, VAULT, rt } = ctx;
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
    if (node.tree !== undefined) return treeTypes(node.tree);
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

}
