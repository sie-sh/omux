import assert from "node:assert/strict";
import { assertLiveConsistency } from "../../support/live-oracle.mjs";

/**
 * Restores the isolated vault/plugin to the deterministic fixture baseline.
 * Disables the plugin, rewrites data.json, then reloads and waits for the mirror.
 * Commit point: fixture data write + enable; failures throw so the runner records cleanup errors.
 */
async function restoreFixture(ctx, baseline) {
  const result = await ctx.evalJs(`
    const adapter = app.vault.adapter;
    const dir = ".obsidian/plugins/omux";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // 1. Settle UI/focus state and unload the plugin before touching its files.
    for (const extra of Array.from(document.querySelectorAll(".modal-container"))) {
      try { extra.querySelector(".modal-close-button")?.click(); } catch {}
    }
    try { app.plugins.plugins.omux?.host?.cancelFocusGuard?.(); } catch {}
    try { await app.plugins.disablePlugin("omux"); } catch {}
    await wait(250);
    const files = (await adapter.list(dir)).files ?? [];
    for (const file of files) {
      const name = file.split("/").pop() ?? "";
      if (name !== "data.json" && (name.includes("data.json") || /backup/i.test(name))) await adapter.remove(file);
    }
    if (await adapter.exists(".obsidian/workspaces.json")) await adapter.remove(".obsidian/workspaces.json");
    await adapter.write(dir + "/data.json", ${JSON.stringify(baseline)});
    // 2. Reload, then verify initialized state and a fresh native workspace mirror.
    await app.plugins.enablePlugin("omux");
    let ready = false;
    for (let i = 0; i < 240; i += 1) {
      if (app.plugins.plugins.omux?.initialized) { ready = true; break; }
      await wait(25);
    }
    let mirror = false;
    for (let i = 0; i < 120; i += 1) {
      if (await adapter.exists(".obsidian/workspaces.json")) { mirror = true; break; }
      await wait(25);
    }
    await wait(120);
    return { ready, mirror };
  `);
  if (!result || !result.ready) throw new Error(`fixture reset did not become ready: ${JSON.stringify(result)}`);
  if (!result.mirror) throw new Error("fixture reset did not write the native workspace mirror");
}

/**
 * Injects one target leaf view-mount failure during workspaces.load(target).
 * Asserts the failed load reports an error and preserves active workspace,
 * saved target item, live layout, and data.json; base swallows the mount error.
 * Rollback: prototype restored in finally; suite restoreFixture resets fixture state.
 */
