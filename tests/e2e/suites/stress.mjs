import assert from "node:assert/strict";

const STRESS_HELPERS = `
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const p = app.plugins.plugins.omux;
  const ws = app.workspace;

  function isLiveLeaf(node) {
    return !!node && typeof node === "object" && (
      node.type === "leaf" ||
      (!Array.isArray(node.children) && ("view" in node || typeof node.getViewState === "function"))
    );
  }

  function liveChildren(node) {
    return node && Array.isArray(node.children) ? node.children : [];
  }

  function leafInfo(leaf) {
    const state = leaf && typeof leaf.getViewState === "function" ? leaf.getViewState() : {};
    const details = state && state.state && typeof state.state === "object" ? state.state : {};
    const liveType = leaf && leaf.view && typeof leaf.view.getViewType === "function" ? leaf.view.getViewType() : "";
    const type = typeof liveType === "string" && liveType
      ? liveType
      : (typeof state.type === "string" && state.type ? state.type : "empty");
    let file = typeof details.file === "string" ? details.file : "";
    if (!file && leaf && leaf.view && leaf.view.file && typeof leaf.view.file.path === "string") file = leaf.view.file.path;
    return { type, file };
  }

  function desiredLeafInfo(leaf) {
    const viewState = leaf && leaf.viewState && typeof leaf.viewState === "object" ? leaf.viewState : {};
    const details = viewState.state && typeof viewState.state === "object" ? viewState.state : {};
    const type = typeof viewState.type === "string" && viewState.type
      ? viewState.type
      : (typeof leaf.viewType === "string" && leaf.viewType ? leaf.viewType : "empty");
    return {
      type,
      file: typeof details.file === "string" ? details.file : "",
    };
  }

  function liveTree(node) {
    if (!node) return null;
    if (isLiveLeaf(node)) {
      const info = leafInfo(node);
      return { kind: "leaf", type: info.type, file: info.file };
    }
    const children = liveChildren(node).map(liveTree);
    if (node.type === "tabs") {
      return {
        kind: "tabs",
        currentTab: typeof node.currentTab === "number" ? node.currentTab : 0,
        stacked: !!(node.isStacked != null ? node.isStacked : node.stacked),
        children,
      };
    }
    return {
      kind: "split",
      direction: typeof node.direction === "string" ? node.direction : null,
      children,
    };
  }

  function desiredTree(node) {
    if (!node) return null;
    if (node.type === "leaf") {
      const info = desiredLeafInfo(node);
      return { kind: "leaf", type: info.type, file: info.file };
    }
    const children = Array.isArray(node.children) ? node.children.map(desiredTree) : [];
    if (node.type === "tabs") {
      return {
        kind: "tabs",
        currentTab: Number.isInteger(node.currentTab) ? node.currentTab : 0,
        stacked: node.stacked === true,
        children,
      };
    }
    return {
      kind: "split",
      direction: typeof node.direction === "string" ? node.direction : null,
      children,
    };
  }

  function compareTrees(expected, actual, path, diffs) {
    if (expected === null && actual === null) return;
    if (!expected || !actual) {
      diffs.push(path + ": expected " + (expected ? expected.kind : "null") + " got " + (actual ? actual.kind : "null"));
      return;
    }
    if (expected.kind !== actual.kind) {
      diffs.push(path + ": expected " + expected.kind + " got " + actual.kind);
      return;
    }
    if (expected.kind === "leaf") {
      if (expected.type !== actual.type || expected.file !== actual.file) {
        diffs.push(path + ": expected " + expected.type + "|" + expected.file + " got " + actual.type + "|" + actual.file);
      }
      return;
    }
    if (expected.kind === "tabs") {
      if (expected.currentTab !== actual.currentTab) diffs.push(path + ".currentTab: expected " + expected.currentTab + " got " + actual.currentTab);
      if (expected.stacked !== actual.stacked) diffs.push(path + ".stacked: expected " + expected.stacked + " got " + actual.stacked);
    } else if (expected.direction !== actual.direction) {
      diffs.push(path + ".direction: expected " + expected.direction + " got " + actual.direction);
    }
    const expectedChildren = expected.children || [];
    const actualChildren = actual.children || [];
    if (expectedChildren.length !== actualChildren.length) {
      diffs.push(path + ".children: expected " + expectedChildren.length + " got " + actualChildren.length);
    }
    const count = Math.min(expectedChildren.length, actualChildren.length);
    for (let i = 0; i < count; i += 1) {
      compareTrees(expectedChildren[i], actualChildren[i], path + ".children[" + i + "]", diffs);
    }
  }

  function collectLiveLeaves(root) {
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (isLiveLeaf(node)) {
        out.push(node);
        return;
      }
      for (const child of liveChildren(node)) walk(child);
    };
    walk(root);
    return out;
  }

  function collectDesiredLeaves(node, out) {
    if (!node) return;
    if (node.type === "leaf") {
      out.push({ id: node.id, ...desiredLeafInfo(node) });
      return;
    }
    for (const child of node.children || []) collectDesiredLeaves(child, out);
  }

  function expectedMain(item) {
    const main = item && item.surfaces ? item.surfaces.main : null;
    const root = main ? main.root : null;
    const leaves = [];
    collectDesiredLeaves(root, leaves);
    const activeId = main && typeof main.activeLeafId === "string" ? main.activeLeafId : "";
    const active = leaves.find((leaf) => leaf.id === activeId) || leaves[0] || null;
    return { tree: desiredTree(root), active, leafCount: leaves.length };
  }

  function rawMainKey(rawMain) {
    if (!rawMain) return null;
    const leaves = [];
    collectDesiredLeaves(rawMain.root, leaves);
    const activeId = typeof rawMain.activeLeafId === "string" ? rawMain.activeLeafId : "";
    const active = leaves.find((leaf) => leaf.id === activeId) || leaves[0] || null;
    return JSON.stringify({
      tree: desiredTree(rawMain.root),
      active: active ? { type: active.type, file: active.file } : null,
    });
  }

  function workspaceStateKeys() {
    const out = {};
    const items = p.state.workspaces && p.state.workspaces.items ? p.state.workspaces.items : {};
    for (const name of p.workspaces.names) {
      const item = items[name];
      out[name] = rawMainKey(item && item.surfaces ? item.surfaces.main : null);
    }
    return out;
  }

  function validateLive(expectedName) {
    const diffs = [];
    if (p.workspaces.activeName !== expectedName) {
      diffs.push("activeName expected " + expectedName + " got " + p.workspaces.activeName);
    }
    const items = p.state.workspaces && p.state.workspaces.items ? p.state.workspaces.items : {};
    const item = items[expectedName] || null;
    const expected = expectedMain(item);
    const actual = liveTree(ws.rootSplit);
    compareTrees(expected.tree, actual, "main", diffs);
    const active = ws.activeLeaf;
    const liveLeaves = collectLiveLeaves(ws.rootSplit);
    if (!active) {
      diffs.push("activeLeaf missing");
    } else if (!liveLeaves.includes(active)) {
      diffs.push("activeLeaf is outside main");
    } else {
      const info = leafInfo(active);
      if (!expected.active) {
        diffs.push("expected active leaf missing");
      } else if (expected.active.type !== info.type || expected.active.file !== info.file) {
        diffs.push("activeLeaf expected " + expected.active.type + "|" + expected.active.file + " got " + info.type + "|" + info.file);
      }
      const parent = active.parent;
      if (parent && parent.type === "tabs" && Array.isArray(parent.children)) {
        const index = parent.children.indexOf(active);
        if (index < 0 || parent.currentTab !== index) diffs.push("active tab not selected in its group");
      }
    }
    return {
      ok: diffs.length === 0,
      diffs: diffs.slice(0, 12),
      leafCount: liveLeaves.length,
      active: active ? leafInfo(active) : null,
    };
  }

  function sidebarNodeKey(node) {
    if (isLiveLeaf(node)) return { kind: "leaf", type: leafInfo(node).type };
    const children = liveChildren(node).map(sidebarNodeKey);
    if (node && node.type === "tabs") {
      return {
        kind: "tabs",
        currentTab: typeof node.currentTab === "number" ? node.currentTab : null,
        stacked: !!((node.isStacked != null ? node.isStacked : node.stacked)),
        children,
      };
    }
    return {
      kind: "split",
      direction: node && typeof node.direction === "string" ? node.direction : null,
      children,
    };
  }

  function liveSidebarSignature() {
    return JSON.stringify({
      left: sidebarNodeKey(ws.leftSplit),
      right: sidebarNodeKey(ws.rightSplit),
    });
  }

  function errorEntries() {
    return JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.level === "error");
  }

  async function readData() {
    return JSON.parse(await app.vault.adapter.read(".obsidian/plugins/omux/data.json"));
  }

  async function validatePersisted(baseline) {
    const diffs = [];
    const saved = await readData();
    const names = p.workspaces.names;
    if (saved.workspaces && saved.workspaces.active !== p.workspaces.activeName) {
      diffs.push("saved active expected " + p.workspaces.activeName + " got " + saved.workspaces.active);
    }
    const savedItems = saved.workspaces && saved.workspaces.items ? saved.workspaces.items : {};
    const savedNames = Object.keys(savedItems);
    if (JSON.stringify(savedNames) !== JSON.stringify(names)) diffs.push("saved workspace names/order mismatch");
    for (const name of names) {
      const item = savedItems[name];
      const key = rawMainKey(item && item.surfaces ? item.surfaces.main : null);
      if (key !== baseline.trees[name]) diffs.push("saved workspace changed: " + name);
    }
    if (sidebarStateKey(saved.sidebars) !== baseline.sidebars) diffs.push("saved sidebars changed");
    let native = null;
    try {
      native = JSON.parse(await app.vault.adapter.read(".obsidian/workspaces.json"));
    } catch (err) {
      diffs.push("native mirror unreadable: " + String(err));
    }
    if (native) {
      const nativeNames = Object.keys(native.workspaces || {});
      if (JSON.stringify(nativeNames) !== JSON.stringify(names)) diffs.push("native workspace names/order mismatch");
      if (native.active !== p.workspaces.activeName) diffs.push("native active expected " + p.workspaces.activeName + " got " + native.active);
    }
    return {
      ok: diffs.length === 0,
      diffs: diffs.slice(0, 12),
      savedActive: saved.workspaces ? saved.workspaces.active : null,
      nativeActive: native ? native.active : null,
    };
  }

  function sidebarSemanticNode(node) {
    if (!node) return null;
    if (node.type === "leaf") return { type: "leaf", id: node.id, viewType: node.viewType };
    if (node.type === "tabs") {
      const out = { type: "tabs", children: (node.children || []).map(sidebarSemanticNode) };
      if (Number.isInteger(node.currentTab)) out.currentTab = node.currentTab;
      if (node.stacked === true) out.stacked = true;
      if (typeof node.dimension === "number") out.dimension = node.dimension;
      return out;
    }
    const out = {
      type: "split",
      direction: node.direction,
      children: (node.children || []).map(sidebarSemanticNode),
    };
    if (typeof node.dimension === "number") out.dimension = node.dimension;
    return out;
  }

  function sidebarSemanticSurface(surface) {
    if (!surface) return null;
    const out = { root: sidebarSemanticNode(surface.root) };
    if (typeof surface.activeLeafId === "string") out.activeLeafId = surface.activeLeafId;
    if (typeof surface.open === "boolean") out.open = surface.open;
    if (typeof surface.width === "number") out.width = surface.width;
    return out;
  }

  function sidebarSemanticPreset(preset) {
    const surfaces = preset && preset.surfaces ? preset.surfaces : {};
    return {
      left: sidebarSemanticSurface(surfaces.left),
      right: sidebarSemanticSurface(surfaces.right),
    };
  }

  // Sidebar autosave can regenerate split/tabs container IDs; compare stable leaf IDs and semantic shape.
  function sidebarStateKey(sidebars) {
    if (!sidebars) return JSON.stringify(null);
    const presets = {};
    for (const name of Object.keys(sidebars.presets || {})) presets[name] = sidebarSemanticPreset(sidebars.presets[name]);
    return JSON.stringify({
      active: sidebars.active || null,
      names: Object.keys(presets),
      presets,
      recent: sidebars.recent || null,
      mobile: sidebars.mobile ? sidebarSemanticPreset(sidebars.mobile) : null,
    });
  }

  function treesIntact(baseline) {
    return JSON.stringify(workspaceStateKeys()) === JSON.stringify(baseline.trees);
  }

  function sidebarsIntact(baseline) {
    return sidebarStateKey(p.state.sidebars) === baseline.sidebars && liveSidebarSignature() === baseline.sidebarLive;
  }

  function attachWindowErrors() {
    const errors = [];
    const onError = (event) => errors.push("error: " + String(event && event.message ? event.message : event));
    const onRejection = (event) => {
      const reason = event && Object.prototype.hasOwnProperty.call(event, "reason") ? event.reason : null;
      errors.push("rejection: " + String(reason && reason.message ? reason.message : reason));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return {
      errors,
      dispose() {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
      },
    };
  }

  function noticeTexts() {
    return Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent || "");
  }
`;

