export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, runCommand, pressKey, setPromptValue, waitWorkspace, readJsonFile, screenshot, path, ROOT } = ctx;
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
}
