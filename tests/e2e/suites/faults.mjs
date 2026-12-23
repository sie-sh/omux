import assert from "node:assert/strict";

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

/**
 * Writes corrupt data.json, fails the adapter backup write, and reloads the plugin.
 * Expects the corrupt file bytes to remain, backup failure to be reported, and no false
 * "backed it up" claim; base swallows backup failure and overwrites the file.
 * Rollback: adapter.write restored in finally; suite restoreFixture rewrites fixture data.json.
 */
async function corruptBackupFailureAbortsOverwrite(ctx) {
  const result = await ctx.actionEval("faults.corruptBackupFailure", `
    const adapter = app.vault.adapter;
    const dir = ".obsidian/plugins/omux";
    const dataPath = dir + "/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const corruptText = "{corrupt-fault-backup";
    for (const extra of Array.from(document.querySelectorAll(".modal-container"))) {
      try { extra.querySelector(".modal-close-button")?.click(); } catch {}
    }
    try { app.plugins.plugins.omux?.host?.cancelFocusGuard?.(); } catch {}
    await app.plugins.disablePlugin("omux");
    await wait(250);
    for (const file of (await adapter.list(dir)).files ?? []) {
      const name = file.split("/").pop() ?? "";
      if (name !== "data.json" && (name.includes("data.json") || /backup/i.test(name))) await adapter.remove(file);
    }
    // 1. Capture the corrupt bytes, inject one backup-write failure, and reload.
    await adapter.write(dataPath, corruptText);
    const rawWrite = adapter.write;
    let failArmed = true;
    const isBackupPath = (path) => typeof path === "string" &&
      path !== dataPath && path.includes(dir + "/") && !path.includes("/sessions/");
    adapter.write = async function (path, data) {
      if (failArmed && isBackupPath(path)) {
        failArmed = false;
        throw new Error("injected backup write failure");
      }
      return rawWrite.call(adapter, path, data);
    };
    try {
      await app.plugins.enablePlugin("omux");
      let initialized = false;
      for (let i = 0; i < 200; i += 1) {
        if (app.plugins.plugins.omux?.initialized) { initialized = true; break; }
        await wait(25);
      }
      await wait(350);
      // 2. Verify original bytes, absence of a corrupt backup, and failure reporting.
      const p = app.plugins.plugins.omux;
      let finalText = null;
      try { finalText = await adapter.read(dataPath); } catch (err) { finalText = "<read error: " + String(err) + ">"; }
      const files = (await adapter.list(dir)).files ?? [];
      const backups = files.filter((file) => {
        const name = file.split("/").pop() ?? "";
        return name !== "data.json" && (name.includes("data.json") || /backup/i.test(name));
      });
      const backupTexts = [];
      for (const backup of backups) backupTexts.push(await adapter.read(backup).catch((err) => "<error: " + String(err) + ">"));
      let entries = [];
      try { entries = JSON.parse(p.getErrorBundle()).entries; } catch {}
      return {
        initialized,
        finalText,
        corruptText,
        backupTexts,
        entries: entries.map((entry) => ({ level: entry.level, scope: entry.scope, event: entry.event, details: entry.details })),
        notices: Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent ?? ""),
        workspaces: p?.workspaces?.names ?? [],
      };
    } finally {
      // Rollback test injection; suite restoreFixture rewrites the fixture data file.
      adapter.write = rawWrite;
    }
  `);
  assert.equal(result.finalText, result.corruptText, "corrupt data.json must remain untouched when its backup fails");
  assert.ok(!result.backupTexts.includes(result.corruptText), "no backup containing corrupt data should exist after backup write failure");
  const combined = JSON.stringify(result.entries) + " " + result.notices.join(" ");
  assert.ok(/backup|back up|could not back/i.test(combined), `backup failure must be reported: ${combined}`);
  assert.equal(/backed it up/i.test(combined), false, "must not claim corrupt data was backed up when the backup failed");
}

/**
 * Fails the first native workspace mirror write, restores the wrapper, then renames again.
 * Expects the mirror write chain to recover and contain the latest active workspace; base stays rejected.
 * Commit point: each rename persists workspace state. Rollback: wrappers restored in finally,
 * original name restored, and suite restoreFixture reloads baseline state.
 */