async function workspaceViewMountFailure(ctx) {
  const result = await ctx.actionEval("faults.workspaceViewMount", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const errors = () => JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.level === "error");
    const itemJson = (value) => {
      const text = JSON.stringify(value);
      return text === undefined ? "undefined" : text;
    };
    const liveMainFiles = () => {
      const out = [];
      app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() !== app.workspace.rootSplit) return;
        const state = leaf.getViewState?.() ?? {};
        if (state.type === "empty") return;
        const file = state.state && typeof state.state.file === "string" ? state.state.file : state.type;
        if (file) out.push(file);
      });
      return out.sort();
    };
    const leavesOfItem = (item) => {
      const out = [];
      const walk = (node) => {
        if (!node) return;
        if (node.type === "leaf") { out.push(node); return; }
        if (Array.isArray(node.children)) for (const child of node.children) walk(child);
      };
      walk(item?.surfaces?.main?.root);
      return out;
    };
    // 1. Capture active state and pick a target file not present in the live layout.
    const savedBefore = JSON.parse(await adapter.read(dataPath));
    const originalActive = p.workspaces.activeName;
    const liveBefore = liveMainFiles();
    let target = null;
    let targetFile = null;
    for (const name of p.workspaces.names) {
      if (name === originalActive) continue;
      const item = p.state.workspaces?.items?.[name];
      const candidate = leavesOfItem(item)
        .map((leaf) => leaf.viewState?.state?.file)
        .find((file) => typeof file === "string" && !liveBefore.includes(file));
      if (candidate) { target = name; targetFile = candidate; break; }
    }
    if (!target || !targetFile) throw new Error("fixture has no non-live target workspace file");
    const before = {
      active: originalActive,
      memoryTarget: itemJson(p.state.workspaces?.items?.[target]),
      savedTarget: itemJson(savedBefore.workspaces?.items?.[target]),
      savedActive: savedBefore.workspaces?.active,
      live: liveBefore,
      errorCount: errors().length,
    };
    // 2. Apply the load with one injected view-mount failure; restore the prototype in finally.
    const anyLeaf = app.workspace.getLeaf(false);
    let proto = Object.getPrototypeOf(anyLeaf);
    while (proto && !Object.prototype.hasOwnProperty.call(proto, "setViewState")) proto = Object.getPrototypeOf(proto);
    if (!proto || typeof proto.setViewState !== "function") throw new Error("WorkspaceLeaf.setViewState hook unavailable");
    const originalSet = proto.setViewState;
    let injected = true;
    proto.setViewState = async function (state, ...rest) {
      const file = state && state.state && typeof state.state.file === "string" ? state.state.file : null;
      if (injected && file === targetFile) throw new Error("injected workspace view mount failure");
      return originalSet.apply(this, [state, ...rest]);
    };
    let loadResult = null;
    let loadThrew = null;
    try {
      try {
        loadResult = await p.workspaces.load(target);
      } catch (err) {
        loadThrew = String(err);
      }
      await wait(180);
    } finally {
      proto.setViewState = originalSet;
    }
    // 3. Verify the failure report and unchanged observed state.
    const savedAfter = JSON.parse(await adapter.read(dataPath));
    const afterEntries = errors();
    return {
      target,
      targetFile,
      originalActive,
      failed: loadThrew !== null || loadResult === false,
      loadResult,
      loadThrew,
      activeAfter: p.workspaces.activeName,
      targetStateBefore: before.memoryTarget,
      targetStateAfter: itemJson(p.state.workspaces?.items?.[target]),
      savedTargetBefore: before.savedTarget,
      savedTargetAfter: itemJson(savedAfter.workspaces?.items?.[target]),
      savedActiveBefore: before.savedActive,
      savedActiveAfter: savedAfter.workspaces?.active,
      liveBefore,
      liveAfter: liveMainFiles(),
      errorsBefore: before.errorCount,
      errorsAfter: afterEntries.length,
      errorEntries: afterEntries.map((entry) => ({ scope: entry.scope, event: entry.event, details: entry.details })),
      notices: Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent ?? ""),
    };
  `);
  assert.equal(result.failed, true, `expected workspace load to fail (result=${JSON.stringify(result.loadResult)}, error=${result.loadThrew})`);
  assert.equal(result.activeAfter, result.originalActive, "failed load must keep previous active workspace");
  assert.equal(result.targetStateAfter, result.targetStateBefore, "failed load must not overwrite saved target item in memory");
  assert.equal(result.savedTargetAfter, result.savedTargetBefore, "failed load must not overwrite saved target item in data.json");
  assert.equal(result.savedActiveAfter, result.savedActiveBefore, "failed load must not persist a new active workspace");
  assert.deepEqual(
    result.liveAfter,
    result.liveBefore,
    `failed load must leave the live main layout unchanged (before=${JSON.stringify(result.liveBefore)}, after=${JSON.stringify(result.liveAfter)}, errors=${JSON.stringify(result.errorEntries)})`,
  );
  assert.ok(result.errorsAfter > result.errorsBefore, "failed load must report an error");
}

/**
 * Selects a preset containing valid panes plus one registered view that fails to mount.
 * Expects valid panes to apply, the failing pane to be skipped/reported, and the target
 * preset config to remain intact; base restores the previous preset wholesale.
 * Commit point: select applies the target preset. Rollback: prototype restored and target deleted.
 */
async function sidebarOnePaneFailure(ctx) {
  const result = await ctx.actionEval("faults.sidebarOnePane", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const errors = () => JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.level === "error");
    const sidebarTypes = () => {
      const out = [];
      app.workspace.iterateAllLeaves((leaf) => {
        const root = leaf.getRoot();
        if (root !== app.workspace.leftSplit && root !== app.workspace.rightSplit) return;
        let type = "";
        try { type = leaf.view?.getViewType?.() ?? leaf.getViewState?.().type ?? ""; } catch {}
        if (type && type !== "empty") out.push(type);
      });
      return out;
    };
    // 1. Build a target preset with two valid panes and one failing pane of a type not live yet.
    const original = p.sidebars.activePresetName;
    const target = "omux-fault-sidebar-target";
    const liveBefore = new Set(sidebarTypes());
    const failingType = ["outline", "tag", "all-properties", "backlink", "outgoing-link", "localgraph"]
      .find((type) => !liveBefore.has(type)) ?? "tag";
    if (p.sidebars.presetNames.includes(target)) await p.sidebars.delete(target);
    const created = await p.sidebars.create(target);
    await p.sidebars.addPane("left", "search");
    await p.sidebars.addPane("left", failingType);
    await p.sidebars.addPane("right", "bookmarks");
    await p.sidebars.select(original);
    await wait(150);
    const savedBefore = JSON.parse(await adapter.read(dataPath));
    const targetBefore = JSON.stringify(p.state.sidebars?.presets?.[target]);
    const savedTargetBefore = JSON.stringify(savedBefore.sidebars?.presets?.[target]);
    // 2. Apply the target with one failing pane view failure; restore the prototype in finally.
    const anyLeaf = app.workspace.getLeaf(false);
    let proto = Object.getPrototypeOf(anyLeaf);
    while (proto && !Object.prototype.hasOwnProperty.call(proto, "setViewState")) proto = Object.getPrototypeOf(proto);
    if (!proto || typeof proto.setViewState !== "function") throw new Error("WorkspaceLeaf.setViewState hook unavailable");
    const originalSet = proto.setViewState;
    let failArmed = true;
    proto.setViewState = async function (state, ...rest) {
      if (failArmed && state?.type === failingType) {
        failArmed = false;
        throw new Error("injected sidebar pane failure");
      }
      return originalSet.apply(this, [state, ...rest]);
    };
    let ok = null;
    let selectThrew = null;
    try {
      try {
        ok = await p.sidebars.select(target);
      } catch (err) {
        selectThrew = String(err);
      }
      await wait(220);
    } finally {
      proto.setViewState = originalSet;
    }
    // 3. Verify live panes, active preset, reporting, and unchanged target config.
    const savedAfter = JSON.parse(await adapter.read(dataPath));
    const entryList = errors();
    const notices = Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent ?? "");
    const reportText = JSON.stringify(entryList) + " " + notices.join(" ");
    const observed = {
      created,
      original,
      target,
      ok,
      selectThrew,
      activeAfter: p.sidebars.activePresetName,
      liveTypesAfter: sidebarTypes(),
      targetMemoryAfter: JSON.stringify(p.state.sidebars?.presets?.[target]),
      targetSavedAfter: JSON.stringify(savedAfter.sidebars?.presets?.[target]),
      targetBefore,
      savedTargetBefore,
      failingType,
      reportedFailing: reportText.includes(failingType),
      errors: entryList.map((entry) => ({ scope: entry.scope, event: entry.event })),
      notices,
    };
    // Restore the original preset and remove the temporary target.
    try {
      if (p.sidebars.activePresetName === target && p.sidebars.presetNames.includes(original)) {
        await p.sidebars.select(original);
      }
      if (p.sidebars.presetNames.includes(target)) await p.sidebars.delete(target);
      await wait(120);
    } catch {}
    return observed;
  `);
  assert.equal(result.selectThrew, null, `sidebar select threw: ${result.selectThrew}`);
  assert.equal(result.ok, true, "selecting a preset with one failing pane must still apply the valid panes");
  assert.equal(result.activeAfter, result.target, "target preset must become active");
  assert.ok(result.liveTypesAfter.includes("search"), `live sidebar types: ${JSON.stringify(result.liveTypesAfter)}`);
  assert.ok(result.liveTypesAfter.includes("bookmarks"), `live sidebar types: ${JSON.stringify(result.liveTypesAfter)}`);
  assert.ok(!result.liveTypesAfter.includes(result.failingType), "failing pane should be skipped");
  assert.equal(result.reportedFailing, true, "failing pane type must be reported");
  assert.equal(result.targetMemoryAfter, result.targetBefore, "target preset configuration must stay unchanged");
  assert.equal(result.targetSavedAfter, result.savedTargetBefore, "saved target preset configuration must stay unchanged");
}

