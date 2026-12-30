import assert from "node:assert/strict";
import { assertLiveConsistency } from "../../support/live-oracle.mjs";

export async function run(ctx) {
  const { evalJs, time, action, actionEval, waitFor, runCommand, sleep } = ctx;

  await time("boot: plugin initializes generated fixture vault", async () => {
    const state = await action("boot.waitReady", () => ctx.waitForPluginReady());
    assert.ok(state.active, "active workspace");
    assert.ok(state.workspaces.length > 0, "workspace exists");
    assert.ok(state.presets.length > 0, "sidebar preset exists");
    const errors = await actionEval("boot.readErrors", `const p=app.plugins.plugins.omux; return JSON.parse(p.getErrorBundle()).entries.filter(e=>e.level==="error");`);
    assert.deepEqual(errors, []);
    const fixture = ctx.fixture;
    assert.deepEqual(new Set(state.workspaces), new Set(fixture.workspaceNames));
    assert.deepEqual(new Set(state.presets), new Set(fixture.presetNames));
    await assertLiveConsistency(ctx, { focus: "any" }, "boot");
  });

  await time("workspace: create, switch, rename, delete", async () => {
    const created = await actionEval("workspace.create", `
      const p=app.plugins.plugins.omux;
      const before=p.workspaces.activeName;
      await p.workspaces.create("bench-ws");
      return { before, active: p.workspaces.activeName, names: p.workspaces.names };
    `);
    assert.equal(created.active, "bench-ws");
    assert.ok(created.names.includes("bench-ws"));
    await assertLiveConsistency(ctx, { focus: "any", expectedActiveWorkspace: "bench-ws" }, "workspace.create");
    await actionEval("workspace.rename", `await app.plugins.plugins.omux.workspaces.rename("bench-renamed", "bench-ws"); return true;`);
    const renamed = await actionEval("workspace.readAfterRename", `const p=app.plugins.plugins.omux; return { active:p.workspaces.activeName, names:p.workspaces.names };`);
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
  });

  await time("sidebar: create, add pane, switch, delete", async () => {
    const setup = await actionEval("sidebar.createAndAddPane", `
      const p=app.plugins.plugins.omux;
      const original=p.sidebars.activePresetName;
      await p.sidebars.create("bench-preset");
      await p.sidebars.addPane("right", "outline");
      const created=p.sidebars.getPreset("bench-preset");
      return {
        original,
        active:p.sidebars.activePresetName,
        hasOutline: p.sidebars.presetHasType(created, "outline"),
        presets:p.sidebars.presetNames,
      };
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
  });

  await time("sidebar: Ctrl+Enter adds a new pane regardless of unique mode", async () => {
    const result = await actionEval("sidebar.ctrlEnterPane", `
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
    assert.equal(result.same, false, "Ctrl+Enter should add a pane to the active preset");
  });

  await time("sidebar: base raw pane Ctrl+Enter adds a new pane to the active preset", async () => {
    const result = await actionEval("sidebar.baseCtrlEnterPane", `
      const p = app.plugins.plugins.omux;
      const original = p.sidebars.activePresetName;
      const originalUnique = p.sidebars.getUniqueSidebarPanes();
      try {
        await p.sidebars.setUniqueSidebarPanes(true);
        await p.sidebars.create("base-ctrl-enter-preset");
        const before = JSON.stringify(p.sidebars.getPreset("base-ctrl-enter-preset"));
        p.openAllPicker();
        await new Promise((resolve) => setTimeout(resolve, 90));
        const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
        const row = modal?.querySelector(".omux-pane-row");
        row?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 40));
        const input = modal?.querySelector(".prompt-input");
        input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 220));
        const after = JSON.stringify(p.sidebars.getPreset("base-ctrl-enter-preset"));
        const closed = !Array.from(document.querySelectorAll(".modal-container")).some((item) => item.contains(row));
        return { before, after, same: before === after, closed };
      } finally {
        await p.sidebars.setUniqueSidebarPanes(originalUnique);
        if (p.sidebars.presetNames.includes("base-ctrl-enter-preset")) await p.sidebars.delete("base-ctrl-enter-preset");
        if (original && p.sidebars.presetNames.includes(original)) await p.sidebars.select(original);
      }
    `);
    assert.equal(result.same, false, "Ctrl+Enter on base raw pane should add to the active preset");
    assert.equal(result.closed, true);
  });

  await time("sidebar: restore prunes extra live panes", async () => {
    const result = await actionEval("sidebar.prune", `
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
    assert.equal(result.skipped, false, "fixture should have an unused sidebar view");
    assert.equal(result.before, 0);
    assert.equal(result.withExtra, 1);
    assert.equal(result.after, 0, "restoring the preset should prune the extra sidebar leaf");
    assert.equal(result.traceEntries, 0, "sidebar-open tracing should be idle when debug logging is off");
  });

  await time("sidebar: file explorer preserves scroll and folder expansion", async () => {
    const result = await actionEval("sidebar.fileExplorerState", `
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
      if (nav && nav.scrollHeight > nav.clientHeight) {
        nav.scrollTop = Math.min(24, nav.scrollHeight - nav.clientHeight);
      }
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
    assert.equal(result.expected.alphaExpanded, true);
    assert.equal(result.expected.betaCollapsed, true);
    assert.ok(result.expected.scrollTop > 0, `expected scroll position: ${JSON.stringify(result.expected)}`);
    assert.equal(result.observed.alphaExpanded, true);
    assert.equal(result.observed.betaCollapsed, true);
    assert.equal(result.observed.scrollTop, result.expected.scrollTop);
  });

  await time("sidebar actions: rename and close commands update presets", async () => {
    const result = await actionEval("sidebar.actions", `
      const p = app.plugins.plugins.omux;
      await p.sidebars.create("action-preset");
      const created = p.sidebars.activePresetName;
      app.commands.executeCommandById("omux:preset:rename");
      await new Promise((resolve) => setTimeout(resolve, 80));
      let modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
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
    assert.equal(result.created, "action-preset");
    assert.equal(result.afterRename.active, "renamed-preset");
    assert.ok(result.afterRename.names.includes("renamed-preset"));
    assert.ok(!result.afterDelete.names.includes("renamed-preset"));
  });

  await time("picker: opens with entries and closes", async () => {
    await action("picker.open", () => runCommand("omux:all"));
    const count = await action("picker.waitSuggestions", () => waitFor(async () => {
      const n = await evalJs(`return document.querySelectorAll(".suggestion-item").length;`);
      return n > 0 ? n : null;
    }, 5000, "picker suggestions"));
    assert.ok(count > 0);
    await action("picker.close", () => evalJs(`document.querySelector(".modal-close-button")?.click(); return true;`));
    await sleep(150);
  });

  await time("picker: base mode adds unselectable Workspaces and Sidebar headings", async () => {
    const result = await actionEval("picker.baseHeadings", `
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
      const input = modal?.querySelector(".prompt-input");
      const query = p.workspaces.names[0] ?? "";
      input.value = query;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(90);
      const searchHeadings = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      return { headings, selectableHeadings, commandRows, paneRows, searchHeadings };
    `);
    assert.deepEqual(result.headings, [
      "Workspaces",
      "Sidebar",
      "Commands > General",
      "Commands > Picker",
      "Commands > Workspace",
      "Commands > Sidebar",
      "Panes",
    ]);
    assert.equal(result.selectableHeadings, false);
    assert.ok(result.commandRows > 0, "base picker should include command rows");
    assert.ok(result.paneRows > 0, "base picker should include full panes rows");
    assert.deepEqual(result.searchHeadings, ["Workspaces"]);
  });

  await time("panes: built-in available and preset rows resolve icons", async () => {
    const result = await actionEval("panes.icons", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const builtin = ["file-explorer", "search", "bookmarks", "backlink", "outgoing-link", "tag", "all-properties", "outline", "file-properties", "graph", "localgraph"];
      const available = p.sidebars.getAvailablePanes();
      const present = builtin.filter((type) => available.some((pane) => pane.type === type));
      const missing = present.filter((type) => !available.find((pane) => pane.type === type)?.icon);
      p.openPanesPicker();
      await wait(90);
      const paneModal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const rows = Array.from(paneModal?.querySelectorAll(".omux-pane-row") ?? []);
      const missingRowIcons = rows.filter((el) => !el.querySelector(".omux-go-icon svg")).length;
      p.openSidebarPicker();
      await wait(90);
      const presetModal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const presetRows = Array.from(presetModal?.querySelectorAll(".omux-go-sidebar-pane") ?? []);
      const presetIcons = presetRows.map((row) => row.querySelector(".omux-go-icon svg"));
      await wait(180);
      const saved = JSON.parse(await app.vault.adapter.read(".obsidian/plugins/omux/data.json"));
      const visualTypes = Object.keys(saved.paneVisuals ?? {});
      return {
        present,
        missing,
        rowCount: rows.length,
        missingRowIcons,
        presetPaneRows: presetRows.length,
        presetMissingIcons: presetIcons.filter((svg) => !svg).length,
        presetGenericIcons: presetIcons.filter((svg) => svg?.classList.contains("lucide-square-dashed")).length,
        visualTypes,
      };
    `);
    assert.ok(result.present.length >= 6, `present: ${JSON.stringify(result.present)}`);
    assert.deepEqual(result.missing, []);
    assert.ok(result.rowCount > 0);
    assert.equal(result.missingRowIcons, 0);
    assert.ok(result.presetPaneRows > 0);
    assert.equal(result.presetMissingIcons, 0);
    assert.equal(result.presetGenericIcons, 0);
    assert.ok(result.visualTypes.includes("outline"), `persisted pane visuals: ${JSON.stringify(result.visualTypes)}`);
    assert.equal(result.visualTypes.includes("markdown"), false);
  });

  await time("tabs: captures non-file view icons in tab picker", async () => {
    const result = await actionEval("tabs.icons", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.workspaces.activeName;
      const file = await app.vault.create("omux-icon-canvas.canvas", JSON.stringify({ nodes: [], edges: [] }));
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(file, { active: true });
      await wait(500);
      const liveIcon = leaf.view?.getIcon?.() ?? "";
      const entries = p.workspaces.getTabEntries(p.workspaces.activeName);
      const entry = entries.find((candidate) => candidate.tab.title.includes("omux-icon-canvas"));
      const capturedIcon = entry?.tab.icon ?? "";
      p.openTabsPicker();
      await wait(90);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const row = Array.from(modal?.querySelectorAll(".suggestion-item.omux-go-tab") ?? [])
        .find((el) => (el.textContent ?? "").includes("omux-icon-canvas"));
      const svg = row?.querySelector(".omux-go-icon svg");
      const rowIconClass = svg?.getAttribute("class") ?? "";
      modal?.querySelector(".modal-close-button")?.click();
      await wait(80);
      if (entry?.id) await p.workspaces.closeTab(original, entry.id);
      if (app.vault.getAbstractFileByPath("omux-icon-canvas.canvas")) await app.vault.delete(file);
      if (p.workspaces.activeName !== original) await p.workspaces.load(original);
      return { liveIcon, capturedIcon, rowIconClass };
    `);
    assert.ok(result.liveIcon.length > 0 && result.liveIcon !== "lucide-file", `live icon: ${result.liveIcon}`);
    assert.equal(result.capturedIcon, result.liveIcon);
    assert.ok(result.rowIconClass.includes(result.liveIcon), `render icon class: ${result.rowIconClass}`);
  });

  await time("picker: row icons are vertically centered with labels", async () => {
    const result = await actionEval("picker.iconCenter", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      p.openAllPicker();
      await wait(90);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const rows = Array.from(modal?.querySelectorAll(".omux-go-row, .omux-pane-row") ?? [])
        .filter((row) => row.querySelector(".omux-go-icon svg"));
      const samples = rows.slice(0, 16).map((row) => {
        const icon = row.querySelector(".omux-go-icon");
        const svg = icon?.querySelector("svg");
        const label = row.querySelector(".omux-go-label") ??
          Array.from(row.querySelectorAll("span")).find((el) => !el.classList.contains("omux-go-icon"));
        const iconRect = icon?.getBoundingClientRect();
        const labelRect = label?.getBoundingClientRect();
        return {
          alignItems: icon ? getComputedStyle(icon).alignItems : "",
          svgDisplay: svg ? getComputedStyle(svg).display : "",
          delta: iconRect && labelRect
            ? Math.abs((iconRect.top + iconRect.height / 2) - (labelRect.top + labelRect.height / 2))
            : 99,
        };
      });
      modal?.querySelector(".modal-close-button")?.click();
      await wait(80);
      return {
        count: rows.length,
        centered: samples.every((sample) => sample.alignItems === "center" && sample.delta <= 1),
        svgBlock: samples.every((sample) => sample.svgDisplay === "block"),
        maxDelta: Math.max(0, ...samples.map((sample) => sample.delta)),
      };
    `);
    assert.ok(result.count > 0, "expected picker rows with icons");
    assert.equal(result.centered, true, `max icon center delta: ${result.maxDelta}`);
    assert.equal(result.svgBlock, true);
  });

  await time("hud: revolver animation on first and repeat cycles", async () => {
    const result = await actionEval("hud.cycle", `
      const p = app.plugins.plugins.omux;
      const original = p.workspaces.activeName;
      const first = p.cycleWorkspace(1);
      const hud = document.querySelector(".omux-navigation-hud");
      const track = hud?.querySelector(".omux-navigation-hud-track");
      const viewport = hud?.querySelector(".omux-navigation-hud-viewport");
      const title = hud?.querySelector(".omux-navigation-hud-title");
      const currentRow = hud?.querySelector(".omux-navigation-hud-current");
      const currentRowStyle = currentRow ? getComputedStyle(currentRow) : null;
      const previousRow = hud?.querySelector(".omux-navigation-hud-previous");
      const nextRow = hud?.querySelector(".omux-navigation-hud-next");
      const firstState = {
        visible: !!hud?.classList.contains("is-visible"),
        title: title?.textContent ?? "",
        track: !!track,
        animating: !!track?.classList.contains("is-animating"),
        overflow: viewport ? getComputedStyle(viewport).overflow : "",
        hudOverflow: hud ? getComputedStyle(hud).overflow : "",
        titleOutsideViewport: !!title && !!viewport && !viewport.contains(title),
        trackInsideViewport: !!track && !!viewport && viewport.contains(track),
        transition: track ? getComputedStyle(track).transitionProperty : "",
        transitionDuration: track ? getComputedStyle(track).transitionDuration : "",
        willChange: track ? getComputedStyle(track).willChange : "",
        radius: hud ? getComputedStyle(hud).borderRadius : "",
        rowTransitionProperty: currentRowStyle?.transitionProperty ?? "",
        rowTransitionDuration: currentRowStyle?.transitionDuration ?? "",
        currentOpacity: currentRow ? getComputedStyle(currentRow).opacity : "",
        previousOpacity: previousRow ? getComputedStyle(previousRow).opacity : "",
        nextOpacity: nextRow ? getComputedStyle(nextRow).opacity : "",
      };
      const second = p.cycleWorkspace(1);
      const repeatState = {
        visible: !!hud?.classList.contains("is-visible"),
        animating: !!track?.classList.contains("is-animating"),
        sameNode: hud === document.querySelector(".omux-navigation-hud"),
      };
      await Promise.all([first, second]);
      p.navigationHud.hide();
      await p.workspaces.load(original);
      return { firstState, repeatState };
    `);
    assert.equal(result.firstState.visible, true);
    assert.equal(result.firstState.title, "Open · Space");
    assert.equal(result.firstState.track, true);
    assert.equal(result.firstState.animating, true);
    assert.equal(result.firstState.overflow, "hidden");
    assert.notEqual(result.firstState.hudOverflow, "hidden");
    assert.equal(result.firstState.titleOutsideViewport, true);
    assert.equal(result.firstState.trackInsideViewport, true);
    assert.ok(result.firstState.transition.includes("transform"), `track transition: ${result.firstState.transition}`);
    assert.ok(result.firstState.transitionDuration.includes("0.15s"));
    assert.equal(result.firstState.willChange, "transform");
    assert.equal(result.firstState.radius, "12px");
    assert.ok(result.firstState.rowTransitionProperty.includes("color"));
    assert.ok(result.firstState.rowTransitionProperty.includes("opacity"));
    assert.ok(result.firstState.rowTransitionProperty.includes("background-color"));
    assert.ok(result.firstState.rowTransitionDuration.includes("0.15s"));
    assert.equal(result.firstState.currentOpacity, "1");
    assert.equal(result.firstState.previousOpacity, "0.6");
    assert.equal(result.firstState.nextOpacity, "0.6");
    assert.equal(result.repeatState.visible, true);
    assert.equal(result.repeatState.animating, true);
    assert.equal(result.repeatState.sameNode, true);
  });

  await time("hud: swap keeps current centered and moves the other item across it", async () => {
    const result = await actionEval("hud.swap", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const names = p.workspaces.names.slice();
      const original = p.workspaces.activeName;
      await p.workspaces.load(names[0]);
      p.navigationHud.showReorder({ kind: "workspace", current: names[0], names }, 1);
      const enteringProbe = document.querySelector(".omux-navigation-hud-next");
      const targetProbe = document.querySelector(".omux-navigation-hud-previous");
      const ghostProbe = document.querySelector(".omux-navigation-hud-swap-ghost");
      const ghostProbeStyle = ghostProbe ? getComputedStyle(ghostProbe) : null;
      const tapeProbeItems = Array.from(document.querySelectorAll(".omux-navigation-hud-order-tape-item"));
      const tapeItemStyle = tapeProbeItems[0] ? getComputedStyle(tapeProbeItems[0]) : null;
      const enteringStart = {
        opacity: enteringProbe ? getComputedStyle(enteringProbe).opacity : "",
        transitionProperty: enteringProbe ? getComputedStyle(enteringProbe).transitionProperty : "",
        targetDim: !!targetProbe?.classList.contains("is-swap-dim"),
        ghostDim: !!ghostProbe?.classList.contains("is-swap-dim"),
        ghostTransition: ghostProbeStyle?.transitionProperty ?? "",
        ghostTransitionDuration: ghostProbeStyle?.transitionDuration ?? "",
        tapeEnteringOpacity: tapeProbeItems[3] ? getComputedStyle(tapeProbeItems[3]).opacity : "",
        tapeTransitionProperty: tapeItemStyle?.transitionProperty ?? "",
        tapeTransitionDuration: tapeItemStyle?.transitionDuration ?? "",
      };
      await wait(170);
      const tapeMidItems = Array.from(document.querySelectorAll(".omux-navigation-hud-order-tape-item"));
      const tapeMid = {
        currentSlots: tapeMidItems
          .map((item, index) => item.classList.contains("is-current-slot") ? index : -1)
          .filter((index) => index >= 0),
        opacities: tapeMidItems.map((item) => getComputedStyle(item).opacity),
      };
      p.navigationHud.hide();
      await p.swapWorkspace("next");
      const hud = document.querySelector(".omux-navigation-hud");
      const title = hud?.querySelector(".omux-navigation-hud-title");
      const current = hud?.querySelector(".omux-navigation-hud-current");
      const previous = hud?.querySelector(".omux-navigation-hud-previous");
      const entering = hud?.querySelector(".omux-navigation-hud-next");
      const ghost = hud?.querySelector(".omux-navigation-hud-swap-ghost");
      const labelOf = (el) => el?.querySelector(".omux-navigation-hud-label")?.textContent ?? "";
      const orderOf = (el) => el?.querySelector(".omux-navigation-hud-order")?.textContent ?? "";
      const probe = document.createElement("div");
      probe.style.color = "var(--text-faint)";
      probe.style.fontSize = "var(--font-ui-small)";
      document.body.appendChild(probe);
      const probeStyle = getComputedStyle(probe);
      const titleStyle = title ? getComputedStyle(title) : null;
      const currentStyle = current ? getComputedStyle(current) : null;
      const hudStyle = hud ? getComputedStyle(hud) : null;
      const ghostStyle = ghost ? getComputedStyle(ghost) : null;
      const enteringStyle = entering ? getComputedStyle(entering) : null;
      const tape = hud?.querySelector(".omux-navigation-hud-order-tape");
      const tapeStyle = tape ? getComputedStyle(tape) : null;
      const tapeItems = Array.from(hud?.querySelectorAll(".omux-navigation-hud-order-tape-item") ?? []);
      const currentRowOrder = current?.querySelector(".omux-navigation-hud-order");
      const currentRowOrderStyle = currentRowOrder ? getComputedStyle(currentRowOrder) : null;
      const ghostOrderStyle = ghost?.querySelector(".omux-navigation-hud-order")
        ? getComputedStyle(ghost.querySelector(".omux-navigation-hud-order"))
        : null;
      const tokens = {
        titleColor: titleStyle?.color === probeStyle.color,
        titleSize: titleStyle?.fontSize === probeStyle.fontSize,
        currentBackground: currentStyle?.backgroundColor === hudStyle?.backgroundColor,
        currentZ: currentStyle?.zIndex ?? "",
        currentAboveGhost: Number(currentStyle?.zIndex ?? 0) > Number(ghostStyle?.zIndex ?? 0),
        currentTransitionProperty: currentStyle?.transitionProperty ?? "",
        currentTransitionDuration: currentStyle?.transitionDuration ?? "",
        enteringSameGray: enteringStyle?.color === currentStyle?.color,
        enteringDimmed: enteringStyle?.opacity === "0.6",
        enteringTransitionProperty: enteringStyle?.transitionProperty ?? "",
        enteringTransitionDuration: enteringStyle?.transitionDuration ?? "",
      };
      probe.remove();
      const immediate = {
        title: title?.textContent ?? "",
        current: labelOf(current),
        currentOrder: orderOf(current),
        previous: labelOf(previous),
        previousOrder: orderOf(previous),
        ghost: labelOf(ghost),
        ghostTransition: ghostStyle?.transitionProperty ?? "",
        enteringTransition: enteringStyle?.transitionProperty ?? "",
        enteringClass: !!entering?.classList.contains("is-swap-entering"),
        enteringOrder: orderOf(entering),
        trackAnimating: !!hud?.querySelector(".omux-navigation-hud-track")?.classList.contains("is-animating"),
        previousHidden: previous?.style.visibility ?? "",
        tapeAnimated: !!tape?.classList.contains("is-animating"),
        tapeItemCount: tapeItems.length,
        tapeTexts: tapeItems.map((el) => el.textContent ?? ""),
        tapeTransform: tape?.style.transform ?? "",
        tapeTransition: tapeStyle?.transitionProperty ?? "",
        tapeTransitionDuration: tapeStyle?.transitionDuration ?? "",
        tapeZ: tapeStyle?.zIndex ?? "",
        currentRowOrderHidden: currentRowOrderStyle?.visibility === "hidden",
        ghostRowOrderHidden: ghostOrderStyle?.visibility === "hidden",
        targetName: names[1],
        scopeCount: names.length,
      };
      await wait(360);
      const after = {
        ghostGone: !hud?.querySelector(".omux-navigation-hud-swap-ghost"),
        tapeGone: !hud?.querySelector(".omux-navigation-hud-order-tape"),
        swappingClass: !!hud?.classList.contains("is-swapping"),
        currentRowOrderVisible: current?.querySelector(".omux-navigation-hud-order")
          ? getComputedStyle(current.querySelector(".omux-navigation-hud-order")).visibility === "visible"
          : false,
        previousVisible: previous?.style.visibility ?? "",
        previousSwapDim: !!previous?.classList.contains("is-swap-dim"),
        previousDimmed: previous ? getComputedStyle(previous).opacity === "0.6" : false,
        enteringClassRetained: !!entering?.classList.contains("is-swap-entering"),
        enteringDimmed: entering ? getComputedStyle(entering).opacity === "0.6" : false,
        enteringTransformCleared: entering?.style.transform === "",
      };
      await p.swapWorkspace("previous");
      const reverseTape = hud?.querySelector(".omux-navigation-hud-order-tape");
      const reverseItems = Array.from(hud?.querySelectorAll(".omux-navigation-hud-order-tape-item") ?? []);
      const reverse = {
        tapeTransform: reverseTape?.style.transform ?? "",
        tapeTexts: reverseItems.map((el) => el.textContent ?? ""),
        currentSlots: reverseItems
          .map((item, index) => item.classList.contains("is-current-slot") ? index : -1)
          .filter((index) => index >= 0),
        enteringOpacity: reverseItems[0] ? getComputedStyle(reverseItems[0]).opacity : "",
      };
      p.navigationHud.hide();
      await p.workspaces.load(original);
      return { immediate, after, reverse, enteringStart, tapeMid, tokens, selected: names[0] };
    `);
    assert.equal(result.immediate.title, "Swap · Space");
    assert.equal(result.immediate.current, result.selected);
    assert.equal(result.immediate.currentOrder, "2.");
    assert.equal(result.immediate.previous, result.immediate.targetName);
    assert.equal(result.immediate.previousOrder, "1.");
    assert.equal(result.immediate.ghost, result.immediate.targetName);
    assert.ok(result.immediate.ghostTransition.includes("transform"), `ghost transition: ${result.immediate.ghostTransition}`);
    assert.ok(result.immediate.ghostTransition.includes("color"));
    assert.ok(result.immediate.ghostTransition.includes("opacity"));
    assert.ok(result.immediate.enteringTransition.includes("transform"), `entering transition: ${result.immediate.enteringTransition}`);
    assert.equal(result.immediate.enteringClass, true);
    assert.equal(result.immediate.trackAnimating, false);
    assert.equal(result.immediate.previousHidden, "hidden");
    assert.equal(result.immediate.tapeAnimated, true);
    assert.equal(result.immediate.tapeItemCount, 4);
    assert.equal(result.immediate.tapeTexts[0], `${result.immediate.scopeCount}.`);
    assert.equal(result.immediate.tapeTexts[1], result.immediate.previousOrder);
    assert.equal(result.immediate.tapeTexts[2], result.immediate.currentOrder);
    assert.equal(result.immediate.tapeTexts[3], result.immediate.enteringOrder);
    assert.ok(result.immediate.tapeTransform.startsWith("translateY(-"), `tape transform: ${result.immediate.tapeTransform}`);
    assert.ok(result.immediate.tapeTransition.includes("transform"));
    assert.ok(result.immediate.tapeTransitionDuration.includes("0.15s"));
    assert.ok(Number(result.immediate.tapeZ) > Number(result.tokens.currentZ ?? 0), "tape should sit above rows");
    assert.equal(result.immediate.currentRowOrderHidden, true);
    assert.equal(result.immediate.ghostRowOrderHidden, true);
    assert.equal(result.after.tapeGone, true);
    assert.equal(result.reverse.tapeTransform, "translateY(0px)");
    assert.deepEqual(result.reverse.tapeTexts, result.immediate.tapeTexts);
    assert.equal(result.after.swappingClass, false);
    assert.equal(result.after.currentRowOrderVisible, true);
    assert.equal(result.after.ghostGone, true);
    assert.equal(result.after.previousVisible, "");
    assert.equal(result.after.previousSwapDim, true);
    assert.equal(result.after.previousDimmed, true);
    assert.equal(result.after.enteringClassRetained, true);
    assert.equal(result.after.enteringDimmed, true);
    assert.equal(result.after.enteringTransformCleared, true);
    assert.equal(result.tokens.titleColor, true);
    assert.equal(result.tokens.titleSize, true);
    assert.equal(result.tokens.currentBackground, true);
    assert.equal(result.tokens.currentAboveGhost, true);
    assert.equal(result.tokens.enteringSameGray, true);
    assert.equal(result.tokens.enteringDimmed, true);
    assert.equal(result.enteringStart.opacity, "0.6");
    assert.ok(result.enteringStart.transitionProperty.includes("transform"));
    assert.equal(result.enteringStart.targetDim, true);
    assert.equal(result.enteringStart.ghostDim, true);
    assert.equal(result.enteringStart.tapeEnteringOpacity, "0.6");
    assert.ok(result.enteringStart.tapeTransitionProperty.includes("opacity"));
    assert.ok(result.enteringStart.tapeTransitionDuration.includes("0.15s"));
    assert.deepEqual(result.tapeMid.currentSlots, [2]);
    assert.deepEqual(result.tapeMid.opacities, ["0.6", "0.6", "1", "0.6"]);
    assert.deepEqual(result.reverse.currentSlots, [1]);
    assert.equal(result.reverse.enteringOpacity, "0.6");
    assert.ok(result.enteringStart.ghostTransition.includes("transform"));
    assert.ok(result.enteringStart.ghostTransition.includes("color"));
    assert.ok(result.enteringStart.ghostTransition.includes("opacity"));
    assert.ok(result.enteringStart.ghostTransitionDuration.startsWith("0.15s"));
    assert.ok(result.tokens.currentTransitionProperty.includes("color"));
    assert.ok(result.tokens.currentTransitionProperty.includes("opacity"));
    assert.ok(result.tokens.currentTransitionProperty.includes("background-color"));
    assert.ok(result.tokens.currentTransitionDuration.includes("0.15s"));
    assert.ok(result.tokens.enteringTransitionProperty.includes("transform"));
    assert.ok(result.tokens.enteringTransitionProperty.includes("color"));
    assert.ok(result.tokens.enteringTransitionProperty.includes("opacity"));
    assert.ok(result.tokens.enteringTransitionDuration.includes("0.15s"));
  });

  await time("hud: repeated workspace swaps wrap and keep updating", async () => {
    const result = await actionEval("hud.swapRepeat", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.workspaces.activeName;
      const before = p.workspaces.names.slice();
      await p.workspaces.load(before[before.length - 1]);
      const first = p.swapWorkspace("next");
      await wait(20);
      const hud = () => document.querySelector(".omux-navigation-hud");
      const duringFirst = {
        visible: !!hud()?.classList.contains("is-visible"),
        title: hud()?.querySelector(".omux-navigation-hud-title")?.textContent ?? "",
      };
      await first;
      const afterFirst = { names: p.workspaces.names.slice(), active: p.workspaces.activeName };
      const repeated = [p.swapWorkspace("next"), p.swapWorkspace("next"), p.swapWorkspace("next")];
      await wait(20);
      const duringRepeat = {
        visible: !!hud()?.classList.contains("is-visible"),
        title: hud()?.querySelector(".omux-navigation-hud-title")?.textContent ?? "",
      };
      await Promise.all(repeated);
      await wait(200);
      const afterRepeat = {
        names: p.workspaces.names.slice(),
        active: p.workspaces.activeName,
        visible: !!hud()?.classList.contains("is-visible"),
      };
      p.navigationHud.hide();
      await p.workspaces.load(original);
      return { before, duringFirst, afterFirst, duringRepeat, afterRepeat };
    `);
    assert.equal(result.duringFirst.visible, true);
    assert.equal(result.duringFirst.title, "Swap · Space");
    assert.equal(result.afterFirst.active, result.afterFirst.names[0]);
    assert.equal(result.duringRepeat.visible, true);
    assert.equal(result.duringRepeat.title, "Swap · Space");
    assert.notDeepEqual(result.afterRepeat.names, result.afterFirst.names);
    assert.equal(result.afterRepeat.visible, true);
  });

  await time("native: sidebar apply saves Obsidian workspace layout", async () => {
    const result = await actionEval("native.saveLayout", `
      const p = app.plugins.plugins.omux;
      await p.host.saveNativeLayout();
      const raw = await app.vault.adapter.read(".obsidian/workspace.json");
      const layout = JSON.parse(raw);
      return {
        hasMain: !!layout.main,
        hasLeft: !!layout.left,
        hasRight: !!layout.right,
        hasActive: typeof layout.active === "string" && layout.active.length > 0,
      };
    `);
    assert.equal(result.hasMain, true);
    assert.equal(result.hasLeft, true);
    assert.equal(result.hasRight, true);
    assert.equal(result.hasActive, true);
  });

  await time("loading: picker and HUD show loading before initialization", async () => {
    const result = await actionEval("loading.state", `
      const p = app.plugins.plugins.omux;
      const wasReady = p.initialized;
      try {
        p.initialized = false;
        p.cycleWorkspace(1);
        const hud = document.querySelector(".omux-navigation-hud");
        const hudVisible = !!hud?.classList.contains("is-visible");
        const hudText = hud?.querySelector(".omux-navigation-hud-current")?.textContent ?? "";
        p.navigationHud.hide();
        p.openWorkspacePicker();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
        const pickerText = modal?.textContent ?? "";
        const pickerRows = modal?.querySelectorAll(".suggestion-item").length ?? 0;
        document.querySelector(".modal-close-button")?.click();
        return { hudVisible, hudText, pickerText, pickerRows };
      } finally {
        p.initialized = wasReady;
        p.navigationHud.hide();
      }
    `);
    assert.equal(result.hudVisible, true);
    assert.equal(result.hudText, "loading...");
    assert.equal(result.pickerRows, 0, "picker should not render selectable rows while loading");
    assert.ok(result.pickerText.includes("Loading..."), `picker loading text: ${result.pickerText}`);
  });

  await time("hud: loading exit uses the normal fade-out transition", async () => {
    const result = await actionEval("hud.loadingExit", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      p.navigationHud.showLoading("workspace");
      const hud = document.querySelector(".omux-navigation-hud");
      p.navigationHud.hideLoading();
      const hudStyle = hud ? getComputedStyle(hud) : null;
      const leaving = {
        visible: !!hud?.classList.contains("is-visible"),
        leavingClass: !!hud?.classList.contains("is-leaving"),
        transitionProperty: hudStyle?.transitionProperty ?? "",
        transitionDuration: hudStyle?.transitionDuration ?? "",
        title: hud?.querySelector(".omux-navigation-hud-title")?.textContent ?? "",
      };
      await wait(300);
      const after = {
        visible: !!hud?.classList.contains("is-visible"),
        leavingClass: !!hud?.classList.contains("is-leaving"),
      };
      p.navigationHud.hide();
      return { leaving, after };
    `);
    assert.equal(result.leaving.visible, true);
    assert.equal(result.leaving.leavingClass, true);
    assert.ok(result.leaving.transitionProperty.includes("opacity"));
    assert.ok(result.leaving.transitionDuration.includes("0.25s"));
    assert.equal(result.leaving.title, "Open · Space");
    assert.equal(result.after.visible, false);
    assert.equal(result.after.leavingClass, false);
  });

  await time("commands: toggles default and swap workspace/sidebar order", async () => {
    const result = await actionEval("commands.toggles", `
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
        sidebarRenameRegistered: !!app.commands.commands["omux:preset:rename"],
        sidebarCloseRegistered: !!app.commands.commands["omux:preset:close"],
        sidebarRecentRegistered: !!app.commands.commands["omux:preset:recent"],
      };
      await p.setCommandActionEnabled("space:swap-next", true);
      const enabled = {
        enabled: p.getCommandActionEnabled("space:swap-next"),
        registered: !!app.commands.commands["omux:space:swap-next"],
      };
      await p.setCommandActionEnabled("space:next", false);
      const disabled = {
        enabled: p.getCommandActionEnabled("space:next"),
        registered: !!app.commands.commands["omux:space:next"],
      };
      await p.setCommandActionEnabled("space:next", true);
      await p.setCommandActionEnabled("space:swap-next", false);

      const workspacesBefore = p.workspaces.names.slice();
      const activeWorkspace = p.workspaces.activeName;
      const workspaceIndex = workspacesBefore.indexOf(activeWorkspace);
      await p.workspaces.swapActive("next");
      const workspacesAfter = p.workspaces.names.slice();
      const presetsBefore = p.sidebars.presetNames.slice();
      const activePreset = p.sidebars.activePresetName;
      const presetIndex = presetsBefore.indexOf(activePreset);
      await p.sidebars.swapActive("previous");
      const presetsAfter = p.sidebars.presetNames.slice();
      return {
        before,
        enabled,
        disabled,
        workspaceMoved: workspacesAfter.indexOf(activeWorkspace) === (workspaceIndex + 1) % workspacesAfter.length,
        presetMoved: presetsAfter.indexOf(activePreset) === (presetIndex - 1 + presetsAfter.length) % presetsAfter.length,
      };
    `);
    assert.equal(result.before.moveNextEnabled, false);
    assert.equal(result.before.moveLastEnabled, false);
    assert.equal(result.before.sidebarMoveNextEnabled, false);
    assert.equal(result.before.sidebarMoveLastEnabled, false);
    assert.equal(result.before.moveNextRegistered, false);
    assert.equal(result.before.nextRegistered, true);
    assert.equal(result.before.spacesPickerRegistered, true);
    assert.equal(result.before.presetsPickerRegistered, true);
    assert.equal(result.before.sidebarRenameRegistered, true);
    assert.equal(result.before.sidebarCloseRegistered, true);
    assert.equal(result.before.sidebarRecentRegistered, true);
    assert.equal(result.enabled.enabled, true);
    assert.equal(result.enabled.registered, true);
    assert.equal(result.disabled.enabled, false);
    assert.equal(result.disabled.registered, false);
    assert.equal(result.workspaceMoved, true);
    assert.equal(result.presetMoved, true);
  });

  await time("ribbon: picker and management items default to All and Workspace", async () => {
    const result = await actionEval("ribbon.defaults", `
      const p = app.plugins.plugins.omux;
      const items = Array.from(document.querySelectorAll(".side-dock-ribbon-action"))
        .filter((el) => (el.getAttribute("aria-label") ?? "").startsWith("Omux:"))
        .map((el) => ({ title: el.getAttribute("aria-label"), hidden: el.style.display === "none" }));
      const ribbonMeta = app.workspace.leftRibbon.items
        .filter((item) => item.title.startsWith("Omux:"))
        .map((item) => ({ title: item.title, hidden: item.hidden }));
      const ids = [
        "all", "workspace", "spaces", "tabs", "sidebar", "presets", "panes", "actions",
        "space:new", "space:rename", "space:close",
        "preset:new", "preset:rename", "preset:close",
      ];
      const before = Object.fromEntries(ids.map((id) => [id, p.getRibbonItemEnabled(id)]));
      await p.setRibbonItemEnabled("sidebar", true);
      const afterToggle = p.getRibbonItemEnabled("sidebar");
      const afterToggleHidden = app.workspace.leftRibbon.items.find((item) => item.title === "Omux: Sidebar")?.hidden;
      await p.setRibbonItemEnabled("sidebar", false);
      const afterRestoreHidden = app.workspace.leftRibbon.items.find((item) => item.title === "Omux: Sidebar")?.hidden;
      return { items, ribbonMeta, before, afterToggle, afterToggleHidden, afterRestoreHidden };
    `);
    for (const id of [
      "all", "workspace", "spaces", "tabs", "sidebar", "presets", "panes", "actions",
      "space:new", "space:rename", "space:close",
      "preset:new", "preset:rename", "preset:close",
    ]) {
      assert.equal(result.before[id], id === "all" || id === "workspace", `${id} default`);
    }
    assert.equal(result.afterToggle, true);
    assert.equal(result.afterToggleHidden, false);
    assert.equal(result.afterRestoreHidden, true);
    const byTitle = Object.fromEntries(result.items.map((item) => [item.title, item]));
    const byMetaTitle = Object.fromEntries(result.ribbonMeta.map((item) => [item.title, item]));
    assert.equal(byTitle["Omux: All"]?.hidden, false);
    assert.equal(byTitle["Omux: Workspace"]?.hidden, false);
    for (const title of [
      "Omux: Spaces", "Omux: Tabs", "Omux: Sidebar", "Omux: Presets", "Omux: Panes", "Omux: Actions",
      "Omux: New Space", "Omux: Rename Space", "Omux: Close Space",
      "Omux: New Preset", "Omux: Rename Preset", "Omux: Close Preset",
    ]) {
      assert.equal(byTitle[title]?.hidden, true, `${title} hidden by default`);
      assert.equal(byMetaTitle[title]?.hidden, true, `${title} hidden metadata by default`);
    }
    assert.equal(byMetaTitle["Omux: All"]?.hidden, false);
    assert.equal(byMetaTitle["Omux: Workspace"]?.hidden, false);
  });

  await time("tabs picker: $ within workspace mode lists tabs only and Open Tabs action exists", async () => {
    const result = await actionEval("tabs.picker", `
      const p = app.plugins.plugins.omux;
      const activeModal = () => Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const commandExists = !!app.commands.commands["omux:tabs"];
      p.openTabsPicker();
      await new Promise((resolve) => setTimeout(resolve, 80));
      let modal = activeModal();
      const directBreadcrumb = modal?.querySelector(".omux-picker-breadcrumb-path")?.textContent ?? "";
      const directRows = Array.from(modal?.querySelectorAll(".suggestion-item") ?? []).map((el) => el.textContent ?? "");
      const directHeadings = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      const directHeadersSelectable = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? [])
        .some((el) => el.classList.contains("suggestion-item") || !!el.closest(".suggestion-item"));
      const tabInput = modal?.querySelector(".prompt-input");
      tabInput.value = "Note";
      tabInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 90));
      const searchHeadings = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      modal?.querySelector(".modal-close-button")?.click();
      await new Promise((resolve) => setTimeout(resolve, 60));

      p.openAllPicker();
      await new Promise((resolve) => setTimeout(resolve, 80));
      modal = activeModal();
      const input = modal?.querySelector(".prompt-input");
      input.value = "@";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
      const workspaceSymbols = Array.from(modal?.querySelectorAll(".omux-picker-symbol") ?? []).map((el) => el.textContent);
      input.value = "$";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
      const dollarBreadcrumb = modal?.querySelector(".omux-picker-breadcrumb-path")?.textContent ?? "";
      const tabRows = Array.from(modal?.querySelectorAll(".omux-go-tab") ?? []).map((el) => el.textContent ?? "");
      const workspaceRows = modal?.querySelectorAll(".omux-workspace-row").length ?? 0;
      modal?.querySelector(".modal-close-button")?.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { commandExists, directBreadcrumb, directRows: directRows.slice(0, 12), directHeadings, directHeadersSelectable, searchHeadings, workspaceSymbols, dollarBreadcrumb, tabRows: tabRows.slice(0, 8), workspaceRows };
    `);
    assert.equal(result.commandExists, true);
    assert.equal(result.directBreadcrumb, "omux > workspace > tabs");
    assert.ok(result.directRows.length > 0, "tab picker should list tabs");
    assert.ok(result.directHeadings.length > 0, "tab picker should show workspace headings");
    assert.equal(result.directHeadersSelectable, false);
    assert.deepEqual(result.searchHeadings, result.directHeadings);
    assert.ok(result.workspaceSymbols.some((text) => text.includes("$ tabs")), `workspace symbols: ${JSON.stringify(result.workspaceSymbols)}`);
    assert.equal(result.dollarBreadcrumb, "omux > workspace > tabs");
    assert.equal(result.workspaceRows, 0, "tab picker should not list workspace rows");
    assert.ok(result.tabRows.length > 0, "tab picker should list tab rows");
    assert.ok(result.tabRows.every((text) => !text.includes("·")), `tab rows should not repeat heading context: ${JSON.stringify(result.tabRows)}`);
  });

  await time("picker: hints and keybind actions follow the selected row type", async () => {
    const result = await actionEval("picker.dynamicHints", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const activeModal = () => Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const hints = (modal) => Array.from(modal?.querySelectorAll(".prompt-instructions .prompt-instruction") ?? [])
        .map((el) => el.querySelector("span:not(.prompt-instruction-command)")?.textContent ?? "");
      const hover = async (modal, selector) => {
        const row = modal?.querySelector(selector);
        row?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
        await wait(35);
        return !!row;
      };
      const close = async (modal) => {
        modal?.querySelector(".modal-close-button")?.click();
        await wait(80);
      };
      p.openAllPicker();
      await wait(90);
      let modal = activeModal();
      const workspaceHints = hints(modal);
      const hasTab = await hover(modal, ".omux-go-tab");
      const tabHints = hints(modal);
      const hasAction = await hover(modal, ".omux-action-row");
      const actionHints = hints(modal);
      const modalsBeforeRename = document.querySelectorAll(".modal-container").length;
      const input = modal?.querySelector(".prompt-input");
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, bubbles: true, cancelable: true }));
      await wait(35);
      const renameOpenedFromAction = !!document.querySelector(".omux-name-input") ||
        document.querySelectorAll(".modal-container").length > modalsBeforeRename;
      const hasPane = await hover(modal, ".omux-go-sidebar-pane");
      const paneHints = hints(modal);
      const hasAvailablePane = await hover(modal, ".omux-pane-row");
      const availablePaneHints = hints(modal);
      await close(activeModal());
      p.openWorkspacePicker();
      await wait(90);
      modal = activeModal();
      const workspaceTabSelected = await hover(modal, ".omux-go-tab");
      const workspaceTabHints = hints(modal);
      await close(modal);
      p.openSidebarPicker();
      await wait(90);
      modal = activeModal();
      const sidebarPaneSelected = await hover(modal, ".omux-go-sidebar-pane");
      const sidebarPaneHints = hints(modal);
      await close(modal);
      p.openPanesPicker();
      await wait(90);
      modal = activeModal();
      const panesHints = hints(modal);
      await close(modal);
      for (const extra of Array.from(document.querySelectorAll(".modal-container"))) {
        extra.querySelector(".modal-close-button")?.click();
      }
      return {
        workspaceHints,
        hasTab,
        tabHints,
        hasAction,
        actionHints,
        renameOpenedFromAction,
        hasPane,
        paneHints,
        hasAvailablePane,
        availablePaneHints,
        workspaceTabSelected,
        workspaceTabHints,
        sidebarPaneSelected,
        sidebarPaneHints,
        panesHints,
      };
    `);
    assert.ok(result.workspaceHints.includes("rename"));
    assert.ok(result.workspaceHints.includes("delete"));
    assert.ok(result.workspaceHints.includes("swap"));
    assert.ok(result.workspaceHints.some((hint) => hint.startsWith("sort:")));
    assert.equal(result.hasTab, true);
    assert.ok(result.tabHints.includes("swap"));
    assert.ok(result.tabHints.includes("close tab"));
    assert.ok(!result.tabHints.includes("rename"), `tab hints: ${JSON.stringify(result.tabHints)}`);
    assert.equal(result.hasAction, true);
    assert.deepEqual(result.actionHints, ["run action", "cancel"]);
    assert.equal(result.renameOpenedFromAction, false);
    assert.equal(result.hasPane, true);
    assert.deepEqual(result.paneHints, ["open pane", "cancel"]);
    assert.equal(result.hasAvailablePane, true);
    assert.deepEqual(result.availablePaneHints, ["add pane", "new pane", "swap", "cancel"]);
    assert.equal(result.workspaceTabSelected, true);
    assert.ok(result.workspaceTabHints.includes("swap"));
    assert.ok(result.workspaceTabHints.includes("close tab"));
    assert.ok(!result.workspaceTabHints.includes("rename"));
    assert.equal(result.sidebarPaneSelected, true);
    assert.deepEqual(result.sidebarPaneHints, ["open pane", "cancel"]);
    assert.deepEqual(result.panesHints, ["add pane", "new pane", "swap", "cancel"]);
  });

  await time("actions picker: groups commands by General, Picker, Workspace, Sidebar with indentation", async () => {
    const result = await actionEval("actions.picker", `
      const p = app.plugins.plugins.omux;
      const activeModal = () => Array.from(document.querySelectorAll(".modal-container")).at(-1);
      p.openActionsPicker();
      await new Promise((resolve) => setTimeout(resolve, 90));
      const modal = activeModal();
      const groups = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      const actions = Array.from(modal?.querySelectorAll(".omux-action-row") ?? []).map((el) => ({
        label: el.textContent ?? "",
        padding: el.style.paddingLeft,
      }));
      let group = "";
      let moveTabGroup = "";
      for (const el of modal?.querySelectorAll(".omux-action-group-row, .omux-action-row") ?? []) {
        if (el.classList.contains("omux-action-group-row")) group = el.textContent ?? "";
        else if ((el.textContent ?? "") === "Space > Move Tab to Space…") moveTabGroup = group;
      }
      const input = modal?.querySelector(".prompt-input");
      input.value = "space";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 90));
      const searchGroups = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? []).map((el) => el.textContent ?? "");
      const searchActions = Array.from(modal?.querySelectorAll(".omux-action-row") ?? []).map((el) => el.textContent ?? "");
      const headersSelectable = Array.from(modal?.querySelectorAll(".omux-action-group-row") ?? [])
        .some((el) => el.classList.contains("suggestion-item") || !!el.closest(".suggestion-item"));
      const probe = document.createElement("span");
      probe.style.color = "var(--text-muted)";
      probe.style.opacity = "1";
      modal?.appendChild(probe);
      const probeStyle = probe ? getComputedStyle(probe) : null;
      const separators = [
        modal?.querySelector(".omux-picker-breadcrumb-path .omux-picker-path-sep"),
        modal?.querySelector(".omux-action-group-row .omux-picker-path-sep"),
        modal?.querySelector(".omux-action-row .omux-picker-path-sep"),
      ];
      const separatorsStyled = separators.every((el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        return style.color === probeStyle?.color && style.opacity === probeStyle?.opacity;
      });
      const headingStyle = modal?.querySelector(".omux-action-group-row")
        ? getComputedStyle(modal.querySelector(".omux-action-group-row"))
        : null;
      probe?.remove();
      modal?.querySelector(".modal-close-button")?.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      return {
        groups,
        actions: actions.slice(0, 12),
        actionCount: actions.length,
        searchGroups,
        searchActions,
        headersSelectable,
        moveTabGroup,
        separatorsStyled,
        headingPadding: [headingStyle?.paddingTop ?? "", headingStyle?.paddingBottom ?? ""],
      };
    `);
    assert.deepEqual(result.groups, ["Commands > General", "Commands > Picker", "Commands > Workspace", "Commands > Sidebar"]);
    assert.ok(result.actionCount > 10, `expected all command actions, got ${result.actionCount}`);
    assert.equal(result.actions[0]?.label, "Open All…");
    assert.equal(result.actions[0]?.padding, "26px");
    assert.deepEqual(result.searchGroups, ["Commands > Picker", "Commands > Workspace"]);
    assert.ok(result.searchActions.every((label) => label.toLowerCase().includes("space")), `unexpected search actions: ${JSON.stringify(result.searchActions)}`);
    assert.equal(result.headersSelectable, false);
    assert.equal(result.moveTabGroup, "Commands > Workspace");
    assert.equal(result.separatorsStyled, true);
    assert.deepEqual(result.headingPadding, ["4px", "4px"]);
  });

  await time("settings: customization page and group ordering", async () => {
    const result = await actionEval("settings.grouping", `
      const p = app.plugins.plugins.omux;
      const tab = app.setting?.pluginTabs?.find?.((t) => t.id === "omux" || t.plugin === p);
      const defs = tab?.getSettingDefinitions?.() ?? [];
      const mainGroups = defs.filter((d) => d.type === "group").map((d) => d.heading);
      const behavior = defs.find((d) => d.type === "group" && d.heading === "Behavior");
      const behaviorNames = (behavior?.items ?? []).map((i) => i.name);
      const appearance = defs.find((d) => d.type === "group" && d.heading === "Appearance");
      const appearanceNames = (appearance?.items ?? []).map((i) => i.name);
      const custom = defs.find((d) => d.type === "group" && d.heading === "Customization");
      const pages = (custom?.items ?? []).filter((i) => i.type === "page").map((i) => i.name);
      const ribbonPage = (custom?.items ?? []).find((i) => i.type === "page" && i.name === "Ribbon items");
      const commandPage = (custom?.items ?? []).find((i) => i.type === "page" && i.name === "Command actions");
      const ribbonGroups = (ribbonPage?.items ?? []).filter((i) => i.type === "group").map((i) => i.heading);
      const commandGroups = (commandPage?.items ?? []).filter((i) => i.type === "group").map((i) => i.heading);
      return { mainGroups, behaviorNames, appearanceNames, minimalDefault: p.getMinimalStatusBarEnabled(), closeDefault: p.getCloseEmptyWorkspacesEnabled(), pages, ribbonGroups, commandGroups };
    `);
    assert.deepEqual(result.mainGroups, ["Behavior", "Appearance", "Customization", "Advanced"]);
    assert.equal(result.behaviorNames[0], "Close workspace when all tabs are closed");
    assert.equal(result.closeDefault, true);
    assert.deepEqual(result.appearanceNames, ["Navigation HUD", "Minimal status bar"]);
    assert.equal(result.minimalDefault, false);
    assert.deepEqual(result.pages, ["Ribbon items", "Command actions", "Picker keybinds", "Picker symbols"]);
    assert.deepEqual(result.ribbonGroups, ["General", "Picker", "Workspace", "Sidebar"]);
    assert.deepEqual(result.commandGroups, ["General", "Picker", "Workspace", "Sidebar"]);
  });

  await time("settings: minimal status bar is one iconless item that opens the picker", async () => {
    const result = await actionEval("settings.minimalStatusBar", `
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
      const modalsBeforeContext = document.querySelectorAll(".modal-container").length;
      item?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await wait(60);
      const contextOpenedPicker = document.querySelectorAll(".modal-container").length > modalsBeforeContext;
      await p.setMinimalStatusBarEnabled(false);
      const after = document.querySelectorAll(".omux-status-item").length;
      return { before, count: items.length, text, expected, icons, breadcrumb, contextOpenedPicker, after };
    `);
    assert.equal(result.before, 2);
    assert.equal(result.count, 1);
    assert.equal(result.text, result.expected);
    assert.ok(result.text.includes(" · "));
    assert.equal(result.icons, 0);
    assert.equal(result.breadcrumb, "omux");
    assert.equal(result.contextOpenedPicker, false);
    assert.equal(result.after, 2);
  });

  await time("state: no error entries after core flows", async () => {
    const errors = await actionEval("state.readErrors", `const p=app.plugins.plugins.omux; return JSON.parse(p.getErrorBundle()).entries.filter(e=>e.level==="error");`);
    assert.deepEqual(errors, []);
  });

  await time("status bar: full and minimal variants show planned targets and retract on failure", async () => {
    const result = await actionEval("statusBar.optimistic", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const short = (value) => value.length > 12 ? value.slice(0, 12) + "…" : value;
      const readFull = () => ({
        workspace: document.querySelector(".omux-status-workspace .omux-status-text")?.textContent ?? "",
        sidebar: document.querySelector(".omux-status-sidebar .omux-status-text")?.textContent ?? "",
      });
      const readMinimal = () => document.querySelector(".omux-status-minimal .omux-status-text")?.textContent ?? "";
      await p.setMinimalStatusBarEnabled(false);
      const wsNames = p.workspaces.names.slice();
      const originalWs = p.workspaces.activeName;
      const targetWs = wsNames.find((name) => name !== originalWs);
      const nextWs = wsNames[(wsNames.indexOf(originalWs) + 1) % wsNames.length];
      const presetNames = p.sidebars.presetNames.slice();
      const originalPreset = p.sidebars.activePresetName;
      const targetPreset = presetNames.find((name) => name !== originalPreset);
      const realApplyWs = p.host.applyWorkspace.bind(p.host);
      const realApplyPreset = p.host.applySidebarPreset.bind(p.host);

      let wsCalls = 0;
      p.host.applyWorkspace = async (...args) => {
        wsCalls += 1;
        if (wsCalls === 1) {
          await wait(70);
          throw new Error("injected workspace failure");
        }
        return realApplyWs(...args);
      };
      let op = p.workspaces.load(targetWs);
      await wait(15);
      const fullWsFailPending = readFull();
      await op;
      const fullWsFailAfter = readFull();

      p.host.applyWorkspace = async (...args) => {
        await wait(70);
        return realApplyWs(...args);
      };
      op = p.workspaces.load(targetWs);
      await wait(15);
      const fullWsOkPending = readFull();
      await op;
      const fullWsOkAfter = readFull();
      p.host.applyWorkspace = realApplyWs;
      await p.workspaces.load(originalWs);

      let presetCalls = 0;
      p.host.applySidebarPreset = async (...args) => {
        presetCalls += 1;
        if (presetCalls === 1) {
          await wait(70);
          throw new Error("injected preset failure");
        }
        return realApplyPreset(...args);
      };
      op = p.sidebars.select(targetPreset);
      await wait(15);
      const fullPresetFailPending = readFull();
      await op;
      const fullPresetFailAfter = readFull();

      p.host.applySidebarPreset = async (...args) => {
        await wait(70);
        return realApplyPreset(...args);
      };
      op = p.sidebars.select(targetPreset);
      await wait(15);
      const fullPresetOkPending = readFull();
      await op;
      const fullPresetOkAfter = readFull();
      p.host.applySidebarPreset = realApplyPreset;
      await p.sidebars.select(originalPreset);

      await p.setMinimalStatusBarEnabled(true);
      p.host.applyWorkspace = async (...args) => {
        await wait(70);
        return realApplyWs(...args);
      };
      op = p.cycleWorkspace(1);
      await wait(15);
      const minCyclePending = readMinimal();
      await op;
      const minCycleAfter = readMinimal();
      p.host.applyWorkspace = realApplyWs;
      await p.workspaces.load(originalWs);

      p.host.applySidebarPreset = async (...args) => {
        await wait(70);
        return realApplyPreset(...args);
      };
      op = p.sidebars.select(targetPreset);
      await wait(15);
      const minPresetPending = readMinimal();
      await op;
      const minPresetAfter = readMinimal();
      p.host.applySidebarPreset = realApplyPreset;
      await p.sidebars.select(originalPreset);

      let failCalls = 0;
      p.host.applyWorkspace = async (...args) => {
        failCalls += 1;
        if (failCalls === 1) {
          await wait(70);
          throw new Error("injected minimal workspace failure");
        }
        return realApplyWs(...args);
      };
      op = p.workspaces.load(targetWs);
      await wait(15);
      const minWsFailPending = readMinimal();
      await op;
      const minWsFailAfter = readMinimal();
      p.host.applyWorkspace = realApplyWs;
      await p.setMinimalStatusBarEnabled(false);
      return {
        originalWs, targetWs, nextWs, originalPreset, targetPreset,
        fullWsFailPending, fullWsFailAfter,
        fullWsOkPending, fullWsOkAfter,
        fullPresetFailPending, fullPresetFailAfter,
        fullPresetOkPending, fullPresetOkAfter,
        minCyclePending, minCycleAfter,
        minPresetPending, minPresetAfter,
        minWsFailPending, minWsFailAfter,
        short,
      };
    `);
    assert.deepEqual(result.fullWsFailPending, { workspace: result.targetWs, sidebar: result.originalPreset });
    assert.deepEqual(result.fullWsFailAfter, { workspace: result.originalWs, sidebar: result.originalPreset });
    assert.deepEqual(result.fullWsOkPending, { workspace: result.targetWs, sidebar: result.originalPreset });
    assert.deepEqual(result.fullWsOkAfter, { workspace: result.targetWs, sidebar: result.originalPreset });
    assert.deepEqual(result.fullPresetFailPending, { workspace: result.originalWs, sidebar: result.targetPreset });
    assert.deepEqual(result.fullPresetFailAfter, { workspace: result.originalWs, sidebar: result.originalPreset });
    assert.deepEqual(result.fullPresetOkPending, { workspace: result.originalWs, sidebar: result.targetPreset });
    assert.deepEqual(result.fullPresetOkAfter, { workspace: result.originalWs, sidebar: result.targetPreset });
    const shortWorkspace = (name) => name.length > 12 ? name.slice(0, 12) + "…" : name;
    const shortPreset = (name) => name.length > 12 ? name.slice(0, 12) + "…" : name;
    const expectedCycle = `${shortWorkspace(result.nextWs)} · ${shortPreset(result.originalPreset)}`;
    assert.equal(result.minCyclePending, expectedCycle);
    assert.equal(result.minCycleAfter, expectedCycle);
    const expectedPreset = `${shortWorkspace(result.originalWs)} · ${shortPreset(result.targetPreset)}`;
    assert.equal(result.minPresetPending, expectedPreset);
    assert.equal(result.minPresetAfter, expectedPreset);
    const expectedFailPending = `${shortWorkspace(result.targetWs)} · ${shortPreset(result.originalPreset)}`;
    const expectedFailAfter = `${shortWorkspace(result.originalWs)} · ${shortPreset(result.originalPreset)}`;
    assert.equal(result.minWsFailPending, expectedFailPending);
    assert.equal(result.minWsFailAfter, expectedFailAfter);
  });

  await time("navigation: next follows tree order and HUD keeps next underneath", async () => {
    const result = await actionEval("navigation.order", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const names = p.workspaces.names.slice();
      const before = p.workspaces.activeName;
      const index = names.indexOf(before);
      p.openWorkspacePicker();
      await wait(80);
      const modal = Array.from(document.querySelectorAll(".modal-container")).at(-1);
      const pickerRows = Array.from(modal?.querySelectorAll(".suggestion-item.omux-workspace-row .omux-workspace-title") ?? [])
        .map((el) => el.firstChild?.textContent ?? "");
      modal?.querySelector(".modal-close-button")?.click();
      await wait(60);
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
      await wait(60);
      return {
        names,
        pickerRows,
        rows,
        expectedNext: names[(index + 1) % names.length],
        expectedFollowing: names[(index + 2) % names.length],
        before,
        after,
      };
    `);
    assert.deepEqual(result.pickerRows, result.names);
    assert.equal(result.after, result.expectedNext);
    assert.equal(result.rows.previous.label, result.before);
    assert.equal(result.rows.current.label, result.expectedNext);
    assert.equal(result.rows.next.label, result.expectedFollowing);
    const count = result.names.length;
    assert.equal(result.rows.previous.order, `${(result.names.indexOf(result.before) % count) + 1}.`);
    assert.equal(result.rows.current.order, `${(result.names.indexOf(result.expectedNext) % count) + 1}.`);
    assert.equal(result.rows.next.order, `${(result.names.indexOf(result.expectedFollowing) % count) + 1}.`);
  });

  await time("hud: stable width renders all entries offscreen with numbers and 20-char truncation", async () => {
    const result = await actionEval("hud.stableWidth", `
      const p = app.plugins.plugins.omux;
      const names = [
        "one",
        "a-name-longer-than-twenty-characters",
        "three",
        "four",
      ];
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const expectedLong = names[1].slice(0, 20) + "…";
      const capture = () => {
        const hud = document.querySelector(".omux-navigation-hud");
        const sizer = document.querySelector(".omux-navigation-hud-sizer");
        const viewport = hud?.querySelector(".omux-navigation-hud-viewport");
        const rowInfo = (selector) => {
          const row = hud?.querySelector(selector);
          return {
            order: row?.querySelector(".omux-navigation-hud-order")?.textContent ?? "",
            label: row?.querySelector(".omux-navigation-hud-label")?.textContent ?? "",
          };
        };
        return {
          viewportWidth: viewport?.style.width ?? "",
          hudWidth: Math.round(hud?.getBoundingClientRect().width ?? 0),
          sizerRows: sizer?.children.length ?? 0,
          sizerVisibility: sizer ? getComputedStyle(sizer).visibility : "",
          sizerInBody: sizer?.parentElement === document.body,
          previous: rowInfo(".omux-navigation-hud-previous"),
          current: rowInfo(".omux-navigation-hud-current"),
          next: rowInfo(".omux-navigation-hud-next"),
        };
      };
      p.navigationHud.hide();
      await wait(40);
      p.navigationHud.show({ kind: "workspace", current: "one", names });
      const first = capture();
      p.navigationHud.show({ kind: "workspace", current: "three", names });
      const second = capture();
      p.navigationHud.show({ kind: "workspace", current: names[1], names });
      const longCurrent = capture();
      p.navigationHud.hide();
      return { first, second, longCurrent, expectedLong };
    `);
    assert.equal(result.first.sizerRows, 4);
    assert.equal(result.first.sizerVisibility, "hidden");
    assert.equal(result.first.sizerInBody, true);
    assert.equal(result.first.previous.order, "4.");
    assert.equal(result.first.previous.label, "four");
    assert.equal(result.first.current.order, "1.");
    assert.equal(result.first.current.label, "one");
    assert.equal(result.first.next.order, "2.");
    assert.equal(result.first.next.label, result.expectedLong);
    assert.equal(result.second.previous.order, "2.");
    assert.equal(result.second.previous.label, result.expectedLong);
    assert.equal(result.second.current.order, "3.");
    assert.equal(result.second.current.label, "three");
    assert.equal(result.longCurrent.current.order, "2.");
    assert.equal(result.longCurrent.current.label, result.expectedLong);
    assert.ok(result.first.viewportWidth.length > 0);
    assert.equal(result.first.viewportWidth, result.second.viewportWidth);
    assert.equal(result.second.viewportWidth, result.longCurrent.viewportWidth);
    assert.equal(result.first.hudWidth, result.second.hudWidth);
    assert.equal(result.second.hudWidth, result.longCurrent.hudWidth);
  });

  await time("native: workspace mirror names follow all space actions", async () => {
    const result = await actionEval("native.workspaceNames", `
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
        const fileNames = Object.keys(file.workspaces ?? {});
        const pluginNames = Object.keys(plugin.instance?.workspaces ?? {});
        return {
          label,
          fileNamesMatch: JSON.stringify(fileNames) === JSON.stringify(p.workspaces.names),
          pluginNamesMatch: JSON.stringify(pluginNames) === JSON.stringify(p.workspaces.names),
          fileActiveMatch: file.active === p.workspaces.activeName,
          pluginActiveMatch: plugin.instance?.activeWorkspace === p.workspaces.activeName,
        };
      };
      const checks = [];
      await p.workspaces.create("native-name-test");
      checks.push(await check("create"));
      await p.workspaces.rename("native-renamed", "native-name-test");
      checks.push(await check("rename"));
      const tabsBefore = Object.fromEntries(p.workspaces.names.map((name) => [name, p.workspaces.getTabs(name).map((tab) => tab.title)]));
      const first = p.workspaces.names[0];
      await p.workspaces.load(first);
      await p.workspaces.swapActive("next");
      const activeAfterSwap = p.workspaces.activeName;
      const tabsAfter = Object.fromEntries(p.workspaces.names.map((name) => [name, p.workspaces.getTabs(name).map((tab) => tab.title)]));
      const normalized = (value) => Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
      checks.push(await check("swap"));
      await p.workspaces.load(original);
      checks.push(await check("load"));
      await p.workspaces.delete("native-renamed");
      checks.push(await check("delete"));
      return {
        checks,
        tabsPreserved: JSON.stringify(normalized(tabsBefore)) === JSON.stringify(normalized(tabsAfter)),
        activeAfterSwap,
        names: p.workspaces.names,
      };
    `);
    for (const check of result.checks) {
      assert.equal(check.fileNamesMatch, true, `${check.label}: file names`);
      assert.equal(check.pluginNamesMatch, true, `${check.label}: plugin names`);
      assert.equal(check.fileActiveMatch, true, `${check.label}: file active`);
      assert.equal(check.pluginActiveMatch, true, `${check.label}: plugin active`);
    }
    assert.equal(result.tabsPreserved, true, "swapping workspaces should preserve tab ownership");
    assert.ok(!result.names.includes("native-renamed"));
  });

  await time("settings: close workspace when all tabs are closed can be disabled", async () => {
    const result = await actionEval("settings.closeEmpty", `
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
      const kept = {
        closed,
        exists: p.workspaces.names.includes("keep-empty"),
        tabs: p.workspaces.getTabs("keep-empty").length,
      };
      if (kept.exists) await p.workspaces.delete("keep-empty");
      await p.workspaces.load(original);
      await p.setCloseEmptyWorkspacesEnabled(true);
      return kept;
    `);
    assert.equal(result.closed, true);
    assert.equal(result.exists, true);
    assert.equal(result.tabs, 0);
  });

  await time("sidebar: failed switch keeps active preset and target layout", async () => {
    const result = await actionEval("sidebar.failedSelect", `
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
        target,
        activeInMemory: p.sidebars.activePresetName,
        activeSaved: saved.sidebars?.active,
        targetUnchangedMemory: JSON.stringify(p.state.sidebars.presets[target]) === targetBefore,
        targetUnchangedSaved: JSON.stringify(saved.sidebars?.presets?.[target]) === targetBefore,
      };
    `);
    assert.equal(result.ok, false);
    assert.equal(result.activeInMemory, result.original);
    assert.equal(result.activeSaved, result.original);
    assert.equal(result.targetUnchangedMemory, true);
    assert.equal(result.targetUnchangedSaved, true);
  });

  await time("sidebar: partial failed switch preserves target preset", async () => {
    const result = await actionEval("sidebar.partialFailedSelect", `
      const p = app.plugins.plugins.omux;
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const original = p.sidebars.activePresetName;
      const target = p.sidebars.presetNames.find((name) => name !== original);
      const targetBefore = JSON.stringify(p.state.sidebars.presets[target]);
      const host = p.host;
      const originalApply = host.applySidebarPreset;
      const liveBindings = {
        left: new Map(p.sidebars.bindings.left),
        right: new Map(p.sidebars.bindings.right),
      };
      host.applySidebarPreset = async () => ({
        bindings: liveBindings,
        failedViewTypes: ["injected-missing-view"],
      });
      let ok = false;
      try {
        ok = await p.sidebars.select(target);
      } finally {
        host.applySidebarPreset = originalApply;
      }
      await wait(180);
      app.workspace.trigger("layout-change");
      await wait(350);
      const saved = JSON.parse(await app.vault.adapter.read(".obsidian/plugins/omux/data.json"));
      const result = {
        ok,
        activeAfter: p.sidebars.activePresetName,
        targetUnchangedMemory: JSON.stringify(p.state.sidebars.presets[target]) === targetBefore,
        targetUnchangedSaved: JSON.stringify(saved.sidebars?.presets?.[target]) === targetBefore,
      };
      await p.sidebars.select(original);
      return result;
    `);
    assert.equal(result.ok, true);
    assert.equal(result.targetUnchangedMemory, true);
    assert.equal(result.targetUnchangedSaved, true);
  });
}