function captureBaseline(ctx) {
  return ctx.actionEval("stress.captureBaseline", `${STRESS_HELPERS}
    const saved = await readData();
    return {
      active: p.workspaces.activeName,
      names: p.workspaces.names.slice(),
      trees: workspaceStateKeys(),
      sidebars: sidebarStateKey(p.state.sidebars),
      sidebarLive: liveSidebarSignature(),
      errors: errorEntries().length,
      version: saved.version,
      savedActive: saved.workspaces ? saved.workspaces.active : null,
    };
  `);
}

async function walkScenario(ctx, baseline) {
  return ctx.actionEval("stress.walk", `${STRESS_HELPERS}
    const baseline = ${JSON.stringify(baseline)};
    const names = p.workspaces.names.slice();
    const count = names.length;
    let index = names.indexOf(p.workspaces.activeName);
    const plan = [];
    for (let i = 0; i < count * 2 + 1; i += 1) plan.push(1);
    for (let i = 0; i < count + 1; i += 1) plan.push(-1);
    const stepSamples = [];
    const stepTimings = [];
    const windowErrors = attachWindowErrors();
    const errorsBefore = errorEntries().length;
    const started = performance.now();
    let completed = 0;
    let failure = null;
    try {
      for (const delta of plan) {
        const stepStarted = performance.now();
        const direction = delta === 1 ? "nextSpace" : "previousSpace";
        try {
          await p[direction]();
        } catch (err) {
          failure = { index: completed, delta, error: String(err) };
          break;
        }
        index = (index + delta + count) % count;
        const expected = names[index];
        const validation = validateLive(expected);
        const ms = Math.round((performance.now() - stepStarted) * 100) / 100;
        stepTimings.push(ms);
        if (stepSamples.length < 8 || !validation.ok) {
          stepSamples.push({ expected, actual: p.workspaces.activeName, direction, ms, diffs: validation.diffs });
        }
        if (!validation.ok) {
          failure = { index: completed, delta, expected, actual: p.workspaces.activeName, diffs: validation.diffs };
          break;
        }
        completed += 1;
      }
      const persisted = await validatePersisted(baseline);
      return {
        namesCount: count,
        expectedSwitches: plan.length,
        completedSwitches: completed,
        stepSamples,
        failure,
        persisted,
        treesIntact: treesIntact(baseline),
        sidebarsIntact: sidebarsIntact(baseline),
        finalActive: p.workspaces.activeName,
        finalLive: validateLive(p.workspaces.activeName),
        errorsAdded: errorEntries().length - errorsBefore,
        windowErrors: windowErrors.errors.slice(),
        totalMs: Math.round((performance.now() - started) * 100) / 100,
        avgStepMs: stepTimings.length
          ? Math.round((stepTimings.reduce((sum, ms) => sum + ms, 0) / stepTimings.length) * 100) / 100
          : null,
        maxStepMs: stepTimings.length ? Math.round(Math.max(...stepTimings) * 100) / 100 : null,
      };
    } finally {
      windowErrors.dispose();
      try { p.navigationHud.hide(); } catch (err) {}
    }
  `);
}