/**
 * Exercises the post-switch focus guard: async sidebar activation, pointerdown cancel,
 * timeout cleanup, and unload cleanup. Base installs no guard, so active leaf moves to the sidebar.
 * Commit point: sidebar select applies the target preset; wrapper restore happens in finally/cleanup.
 * Rollback: unload cancels the guard and the suite reloads the fixture.
 */
async function focusGuardAfterSidebarSwitch(ctx) {
  const result = await ctx.actionEval("faults.focusGuard", `
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let p = app.plugins.plugins.omux;
    const originalPreset = p.sidebars.activePresetName;
    const targetPreset = p.sidebars.presetNames.find((name) => name !== originalPreset);
    if (!targetPreset) throw new Error("need two sidebar presets");
    const findMainLeaf = () => {
      let leaf = null;
      app.workspace.iterateAllLeaves((candidate) => {
        if (leaf || candidate.getRoot() !== app.workspace.rootSplit) return;
        if (candidate.view?.getViewType?.() === "markdown") leaf = candidate;
      });
      if (!leaf) {
        app.workspace.iterateAllLeaves((candidate) => {
          if (!leaf && candidate.getRoot() === app.workspace.rootSplit) leaf = candidate;
        });
      }
      return leaf;
    };
    const findSidebarLeaf = () => {
      let leaf = null;
      app.workspace.iterateAllLeaves((candidate) => {
        if (leaf) return;
        const root = candidate.getRoot();
        if (root !== app.workspace.leftSplit && root !== app.workspace.rightSplit) return;
        let type = "";
        try { type = candidate.view?.getViewType?.() ?? candidate.getViewState?.().type ?? ""; } catch {}
        if (type && type !== "empty") leaf = candidate;
      });
      return leaf;
    };
    let mainLeaf = findMainLeaf();
    if (!mainLeaf) throw new Error("no main leaf");
    app.workspace.setActiveLeaf(mainLeaf, { focus: true });
    await wait(80);
    // 1. Capture the unguarded workspace handle, then apply a sidebar switch while main is focused.
    const baselineFn = app.workspace.setActiveLeaf;
    const baselineOwn = Object.prototype.hasOwnProperty.call(app.workspace, "setActiveLeaf");

    const selected = await p.sidebars.select(targetPreset);
    const activeImmediately = app.workspace.activeLeaf === mainLeaf;
    const sidebarLeaf = findSidebarLeaf();
    if (!sidebarLeaf) throw new Error("no sidebar leaf after select");
    // 2. Probe guard behavior during its window, then cancel it with pointerdown.
    await new Promise((resolve) => {
      setTimeout(() => {
        app.workspace.setActiveLeaf(sidebarLeaf);
        resolve();
      }, 25);
    });
    await wait(90);
    const activeDuringGuard = app.workspace.activeLeaf === mainLeaf;
    const focusInSidebarDuringGuard = !!(sidebarLeaf.containerEl && sidebarLeaf.containerEl.contains(document.activeElement));

    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    await wait(30);
    app.workspace.setActiveLeaf(sidebarLeaf);
    await wait(30);
    const activeAfterPointerCancel = app.workspace.activeLeaf === sidebarLeaf;

    // 3. Verify timeout cleanup, then install the guard again to verify unload cleanup.
    app.workspace.setActiveLeaf(mainLeaf, { focus: true });
    await wait(40);
    await p.sidebars.select(originalPreset);
    await wait(30);
    const activeAfterSecondSelect = app.workspace.activeLeaf === mainLeaf;
    await wait(1000);
    const fnAfterTimeout = app.workspace.setActiveLeaf === baselineFn;
    const sideLeafAfterTimeout = findSidebarLeaf();
    app.workspace.setActiveLeaf(sideLeafAfterTimeout);
    await wait(30);
    const activeAfterTimeoutActivation = app.workspace.activeLeaf === sideLeafAfterTimeout;
    app.workspace.setActiveLeaf(mainLeaf, { focus: true });
    await wait(40);

    await p.sidebars.select(targetPreset);
    await wait(30);
    const activeBeforeUnload = app.workspace.activeLeaf === mainLeaf;
    const sidebarLeafBeforeUnload = findSidebarLeaf();
    const fnInstalledBeforeUnload = app.workspace.setActiveLeaf !== baselineFn;
    await app.plugins.disablePlugin("omux");
    await wait(120);
    const fnAfterUnload = app.workspace.setActiveLeaf === baselineFn;
    app.workspace.setActiveLeaf(sidebarLeafBeforeUnload);
    await wait(30);
    const activeAfterUnloadActivation = app.workspace.activeLeaf === sidebarLeafBeforeUnload;

    // 4. Reload the plugin and restore the original preset; wrapper cleanup is in finally.
    await app.plugins.enablePlugin("omux");
    let ready = false;
    for (let i = 0; i < 240; i += 1) {
      if (app.plugins.plugins.omux?.initialized) { ready = true; break; }
      await wait(25);
    }
    await wait(200);
    p = app.plugins.plugins.omux;
    if (p?.sidebars?.presetNames?.includes(originalPreset) && p.sidebars.activePresetName !== originalPreset) {
      try { await p.sidebars.select(originalPreset); } catch {}
    }
    try {
      if (app.workspace.setActiveLeaf !== baselineFn) {
        if (baselineOwn) app.workspace.setActiveLeaf = baselineFn;
        else delete app.workspace.setActiveLeaf;
      }
    } catch {}
    return {
      selected,
      activeImmediately,
      activeDuringGuard,
      focusInSidebarDuringGuard,
      activeAfterPointerCancel,
      activeAfterSecondSelect,
      fnAfterTimeout,
      activeAfterTimeoutActivation,
      activeBeforeUnload,
      fnInstalledBeforeUnload,
      fnAfterUnload,
      activeAfterUnloadActivation,
      readyAfterReload: ready,
    };
  `);
  assert.equal(result.selected, true, "sidebar switch should succeed");
  assert.equal(result.activeImmediately, true, "main leaf should stay active after sidebar switch");
  assert.equal(result.activeDuringGuard, true, "non-explicit sidebar activation during the guard window must keep main active");
  assert.equal(result.focusInSidebarDuringGuard, false, "sidebar activation during the guard window must not take focus");
  assert.equal(result.activeAfterPointerCancel, true, "pointerdown should cancel the guard");
  assert.equal(result.activeAfterSecondSelect, true, "main leaf should stay active after another sidebar switch");
  assert.equal(result.fnAfterTimeout, true, "focus guard wrapper must be removed after its timeout");
  assert.equal(result.activeAfterTimeoutActivation, true, "sidebar activation should work after the guard timeout");
  assert.equal(result.activeBeforeUnload, true, "main leaf should stay active before unload");
  assert.equal(result.activeAfterUnloadActivation, true, "guard must be canceled on plugin unload");
  assert.equal(result.fnAfterUnload, true, "focus guard wrapper must be removed on unload");
  assert.equal(result.readyAfterReload, true, "plugin should reload after the unload check");
}