async function nativeMirrorRecovers(ctx) {
  const result = await ctx.actionEval("faults.nativeMirrorRecovery", `
    const p = app.plugins.plugins.omux;
    const vault = app.vault;
    const adapter = vault.adapter;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // 1. Inject one mirror write failure around a workspace rename.
    const original = p.workspaces.activeName;
    const first = "omux-fault-mirror-first";
    const second = "omux-fault-mirror-second";
    const rawWriteConfig = vault.writeConfigJson;
    const rawAdapterWrite = adapter.write;
    let failOnce = true;
    const shouldFail = () => {
      if (!failOnce) return false;
      failOnce = false;
      return true;
    };
    if (typeof rawWriteConfig === "function") {
      vault.writeConfigJson = async function (id, ...rest) {
        if (id === "workspaces" && shouldFail()) throw new Error("injected mirror write failure");
        return rawWriteConfig.call(vault, id, ...rest);
      };
    }
    adapter.write = async function (path, ...rest) {
      if (typeof path === "string" && path.endsWith("/workspaces.json") && !path.endsWith("/workspace.json") && shouldFail()) {
        throw new Error("injected mirror write failure");
      }
      return rawAdapterWrite.call(adapter, path, ...rest);
    };
    let action1 = null;
    let action2 = null;
    let mirrorAfter = null;
    let namesAfter = [];
    let stateAfter = "";
    let errorsAfterAction1 = [];
    let restoreError = null;
    try {
      // 2. Restore the write hooks and perform a second action to verify recovery.
      action1 = await p.workspaces.rename(first, original);
      await wait(100);
      errorsAfterAction1 = JSON.parse(p.getErrorBundle()).entries
        .filter((entry) => entry.level === "error")
        .map((entry) => ({ scope: entry.scope, event: entry.event, details: entry.details }));
      if (typeof rawWriteConfig === "function") vault.writeConfigJson = rawWriteConfig;
      adapter.write = rawAdapterWrite;
      action2 = await p.workspaces.rename(second, first);
      await wait(220);
      // 3. Verify latest mirror state, then restore the original workspace name.
      const mirror = JSON.parse(await adapter.read(".obsidian/workspaces.json"));
      mirrorAfter = {
        active: mirror.active,
        keys: Object.keys(mirror.workspaces ?? {}),
        activeItemPresent: !!mirror.workspaces?.[mirror.active],
      };
      namesAfter = p.workspaces.names.slice();
      stateAfter = p.workspaces.activeName;
      if (p.workspaces.names.includes(second)) {
        try { await p.workspaces.rename(original, second); } catch (err) { restoreError = String(err); }
        await wait(100);
      }
      return {
        original,
        first,
        second,
        action1,
        action2,
        mirrorAfter,
        namesAfter,
        stateAfter,
        errorsAfterAction1,
        namesRestored: p.workspaces.names.slice(),
        activeRestored: p.workspaces.activeName,
        restoreError,
      };
    } finally {
      if (typeof rawWriteConfig === "function") vault.writeConfigJson = rawWriteConfig;
      adapter.write = rawAdapterWrite;
    }
  `);
  assert.equal(result.action1, true, "first workspace rename should succeed while reporting mirror failure");
  assert.equal(result.action2, true, "second workspace action should succeed");
  assert.ok(result.errorsAfterAction1.length > 0, "mirror write failure should be reported");
  assert.equal(result.mirrorAfter.active, result.second, "native mirror must recover and record the latest active workspace");
  assert.ok(result.mirrorAfter.keys.includes(result.second), `mirror keys: ${JSON.stringify(result.mirrorAfter.keys)}`);
  assert.ok(!result.mirrorAfter.keys.includes(result.first), "mirror must not keep the intermediate name");
  assert.deepEqual(new Set(result.mirrorAfter.keys), new Set(result.namesAfter), "mirror names must match the latest workspace state");
  assert.equal(result.mirrorAfter.activeItemPresent, true, "mirror active workspace must be present");
  assert.equal(result.activeRestored, result.original, "test cleanup should restore the original workspace name");
}

/**
 * Returns a schema-v4 payload with invalid active names and malformed sidebar surfaces.
 * Pure fixture builder so tests assert repair/corrupt handling without sharing loader state.
 */
function currentVersionMalformedData() {
  const workspaceItem = (file, leafId) => ({
    surfaces: {
      main: {
        root: {
          type: "split",
          direction: "vertical",
          children: [{
            type: "tabs",
            currentTab: 0,
            children: [{
              type: "leaf",
              id: leafId,
              viewType: "markdown",
              viewState: { type: "markdown", state: { file } },
            }],
          }],
        },
      },
    },
  });
  return {
    version: 4,
    settings: {
      uniqueSidebarPanes: true,
      saveSidebarWidth: false,
      captureSidebarOpenState: true,
      closeEmptyWorkspaces: true,
      showNavigationHud: true,
      minimalStatusBar: false,
      debugLogging: false,
      pickerSymbols: {},
      commandActions: {},
      ribbonItems: {},
    },
    workspaces: {
      active: "missing-workspace-name",
      items: {
        "valid-ws": workspaceItem("Note-1-1.md", "leaf-valid-a"),
        "second-ws": workspaceItem("Note-1-2.md", "leaf-valid-b"),
      },
    },
    sidebars: {
      active: "missing-preset-name",
      presets: {
        "valid-preset": {
          surfaces: {
            left: {
              root: {
                type: "split",
                direction: "horizontal",
                children: [{
                  type: "tabs",
                  children: [{ type: "leaf", id: "side-valid-a", viewType: "outline" }],
                }],
              },
              open: true,
            },
            right: { root: { type: "split", direction: "horizontal", children: [] } },
          },
        },
        "malformed-preset": {
          surfaces: {
            left: { root: { type: "split", direction: "vertical", children: "broken" } },
            right: 42,
          },
        },
      },
    },
  };
}