function checkWalk(ctx, result) {
  assert.ok(ctx.fixture.spaces.some((space) => space.stacked), "stress fixture includes stacked workspaces");
  assert.ok(ctx.fixture.spaces.some((space) => space.multiSplit), "stress fixture includes split workspaces");
  assert.ok(ctx.fixture.spaces.some((space) => space.tabCount >= 10), "stress fixture includes 10-tab workspaces");
  assert.equal(result.namesCount, ctx.fixture.workspaceNames.length);
  assert.equal(result.failure, null, JSON.stringify(result.failure));
  assert.equal(result.completedSwitches, result.expectedSwitches);
  assert.equal(result.finalLive.ok, true, JSON.stringify(result.finalLive.diffs));
  assert.equal(result.persisted.ok, true, JSON.stringify(result.persisted.diffs));
  assert.equal(result.treesIntact, true);
  assert.equal(result.sidebarsIntact, true);
  assert.equal(result.errorsAdded, 0);
  assert.deepEqual(result.windowErrors, []);
}

async function coalescedScenario(ctx, baseline) {
  return ctx.actionEval("stress.coalesced", `${STRESS_HELPERS}
    const baseline = ${JSON.stringify(baseline)};
    const names = p.workspaces.names.slice();
    const count = names.length;
    const errorsBefore = errorEntries().length;
    const windowErrors = attachWindowErrors();
    const bursts = [];

    async function runBurst(label, pattern) {
      const before = p.workspaces.activeName;
      const beforeIndex = names.indexOf(before);
      let net = 0;
      const started = performance.now();
      const calls = pattern.map((direction) => {
        net += direction === "next" ? 1 : -1;
        const call = direction === "next" ? p.nextSpace() : p.previousSpace();
        return Promise.resolve(call).then(() => null, (err) => String(err));
      });
      const settled = await Promise.all(calls);
      const ms = Math.round((performance.now() - started) * 100) / 100;
      const rejections = settled.filter((value) => value !== null);
      const expectedIndex = ((beforeIndex + net) % count + count) % count;
      const expected = names[expectedIndex];
      const validation = validateLive(expected);
      const persisted = await validatePersisted(baseline);
      const burst = {
        label,
        calls: pattern.length,
        net,
        before,
        expected,
        actual: p.workspaces.activeName,
        ms,
        rejections: rejections.slice(0, 8),
        validation,
        persisted,
        ok: rejections.length === 0 && validation.ok && p.workspaces.activeName === expected && persisted.ok,
      };
      bursts.push(burst);
      return burst;
    }

    try {
      const fill = (size, direction) => Array.from({ length: size }, () => direction);
      const alternating = (size, first) => Array.from(
        { length: size },
        (_, i) => (i % 2 === 0 ? first : first === "next" ? "previous" : "next"),
      );
      const mixed = Array.from({ length: 41 }, (_, i) => (i % 4 === 0 ? "previous" : "next"));
      await runBurst("previous-37", fill(37, "previous"));
      await runBurst("alternating-48", alternating(48, "next"));
      await runBurst("mixed-41", mixed);
      return {
        bursts,
        failures: bursts.filter((burst) => !burst.ok).map((burst) => ({
          label: burst.label,
          before: burst.before,
          expected: burst.expected,
          actual: burst.actual,
          rejections: burst.rejections,
          validation: burst.validation,
          persisted: burst.persisted,
        })),
        treesIntact: treesIntact(baseline),
        sidebarsIntact: sidebarsIntact(baseline),
        errorsAdded: errorEntries().length - errorsBefore,
        windowErrors: windowErrors.errors.slice(),
        finalActive: p.workspaces.activeName,
        finalLive: validateLive(p.workspaces.activeName),
      };
    } finally {
      windowErrors.dispose();
      try { p.navigationHud.hide(); } catch (err) {}
    }
  `);
}

