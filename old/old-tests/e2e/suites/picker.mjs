export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, runCommand, pressKey, setPromptValue, waitWorkspace } = ctx;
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
    const route = scope.querySelector('[data-omux-route="pickerKeybinds"]');
    const summary = route?.querySelector(".omux-settings-route-name")?.textContent ?? "";
    route?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const selects = [...scope.querySelectorAll("select")].filter((select) => !select.classList.contains("is-measuring"));
    const back = scope.querySelector(".omux-settings-back");
    const state = {
      exists: !!route,
      summary,
      hasBack: !!back,
      selectCount: selects.length,
      deleteOptions: selects[2] ? [...selects[2].options].map((option) => option.textContent) : [],
      deleteValue: selects[2]?.value ?? "",
    };
    setting.close();
    return state;
  `);
  assert(settingsSubmenu.exists && settingsSubmenu.summary === "Picker keybinds" && settingsSubmenu.hasBack && settingsSubmenu.selectCount === 5, `settings picker keybinds route wrong: ${JSON.stringify(settingsSubmenu)}`);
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

}