/**
 * Reloads the plugin with a current-version malformed data.json.
 * Accepts repair or corrupt backup+regeneration, but requires valid active names, canonical
 * preset surfaces, saved validity, and a matching backup when corruption is claimed; base trusts v4 raw.
 * Commit point: reload reads/rewrites persisted data; suite restoreFixture rolls back the fixture.
 */
async function currentVersionMalformedHandled(ctx) {
  const badText = JSON.stringify(currentVersionMalformedData(), null, 2);
  const result = await ctx.actionEval("faults.currentVersionMalformed", `
    const adapter = app.vault.adapter;
    const dir = ".obsidian/plugins/omux";
    const dataPath = dir + "/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const badText = ${JSON.stringify(badText)};
    const presetShapeSafe = (preset) => {
      if (!preset || typeof preset !== "object") return false;
      for (const side of ["left", "right"]) {
        const surface = preset.surfaces?.[side];
        const root = surface?.root;
        if (!root || typeof root !== "object" || root.type !== "split" || !Array.isArray(root.children)) return false;
      }
      return true;
    };
    for (const extra of Array.from(document.querySelectorAll(".modal-container"))) {
      try { extra.querySelector(".modal-close-button")?.click(); } catch {}
    }
    try { app.plugins.plugins.omux?.host?.cancelFocusGuard?.(); } catch {}
    await app.plugins.disablePlugin("omux");
    await wait(250);
    for (const file of (await adapter.list(dir)).files ?? []) {
      const name = file.split("/").pop() ?? "";
      if (name !== "data.json" && (name.includes("data.json") || /backup/i.test(name))) await adapter.remove(file);
    }
    // 1. Write malformed v4 data and reload the plugin.
    await adapter.write(dataPath, badText);
    await app.plugins.enablePlugin("omux");
    let initialized = false;
    for (let i = 0; i < 240; i += 1) {
      if (app.plugins.plugins.omux?.initialized) { initialized = true; break; }
      await wait(25);
    }
    await wait(300);
    const p = app.plugins.plugins.omux;
    let saved = null;
    try { saved = JSON.parse(await adapter.read(dataPath)); } catch {}
    // 2. Verify valid active references, canonical preset surfaces, and corrupt-backup reporting.
    const files = (await adapter.list(dir)).files ?? [];
    const backups = files.filter((file) => {
      const name = file.split("/").pop() ?? "";
      return name !== "data.json" && (name.includes("data.json") || /backup/i.test(name));
    });
    const backupTexts = [];
    for (const backup of backups) backupTexts.push(await adapter.read(backup).catch((err) => "<error: " + String(err) + ">"));
    let entries = [];
    try { entries = JSON.parse(p.getErrorBundle()).entries; } catch {}
    const memoryPresets = p?.state?.sidebars?.presets ?? {};
    return {
      initialized,
      badText,
      names: p?.workspaces?.names ?? [],
      activeWs: p?.workspaces?.activeName ?? "",
      presetNames: p?.sidebars?.presetNames ?? [],
      activePreset: p?.sidebars?.activePresetName ?? "",
      memoryPresetsCanonical: Object.fromEntries(Object.entries(memoryPresets).map(([name, preset]) => [name, presetShapeSafe(preset)])),
      saved,
      savedPresetsCanonical: Object.fromEntries(Object.entries(saved?.sidebars?.presets ?? {}).map(([name, preset]) => [name, presetShapeSafe(preset)])),
      backupTexts,
      entries: entries.map((entry) => ({ level: entry.level, scope: entry.scope, event: entry.event, details: entry.details })),
      notices: Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent ?? ""),
    };
  `);
  assert.equal(result.initialized, true, "plugin should initialize or recover for current-version malformed data");
  assert.ok(result.names.length > 0, "workspace collection must be initialized");
  assert.ok(result.names.includes(result.activeWs), `active workspace must reference an existing workspace: ${result.activeWs} vs ${JSON.stringify(result.names)}`);
  assert.ok(result.presetNames.length > 0, "preset collection must be initialized");
  assert.ok(result.presetNames.includes(result.activePreset), `active preset must reference an existing preset: ${result.activePreset} vs ${JSON.stringify(result.presetNames)}`);
  assert.equal(result.saved?.version, 4, "saved data must stay on schema version 4");
  const savedItems = Object.keys(result.saved?.workspaces?.items ?? {});
  const savedPresets = Object.keys(result.saved?.sidebars?.presets ?? {});
  assert.ok(savedItems.includes(result.saved?.workspaces?.active), "saved active workspace must exist");
  assert.ok(savedPresets.includes(result.saved?.sidebars?.active), "saved active preset must exist");
  for (const [name, safe] of Object.entries(result.memoryPresetsCanonical)) {
    assert.equal(safe, true, `in-memory preset ${name} must have canonical surfaces`);
  }
  for (const [name, safe] of Object.entries(result.savedPresetsCanonical)) {
    assert.equal(safe, true, `saved preset ${name} must have canonical surfaces`);
  }
  const backupMatches = result.backupTexts.includes(result.badText);
  assert.ok(backupMatches || result.backupTexts.length === 0, "any corrupt backup must contain the original bad data");
  const reportText = JSON.stringify(result.entries) + " " + result.notices.join(" ");
  const corruptSignal = /corrupt|backed it up|backup/i.test(reportText);
  if (backupMatches || corruptSignal) {
    assert.ok(backupMatches, "corrupt handling must back up the original malformed data file");
    assert.ok(
      result.entries.some((entry) => entry.level === "error") || result.notices.some((text) => /corrupt|back up|backup/i.test(text)),
      "corrupt handling must report an error Notice or log entry",
    );
  }
}