/**
 * Holds workspaces.load(target) inside host.applyWorkspace while renaming the in-flight target.
 * Accepts either serialized success or clean rejection, but rejects duplicate/stale keys and
 * verifies a later switch; base resurrects the old target key as the active workspace.
 * Rollback: host.applyWorkspace restored and gate released in finally; suite restores fixture state.
 */
async function renameDuringInFlightLoad(ctx) {
  const result = await ctx.actionEval("faults.renameDuringLoad", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const originalActive = p.workspaces.activeName;
    const target = p.workspaces.names.find((name) => name !== originalActive);
    if (!target) throw new Error("need a second workspace");
    const newName = "omux-fault-rename-loaded";
    // 1. Capture the target, then gate host apply for the in-flight load.
    const host = p.host;
    const realApply = host.applyWorkspace.bind(host);
    let release = null;
    const gate = new Promise((resolve) => { release = resolve; });
    let startedResolve = null;
    const started = new Promise((resolve) => { startedResolve = resolve; });
    let gated = true;
    host.applyWorkspace = async function (...args) {
      if (gated) {
        gated = false;
        startedResolve();
        await gate;
      }
      return realApply(...args);
    };
    let loadOutcome = null;
    let renameOutcome = null;
    let renameSettledWhileLoading = false;
    let names = [];
    let active = "";
    let savedNames = [];
    let savedActive = "";
    let savedRecent = [];
    let switchOk = null;
    let switchActive = "";
    try {
      // 2. Rename while apply is gated, release the gate, and await both outcomes.
      const loadPromise = p.workspaces.load(target);
      await Promise.race([started, wait(1500)]);
      let settled = false;
      const renamePromise = (async () => {
        try {
          const value = await p.workspaces.rename(newName, target);
          settled = true;
          return { ok: true, value };
        } catch (err) {
          settled = true;
          return { ok: false, error: String(err) };
        }
      })();
      await wait(80);
      renameSettledWhileLoading = settled;
      release();
      try {
        loadOutcome = { ok: true, value: await loadPromise };
      } catch (err) {
        loadOutcome = { ok: false, error: String(err) };
      }
      renameOutcome = await renamePromise;
      await wait(180);
      names = p.workspaces.names.slice();
      active = p.workspaces.activeName;
      const saved = JSON.parse(await adapter.read(dataPath));
      savedNames = Object.keys(saved.workspaces?.items ?? {});
      savedActive = saved.workspaces?.active ?? "";
      savedRecent = saved.workspaces?.recent ?? [];
      const memoryRecent = p.state.workspaces?.recent ?? [];
      // 3. Verify consistency, then prove a subsequent switch still works.
      const switchResult = await p.workspaces.load(originalActive).catch((err) => ({ error: String(err) }));
      switchOk = typeof switchResult === "boolean" ? switchResult : false;
      switchActive = p.workspaces.activeName;
      return {
        originalActive,
        target,
        newName,
        loadOutcome,
        renameOutcome,
        renameSettledWhileLoading,
        names,
        active,
        savedNames,
        savedActive,
        savedRecent,
        memoryRecent,
        switchOk,
        switchActive,
      };
    } finally {
      host.applyWorkspace = realApply;
      if (release) release();
    }
  `);
  assert.ok(result.loadOutcome?.ok && result.loadOutcome.value === true, `load should succeed: ${JSON.stringify(result.loadOutcome)}`);
  const renameRejected = !result.renameOutcome?.ok || result.renameOutcome.value === false;
  assert.ok(result.names.includes(result.active), `active workspace must exist: active=${result.active} names=${JSON.stringify(result.names)}`);
  assert.deepEqual(new Set(result.savedNames), new Set(result.names), "saved workspace names must match memory");
  assert.equal(result.savedActive, result.active, "saved active workspace must match memory");
  if (renameRejected) {
    assert.ok(!result.names.includes(result.newName), "rejected rename must not add the requested name");
    assert.equal(result.active, result.target, "rejected rename must leave the loaded target active");
    assert.deepEqual(new Set(result.savedNames), new Set(result.names));
  } else {
    assert.equal(result.active, result.newName, "serialized rename must leave the renamed loaded workspace active");
    assert.ok(result.names.includes(result.newName), "renamed name must be present");
    assert.ok(!result.names.includes(result.target), "old target key must not be resurrected");
    assert.ok(!result.savedNames.includes(result.target), "old target key must not be persisted");
  }
  assert.equal(result.switchOk, true, "subsequent workspace switch should succeed");
  assert.equal(result.switchActive, result.originalActive, "subsequent switch should activate the requested workspace");
}

/**
 * Seeds cached pane state and live layout changes, then runs resetPluginState.
 * Expects one fresh workspace/preset matching the live layout, old names removed from
 * memory, data.json, and the mirror, and old names unable to load stale cache; base reads the mirror.
 * Commit point: performResetPluginState persists fresh state; suite restoreFixture rolls it back.
 */
async function resetIgnoresNativeMirror(ctx) {
  const result = await ctx.actionEval("faults.resetState", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const liveMainFiles = () => {
      const out = [];
      app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() !== app.workspace.rootSplit) return;
        const state = leaf.getViewState?.() ?? {};
        if (state.type === "empty") return;
        const file = state.state && typeof state.state.file === "string" ? state.state.file : state.type;
        if (file) out.push(file);
      });
      return out.sort();
    };
    const leavesOfItem = (item) => {
      const out = [];
      const walk = (node) => {
        if (!node) return;
        if (node.type === "leaf") { out.push(node); return; }
        if (Array.isArray(node.children)) for (const child of node.children) walk(child);
      };
      walk(item?.surfaces?.main?.root);
      return out;
    };
    // 1. Seed stale pane cache on an old workspace and change the live layout.
    const originalActive = p.workspaces.activeName;
    const namesBefore = p.workspaces.names.slice();
    const presetsBefore = p.sidebars.presetNames.slice();
    const oldWs = namesBefore.find((name) => name !== originalActive);
    if (!oldWs) throw new Error("need multiple workspaces for reset test");
    await p.workspaces.load(oldWs);
    await wait(120);
    let oldLeaf = null;
    app.workspace.iterateAllLeaves((leaf) => {
      if (!oldLeaf && leaf.getRoot() === app.workspace.rootSplit) oldLeaf = leaf;
    });
    try { oldLeaf?.view?.editor?.setCursor({ line: 1, ch: 2 }); } catch {}
    await wait(40);
    await p.workspaces.load(originalActive);
    await wait(120);
    let liveFile = app.vault.getAbstractFileByPath("omux-fault-reset-live.md");
    if (!liveFile) liveFile = await app.vault.create("omux-fault-reset-live.md", "# Reset Live\\n\\nPlaceholder body.\\n");
    let activeLeaf = app.workspace.activeLeaf;
    if (!activeLeaf || activeLeaf.getRoot() !== app.workspace.rootSplit) {
      app.workspace.iterateAllLeaves((leaf) => {
        if (!activeLeaf && leaf.getRoot() === app.workspace.rootSplit) activeLeaf = leaf;
      });
    }
    await activeLeaf.openFile(liveFile, { active: true });
    await wait(450);
    const liveFilesBefore = liveMainFiles();
    // 2. Commit the reset, then capture fresh state, persisted data, and mirror output.
    const mirrorBefore = JSON.parse(await adapter.read(".obsidian/workspaces.json"));
    await p.performResetPluginState();
    await wait(350);
    const namesAfter = p.workspaces.names.slice();
    const activeAfter = p.workspaces.activeName;
    const presetsAfter = p.sidebars.presetNames.slice();
    const activePresetAfter = p.sidebars.activePresetName;
    const savedAfter = JSON.parse(await adapter.read(dataPath));
    const mirrorAfter = JSON.parse(await adapter.read(".obsidian/workspaces.json"));
    const liveFilesAfter = liveMainFiles();
    const activeItem = p.state.workspaces?.items?.[activeAfter];
    const freshFiles = activeItem
      ? leavesOfItem(activeItem).map((leaf) => leaf.viewState?.state?.file).filter((file) => typeof file === "string").sort()
      : [];
    let oldLoadResult = null;
    let oldLoadThrew = null;
    try {
      oldLoadResult = await p.workspaces.load(oldWs);
    } catch (err) {
      oldLoadThrew = String(err);
    }
    // 3. Verify old workspace names fail to load without reusing stale pane state.
    const activeAfterOldLoad = p.workspaces.activeName;
    const liveFilesAfterOldLoad = liveMainFiles();
    return {
      originalActive,
      oldWs,
      namesBefore,
      presetsBefore,
      mirrorKeysBefore: Object.keys(mirrorBefore.workspaces ?? {}),
      mirrorActiveBefore: mirrorBefore.active,
      liveFilesBefore,
      namesAfter,
      activeAfter,
      presetsAfter,
      activePresetAfter,
      savedNames: Object.keys(savedAfter.workspaces?.items ?? {}),
      savedActive: savedAfter.workspaces?.active,
      savedPresetNames: Object.keys(savedAfter.sidebars?.presets ?? {}),
      savedPresetActive: savedAfter.sidebars?.active,
      mirrorKeysAfter: Object.keys(mirrorAfter.workspaces ?? {}),
      mirrorActiveAfter: mirrorAfter.active,
      liveFilesAfter,
      freshFiles,
      oldLoadResult,
      oldLoadThrew,
      activeAfterOldLoad,
      liveFilesAfterOldLoad,
    };
  `);
  assert.ok(result.mirrorKeysBefore.length > 1, `expected multi-workspace native mirror before reset: ${JSON.stringify(result.mirrorKeysBefore)}`);
  assert.equal(result.namesAfter.length, 1, `reset should leave one fresh workspace, got ${JSON.stringify(result.namesAfter)}`);
  assert.equal(result.activeAfter, result.namesAfter[0], "fresh active workspace must exist");
  assert.ok(!result.namesAfter.includes(result.oldWs), "old workspaces must not be resurrected from the native mirror");
  assert.equal(result.presetsAfter.length, 1, `reset should leave one fresh sidebar preset, got ${JSON.stringify(result.presetsAfter)}`);
  assert.equal(result.activePresetAfter, result.presetsAfter[0], "fresh active preset must exist");
  assert.ok(!result.presetsAfter.some((name) => result.presetsBefore.includes(name)), "old presets must not survive reset");
  assert.deepEqual(result.freshFiles, result.liveFilesBefore, "fresh workspace tabs must match the live main layout");
  assert.deepEqual(result.savedNames, result.namesAfter, "reset must persist the fresh workspace collection");
  assert.equal(result.savedActive, result.activeAfter, "reset must persist the fresh active workspace");
  assert.deepEqual(result.savedPresetNames, result.presetsAfter, "reset must persist the fresh sidebar collection");
  assert.equal(result.savedPresetActive, result.activePresetAfter, "reset must persist the fresh active preset");
  assert.deepEqual(new Set(result.mirrorKeysAfter), new Set(result.namesAfter), "reset must overwrite the native mirror with the fresh workspace state");
  assert.equal(result.mirrorActiveAfter, result.activeAfter, "reset native mirror must match the fresh active workspace");
  const oldLoadFailed = result.oldLoadThrew !== null || result.oldLoadResult === false;
  assert.equal(oldLoadFailed, true, "loading a pre-reset workspace name must fail cleanly");
  assert.equal(result.activeAfterOldLoad, result.activeAfter, "failed post-reset old workspace load must not change active workspace");
  assert.deepEqual(result.liveFilesAfterOldLoad, result.liveFilesAfter, "failed post-reset old workspace load must not apply stale pane state");
}

