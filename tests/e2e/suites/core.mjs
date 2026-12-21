import assert from "node:assert/strict";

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
    await actionEval("workspace.rename", `await app.plugins.plugins.omux.workspaces.rename("bench-renamed", "bench-ws"); return true;`);
    const renamed = await actionEval("workspace.readAfterRename", `const p=app.plugins.plugins.omux; return { active:p.workspaces.activeName, names:p.workspaces.names };`);
    assert.equal(renamed.active, "bench-renamed");
    assert.ok(renamed.names.includes("bench-renamed"));
    await actionEval("workspace.switch", `await app.plugins.plugins.omux.workspaces.load(${JSON.stringify(created.before)}); return true;`);
    await actionEval("workspace.delete", `await app.plugins.plugins.omux.workspaces.delete("bench-renamed"); return true;`);
    const after = await actionEval("workspace.readAfterDelete", `const p=app.plugins.plugins.omux; return { active:p.workspaces.activeName, names:p.workspaces.names };`);
    assert.equal(after.active, created.before);
    assert.ok(!after.names.includes("bench-renamed"));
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
    await actionEval("sidebar.switch", `await app.plugins.plugins.omux.sidebars.select(${JSON.stringify(setup.original)}); return true;`);
    await actionEval("sidebar.delete", `await app.plugins.plugins.omux.sidebars.delete("bench-preset"); return true;`);
    const after = await actionEval("sidebar.readAfterDelete", `const p=app.plugins.plugins.omux; return { active:p.sidebars.activePresetName, presets:p.sidebars.presetNames };`);
    assert.equal(after.active, setup.original);
    assert.ok(!after.presets.includes("bench-preset"));
  });

  await time("sidebar: Ctrl+Enter adds a new pane regardless of unique mode", async () => {
    const result = await actionEval("sidebar.ctrlEnterPane", `
      const p = app.plugins.plugins.omux;
      const original = p.sidebars.activePresetName;
      await p.sidebars.setUniqueSidebarPanes(true);
      await p.sidebars.create("ctrl-enter-preset");
      const before = JSON.stringify(p.sidebars.getPreset("ctrl-enter-preset"));
      p.openAddPaneFlow();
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

  await time("picker: opens with entries and closes", async () => {
    await action("picker.open", () => runCommand("omux:go-anywhere:open-picker"));
    const count = await action("picker.waitSuggestions", () => waitFor(async () => {
      const n = await evalJs(`return document.querySelectorAll(".suggestion-item").length;`);
      return n > 0 ? n : null;
    }, 5000, "picker suggestions"));
    assert.ok(count > 0);
    await action("picker.close", () => evalJs(`document.querySelector(".modal-close-button")?.click(); return true;`));
    await sleep(150);
  });

  await time("hud: revolver animation on first and repeat cycles", async () => {
    const result = await actionEval("hud.cycle", `
      const p = app.plugins.plugins.omux;
      const original = p.workspaces.activeName;
      const first = p.cycleWorkspace(1);
      const hud = document.querySelector(".omux-navigation-hud");
      const track = hud?.querySelector(".omux-navigation-hud-track");
      const firstState = {
        visible: !!hud?.classList.contains("is-visible"),
        track: !!track,
        animating: !!track?.classList.contains("is-animating"),
        overflow: hud ? getComputedStyle(hud).overflow : "",
        transition: track ? getComputedStyle(track).transitionProperty : "",
        willChange: track ? getComputedStyle(track).willChange : "",
        radius: hud ? getComputedStyle(hud).borderRadius : "",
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
    assert.equal(result.firstState.track, true);
    assert.equal(result.firstState.animating, true);
    assert.equal(result.firstState.overflow, "hidden");
    assert.ok(result.firstState.transition.includes("transform"), `track transition: ${result.firstState.transition}`);
    assert.equal(result.firstState.willChange, "transform");
    assert.equal(result.firstState.radius, "12px");
    assert.equal(result.repeatState.visible, true);
    assert.equal(result.repeatState.animating, true);
    assert.equal(result.repeatState.sameNode, true);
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
        const pickerText = Array.from(document.querySelectorAll(".suggestion-item"))
          .map((el) => el.textContent)
          .join("|");
        document.querySelector(".modal-close-button")?.click();
        return { hudVisible, hudText, pickerText };
      } finally {
        p.initialized = wasReady;
        p.navigationHud.hide();
      }
    `);
    assert.equal(result.hudVisible, true);
    assert.equal(result.hudText, "loading...");
    assert.ok(result.pickerText.includes("loading..."), `picker loading text: ${result.pickerText}`);
  });

  await time("state: no error entries after core flows", async () => {
    const errors = await actionEval("state.readErrors", `const p=app.plugins.plugins.omux; return JSON.parse(p.getErrorBundle()).entries.filter(e=>e.level==="error");`);
    assert.deepEqual(errors, []);
  });
}