/**
 * Moves a source tab with cached cursor state across workspaces: once with close-empty enabled,
 * then once via an injected failed move and retry with close-empty disabled.
 * Expects source close/keep policy, cursor transfer into the target, and cache restoration after failure.
 * Commit point: moves persist workspace/settings state. Rollback: finally restores state/files,
 * and suite restoreFixture reloads baseline state.
 */
async function crossWorkspaceTabMove(ctx) {
  const result = await ctx.actionEval("faults.crossWorkspaceTabMove", `
    const p = app.plugins.plugins.omux;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const original = p.workspaces.activeName;
    const closeEmptyBefore = p.getCloseEmptyWorkspacesEnabled();
    const targetName = "omux-fault-move-target";
    const source1 = "omux-fault-move-source1";
    const source2 = "omux-fault-move-source2";
    const filePaths = [
      "omux-fault-move-target-a.md",
      "omux-fault-move-target-b.md",
      "omux-fault-move-source1.md",
      "omux-fault-move-source2.md",
    ];
    const ensureFile = async (path) => {
      let file = app.vault.getAbstractFileByPath(path);
      if (!file) file = await app.vault.create(path, "# " + path + "\\nSecond line\\nThird line\\n");
      return file;
    };
    const targetFileA = await ensureFile(filePaths[0]);
    const targetFileB = await ensureFile(filePaths[1]);
    const source1File = await ensureFile(filePaths[2]);
    const source2File = await ensureFile(filePaths[3]);
    const mainLeaves = () => {
      const out = [];
      app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() === app.workspace.rootSplit) out.push(leaf);
      });
      return out;
    };
    const findLeafByFile = (path) => mainLeaves().find((leaf) => {
      const state = leaf.getViewState?.() ?? {};
      return state.state && state.state.file === path;
    }) ?? null;
    const getCursor = (leaf) => {
      if (!leaf) return null;
      const ephemeral = leaf.getEphemeralState?.();
      if (!ephemeral?.cursor) return null;
      return { from: ephemeral.cursor.from ?? null, to: ephemeral.cursor.to ?? null };
    };
    const setCursor = async (leaf, ch) => {
      for (let i = 0; i < 60; i += 1) {
        const editor = leaf?.view?.editor;
        if (editor?.setCursor) {
          editor.setCursor({ line: 1, ch });
          await wait(50);
          return true;
        }
        await wait(40);
      }
      return false;
    };
    let setupCursor1 = false;
    let setupCursor2 = false;
    try {
      // 1. Capture source/target layouts and source cached cursor state.
      await p.setCloseEmptyWorkspacesEnabled(true);
      await p.workspaces.create(targetName);
      await wait(80);
      let leaf = app.workspace.activeLeaf;
      if (!leaf || leaf.getRoot() !== app.workspace.rootSplit) leaf = mainLeaves()[0];
      await leaf.openFile(targetFileA, { active: true });
      await wait(120);
      const leafB = app.workspace.getLeaf("tab");
      await leafB.openFile(targetFileB, { active: true });
      await wait(450);
      const targetEntries = p.workspaces.getTabEntries(targetName);
      const targetTabId = targetEntries[1]?.id ?? targetEntries[0]?.id ?? null;

      await p.workspaces.create(source1);
      await wait(80);
      leaf = app.workspace.activeLeaf;
      if (!leaf || leaf.getRoot() !== app.workspace.rootSplit) leaf = mainLeaves()[0];
      await leaf.openFile(source1File, { active: true });
      await wait(450);
      const source1Entries = p.workspaces.getTabEntries(source1);
      const source1Tab = source1Entries[0];
      if (!source1Tab?.id) throw new Error("source1 tab missing");
      setupCursor1 = await setCursor(leaf, 3);
      await wait(50);
      await p.workspaces.load(original);
      await wait(150);

      // 2. Apply the success path with close-empty enabled and verify target cursor restore.
      const success1 = await p.workspaces.moveTabAcrossWorkspaces(source1, source1Tab.id, targetName, targetTabId, "after");
      await wait(200);
      const source1ExistsAfter = p.workspaces.names.includes(source1);
      const targetHasMovedSource1 = p.workspaces.getTabEntries(targetName).some((entry) => entry.id === source1Tab.id);
      const loadTargetOk = await p.workspaces.load(targetName);
      await wait(240);
      const movedLeaf = findLeafByFile(source1File.path);
      const movedCursor = getCursor(movedLeaf);
      const movedLeafLoaded = !!movedLeaf;

      await p.workspaces.create(source2);
      await wait(80);
      leaf = app.workspace.activeLeaf;
      if (!leaf || leaf.getRoot() !== app.workspace.rootSplit) leaf = mainLeaves()[0];
      await leaf.openFile(source2File, { active: true });
      await wait(450);
      const source2Entries = p.workspaces.getTabEntries(source2);
      const source2Tab = source2Entries[0];
      if (!source2Tab?.id) throw new Error("source2 tab missing");
      setupCursor2 = await setCursor(leaf, 6);
      await wait(50);
      await p.workspaces.load(targetName);
      await wait(150);
      await p.setCloseEmptyWorkspacesEnabled(false);
      const targetTabsBeforeFailure = p.workspaces.getTabEntries(targetName).map((entry) => entry.id).filter(Boolean);
      // 3. Inject one apply failure to verify cache/layout rollback, then retry with close-empty disabled.
      const realApply = p.host.applyWorkspace.bind(p.host);
      let applyCalls = 0;
      p.host.applyWorkspace = async function (...args) {
        applyCalls += 1;
        if (applyCalls === 1) throw new Error("injected move failure");
        return realApply(...args);
      };
      let failedMoveResult = null;
      let failedMoveThrew = null;
      try {
        failedMoveResult = await p.workspaces.moveTabAcrossWorkspaces(source2, source2Tab.id, targetName, targetTabsBeforeFailure[0] ?? null, "before");
      } catch (err) {
        failedMoveThrew = String(err);
      } finally {
        p.host.applyWorkspace = realApply;
      }
      await wait(200);
      const afterFailure = {
        result: failedMoveResult,
        threw: failedMoveThrew,
        active: p.workspaces.activeName,
        names: p.workspaces.names.slice(),
        source2Tabs: p.workspaces.getTabEntries(source2).map((entry) => entry.id).filter(Boolean),
        targetTabs: p.workspaces.getTabEntries(targetName).map((entry) => entry.id).filter(Boolean),
        liveFiles: mainLeaves().map((item) => item.getViewState?.().state?.file).filter(Boolean).sort(),
      };

      const success2 = await p.workspaces.moveTabAcrossWorkspaces(source2, source2Tab.id, targetName, targetTabsBeforeFailure[0] ?? null, "after");
      await wait(240);
      const source2ExistsAfterSuccess = p.workspaces.names.includes(source2);
      const source2TabCountAfterSuccess = p.workspaces.getTabEntries(source2).length;
      const moved2Present = p.workspaces.getTabEntries(targetName).some((entry) => entry.id === source2Tab.id);
      const moved2Leaf = findLeafByFile(source2File.path);
      const moved2Cursor = getCursor(moved2Leaf);
      const moved2LeafLoaded = !!moved2Leaf;
      return {
        original,
        targetName,
        source1,
        source2,
        source1TabId: source1Tab.id,
        source2TabId: source2Tab.id,
        setupCursor1,
        setupCursor2,
        success1,
        source1ExistsAfter,
        targetHasMovedSource1,
        loadTargetOk,
        movedLeafLoaded,
        movedCursor,
        targetTabsBeforeFailure,
        afterFailure,
        success2,
        source2ExistsAfterSuccess,
        source2TabCountAfterSuccess,
        moved2Present,
        moved2LeafLoaded,
        moved2Cursor,
      };
    } finally {
      // Rollback workspace/settings state and remove temporary files/workspaces.
      try { await p.setCloseEmptyWorkspacesEnabled(closeEmptyBefore); } catch {}
      try { await p.workspaces.load(original); } catch {}
      await wait(100);
      for (const name of [source1, source2, targetName]) {
        if (p.workspaces.names.includes(name)) {
          try { await p.workspaces.delete(name); } catch {}
          await wait(60);
        }
      }
      for (const path of filePaths) {
        try {
          const file = app.vault.getAbstractFileByPath(path);
          if (file) await app.vault.delete(file, true);
        } catch {}
      }
    }
  `);
  assert.equal(result.setupCursor1, true, "should set cursor on source tab 1");
  assert.equal(result.setupCursor2, true, "should set cursor on source tab 2");
  assert.equal(result.success1, true, "cross-workspace move should succeed");
  assert.equal(result.source1ExistsAfter, false, "empty source workspace should close when close-empty is enabled");
  assert.equal(result.targetHasMovedSource1, true, "moved tab must be present in the target workspace");
  assert.equal(result.loadTargetOk, true, "loading the target workspace should succeed");
  assert.equal(result.movedLeafLoaded, true, "moved tab leaf should exist after loading target");
  assert.equal(result.movedCursor?.from?.line, 1, `moved tab cursor line: ${JSON.stringify(result.movedCursor)}`);
  assert.equal(result.movedCursor?.from?.ch, 3, `moved tab cursor ch: ${JSON.stringify(result.movedCursor)}`);
  assert.equal(result.afterFailure.result === false || result.afterFailure.threw !== null, true, "injected move failure should fail");
  assert.equal(result.afterFailure.active, result.targetName, "failed move should keep the active target workspace");
  assert.deepEqual(new Set(result.afterFailure.source2Tabs), new Set([result.source2TabId]), "failed move should restore the source tab");
  assert.deepEqual(new Set(result.afterFailure.targetTabs), new Set(result.targetTabsBeforeFailure), "failed move should restore the target tabs");
  assert.equal(result.afterFailure.liveFiles.includes("omux-fault-move-source2.md"), false, "failed move should not leave the moved tab in the live target layout");
  assert.equal(result.success2, true, "move after failure should succeed");
  assert.equal(result.source2ExistsAfterSuccess, true, "empty source workspace should remain when close-empty is disabled");
  assert.equal(result.source2TabCountAfterSuccess, 0, "remaining source workspace should be empty");
  assert.equal(result.moved2Present, true, "second moved tab must be present in target");
  assert.equal(result.moved2LeafLoaded, true, "second moved tab leaf should exist in active target");
  assert.equal(result.moved2Cursor?.from?.line, 1, `second moved tab cursor line: ${JSON.stringify(result.moved2Cursor)}`);
  assert.equal(result.moved2Cursor?.from?.ch, 6, `second moved tab cursor ch: ${JSON.stringify(result.moved2Cursor)}`);
}