const scenarios = [
  { name: "faults: workspace view mount failure keeps saved target", run: workspaceViewMountFailure },
  { name: "faults: sidebar one-pane failure skips and reports", run: sidebarOnePaneFailure },
  { name: "faults: focus guard installed after sidebar switch", run: focusGuardAfterSidebarSwitch },
  { name: "faults: workspace rename during in-flight load stays consistent", run: renameDuringInFlightLoad },
  { name: "faults: reset ignores native mirror and clears state", run: resetIgnoresNativeMirror },
];

/**
 * Runs every fault scenario against one isolated harness and always restores the fixture between tests.
 * Captures assertion failures as results rather than aborting, so base commit failures stay visible;
 * cleanup failures mark the scenario failed and propagate in its result.
 */
export async function run(ctx) {
  const baseline = JSON.stringify(ctx.fixture.data);
  const results = [];
  for (const scenario of scenarios) {
    // 1. Apply the scenario and record assertion/timing outcomes.
    const start = performance.now();
    let ok = true;
    let error = null;
    try {
      await ctx.time(scenario.name, () => scenario.run(ctx));
    } catch (err) {
      ok = false;
      error = err?.stack || String(err);
    }
    // 2. Roll back to the fixture before reading the next scenario.
    let cleanupError = null;
    try {
      await restoreFixture(ctx, baseline);
      await ctx.waitFor(async () => {
        await assertLiveConsistency(ctx, { focus: "any", checkDom: false });
        return true;
      }, 5000, `${scenario.name} reset consistency`);
    } catch (err) {
      cleanupError = err?.stack || String(err);
      ok = false;
    }
    // 3. Collect the result; the runner decides the process exit status.
    results.push({
      name: scenario.name,
      status: ok ? "pass" : "fail",
      ms: Math.round((performance.now() - start) * 100) / 100,
      error,
      cleanupError,
    });
  }
  return results;
}
