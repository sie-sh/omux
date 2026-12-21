export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, runCommand, pressKey, realClick, setPromptValue, waitWorkspace, switchSidebarPresetViaStatusBar, waitForPluginReady, readJsonFile, stopObsidian, startObsidian, copyPlugin, cli, fs, path, pluginDir, VAULT, rt } = ctx;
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
      leftGroups: p.left?.tree?.children?.length,
      leftTabs: p.left?.tree?.children?.[0]?.children?.map((c) => c.viewType),
      leftCurrentTab: p.left?.tree?.children?.[0]?.currentTab,
      rightGroups: p.right?.tree?.children?.length,
      rightTabs0: p.right?.tree?.children?.[0]?.children?.map((c) => c.viewType),
      rightTabs0Current: p.right?.tree?.children?.[0]?.currentTab,
      rightTabs1: p.right?.tree?.children?.[1]?.children?.map((c) => c.viewType),
      rightTabs1Current: p.right?.tree?.children?.[1]?.currentTab,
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
      version: 1,
      left: { tree: null },
      right: {
        tree: {
          type: "split",
          direction: "horizontal",
          children: [{
            type: "tabs",
            ...(currentTab ? { currentTab } : {}),
            children: views.map(mkLeaf),
          }],
        },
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
      currentTab: p.sidebars.getPreset("focus-b").right.tree.children[0].currentTab,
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
      const tree = p.state.sidebars.presets["focus-b"].right.tree;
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

}
