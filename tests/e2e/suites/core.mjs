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
    await action("picker.close", () => evalJs(`
      document.querySelector(".prompt-input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
      return true;
    `));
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
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
      await wait(80);
      return {
        headings, selectableHeadings, commandRows, paneRows, searchHeadings,
        presetSearchHeadings, multiHeadings, firstSpace, firstPreset,
      };
    `);
    assert.deepEqual(headings.headings, [
      "Workspaces", "Sidebars", "Commands > General", "Commands > Picker", "Commands > Workspaces", "Commands > Sidebars", "Panes",
    ]);
    assert.equal(headings.selectableHeadings, false);
    assert.ok(headings.commandRows > 0);
    assert.ok(headings.paneRows > 0);
    assert.deepEqual(headings.searchHeadings, [`Space > ${headings.firstSpace}`]);
    assert.deepEqual(headings.presetSearchHeadings, [`Preset > ${headings.firstPreset}`]);
    assert.ok(headings.multiHeadings.length >= 2, `expected matches across spaces: ${JSON.stringify(headings.multiHeadings)}`);
    assert.ok(headings.multiHeadings.every((heading) => heading.startsWith("Space > ")));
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
        spacesPickerRegistered: (app.commands.commands["omux:spaces"]?.name ?? "").endsWith("Open Space…"),
        presetsPickerRegistered: (app.commands.commands["omux:presets"]?.name ?? "").endsWith("Open Preset…"),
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

  await time("space jumps: dynamic names, picker exclusion, static HUD, and no-ops", async () => {
    const defaults = await actionEval("goto.defaults", `
      const p = app.plugins.plugins.omux;
      const ids = Array.from({ length: 9 }, (_, i) => "omux:space:goto-" + (i + 1));
      return {
        enabled: p.getCommandActionEnabled("space:goto"),
        registered: ids.map((id) => ({ id, present: !!app.commands.commands[id], name: app.commands.commands[id]?.name ?? null })),
        moveEnabled: p.getCommandActionEnabled("space:move-tab"),
        moveName: app.commands.commands["omux:space:move-tab"]?.name ?? null,
      };
    `);
    assert.equal(defaults.enabled, false);
    assert.ok(defaults.registered.every((entry) => entry.present === false && entry.name === null));
    assert.equal(defaults.moveEnabled, true);
    assert.ok(defaults.moveName.endsWith("Workspaces > Tab > Move Tab to Space…"));

    const dynamic = await actionEval("goto.dynamicNames", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const ids = Array.from({ length: 9 }, (_, i) => "omux:space:goto-" + (i + 1));
      const snapshot = () => {
        const names = p.workspaces.names.slice();
        return {
          order: names,
          commands: ids.map((id) => ({ id, name: app.commands.commands[id]?.name ?? null })),
          expected: Array.from({ length: 9 }, (_, i) => names[i]
            ? "Omux: Workspaces > Go to Space " + (i + 1) + " - " + names[i]
            : "Omux: Workspaces > Go to Space " + (i + 1)),
        };
      };
      const original = p.workspaces.activeName;
      await p.setCommandActionEnabled("space:goto", true);
      const enabled = snapshot();
      await p.workspaces.create("goto-temp");
      const created = snapshot();
      await p.workspaces.rename("goto-renamed", "goto-temp");
      const renamed = snapshot();
      const index = p.workspaces.names.indexOf("goto-renamed");
      const neighbor = p.workspaces.names[index - 1];
      await p.workspaces.reorder("goto-renamed", neighbor);
      const reordered = snapshot();
      await p.workspaces.reorder("goto-renamed", neighbor);
      const restoreOrder = snapshot();
      await p.workspaces.load(original);
      await p.workspaces.delete("goto-renamed");
      const deleted = snapshot();
      p.openActionsPicker();
      await wait(100);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const actionLabels = Array.from(modal?.querySelectorAll(".omux-action-row") ?? []).map((el) => el.textContent ?? "");
      const hasGotoRow = actionLabels.some((label) => label.includes("Go to Space"));
      modal?.querySelector(".prompt-input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
      await wait(80);
      return { original, enabled, created, renamed, reordered, restoreOrder, deleted, hasGotoRow, actionRows: actionLabels.length };
    `);
    for (const [label, snap] of [
      ["enabled", dynamic.enabled],
      ["created", dynamic.created],
      ["renamed", dynamic.renamed],
      ["reordered", dynamic.reordered],
      ["restored", dynamic.restoreOrder],
      ["deleted", dynamic.deleted],
    ]) {
      assert.equal(snap.commands.length, 9, `${label}: 9 command ids`);
      for (let i = 0; i < 9; i += 1) {
        assert.equal(snap.commands[i].name, snap.expected[i], `${label}: slot ${i + 1} name`);
      }
    }
    assert.equal(dynamic.enabled.order.length, 8);
    assert.equal(dynamic.created.order.length, 9);
    assert.equal(dynamic.created.order[8], "goto-temp");
    assert.match(dynamic.created.commands[8].name, /Go to Space 9 - goto-temp$/);
    assert.ok(dynamic.renamed.order.includes("goto-renamed"));
    assert.notDeepEqual(dynamic.reordered.order, dynamic.renamed.order);
    assert.deepEqual(dynamic.restoreOrder.order, dynamic.renamed.order);
    assert.deepEqual(dynamic.deleted.order, dynamic.enabled.order);
    assert.equal(dynamic.deleted.commands[8].name, "Omux: Workspaces > Go to Space 9");
    assert.equal(dynamic.hasGotoRow, false);
    assert.ok(dynamic.actionRows > 0);
    await assertLiveConsistency(ctx, { focus: "any" }, "goto.dynamic");

    const jump = await actionEval("goto.jumpHud", `
      const p = app.plugins.plugins.omux;
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      const names = p.workspaces.names.slice();
      const active = p.workspaces.activeName;
      const slot = names.findIndex((name) => name !== active) + 1;
      const target = names[slot - 1];
      app.commands.executeCommandById("omux:space:goto-" + slot);
      const switched = await waitUntil(() => p.workspaces.activeName === target);
      const hud = document.querySelector(".omux-navigation-hud");
      const track = hud?.querySelector(".omux-navigation-hud-track");
      return {
        slot, target, switched,
        visible: !!hud?.classList.contains("is-visible"),
        title: hud?.querySelector(".omux-navigation-hud-title")?.textContent ?? "",
        currentLabel: hud?.querySelector(".omux-navigation-hud-current .omux-navigation-hud-label")?.textContent ?? "",
        currentOrder: hud?.querySelector(".omux-navigation-hud-current .omux-navigation-hud-order")?.textContent ?? "",
        animating: !!track?.classList.contains("is-animating"),
        transform: track?.style.transform ?? "",
      };
    `);
    assert.equal(jump.switched, true);
    assert.equal(jump.visible, true);
    assert.equal(jump.title, "Open · Space");
    assert.equal(jump.currentLabel, jump.target);
    assert.equal(jump.currentOrder, `${jump.slot}.`);
    assert.equal(jump.animating, false);
    assert.equal(jump.transform, "");

    const noops = await actionEval("goto.noops", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      const hud = document.querySelector(".omux-navigation-hud");
      const hidden = await waitUntil(() => !hud?.classList.contains("is-visible"), 1600);
      const active = p.workspaces.activeName;
      const activeSlot = p.workspaces.names.indexOf(active) + 1;
      app.commands.executeCommandById("omux:space:goto-" + activeSlot);
      await wait(100);
      const activeNoop = { active: p.workspaces.activeName, visible: !!hud?.classList.contains("is-visible") };
      app.commands.executeCommandById("omux:space:goto-9");
      await wait(100);
      const emptyNoop = { active: p.workspaces.activeName, visible: !!hud?.classList.contains("is-visible") };
      return { hidden, active, activeSlot, activeNoop, emptyNoop };
    `);
    assert.equal(noops.hidden, true);
    assert.equal(noops.activeNoop.active, noops.active);
    assert.equal(noops.activeNoop.visible, false);
    assert.equal(noops.emptyNoop.active, noops.active);
    assert.equal(noops.emptyNoop.visible, false);

    const hudOff = await actionEval("goto.hudSettingOff", `
      const p = app.plugins.plugins.omux;
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      const hud = document.querySelector(".omux-navigation-hud");
      await waitUntil(() => !hud?.classList.contains("is-visible"), 1600);
      await p.setNavigationHudEnabled(false);
      const active = p.workspaces.activeName;
      const names = p.workspaces.names.slice();
      const slot = names.findIndex((name) => name !== active) + 1;
      const target = names[slot - 1];
      app.commands.executeCommandById("omux:space:goto-" + slot);
      const switched = await waitUntil(() => p.workspaces.activeName === target);
      const visible = !!hud?.classList.contains("is-visible");
      await p.setNavigationHudEnabled(true);
      return { slot, target, switched, visible };
    `);
    assert.equal(hudOff.switched, true);
    assert.equal(hudOff.visible, false);

    const restored = await actionEval("goto.restore", `
      const p = app.plugins.plugins.omux;
      const ids = Array.from({ length: 9 }, (_, i) => "omux:space:goto-" + (i + 1));
      await p.workspaces.load(${JSON.stringify(dynamic.original)});
      await p.setCommandActionEnabled("space:goto", false);
      return {
        active: p.workspaces.activeName,
        enabled: p.getCommandActionEnabled("space:goto"),
        registered: ids.map((id) => !!app.commands.commands[id]),
      };
    `);
    assert.equal(restored.active, dynamic.original);
    assert.equal(restored.enabled, false);
    assert.ok(restored.registered.every((present) => present === false));
    await assertLiveConsistency(ctx, { focus: "any" }, "goto.restore");
  });

  await time("move tab: picker previews, background move, and focused target flow", async () => {
    const setup = await actionEval("moveTab.setup", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitTabs = async (name, count, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (p.workspaces.getTabEntries(name).length === count) return true;
          await wait(50);
        }
        return false;
      };
      const notes = app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));
      if (notes.length < 4) throw new Error("need at least four notes");
      const picked = notes.slice(0, 4);
      const original = p.workspaces.activeName;
      const originalNames = p.workspaces.names.slice();
      await p.workspaces.create("e2e-move-target");
      let leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(picked[0], { active: true });
      await wait(400);
      const targetSaved = await waitTabs("e2e-move-target", 1);
      await p.workspaces.create("e2e-move-source");
      leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(picked[1], { active: true });
      leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(picked[2], { active: true });
      leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(picked[3], { active: true });
      await wait(400);
      const sourceSaved = await waitTabs("e2e-move-source", 3);
      return {
        original, originalNames,
        notes: picked.map((note) => note.basename),
        targetSaved, sourceSaved,
        targetTitles: p.workspaces.getTabEntries("e2e-move-target").map((entry) => entry.tab.title),
        sourceTitles: p.workspaces.getTabEntries("e2e-move-source").map((entry) => entry.tab.title),
        activeLeafFile: app.workspace.getActiveFile()?.basename ?? null,
      };
    `);
    assert.equal(setup.targetSaved, true);
    assert.equal(setup.sourceSaved, true);
    assert.deepEqual(setup.targetTitles, [setup.notes[0]]);
    assert.deepEqual(setup.sourceTitles, setup.notes.slice(1));
    assert.equal(setup.activeLeafFile, setup.notes[3]);

    const background = await actionEval("moveTab.background", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      p.moveCurrentTabToSpace();
      await wait(100);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const rows = Array.from(modal?.querySelectorAll(".suggestion-item.omux-workspace-row") ?? []);
      const rowInfo = (row) => ({
        title: row.querySelector(".omux-workspace-title")?.textContent?.trim() ?? "",
        tabs: Array.from(row.querySelectorAll(".omux-workspace-tab")).map((el) => el.textContent ?? ""),
        close: row.querySelectorAll(".omux-workspace-close").length,
        activeBadges: row.querySelectorAll(".omux-workspace-title .flair.mod-pop").length,
      });
      const rowInfos = rows.map(rowInfo);
      const targetRow = rowInfos.find((row) => row.title === "e2e-move-target") ?? null;
      const sourceRowPresent = rowInfos.some((row) => row.title === "e2e-move-source");
      const input = modal?.querySelector(".prompt-input");
      const placeholder = input?.placeholder ?? "";
      input.value = "e2e-move-target";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(120);
      const hintText = (document.querySelector(".prompt-instructions")?.textContent ?? "") + " " + (modal?.textContent ?? "");
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, which: 13,
        ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
        bubbles: true, cancelable: true,
      }));
      const moved = await waitUntil(() =>
        p.workspaces.getTabEntries("e2e-move-target").length === 2
        && p.workspaces.getTabEntries("e2e-move-source").length === 2);
      const modalClosed = await waitUntil(() => !document.querySelector(".prompt-input"), 1000);
      return {
        rowCount: rowInfos.length,
        targetRow,
        sourceRowPresent,
        placeholder,
        hintText,
        moved,
        modalClosed,
        active: p.workspaces.activeName,
        targetTitles: p.workspaces.getTabEntries("e2e-move-target").map((entry) => entry.tab.title),
        sourceTitles: p.workspaces.getTabEntries("e2e-move-source").map((entry) => entry.tab.title),
      };
    `);
    assert.ok(background.rowCount > 1);
    assert.equal(background.sourceRowPresent, false);
    assert.deepEqual(background.targetRow, {
      title: "e2e-move-target",
      tabs: [setup.notes[0]],
      close: 0,
      activeBadges: 0,
    });
    assert.equal(background.placeholder, "Move focused tab to space…");
    assert.match(background.hintText, /move in background/);
    assert.equal(background.moved, true);
    assert.equal(background.modalClosed, true);
    assert.equal(background.active, "e2e-move-source");
    assert.deepEqual(background.targetTitles, [setup.notes[0], setup.notes[3]]);
    assert.deepEqual(background.sourceTitles, [setup.notes[1], setup.notes[2]]);
    await assertLiveConsistency(ctx, { focus: "any" }, "moveTab.background");

    const foreground = await actionEval("moveTab.foreground", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      p.moveCurrentTabToSpace();
      await wait(100);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const input = modal?.querySelector(".prompt-input");
      input.value = "e2e-move-target";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(120);
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, which: 13,
        ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
        bubbles: true, cancelable: true,
      }));
      const moved = await waitUntil(() =>
        p.workspaces.activeName === "e2e-move-target"
        && p.workspaces.names.includes("e2e-move-source")
        && p.workspaces.getTabEntries("e2e-move-target").length === 3);
      const activeFile = app.workspace.getActiveFile()?.basename ?? null;
      return {
        moved,
        active: p.workspaces.activeName,
        names: p.workspaces.names,
        targetTitles: p.workspaces.getTabEntries("e2e-move-target").map((entry) => entry.tab.title),
        sourceTitles: p.workspaces.getTabEntries("e2e-move-source").map((entry) => entry.tab.title),
        activeFile,
      };
    `);
    assert.equal(foreground.moved, true);
    assert.equal(foreground.active, "e2e-move-target");
    assert.ok(foreground.names.includes("e2e-move-source"));
    assert.deepEqual(foreground.targetTitles, [setup.notes[0], setup.notes[3], setup.notes[1]]);
    assert.deepEqual(foreground.sourceTitles, [setup.notes[2]]);
    assert.equal(foreground.activeFile, setup.notes[1]);
    await assertLiveConsistency(ctx, { focus: "any", expectedActiveWorkspace: "e2e-move-target" }, "moveTab.foreground");

    const backgroundEmpty = await actionEval("moveTab.backgroundEmptyFallback", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitUntil = async (fn, ms = 3000) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (fn()) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      await p.workspaces.load("e2e-move-source");
      const sourceActive = p.workspaces.activeName;
      p.moveCurrentTabToSpace();
      await wait(100);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const input = modal?.querySelector(".prompt-input");
      input.value = "e2e-move-target";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(120);
      input.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter", code: "Enter", keyCode: 13, which: 13,
        ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
        bubbles: true, cancelable: true,
      }));
      const moved = await waitUntil(() =>
        p.workspaces.activeName === "e2e-move-target"
        && !p.workspaces.names.includes("e2e-move-source")
        && p.workspaces.getTabEntries("e2e-move-target").length === 4);
      const activeFile = app.workspace.getActiveFile()?.basename ?? null;
      return {
        sourceActive,
        moved,
        active: p.workspaces.activeName,
        targetTitles: p.workspaces.getTabEntries("e2e-move-target").map((entry) => entry.tab.title),
        activeFile,
      };
    `);
    assert.equal(backgroundEmpty.sourceActive, "e2e-move-source");
    assert.equal(backgroundEmpty.moved, true);
    assert.equal(backgroundEmpty.active, "e2e-move-target");
    assert.deepEqual(backgroundEmpty.targetTitles, [
      setup.notes[0], setup.notes[3], setup.notes[1], setup.notes[2],
    ]);
    assert.equal(backgroundEmpty.activeFile, setup.notes[2]);

    const cleanup = await actionEval("moveTab.cleanup", `
      const p = app.plugins.plugins.omux;
      await p.workspaces.load(${JSON.stringify(setup.original)});
      for (const name of ["e2e-move-target", "e2e-move-source"]) {
        if (p.workspaces.names.includes(name)) await p.workspaces.delete(name);
      }
      return { active: p.workspaces.activeName, names: p.workspaces.names };
    `);
    assert.equal(cleanup.active, setup.original);
    assert.deepEqual(cleanup.names, setup.originalNames);
    await assertLiveConsistency(ctx, { focus: "any" }, "moveTab.cleanup");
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