function checkCoalesced(ctx, result) {
  assert.equal(result.bursts.length, 3);
  assert.equal(result.failures.length, 0, JSON.stringify(result.failures));
  for (const burst of result.bursts) {
    assert.equal(burst.actual, burst.expected, burst.label);
    assert.equal(burst.validation.ok, true, burst.label + ": " + JSON.stringify(burst.validation.diffs));
    assert.equal(burst.persisted.ok, true, burst.label + ": " + JSON.stringify(burst.persisted.diffs));
    assert.deepEqual(burst.rejections, [], burst.label);
  }
  assert.equal(result.finalLive.ok, true, JSON.stringify(result.finalLive.diffs));
  assert.equal(result.treesIntact, true);
  assert.equal(result.sidebarsIntact, true);
  assert.equal(result.errorsAdded, 0);
  assert.deepEqual(result.windowErrors, []);
}

async function failureRecoveryScenario(ctx, baseline) {
  return ctx.actionEval("stress.failureRecovery", `${STRESS_HELPERS}
    const baseline = ${JSON.stringify(baseline)};
    const names = p.workspaces.names.slice();
    const count = names.length;
    const original = p.workspaces.activeName;
    const originalIndex = names.indexOf(original);
    const target = names[(originalIndex + 1) % count];
    const errorsBefore = errorEntries().length;
    const noticesBefore = noticeTexts();
    const savedBefore = await readData();
    const targetBeforeMemory = JSON.stringify(p.state.workspaces.items[target]);
    const targetBeforeSaved = JSON.stringify(savedBefore.workspaces.items[target]);
    const windowErrors = attachWindowErrors();
    const realApply = p.host.applyWorkspace;
    const hadOwnApply = Object.prototype.hasOwnProperty.call(p.host, "applyWorkspace");
    let applyCalls = 0;
    let injected = false;
    p.host.applyWorkspace = async function (...args) {
      applyCalls += 1;
      if (!injected) {
        injected = true;
        await sleep(30);
        throw new Error("injected stress workspace failure");
      }
      return await realApply.apply(this, args);
    };
    let cycleThrew = null;
    try {
      try {
        await p.nextSpace();
      } catch (err) {
        cycleThrew = String(err);
      }
      await sleep(100);
    } finally {
      if (hadOwnApply) p.host.applyWorkspace = realApply;
      else delete p.host.applyWorkspace;
    }
    const savedAfterFailure = await readData();
    const newErrors = errorEntries().slice(errorsBefore);
    const newNotices = noticeTexts().filter((text) => !noticesBefore.includes(text));
    const failure = {
      cycleThrew,
      applyCalls,
      injected,
      active: p.workspaces.activeName,
      activeUnchanged: p.workspaces.activeName === original,
      live: validateLive(original),
      savedActive: savedAfterFailure.workspaces ? savedAfterFailure.workspaces.active : null,
      savedActiveUnchanged: savedAfterFailure.workspaces ? savedAfterFailure.workspaces.active === original : false,
      targetMemoryUnchanged: JSON.stringify(p.state.workspaces.items[target]) === targetBeforeMemory,
      targetSavedUnchanged: JSON.stringify(savedAfterFailure.workspaces.items[target]) === targetBeforeSaved,
      hudVisible: !!document.querySelector(".omux-navigation-hud.is-visible"),
      errorCount: newErrors.length,
      errorEvents: newErrors.map((entry) => ({ scope: entry.scope, event: entry.event })),
      notices: newNotices.slice(0, 5),
      persisted: await validatePersisted(baseline),
    };

    let recoveryError = null;
    try {
      await p.nextSpace();
      await sleep(80);
    } catch (err) {
      recoveryError = String(err);
    }
    const recoveryLive = validateLive(target);
    const recoveryPersisted = await validatePersisted(baseline);
    const recovery = {
      error: recoveryError,
      expected: target,
      actual: p.workspaces.activeName,
      live: recoveryLive,
      persisted: recoveryPersisted,
      ok: recoveryError === null && p.workspaces.activeName === target && recoveryLive.ok && recoveryPersisted.ok,
    };

    const burstPattern = Array.from({ length: 25 }, (_, i) => (i % 5 === 0 ? "previous" : "next"));
    let burstNet = 0;
    const burstPromises = burstPattern.map((direction) => {
      burstNet += direction === "next" ? 1 : -1;
      const call = direction === "next" ? p.nextSpace() : p.previousSpace();
      return Promise.resolve(call).then(() => null, (err) => String(err));
    });
    const burstSettled = await Promise.all(burstPromises);
    const burstRejections = burstSettled.filter((value) => value !== null);
    const burstExpectedIndex = ((names.indexOf(target) + burstNet) % count + count) % count;
    const burstExpected = names[burstExpectedIndex];
    const burstLive = validateLive(burstExpected);
    const burstPersisted = await validatePersisted(baseline);
    const burst = {
      calls: burstPattern.length,
      net: burstNet,
      expected: burstExpected,
      actual: p.workspaces.activeName,
      rejections: burstRejections.slice(0, 8),
      live: burstLive,
      persisted: burstPersisted,
      ok: burstRejections.length === 0 && p.workspaces.activeName === burstExpected && burstLive.ok && burstPersisted.ok,
    };
    try { p.navigationHud.hide(); } catch (err) {}
    windowErrors.dispose();
    return {
      target,
      original,
      failure,
      recovery,
      burst,
      treesIntact: treesIntact(baseline),
      sidebarsIntact: sidebarsIntact(baseline),
      errorsAdded: errorEntries().length - errorsBefore,
      windowErrors: windowErrors.errors.slice(),
    };
  `);
}

