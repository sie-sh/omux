import assert from "node:assert/strict";
import { assertLiveConsistency } from "../../support/live-oracle.mjs";

/**
 * Blocking live Obsidian contract suite: seven scenarios centered on state, focus, DOM, and
 * persistence consistency. Visual polish and exact animation geometry live outside this suite;
 * every mutating scenario ends with the shared live consistency oracle.
 */
export async function run(ctx) {
  const { evalJs, time, action, actionEval, waitFor, runCommand, sleep } = ctx;

  await time("boot: plugin initializes fixture with consistent state", async () => {
    const state = await action("boot.waitReady", () => ctx.waitForPluginReady());
    assert.ok(state.active, "active workspace");
    assert.ok(state.workspaces.length > 0, "workspace exists");
    assert.ok(state.presets.length > 0, "sidebar preset exists");
    const errors = await actionEval("boot.readErrors", `const p=app.plugins.plugins.omux; return JSON.parse(p.getErrorBundle()).entries.filter(e=>e.level==="error");`);
    assert.deepEqual(errors, []);
    assert.deepEqual(new Set(state.workspaces), new Set(ctx.fixture.workspaceNames));
    assert.deepEqual(new Set(state.presets), new Set(ctx.fixture.presetNames));
    await assertLiveConsistency(ctx, { focus: "any" }, "boot");
  });

  await time("workspace: CRUD, close-empty setting, and consistency", async () => {
    const created = await actionEval("workspace.create", `
      const p=app.plugins.plugins.omux;
      const before=p.workspaces.activeName;
      await p.workspaces.create("bench-ws");
      return { before, active: p.workspaces.activeName, names: p.workspaces.names };
    `);
    assert.equal(created.active, "bench-ws");
    assert.ok(created.names.includes("bench-ws"));
    await assertLiveConsistency(ctx, { focus: "any", expectedActiveWorkspace: "bench-ws" }, "workspace.create");

    const renamed = await actionEval("workspace.rename", `
      await app.plugins.plugins.omux.workspaces.rename("bench-renamed", "bench-ws");
      const p=app.plugins.plugins.omux;
      return { active:p.workspaces.activeName, names:p.workspaces.names };
    `);
    assert.equal(renamed.active, "bench-renamed");
    assert.ok(renamed.names.includes("bench-renamed"));
    await assertLiveConsistency(ctx, { focus: "any", expectedActiveWorkspace: "bench-renamed" }, "workspace.rename");

    await actionEval("workspace.switch", `await app.plugins.plugins.omux.workspaces.load(${JSON.stringify(created.before)}); return true;`);
    await assertLiveConsistency(ctx, { focus: "main", expectedActiveWorkspace: created.before }, "workspace.switch");
    await actionEval("workspace.delete", `await app.plugins.plugins.omux.workspaces.delete("bench-renamed"); return true;`);
    const after = await actionEval("workspace.readAfterDelete", `const p=app.plugins.plugins.omux; return { active:p.workspaces.activeName, names:p.workspaces.names };`);
    assert.equal(after.active, created.before);
    assert.ok(!after.names.includes("bench-renamed"));
    await assertLiveConsistency(ctx, { focus: "main", expectedActiveWorkspace: created.before }, "workspace.delete");

    const closeEmpty = await actionEval("settings.closeEmpty", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.workspaces.activeName;
      await p.setCloseEmptyWorkspacesEnabled(false);
      await p.workspaces.create("keep-empty");
      const note = app.vault.getMarkdownFiles()[0];
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(note, { active: true });
      await wait(450);
      const tab = p.workspaces.getTabEntries("keep-empty")[0];
      const closed = tab ? await p.workspaces.closeTab("keep-empty", tab.id) : false;
      const kept = { closed, exists: p.workspaces.names.includes("keep-empty"), tabs: p.workspaces.getTabs("keep-empty").length };
      if (kept.exists) await p.workspaces.delete("keep-empty");
      await p.workspaces.load(original);
      await p.setCloseEmptyWorkspacesEnabled(true);
      return kept;
    `);
    assert.equal(closeEmpty.closed, true);
    assert.equal(closeEmpty.exists, true);
    assert.equal(closeEmpty.tabs, 0);
    await assertLiveConsistency(ctx, { focus: "main" }, "workspace.closeEmpty");
  });

  await time("sidebar: preset CRUD, commands, strict apply, and consistency", async () => {
    const setup = await actionEval("sidebar.createAndAddPane", `
      const p=app.plugins.plugins.omux;
      const original=p.sidebars.activePresetName;
      await p.sidebars.create("bench-preset");
      await p.sidebars.addPane("right", "outline");
      const created=p.sidebars.getPreset("bench-preset");
      return { original, active:p.sidebars.activePresetName, hasOutline: p.sidebars.presetHasType(created, "outline"), presets:p.sidebars.presetNames };
    `);
    assert.equal(setup.active, "bench-preset");
    assert.equal(setup.hasOutline, true);
    await assertLiveConsistency(ctx, { focus: "main", expectedActivePreset: "bench-preset" }, "sidebar.create");

    await actionEval("sidebar.switch", `await app.plugins.plugins.omux.sidebars.select(${JSON.stringify(setup.original)}); return true;`);
    await assertLiveConsistency(ctx, { focus: "main", expectedActivePreset: setup.original }, "sidebar.switch");
    await actionEval("sidebar.delete", `await app.plugins.plugins.omux.sidebars.delete("bench-preset"); return true;`);
    const after = await actionEval("sidebar.readAfterDelete", `const p=app.plugins.plugins.omux; return { active:p.sidebars.activePresetName, presets:p.sidebars.presetNames };`);
    assert.equal(after.active, setup.original);
    assert.ok(!after.presets.includes("bench-preset"));
    await assertLiveConsistency(ctx, { focus: "main", expectedActivePreset: setup.original }, "sidebar.delete");

    const prune = await actionEval("sidebar.prune", `
      const p = app.plugins.plugins.omux;
      const ws = app.workspace;
      const views = p.sidebars.getPresetViews(p.sidebars.activePresetName);
      const existing = new Set([...views.left, ...views.right]);
      const registry = app.viewRegistry?.viewByType ?? {};
      const candidate = ["file-explorer", "search", "bookmarks", "backlinks", "outgoing-link", "tag", "outline"]
        .find((type) => registry[type] && !existing.has(type));
      if (!candidate) return { skipped: true };
      const before = ws.getLeavesOfType(candidate).length;
      await ws.ensureSideLeaf(candidate, "right", { active: false });
      const withExtra = ws.getLeavesOfType(candidate).length;
      await p.sidebars.initialize({ deferCommit: true });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const after = ws.getLeavesOfType(candidate).length;
      const traceEntries = JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.event === "sidebar-open").length;
      return { skipped: false, before, withExtra, after, traceEntries };
    `);
    assert.equal(prune.skipped, false, "fixture should have an unused sidebar view");
    assert.equal(prune.before, 0);
    assert.equal(prune.withExtra, 1);
    assert.equal(prune.after, 0, "restoring the preset should prune the extra sidebar leaf");
    assert.equal(prune.traceEntries, 0, "sidebar-open tracing should be idle when debug logging is off");
    await assertLiveConsistency(ctx, { focus: "main" }, "sidebar.prune");

    const actions = await actionEval("sidebar.actions", `
      const p = app.plugins.plugins.omux;
      await p.sidebars.create("action-preset");
      const created = p.sidebars.activePresetName;
      app.commands.executeCommandById("omux:preset:rename");
      await new Promise((resolve) => setTimeout(resolve, 80));
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const input = modal?.querySelector(".omux-name-input");
      input.value = "renamed-preset";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 150));
      const afterRename = { active: p.sidebars.activePresetName, names: p.sidebars.presetNames };
      app.commands.executeCommandById("omux:preset:close");
      await new Promise((resolve) => setTimeout(resolve, 150));
      const afterDelete = { active: p.sidebars.activePresetName, names: p.sidebars.presetNames };
      return { created, afterRename, afterDelete };
    `);
    assert.equal(actions.created, "action-preset");
    assert.equal(actions.afterRename.active, "renamed-preset");
    assert.ok(actions.afterRename.names.includes("renamed-preset"));
    assert.ok(!actions.afterDelete.names.includes("renamed-preset"));
    await assertLiveConsistency(ctx, { focus: "main" }, "sidebar.actions");
  });

  await time("sidebar: pane state, add-pane shortcut, and consistency", async () => {
    const stateResult = await actionEval("sidebar.fileExplorerState", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const vault = app.vault;
      const original = p.sidebars.activePresetName;
      for (const folder of ["OmuxStateA", "OmuxStateB"]) {
        if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      }
      if (!vault.getAbstractFileByPath("OmuxStateA/inside.md")) await vault.create("OmuxStateA/inside.md", "inside");
      for (let i = 0; i < 30; i += 1) {
        const path = "OmuxStateScroll-" + i + ".md";
        if (!vault.getAbstractFileByPath(path)) await vault.create(path, "scroll");
      }
      await p.sidebars.create("file-explorer-state");
      await p.sidebars.addPane("left", "file-explorer");
      await wait(350);
      const findView = () => {
        const leaves = app.workspace.getLeavesOfType("file-explorer");
        const leaf = leaves.find((item) => item.getRoot() === app.workspace.leftSplit || item.getRoot() === app.workspace.rightSplit) ?? leaves[0];
        return leaf?.view;
      };
      const first = findView();
      const items = first?.fileItems ?? {};
      await items["OmuxStateA"]?.setCollapsed?.(false, false);
      await items["OmuxStateB"]?.setCollapsed?.(true, false);
      await wait(150);
      const nav = first?.navFileContainerEl ?? first?.containerEl?.querySelector(".nav-files-container");
      if (nav && nav.scrollHeight > nav.clientHeight) nav.scrollTop = Math.min(24, nav.scrollHeight - nav.clientHeight);
      await wait(80);
      const expected = {
        alphaExpanded: items["OmuxStateA"]?.collapsed === false,
        betaCollapsed: items["OmuxStateB"]?.collapsed === true,
        scrollTop: nav?.scrollTop ?? 0,
      };
      await p.sidebars.select(original);
      await wait(180);
      await p.sidebars.select("file-explorer-state");
      await wait(500);
      const second = findView();
      const items2 = second?.fileItems ?? {};
      const nav2 = second?.navFileContainerEl ?? second?.containerEl?.querySelector(".nav-files-container");
      const observed = {
        alphaExpanded: items2["OmuxStateA"]?.collapsed === false,
        betaCollapsed: items2["OmuxStateB"]?.collapsed === true,
        scrollTop: nav2?.scrollTop ?? -1,
      };
      await p.sidebars.delete("file-explorer-state");
      await p.sidebars.select(original);
      return { expected, observed };
    `);
    assert.equal(stateResult.expected.alphaExpanded, true);
    assert.equal(stateResult.expected.betaCollapsed, true);
    assert.ok(stateResult.expected.scrollTop > 0, `expected scroll position: ${JSON.stringify(stateResult.expected)}`);
    assert.equal(stateResult.observed.alphaExpanded, true);
    assert.equal(stateResult.observed.betaCollapsed, true);
    assert.equal(stateResult.observed.scrollTop, stateResult.expected.scrollTop);
    await assertLiveConsistency(ctx, { focus: "main" }, "sidebar.paneState");

    const placed = await actionEval("sidebar.ctrlEnterPane", `
      const p = app.plugins.plugins.omux;
      const original = p.sidebars.activePresetName;
      await p.sidebars.setUniqueSidebarPanes(true);
      await p.sidebars.create("ctrl-enter-preset");
      const before = JSON.stringify(p.sidebars.getPreset("ctrl-enter-preset"));
      p.openPanesPicker();
      await new Promise((resolve) => setTimeout(resolve, 60));
      const input = document.querySelector(".prompt-input");
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const after = JSON.stringify(p.sidebars.getPreset("ctrl-enter-preset"));
      await p.sidebars.delete("ctrl-enter-preset");
      await p.sidebars.select(original);
      return { before, after, same: before === after };
    `);
    assert.equal(placed.same, false, "Ctrl+Enter should add a pane to the active preset");
    await assertLiveConsistency(ctx, { focus: "main" }, "sidebar.ctrlEnter");
  });

  await time("picker, commands, and ribbon defaults stay wired", async () => {
    await action("picker.open", () => runCommand("omux:all"));
    const count = await action("picker.waitSuggestions", () => waitFor(async () => {
      const n = await evalJs(`return document.querySelectorAll(".suggestion-item").length;`);
      return n > 0 ? n : null;
    }, 5000, "picker suggestions"));
    assert.ok(count > 0);
    await action("picker.close", () => evalJs(`document.querySelector(".modal-close-button")?.click(); return true;`));
    await sleep(100);

    const headings = await actionEval("picker.baseHeadings", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      p.openAllPicker();
      await wait(90);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const headings = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      const selectableHeadings = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? [])
        .some((el) => el.classList.contains("suggestion-item") || !!el.closest(".suggestion-item"));
      const commandRows = modal?.querySelectorAll(".suggestion-item.omux-action-row").length ?? 0;
      const paneRows = modal?.querySelectorAll(".suggestion-item.omux-pane-row").length ?? 0;
      const firstSpace = p.workspaces.names[0] ?? "";
      const firstPreset = p.sidebars.presetNames[0] ?? "";
      const input = modal?.querySelector(".prompt-input");
      const headingsAfter = async (value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await wait(90);
        return Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      };
      const searchHeadings = await headingsAfter(firstSpace);
      const presetSearchHeadings = await headingsAfter(firstPreset);
      const byWorkspace = p.workspaces.names.map((name) => ({
        name,
        titles: p.workspaces.getTabEntries(name).map((entry) => entry.tab.title),
      }));
      const repeatedTitle = byWorkspace
        .flatMap(({ titles }) => titles)
        .find((title) => byWorkspace.filter(({ titles }) => titles.includes(title)).length > 1);
      const multiHeadings = await headingsAfter(repeatedTitle ?? firstSpace);
      return {
        headings, selectableHeadings, commandRows, paneRows, searchHeadings,
        presetSearchHeadings, multiHeadings, firstSpace, firstPreset,
      };
    `);
    assert.deepEqual(headings.headings, [
      "Workspaces", "Sidebar", "Commands > General", "Commands > Picker", "Commands > Workspace", "Commands > Sidebar", "Panes",
    ]);
    assert.equal(headings.selectableHeadings, false);
    assert.ok(headings.commandRows > 0);
    assert.ok(headings.paneRows > 0);
    assert.deepEqual(headings.searchHeadings, [`Workspaces > ${headings.firstSpace}`]);
    assert.deepEqual(headings.presetSearchHeadings, [`Sidebar > ${headings.firstPreset}`]);
    assert.ok(headings.multiHeadings.length >= 2, `expected matches across spaces: ${JSON.stringify(headings.multiHeadings)}`);
    assert.ok(headings.multiHeadings.every((heading) => heading.startsWith("Workspaces > ")));
    assert.equal(new Set(headings.multiHeadings).size, headings.multiHeadings.length);

    const commandResult = await actionEval("commands.ribbonDefaults", `
      const p = app.plugins.plugins.omux;
      const before = {
        moveNextEnabled: p.getCommandActionEnabled("space:swap-next"),
        moveLastEnabled: p.getCommandActionEnabled("space:swap-previous"),
        sidebarMoveNextEnabled: p.getCommandActionEnabled("preset:swap-next"),
        sidebarMoveLastEnabled: p.getCommandActionEnabled("preset:swap-previous"),
        moveNextRegistered: !!app.commands.commands["omux:space:swap-next"],
        nextRegistered: !!app.commands.commands["omux:space:next"],
        spacesPickerRegistered: (app.commands.commands["omux:spaces"]?.name ?? "").endsWith("Open Spaces…"),
        presetsPickerRegistered: (app.commands.commands["omux:presets"]?.name ?? "").endsWith("Open Presets…"),
      };
      const ribbonIds = ["all", "workspace", "spaces", "tabs", "sidebar", "presets", "panes", "actions"];
      const ribbonBefore = Object.fromEntries(ribbonIds.map((id) => [id, p.getRibbonItemEnabled(id)]));
      await p.setRibbonItemEnabled("sidebar", true);
      const toggled = p.getRibbonItemEnabled("sidebar");
      await p.setRibbonItemEnabled("sidebar", false);
      const restored = p.getRibbonItemEnabled("sidebar");
      return { before, ribbonBefore, toggled, restored };
    `);
    assert.equal(commandResult.before.moveNextEnabled, false);
    assert.equal(commandResult.before.moveLastEnabled, false);
    assert.equal(commandResult.before.sidebarMoveNextEnabled, false);
    assert.equal(commandResult.before.sidebarMoveLastEnabled, false);
    assert.equal(commandResult.before.moveNextRegistered, false);
    assert.equal(commandResult.before.nextRegistered, true);
    assert.equal(commandResult.before.spacesPickerRegistered, true);
    assert.equal(commandResult.before.presetsPickerRegistered, true);
    for (const id of ["all", "workspace", "spaces", "tabs", "sidebar", "presets", "panes", "actions"]) {
      assert.equal(commandResult.ribbonBefore[id], id === "all" || id === "workspace", `${id} default`);
    }
    assert.equal(commandResult.toggled, true);
    assert.equal(commandResult.restored, false);
    await assertLiveConsistency(ctx, { focus: "any" }, "picker.commands");
  });

  await time("navigation, settings, and native mirror smoke", async () => {
    const nav = await actionEval("navigation.order", `
      const p = app.plugins.plugins.omux;
      const names = p.workspaces.names.slice();
      const before = p.workspaces.activeName;
      const index = names.indexOf(before);
      await p.cycleWorkspace(1);
      const hud = document.querySelector(".omux-navigation-hud");
      const rowInfo = (selector) => {
        const row = hud?.querySelector(selector);
        return {
          label: row?.querySelector(".omux-navigation-hud-label")?.textContent ?? "",
          order: row?.querySelector(".omux-navigation-hud-order")?.textContent ?? "",
        };
      };
      const rows = {
        previous: rowInfo(".omux-navigation-hud-previous"),
        current: rowInfo(".omux-navigation-hud-current"),
        next: rowInfo(".omux-navigation-hud-next"),
      };
      const after = p.workspaces.activeName;
      await p.workspaces.load(before);
      return {
        names,
        rows,
        expectedNext: names[(index + 1) % names.length],
        expectedFollowing: names[(index + 2) % names.length],
        before,
        after,
      };
    `);
    assert.equal(nav.after, nav.expectedNext);
    assert.equal(nav.rows.previous.label, nav.before);
    assert.equal(nav.rows.current.label, nav.expectedNext);
    assert.equal(nav.rows.next.label, nav.expectedFollowing);
    const count = nav.names.length;
    assert.equal(nav.rows.previous.order, `${(nav.names.indexOf(nav.before) % count) + 1}.`);
    assert.equal(nav.rows.current.order, `${(nav.names.indexOf(nav.expectedNext) % count) + 1}.`);
    assert.equal(nav.rows.next.order, `${(nav.names.indexOf(nav.expectedFollowing) % count) + 1}.`);

    const minimal = await actionEval("settings.minimalStatusBar", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const short = (value) => value.length > 12 ? value.slice(0, 12) + "…" : value;
      const before = document.querySelectorAll(".omux-status-item").length;
      await p.setMinimalStatusBarEnabled(true);
      const items = Array.from(document.querySelectorAll(".omux-status-item"));
      const item = items[0];
      const text = item?.textContent ?? "";
      const expected = short(p.workspaces.activeName) + " · " + short(p.sidebars.activePresetName);
      const icons = item?.querySelectorAll(".icon").length ?? -1;
      item?.click();
      await wait(90);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const breadcrumb = modal?.querySelector(".omux-picker-breadcrumb-path")?.textContent ?? "";
      await p.setMinimalStatusBarEnabled(false);
      const after = document.querySelectorAll(".omux-status-item").length;
      return { before, count: items.length, text, expected, icons, breadcrumb, after };
    `);
    assert.equal(minimal.before, 2);
    assert.equal(minimal.count, 1);
    assert.equal(minimal.text, minimal.expected);
    assert.equal(minimal.icons, 0);
    assert.equal(minimal.breadcrumb, "omux");
    assert.equal(minimal.after, 2);

    const native = await actionEval("native.mirror", `
      const p = app.plugins.plugins.omux;
      const adapter = app.vault.adapter;
      const path = ".obsidian/workspaces.json";
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const plugin = app.internalPlugins.getPluginById("workspaces");
      if (!plugin.enabled) await plugin.enable();
      await wait(80);
      const original = p.workspaces.activeName;
      const check = async (label) => {
        const file = JSON.parse(await adapter.read(path));
        return {
          label,
          fileNamesMatch: JSON.stringify(Object.keys(file.workspaces ?? {})) === JSON.stringify(p.workspaces.names),
          pluginNamesMatch: JSON.stringify(Object.keys(plugin.instance?.workspaces ?? {})) === JSON.stringify(p.workspaces.names),
          fileActiveMatch: file.active === p.workspaces.activeName,
          pluginActiveMatch: plugin.instance?.activeWorkspace === p.workspaces.activeName,
        };
      };
      await p.workspaces.create("native-name-test");
      const created = await check("create");
      await p.workspaces.rename("native-renamed", "native-name-test");
      const renamed = await check("rename");
      await p.workspaces.load(original);
      const loaded = await check("load");
      await p.workspaces.delete("native-renamed");
      const deleted = await check("delete");
      await p.host.saveNativeLayout();
      const layout = JSON.parse(await adapter.read(".obsidian/workspace.json"));
      return {
        checks: [created, renamed, loaded, deleted],
        hasMain: !!layout.main,
        hasLeft: !!layout.left,
        hasRight: !!layout.right,
        hasActive: typeof layout.active === "string" && layout.active.length > 0,
      };
    `);
    for (const check of native.checks) {
      assert.equal(check.fileNamesMatch, true, `${check.label}: file names`);
      assert.equal(check.pluginNamesMatch, true, `${check.label}: plugin names`);
      assert.equal(check.fileActiveMatch, true, `${check.label}: file active`);
      assert.equal(check.pluginActiveMatch, true, `${check.label}: plugin active`);
    }
    assert.equal(native.hasMain, true);
    assert.equal(native.hasLeft, true);
    assert.equal(native.hasRight, true);
    assert.equal(native.hasActive, true);
    await assertLiveConsistency(ctx, { focus: "any" }, "navigation.settings.native");
  });

  await time("failure rollback: sidebar select and workspace load restore state", async () => {
    const sidebar = await actionEval("sidebar.failedSelect", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.sidebars.activePresetName;
      const target = p.sidebars.presetNames.find((name) => name !== original);
      const targetBefore = JSON.stringify(p.state.sidebars.presets[target]);
      const host = p.host;
      const realApply = host.applySidebarPreset.bind(host);
      let calls = 0;
      host.applySidebarPreset = async (...args) => {
        calls += 1;
        const applied = await realApply(...args);
        if (calls === 1) throw new Error("injected apply failure");
        return applied;
      };
      let ok = true;
      try {
        ok = await p.sidebars.select(target);
      } finally {
        host.applySidebarPreset = realApply;
      }
      await wait(600);
      const saved = JSON.parse(await app.vault.adapter.read(".obsidian/plugins/omux/data.json"));
      return {
        ok,
        original,
        activeInMemory: p.sidebars.activePresetName,
        activeSaved: saved.sidebars?.active,
        targetUnchangedMemory: JSON.stringify(p.state.sidebars.presets[target]) === targetBefore,
        targetUnchangedSaved: JSON.stringify(saved.sidebars?.presets?.[target]) === targetBefore,
      };
    `);
    assert.equal(sidebar.ok, false);
    assert.equal(sidebar.activeInMemory, sidebar.original);
    assert.equal(sidebar.activeSaved, sidebar.original);
    assert.equal(sidebar.targetUnchangedMemory, true);
    assert.equal(sidebar.targetUnchangedSaved, true);

    const workspace = await actionEval("workspace.failedLoad", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.workspaces.activeName;
      const target = p.workspaces.names.find((name) => name !== original);
      const host = p.host;
      const realApply = host.applyWorkspace.bind(host);
      let calls = 0;
      host.applyWorkspace = async (...args) => {
        calls += 1;
        if (calls === 1) {
          await wait(40);
          throw new Error("injected workspace failure");
        }
        return realApply(...args);
      };
      let ok = true;
      try {
        ok = await p.workspaces.load(target);
      } finally {
        host.applyWorkspace = realApply;
      }
      await wait(120);
      const status = document.querySelector(".omux-status-workspace .omux-status-text")?.textContent ?? "";
      return { ok, original, active: p.workspaces.activeName, status };
    `);
    assert.equal(workspace.ok, false);
    assert.equal(workspace.active, workspace.original);
    assert.equal(workspace.status, workspace.original);
    await assertLiveConsistency(ctx, { focus: "any", allowErrors: 5 }, "failure.rollback");
  });
}