/**
 * Calls workspaces.create("__proto__") and inspects keys, prototype, persistence, and switching.
 * Accepts clean rejection or an own-key workspace; base mutates the items prototype and drops the key.
 * Commit point: create persists when accepted. Rollback: delete attempt plus suite restoreFixture.
 */
async function protoCreate(ctx) {
  const result = await ctx.actionEval("faults.protoCreate", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const snapshot = () => {
      const items = p.state.workspaces?.items ?? {};
      const proto = Object.getPrototypeOf(items);
      return {
        names: p.workspaces.names.slice(),
        active: p.workspaces.activeName,
        own: Object.prototype.hasOwnProperty.call(items, "__proto__"),
        keys: Object.keys(items),
        protoSafe: proto === Object.prototype || proto === null,
        json: JSON.stringify(items),
      };
    };
    // 1. Capture workspace state before creating the reserved-name workspace.
    const savedBefore = JSON.parse(await adapter.read(dataPath));
    const before = snapshot();
    let createResult = null;
    let createThrew = null;
    try {
      createResult = await p.workspaces.create("__proto__");
    } catch (err) {
      createThrew = String(err);
    }
    await wait(120);
    // 2. Verify prototype safety, listing, persistence, and switching; then remove the test workspace.
    const after = snapshot();
    const savedAfter = JSON.parse(await adapter.read(dataPath));
    const savedItems = savedAfter.workspaces?.items ?? {};
    let switchAwayOk = null;
    let switchAwayActive = "";
    let switchBackOk = null;
    let switchBackActive = "";
    let afterSwitchBack = null;
    try {
      switchAwayOk = await p.workspaces.load(before.active);
      await wait(60);
      switchAwayActive = p.workspaces.activeName;
      switchBackOk = await p.workspaces.load("__proto__");
      await wait(80);
      switchBackActive = p.workspaces.activeName;
      afterSwitchBack = snapshot();
    } catch {}
    const observed = {
      before,
      createResult,
      createThrew,
      after,
      savedActiveAfter: savedAfter.workspaces?.active ?? "",
      savedKeysAfter: Object.keys(savedItems),
      savedOwnAfter: Object.prototype.hasOwnProperty.call(savedItems, "__proto__"),
      savedProtoSafe: (() => {
        const proto = Object.getPrototypeOf(savedItems);
        return proto === Object.prototype || proto === null;
      })(),
      savedBeforeActive: savedBefore.workspaces?.active ?? "",
      switchAwayOk,
      switchAwayActive,
      switchBackOk,
      switchBackActive,
      afterSwitchBack,
    };
    try {
      if (p.workspaces.names.includes("__proto__")) {
        await p.workspaces.load(before.active);
        await wait(60);
        await p.workspaces.delete("__proto__");
        await wait(80);
      } else if (p.workspaces.activeName === "__proto__") {
        await p.workspaces.load(before.active);
        await wait(60);
      }
    } catch {}
    return observed;
  `);
  const rejected = result.createThrew !== null || result.createResult === false;
  assert.equal(result.after.protoSafe, true, "creating __proto__ must not change the items prototype");
  assert.equal(result.savedProtoSafe, true, "saved items must not have a mutated prototype");
  if (rejected) {
    assert.equal(result.createResult === false || result.createThrew !== null, true);
    assert.equal(result.after.own, false, "rejected create must not add __proto__");
    assert.equal(result.after.keys.includes("__proto__"), false);
    assert.equal(result.after.names.includes("__proto__"), false);
    assert.equal(result.after.active, result.before.active, "rejected create must keep active workspace");
    assert.equal(result.savedActiveAfter, result.savedBeforeActive);
    assert.deepEqual(new Set(result.savedKeysAfter), new Set(result.before.keys));
  } else {
    assert.equal(result.createResult, true, "create returned accepted");
    assert.equal(result.after.own, true, "accepted __proto__ must be an own key");
    assert.ok(result.after.keys.includes("__proto__"), "accepted __proto__ must be visible in Object.keys");
    assert.ok(result.after.names.includes("__proto__"), "accepted __proto__ must be listed as a workspace");
    assert.equal(result.after.active, "__proto__");
    assert.equal(result.savedOwnAfter, true, "accepted __proto__ must persist as an own JSON key");
    assert.ok(result.savedKeysAfter.includes("__proto__"));
    assert.equal(result.savedActiveAfter, "__proto__");
    assert.equal(result.switchAwayOk, true, "switch away from __proto__ workspace should work");
    assert.equal(result.switchAwayActive, result.before.active);
    assert.equal(result.switchBackOk, true, "switch back to __proto__ workspace should work");
    assert.equal(result.switchBackActive, "__proto__");
    assert.equal(result.afterSwitchBack?.own, true, "switch back must keep __proto__ as an own key");
  }
}

/**
 * Renames the active workspace to "__proto__" and inspects keys, prototype, persistence, and switching.
 * Accepts clean rejection or an own-key workspace; base corrupts the items map and active key.
 * Commit point: rename persists when accepted. Rollback: rename-back attempt plus suite restoreFixture.
 */
async function protoRename(ctx) {
  const result = await ctx.actionEval("faults.protoRename", `
    const p = app.plugins.plugins.omux;
    const adapter = app.vault.adapter;
    const dataPath = ".obsidian/plugins/omux/data.json";
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const snapshot = () => {
      const items = p.state.workspaces?.items ?? {};
      const proto = Object.getPrototypeOf(items);
      return {
        names: p.workspaces.names.slice(),
        active: p.workspaces.activeName,
        own: Object.prototype.hasOwnProperty.call(items, "__proto__"),
        keys: Object.keys(items),
        protoSafe: proto === Object.prototype || proto === null,
      };
    };
    // 1. Capture workspace state before renaming the active workspace to the reserved name.
    const savedBefore = JSON.parse(await adapter.read(dataPath));
    const before = snapshot();
    const original = before.active;
    let renameResult = null;
    let renameThrew = null;
    try {
      renameResult = await p.workspaces.rename("__proto__", original);
    } catch (err) {
      renameThrew = String(err);
    }
    await wait(120);
    // 2. Verify prototype safety, listing, persistence, and switching; then restore the original name.
    const after = snapshot();
    const savedAfter = JSON.parse(await adapter.read(dataPath));
    const savedItems = savedAfter.workspaces?.items ?? {};
    const otherName = after.names.find((name) => name !== "__proto__") ?? null;
    let switchAwayOk = null;
    let switchAwayActive = "";
    let switchBackOk = null;
    let switchBackActive = "";
    let afterSwitchBack = null;
    try {
      if (otherName) {
        switchAwayOk = await p.workspaces.load(otherName);
        await wait(60);
        switchAwayActive = p.workspaces.activeName;
        switchBackOk = await p.workspaces.load("__proto__");
        await wait(80);
        switchBackActive = p.workspaces.activeName;
        afterSwitchBack = snapshot();
      }
    } catch {}
    const observed = {
      before,
      original,
      renameResult,
      renameThrew,
      after,
      savedActiveAfter: savedAfter.workspaces?.active ?? "",
      savedKeysAfter: Object.keys(savedItems),
      savedOwnAfter: Object.prototype.hasOwnProperty.call(savedItems, "__proto__"),
      savedProtoSafe: (() => {
        const proto = Object.getPrototypeOf(savedItems);
        return proto === Object.prototype || proto === null;
      })(),
      savedBeforeActive: savedBefore.workspaces?.active ?? "",
      otherName,
      switchAwayOk,
      switchAwayActive,
      switchBackOk,
      switchBackActive,
      afterSwitchBack,
    };
    try {
      if (p.workspaces.names.includes("__proto__")) {
        if (otherName) await p.workspaces.load(otherName);
        await p.workspaces.rename(original, "__proto__");
        await wait(80);
      } else if (p.workspaces.activeName === "__proto__" && before.names.includes(otherName ?? "")) {
        await p.workspaces.load(otherName);
        await wait(60);
      }
    } catch {}
    return observed;
  `);
  const rejected = result.renameThrew !== null || result.renameResult === false;
  assert.equal(result.after.protoSafe, true, "renaming to __proto__ must not change the items prototype");
  assert.equal(result.savedProtoSafe, true, "saved items must not have a mutated prototype");
  if (rejected) {
    assert.equal(result.after.own, false);
    assert.equal(result.after.keys.includes("__proto__"), false);
    assert.equal(result.after.names.includes("__proto__"), false);
    assert.equal(result.after.active, result.original);
    assert.ok(result.after.names.includes(result.original), "rejected rename must keep original workspace");
    assert.equal(result.savedActiveAfter, result.savedBeforeActive);
    assert.equal(result.savedOwnAfter, false);
  } else {
    assert.equal(result.renameResult, true, "rename returned accepted");
    assert.equal(result.after.own, true, "accepted __proto__ target must be an own key");
    assert.ok(result.after.keys.includes("__proto__"));
    assert.ok(result.after.names.includes("__proto__"));
    assert.ok(!result.after.names.includes(result.original), "original name must be gone after rename");
    assert.equal(result.after.active, "__proto__");
    assert.equal(result.savedOwnAfter, true, "accepted __proto__ must persist as an own JSON key");
    assert.ok(result.savedKeysAfter.includes("__proto__"));
    assert.equal(result.savedActiveAfter, "__proto__");
    assert.equal(result.switchAwayOk, true, "switch away from renamed __proto__ workspace should work");
    assert.equal(result.switchBackOk, true, "switch back to renamed __proto__ workspace should work");
    assert.equal(result.switchBackActive, "__proto__");
    assert.equal(result.afterSwitchBack?.own, true);
  }
}

const scenarios = [
  { name: "faults: workspace view mount failure keeps saved target", run: workspaceViewMountFailure },
  { name: "faults: sidebar one-pane failure skips and reports", run: sidebarOnePaneFailure },
  { name: "faults: focus guard installed after sidebar switch", run: focusGuardAfterSidebarSwitch },
  { name: "faults: workspace rename during in-flight load stays consistent", run: renameDuringInFlightLoad },
  { name: "faults: reset ignores native mirror and clears state", run: resetIgnoresNativeMirror },
  { name: "faults: corrupt backup failure aborts overwrite", run: corruptBackupFailureAbortsOverwrite },
  { name: "faults: native mirror write recovers after one failure", run: nativeMirrorRecovers },
  { name: "faults: current-version malformed data is repaired or corrupt-handled", run: currentVersionMalformedHandled },
  { name: "faults: cross-workspace tab move transfers cache and close-empty policy", run: crossWorkspaceTabMove },
  { name: "faults: __proto__ workspace create is safe", run: protoCreate },
  { name: "faults: __proto__ workspace rename is safe", run: protoRename },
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