function checkFailureRecovery(ctx, result) {
  assert.equal(result.failure.cycleThrew, null);
  assert.equal(result.failure.injected, true);
  assert.ok(result.failure.applyCalls >= 2, "failed apply plus live rollback apply");
  assert.equal(result.failure.activeUnchanged, true);
  assert.equal(result.failure.live.ok, true, JSON.stringify(result.failure.live.diffs));
  assert.equal(result.failure.savedActiveUnchanged, true);
  assert.equal(result.failure.targetMemoryUnchanged, true);
  assert.equal(result.failure.targetSavedUnchanged, true);
  assert.equal(result.failure.hudVisible, false);
  assert.equal(result.failure.errorCount, 1);
  assert.ok(
    result.failure.errorEvents.some((entry) => entry.scope === "workspace" && entry.event === "operation failed"),
    JSON.stringify(result.failure.errorEvents),
  );
  assert.ok(
    result.failure.notices.some((text) => text.includes("Failed to load workspace")),
    JSON.stringify(result.failure.notices),
  );
  assert.equal(result.failure.persisted.ok, true, JSON.stringify(result.failure.persisted.diffs));
  assert.equal(result.recovery.ok, true, JSON.stringify(result.recovery));
  assert.equal(result.burst.ok, true, JSON.stringify(result.burst));
  assert.equal(result.treesIntact, true);
  assert.equal(result.sidebarsIntact, true);
  assert.equal(result.errorsAdded, 1);
  assert.deepEqual(result.windowErrors, []);
}

export async function run(ctx) {
  const baseline = await captureBaseline(ctx);
  assert.equal(baseline.names.length, ctx.fixture.workspaceNames.length);
  assert.equal(baseline.savedActive, baseline.active);
  assert.equal(baseline.version, 4);

  const scenarios = [
    { name: "stress: sequential next/previous walk keeps complex workspaces consistent", run: walkScenario, check: checkWalk },
    { name: "stress: coalesced next/previous bursts match queued target", run: coalescedScenario, check: checkCoalesced },
    { name: "stress: workspace apply failure rolls back and queue recovers", run: failureRecoveryScenario, check: checkFailureRecovery },
  ];
  const results = [];
  for (const scenario of scenarios) {
    const started = performance.now();
    let ok = true;
    let error = null;
    let details = null;
    try {
      await ctx.time(scenario.name, async () => {
        const raw = await scenario.run(ctx, baseline);
        details = raw;
        scenario.check(ctx, raw);
      });
    } catch (err) {
      ok = false;
      error = err?.stack || String(err);
    }
    results.push({
      name: scenario.name,
      status: ok ? "pass" : "fail",
      ms: Math.round((performance.now() - started) * 100) / 100,
      error,
      details,
    });
  }
  return results;
}
