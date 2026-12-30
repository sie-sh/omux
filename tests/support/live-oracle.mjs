/**
 * Shared live consistency oracle for headless Obsidian E2E scenarios.
 *
 * The browser probe is self-contained (stringified into `app` eval) and read-only. It captures
 * plugin state, persisted data.json, native workspace mirror, live trees, DOM ordering, focus,
 * scroll/history samples, and error entries. Node-side assertions compare those observations with
 * the canonical model and return bounded diffs on failure.
 *
 * E2E scenarios call `assertLiveConsistency(ctx, options)` after every mutating action; do not
 * duplicate these model/DOM/persistence/focus checks inline in new scenarios.
 */

async function liveOracleProbe() {
  const observed = globalThis;
  const obsidianApp = observed.app;
  const p = obsidianApp?.plugins?.plugins?.omux;
  const ws = obsidianApp?.workspace;
  const round = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return Math.round(value * 100) / 100;
  };
  const tokenMap = new WeakMap();
  let nextToken = 1;
  const tokenOf = (el) => {
    if (!el || typeof el !== "object") return null;
    const existing = tokenMap.get(el);
    if (existing) return existing;
    const token = nextToken;
    nextToken += 1;
    tokenMap.set(el, token);
    return token;
  };
  const isLiveLeaf = (node) => !!node && typeof node === "object" && (
    node.type === "leaf" ||
    (!Array.isArray(node.children) && ("view" in node || typeof node.getViewState === "function"))
  );
  const liveChildren = (node) => (node && Array.isArray(node.children) ? node.children : []);
  const collectLeaves = (root) => {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (isLiveLeaf(node)) {
        out.push(node);
        return;
      }
      for (const child of liveChildren(node)) walk(child);
    };
    walk(root);
    return out;
  };
  const leafType = (leaf) => {
    try {
      const live = leaf?.view && typeof leaf.view.getViewType === "function" ? leaf.view.getViewType() : "";
      if (typeof live === "string" && live) return live;
    } catch {}
    try {
      const state = typeof leaf?.getViewState === "function" ? leaf.getViewState() : null;
      if (state && typeof state.type === "string" && state.type) return state.type;
    } catch {}
    return "empty";
  };
  const leafFile = (leaf) => {
    try {
      const state = typeof leaf?.getViewState === "function" ? leaf.getViewState() : null;
      if (state?.state && typeof state.state.file === "string") return state.state.file;
    } catch {}
    try {
      if (typeof leaf?.view?.file?.path === "string") return leaf.view.file.path;
    } catch {}
    return "";
  };
  const historyEntry = (entry) => {
    const state = entry && typeof entry === "object" ? entry.state ?? entry : null;
    return {
      type: typeof state?.type === "string" ? state.type : null,
      file: typeof state?.file === "string"
        ? state.file
        : (typeof state?.state?.file === "string" ? state.state.file : null),
    };
  };
  const historyOf = (leaf) => {
    const history = leaf?.history;
    if (!history || typeof history !== "object") return null;
    const back = Array.isArray(history.backHistory) ? history.backHistory.slice(0, 30).map(historyEntry) : [];
    const forward = Array.isArray(history.forwardHistory) ? history.forwardHistory.slice(0, 30).map(historyEntry) : [];
    if (back.length === 0 && forward.length === 0) return null;
    return { back, forward };
  };
  const scrollOf = (leaf) => {
    const root = leaf?.containerEl;
    if (!root || typeof root.querySelectorAll !== "function") return [];
    const els = [root, ...Array.from(root.querySelectorAll(".cm-scroller,.markdown-preview-view,.nav-files-container,.view-content"))];
    const seen = new Set();
    const out = [];
    for (const el of els) {
      if (!el || seen.has(el)) continue;
      seen.add(el);
      if (typeof el.scrollTop !== "number" && typeof el.scrollLeft !== "number") continue;
      const top = typeof el.scrollTop === "number" ? el.scrollTop : 0;
      const left = typeof el.scrollLeft === "number" ? el.scrollLeft : 0;
      if (top === 0 && left === 0) continue;
      out.push({
        tag: String(el.tagName ?? "").toLowerCase(),
        classes: String(el.className ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 4),
        top: round(top),
        left: round(left),
      });
      if (out.length >= 8) break;
    }
    return out;
  };
  const isVisible = (el) => {
    if (!el || el.isConnected === false) return false;
    try {
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
    } catch {
      return false;
    }
  };
  const leafRecord = (leaf) => {
    const parent = leaf?.parent;
    let selected = true;
    if (parent && parent.type === "tabs" && Array.isArray(parent.children)) {
      const index = parent.children.indexOf(leaf);
      const current = typeof parent.currentTab === "number" ? parent.currentTab : 0;
      selected = index >= 0 && index === current;
    }
    const headerEl = leaf?.tabHeaderEl;
    const containerEl = leaf?.containerEl;
    return {
      kind: "leaf",
      viewType: leafType(leaf),
      file: leafFile(leaf),
      active: ws?.activeLeaf === leaf,
      selected,
      pinned: leaf?.pinned === true,
      deferred: leaf?.isDeferred === true,
      headerToken: tokenOf(headerEl),
      containerToken: tokenOf(containerEl),
      headerActive: !!headerEl?.classList?.contains("is-active"),
      headerModActive: !!headerEl?.classList?.contains("mod-active"),
      containerModActive: !!containerEl?.classList?.contains("mod-active"),
      containerVisible: isVisible(containerEl),
      containerConnected: !!containerEl && containerEl.isConnected !== false,
      headerConnected: !!headerEl && headerEl.isConnected !== false,
      scroll: scrollOf(leaf),
      history: historyOf(leaf),
    };
  };
  const liveTree = (node) => {
    if (!node) return null;
    if (isLiveLeaf(node)) return leafRecord(node);
    const children = liveChildren(node).map(liveTree);
    if (node.type === "tabs") {
      return {
        kind: "tabs",
        currentTab: typeof node.currentTab === "number" ? node.currentTab : 0,
        stacked: !!((node.isStacked != null) ? node.isStacked : node.stacked),
        children,
      };
    }
    return {
      kind: "split",
      direction: typeof node.direction === "string" ? node.direction : null,
      children,
    };
  };
  const domRoot = (el) => {
    if (!el) return { present: false, headers: [], leaves: [] };
    const headers = Array.from(el.querySelectorAll(".workspace-tab-header")).map((node) => ({
      token: tokenOf(node),
      active: !!node.classList?.contains("is-active"),
      modActive: !!node.classList?.contains("mod-active"),
    }));
    const leaves = Array.from(el.querySelectorAll(".workspace-leaf")).map((node) => ({
      token: tokenOf(node),
      modActive: !!node.classList?.contains("mod-active"),
      visible: isVisible(node),
    }));
    return { present: el.isConnected !== false, headers, leaves };
  };
  const mainRootEl = ws?.rootSplit?.containerEl ?? ws?.containerEl?.querySelector?.(".workspace-split.mod-root") ?? null;
  const leftRootEl = ws?.leftSplit?.containerEl ?? null;
  const rightRootEl = ws?.rightSplit?.containerEl ?? null;
  const roots = {
    main: { present: !!ws?.rootSplit },
    left: {
      present: !!ws?.leftSplit,
      collapsed: ws?.leftSplit?.collapsed === true,
      size: round(ws?.leftSplit?.size),
      rectWidth: round(ws?.leftSplit?.containerEl?.getBoundingClientRect?.().width),
    },
    right: {
      present: !!ws?.rightSplit,
      collapsed: ws?.rightSplit?.collapsed === true,
      size: round(ws?.rightSplit?.size),
      rectWidth: round(ws?.rightSplit?.containerEl?.getBoundingClientRect?.().width),
    },
  };
  const live = {
    main: liveTree(ws?.rootSplit),
    left: liveTree(ws?.leftSplit),
    right: liveTree(ws?.rightSplit),
  };
  const dom = {
    main: domRoot(mainRootEl),
    left: domRoot(leftRootEl),
    right: domRoot(rightRootEl),
  };
  const activeLeaf = ws?.activeLeaf;
  const active = activeLeaf ? {
    viewType: leafType(activeLeaf),
    file: leafFile(activeLeaf),
    inMain: !!mainRootEl && !!activeLeaf.containerEl && mainRootEl.contains(activeLeaf.containerEl),
    inSidebar: !!(leftRootEl?.contains?.(activeLeaf.containerEl) || rightRootEl?.contains?.(activeLeaf.containerEl)),
  } : null;
  const activeElement = document.activeElement;
  const allLiveContainers = [
    ...collectLeaves(ws?.rootSplit),
    ...collectLeaves(ws?.leftSplit),
    ...collectLeaves(ws?.rightSplit),
  ].map((leaf) => leaf?.containerEl).filter(Boolean);
  const focus = {
    tag: activeElement?.tagName ?? "",
    isBody: activeElement === document.body,
    inMain: !!mainRootEl && !!activeElement && mainRootEl.contains(activeElement),
    inActiveLeaf: !!(activeLeaf?.containerEl?.contains?.(activeElement)),
    inSidebar: !!(leftRootEl?.contains?.(activeElement) || rightRootEl?.contains?.(activeElement)),
    inLiveLeaf: allLiveContainers.some((el) => el?.contains?.(activeElement)),
  };
  const readBundle = (() => {
    try {
      return JSON.parse(p?.getErrorBundle?.() ?? "{}");
    } catch {
      return null;
    }
  })();
  const entries = Array.isArray(readBundle?.entries) ? readBundle.entries : [];
  const errors = entries.filter((entry) => entry && entry.level === "error").map((entry) => ({
    scope: typeof entry.scope === "string" ? entry.scope : "",
    event: typeof entry.event === "string" ? entry.event : "",
    message: entry.details && typeof entry.details.error === "string" ? entry.details.error.slice(0, 240) : null,
  }));
  const state = p?.state;
  const plugin = {
    initialized: p?.initialized === true,
    activeWorkspace: p?.workspaces?.activeName ?? null,
    workspaceNames: Array.isArray(p?.workspaces?.names) ? p.workspaces.names : [],
    activePreset: p?.sidebars?.activePresetName ?? null,
    presetNames: Array.isArray(p?.sidebars?.presetNames) ? p.sidebars.presetNames : [],
    stateVersion: typeof state?.version === "number" ? state.version : null,
    stateWorkspaceActive: typeof state?.workspaces?.active === "string" ? state.workspaces.active : null,
    stateWorkspaceNames: state?.workspaces?.items && typeof state.workspaces.items === "object"
      ? Object.keys(state.workspaces.items)
      : [],
    stateSidebarActive: typeof state?.sidebars?.active === "string" ? state.sidebars.active : null,
    stateSidebarNames: state?.sidebars?.presets && typeof state.sidebars.presets === "object"
      ? Object.keys(state.sidebars.presets)
      : [],
    settings: {
      saveSidebarWidth: state?.settings?.saveSidebarWidth === true,
      captureSidebarOpenState: state?.settings?.captureSidebarOpenState !== false,
    },
  };
  const adapter = obsidianApp?.vault?.adapter;
  const readJson = async (path) => {
    try {
      if (typeof adapter?.read !== "function") return { ok: false, error: "adapter.read unavailable" };
      return { ok: true, data: JSON.parse(await adapter.read(path)) };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  };
  const saved = await readJson(".obsidian/plugins/omux/data.json");
  const native = await readJson(".obsidian/workspaces.json");
  const savedData = saved.ok ? saved.data : null;
  const savedWorkspaces = savedData?.workspaces;
  const savedSidebars = savedData?.sidebars;
  const persisted = saved.ok ? {
    ok: true,
    version: typeof savedData?.version === "number" ? savedData.version : null,
    settings: savedData?.settings ?? null,
    workspaceNames: savedWorkspaces?.items && typeof savedWorkspaces.items === "object"
      ? Object.keys(savedWorkspaces.items)
      : [],
    activeWorkspace: typeof savedWorkspaces?.active === "string" ? savedWorkspaces.active : null,
    activeWorkspaceItem: savedWorkspaces?.items?.[savedWorkspaces?.active] ?? null,
    sidebarNames: savedSidebars?.presets && typeof savedSidebars.presets === "object"
      ? Object.keys(savedSidebars.presets)
      : [],
    activePreset: typeof savedSidebars?.active === "string" ? savedSidebars.active : null,
    activePresetData: savedSidebars?.presets?.[savedSidebars?.active] ?? null,
  } : { ok: false, error: saved.error };
  const nativeData = native.ok ? native.data : null;
  const nativeSummary = native.ok ? {
    ok: true,
    active: typeof nativeData?.active === "string" ? nativeData.active : null,
    names: nativeData?.workspaces && typeof nativeData.workspaces === "object"
      ? Object.keys(nativeData.workspaces)
      : [],
    hasActiveItem: !!(nativeData?.workspaces && nativeData.workspaces[nativeData.active]),
  } : { ok: false, error: native.error };
  return { oracleVersion: 1, plugin, persisted, native: nativeSummary, live, dom, roots, active, focus, errors };
}

const jsonEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function expectedMainShape(node) {
  if (!node) return null;
  if (node.type === "leaf") {
    const viewState = node.viewState && typeof node.viewState === "object" ? node.viewState : {};
    const state = viewState.state && typeof viewState.state === "object" ? viewState.state : {};
    return {
      kind: "leaf",
      viewType: typeof viewState.type === "string" && viewState.type ? viewState.type : node.viewType,
      file: typeof state.file === "string" ? state.file : "",
    };
  }
  if (node.type === "tabs") {
    return {
      kind: "tabs",
      currentTab: Number.isInteger(node.currentTab) ? node.currentTab : 0,
      stacked: node.stacked === true,
      children: (Array.isArray(node.children) ? node.children : []).map(expectedMainShape),
    };
  }
  return {
    kind: "split",
    direction: typeof node.direction === "string" ? node.direction : "horizontal",
    children: (Array.isArray(node.children) ? node.children : []).map(expectedMainShape),
  };
}

function expectedSidebarShape(node) {
  if (!node) return null;
  if (node.type === "leaf") return { kind: "leaf", viewType: node.viewType };
  if (node.type === "tabs") {
    return {
      kind: "tabs",
      currentTab: Number.isInteger(node.currentTab) ? node.currentTab : 0,
      stacked: node.stacked === true,
      children: (Array.isArray(node.children) ? node.children : []).map(expectedSidebarShape),
    };
  }
  return {
    kind: "split",
    direction: typeof node.direction === "string" ? node.direction : "horizontal",
    children: (Array.isArray(node.children) ? node.children : []).map(expectedSidebarShape),
  };
}

function findModelLeaf(node, id) {
  if (!node || !id) return null;
  if (node.type === "leaf") return node.id === id ? node : null;
  for (const child of Array.isArray(node.children) ? node.children : []) {
    const found = findModelLeaf(child, id);
    if (found) return found;
  }
  return null;
}

function flattenLiveLeaves(node, out = []) {
  if (!node) return out;
  if (node.kind === "leaf") {
    out.push(node);
    return out;
  }
  for (const child of Array.isArray(node.children) ? node.children : []) flattenLiveLeaves(child, out);
  return out;
}

function compareShape(expected, actual, path, diffs, options = {}) {
  const push = (message) => {
    if (diffs.length < 60) diffs.push(message);
  };
  if (expected === null && actual === null) return;
  if (!expected || !actual) {
    push(`${path}: expected ${expected?.kind ?? "null"} got ${actual?.kind ?? "null"}`);
    return;
  }
  if (expected.kind !== actual.kind) {
    push(`${path}: expected kind ${expected.kind} got ${actual.kind}`);
    return;
  }
  if (expected.kind === "leaf") {
    if (expected.viewType !== actual.viewType) {
      push(`${path}: expected viewType ${expected.viewType} got ${actual.viewType}`);
    }
    if (!options.ignoreFile && (expected.file ?? "") !== (actual.file ?? "")) {
      push(`${path}: expected file ${JSON.stringify(expected.file ?? "")} got ${JSON.stringify(actual.file ?? "")}`);
    }
    return;
  }
  if (expected.kind === "tabs") {
    if ((expected.currentTab ?? 0) !== (actual.currentTab ?? 0)) {
      push(`${path}.currentTab: expected ${expected.currentTab ?? 0} got ${actual.currentTab ?? 0}`);
    }
    if (!!expected.stacked !== !!actual.stacked) {
      push(`${path}.stacked: expected ${!!expected.stacked} got ${!!actual.stacked}`);
    }
  } else {
    const expectedDirection = expected.direction ?? "horizontal";
    const actualDirection = actual.direction ?? "horizontal";
    if (expectedDirection !== actualDirection) {
      push(`${path}.direction: expected ${expectedDirection} got ${actualDirection}`);
    }
  }
  const expectedChildren = Array.isArray(expected.children) ? expected.children : [];
  const actualChildren = Array.isArray(actual.children) ? actual.children : [];
  if (expectedChildren.length !== actualChildren.length) {
    push(`${path}.children.length: expected ${expectedChildren.length} got ${actualChildren.length}`);
  }
  const count = Math.min(expectedChildren.length, actualChildren.length);
  for (let i = 0; i < count; i += 1) {
    compareShape(expectedChildren[i], actualChildren[i], `${path}.children[${i}]`, diffs, options);
  }
}

function assertAreaDom(area, tree, dom, diffs) {
  const push = (message) => {
    if (diffs.length < 60) diffs.push(message);
  };
  if (!dom || dom.present !== true) {
    push(`${area}.dom: not present`);
    return;
  }
  const leaves = flattenLiveLeaves(tree);
  const headerTokens = leaves.map((leaf) => leaf.headerToken);
  const containerTokens = leaves.map((leaf) => leaf.containerToken);
  const domHeaderTokens = (dom.headers ?? []).map((header) => header.token);
  const domLeafTokens = (dom.leaves ?? []).map((leaf) => leaf.token);
  if (headerTokens.some((token) => token === null)) {
    push(`${area}.dom: ${headerTokens.filter((token) => token === null).length} live leaves missing tabHeaderEl`);
  }
  if (containerTokens.some((token) => token === null)) {
    push(`${area}.dom: ${containerTokens.filter((token) => token === null).length} live leaves missing containerEl`);
  }
  if (!jsonEqual(headerTokens, domHeaderTokens)) {
    push(`${area}.dom.headers: expected order [${headerTokens.join(",")}] got [${domHeaderTokens.join(",")}]`);
  }
  if (!jsonEqual(containerTokens, domLeafTokens)) {
    push(`${area}.dom.leaves: expected order [${containerTokens.join(",")}] got [${domLeafTokens.join(",")}]`);
  }
  for (const leaf of leaves) {
    if (!leaf.containerConnected) push(`${area}.dom: detached leaf container for ${leaf.viewType}|${leaf.file}`);
    if (!leaf.headerConnected) push(`${area}.dom: detached tab header for ${leaf.viewType}|${leaf.file}`);
  }
  const walkTabs = (node, path) => {
    if (!node) return;
    if (node.kind === "tabs") {
      const children = Array.isArray(node.children) ? node.children : [];
      const current = children.length === 0
        ? -1
        : Math.max(0, Math.min(children.length - 1, Number.isInteger(node.currentTab) ? node.currentTab : 0));
      if (Number.isInteger(node.currentTab) && (node.currentTab < 0 || node.currentTab >= children.length)) {
        push(`${path}.currentTab: out of range ${node.currentTab} for ${children.length} children`);
      }
      children.forEach((child, index) => {
        if (child.kind !== "leaf") return;
        const shouldBeActive = index === current;
        if (child.headerActive !== shouldBeActive) {
          push(`${path}.children[${index}].headerActive: expected ${shouldBeActive} got ${child.headerActive}`);
        }
      });
    }
    (Array.isArray(node.children) ? node.children : []).forEach((child, index) => {
      walkTabs(child, `${path}.children[${index}]`);
    });
  };
  walkTabs(tree, area);
}

function assertSnapshot(snapshot, options = {}) {
  const diffs = [];
  const push = (message) => {
    if (diffs.length < 60) diffs.push(message);
  };
  const plugin = snapshot?.plugin ?? {};
  const persisted = snapshot?.persisted ?? {};
  const native = snapshot?.native ?? {};
  const checkPersistence = options.checkPersistence !== false;
  const checkDom = options.checkDom !== false;
  const checkWorkspaceTree = options.checkWorkspaceTree !== false;
  const checkSidebarTree = options.checkSidebarTree !== false;
  const checkSidebarOpen = options.checkSidebarOpen !== false;
  const checkSidebarWidth = options.checkSidebarWidth !== false;
  const allowedErrors = options.expectedErrors !== undefined ? options.expectedErrors : (options.allowErrors ?? 0);

  if (plugin.initialized !== true) push("plugin.initialized: expected true");
  if (!plugin.activeWorkspace || !plugin.workspaceNames.includes(plugin.activeWorkspace)) {
    push(`plugin.activeWorkspace: ${JSON.stringify(plugin.activeWorkspace)} not in names`);
  }
  if (!plugin.activePreset || !plugin.presetNames.includes(plugin.activePreset)) {
    push(`plugin.activePreset: ${JSON.stringify(plugin.activePreset)} not in names`);
  }
  if (plugin.activeWorkspace !== plugin.stateWorkspaceActive) {
    push(`plugin.activeWorkspace: getter ${plugin.activeWorkspace} != state ${plugin.stateWorkspaceActive}`);
  }
  if (!jsonEqual(plugin.workspaceNames, plugin.stateWorkspaceNames)) {
    push(`plugin.workspaceNames: getter ${JSON.stringify(plugin.workspaceNames)} != state ${JSON.stringify(plugin.stateWorkspaceNames)}`);
  }
  if (plugin.stateSidebarActive && plugin.activePreset !== plugin.stateSidebarActive) {
    push(`plugin.activePreset: getter ${plugin.activePreset} != state ${plugin.stateSidebarActive}`);
  }
  if (!jsonEqual(plugin.presetNames, plugin.stateSidebarNames)) {
    push(`plugin.presetNames: getter ${JSON.stringify(plugin.presetNames)} != state ${JSON.stringify(plugin.stateSidebarNames)}`);
  }
  if (options.expectedActiveWorkspace !== undefined && plugin.activeWorkspace !== options.expectedActiveWorkspace) {
    push(`plugin.activeWorkspace: expected ${JSON.stringify(options.expectedActiveWorkspace)} got ${JSON.stringify(plugin.activeWorkspace)}`);
  }
  if (options.expectedActivePreset !== undefined && plugin.activePreset !== options.expectedActivePreset) {
    push(`plugin.activePreset: expected ${JSON.stringify(options.expectedActivePreset)} got ${JSON.stringify(plugin.activePreset)}`);
  }

  const errors = Array.isArray(snapshot?.errors) ? snapshot.errors : [];
  if (errors.length > allowedErrors) {
    push(`errors: expected at most ${allowedErrors} got ${errors.length} (${JSON.stringify(errors.slice(0, 5))})`);
  }

  if (checkPersistence) {
    if (persisted.ok !== true) {
      push(`persisted: unreadable (${persisted.error ?? "unknown error"})`);
    } else {
      if (persisted.version !== plugin.stateVersion) {
        push(`persisted.version: expected ${plugin.stateVersion} got ${persisted.version}`);
      }
      if (persisted.activeWorkspace !== plugin.stateWorkspaceActive) {
        push(`persisted.activeWorkspace: expected ${plugin.stateWorkspaceActive} got ${persisted.activeWorkspace}`);
      }
      if (!jsonEqual(persisted.workspaceNames, plugin.workspaceNames)) {
        push(`persisted.workspaceNames: expected ${JSON.stringify(plugin.workspaceNames)} got ${JSON.stringify(persisted.workspaceNames)}`);
      }
      if (persisted.activePreset !== plugin.stateSidebarActive) {
        push(`persisted.activePreset: expected ${plugin.stateSidebarActive} got ${persisted.activePreset}`);
      }
      if (!jsonEqual(persisted.sidebarNames, plugin.presetNames)) {
        push(`persisted.sidebarNames: expected ${JSON.stringify(plugin.presetNames)} got ${JSON.stringify(persisted.sidebarNames)}`);
      }
      const savedSettings = persisted.settings ?? {};
      if ((savedSettings.saveSidebarWidth === true) !== (plugin.settings.saveSidebarWidth === true)) {
        push(`persisted.settings.saveSidebarWidth: ${savedSettings.saveSidebarWidth} != ${plugin.settings.saveSidebarWidth}`);
      }
      if ((savedSettings.captureSidebarOpenState !== false) !== (plugin.settings.captureSidebarOpenState !== false)) {
        push(`persisted.settings.captureSidebarOpenState: ${savedSettings.captureSidebarOpenState} != ${plugin.settings.captureSidebarOpenState}`);
      }
    }
    if (options.requireNativeMirror !== false) {
      if (native.ok !== true) {
        push(`native mirror: unreadable (${native.error ?? "unknown error"})`);
      } else {
        if (native.active !== plugin.activeWorkspace) {
          push(`native.active: expected ${plugin.activeWorkspace} got ${native.active}`);
        }
        if (!jsonEqual(native.names, plugin.workspaceNames)) {
          push(`native.names: expected ${JSON.stringify(plugin.workspaceNames)} got ${JSON.stringify(native.names)}`);
        }
        if (native.hasActiveItem !== true) push("native mirror missing active workspace item");
      }
    }
  }

  const activeItem = persisted.activeWorkspaceItem;
  if (checkWorkspaceTree) {
    if (!activeItem?.surfaces?.main?.root) {
      push("workspace tree: persisted active workspace item unavailable");
    } else {
      compareShape(expectedMainShape(activeItem.surfaces.main.root), snapshot.live?.main, "workspace.live", diffs);
      const expectedActiveLeaf = findModelLeaf(activeItem.surfaces.main.root, activeItem.surfaces.main.activeLeafId);
      const expectedActive = expectedActiveLeaf ? expectedMainShape(expectedActiveLeaf) : null;
      if (!expectedActive) {
        push("workspace.active: persisted activeLeafId does not resolve to a leaf");
      } else if (!snapshot.active) {
        push("workspace.active: no live active leaf");
      } else if (!options.allowActiveOutsideMain && snapshot.active.inMain !== true) {
        push("workspace.active: live active leaf is outside main split");
      } else if (snapshot.active.viewType !== expectedActive.viewType || snapshot.active.file !== expectedActive.file) {
        push(`workspace.active: expected ${expectedActive.viewType}|${expectedActive.file} got ${snapshot.active.viewType}|${snapshot.active.file}`);
      }
    }
  }

  if (checkSidebarTree) {
    if (!persisted.activePresetData?.surfaces) {
      push("sidebar tree: persisted active preset unavailable");
    } else {
      for (const side of ["left", "right"]) {
        const expected = expectedSidebarShape(persisted.activePresetData.surfaces[side]?.root);
        compareShape(expected, snapshot.live?.[side], `sidebar.${side}.live`, diffs, { ignoreFile: true });
        if (checkSidebarOpen) {
          const expectedOpen = persisted.activePresetData.surfaces[side]?.open;
          const captureOpen = plugin.settings.captureSidebarOpenState !== false;
          if (captureOpen && typeof expectedOpen === "boolean") {
            const actualOpen = snapshot.roots?.[side]?.collapsed !== true;
            if (actualOpen !== expectedOpen) {
              push(`sidebar.${side}.open: expected ${expectedOpen} got ${actualOpen}`);
            }
          }
        }
        if (checkSidebarWidth && plugin.settings.saveSidebarWidth === true) {
          const expectedWidth = persisted.activePresetData.surfaces[side]?.width;
          if (typeof expectedWidth === "number") {
            const root = snapshot.roots?.[side];
            const actualWidth = typeof root?.size === "number" ? root.size : root?.rectWidth;
            if (typeof actualWidth !== "number" || Math.abs(actualWidth - expectedWidth) > 2) {
              push(`sidebar.${side}.width: expected ${expectedWidth} got ${actualWidth}`);
            }
          }
        }
      }
    }
  }

  if (checkDom) {
    assertAreaDom("main", snapshot.live?.main, snapshot.dom?.main, diffs);
    assertAreaDom("left", snapshot.live?.left, snapshot.dom?.left, diffs);
    assertAreaDom("right", snapshot.live?.right, snapshot.dom?.right, diffs);
    const mainLeaves = flattenLiveLeaves(snapshot.live?.main);
    const activeLeaves = mainLeaves.filter((leaf) => leaf.active === true);
    if (!options.allowActiveOutsideMain && activeLeaves.length !== 1) {
      push(`workspace.live.active: expected 1 active main leaf got ${activeLeaves.length}`);
    }
    const activeLeaf = activeLeaves[0];
    if (activeLeaf) {
      if (activeLeaf.containerModActive !== true) push("workspace.live.active: leaf container missing mod-active");
      if (activeLeaf.headerActive !== true) push("workspace.live.active: tab header missing is-active");
      if (activeLeaf.headerModActive !== true) push("workspace.live.active: tab header missing mod-active");
      if (activeLeaf.selected !== true) push("workspace.live.active: active leaf is not selected in its tabs group");
      if (activeLeaf.containerVisible !== true) push("workspace.live.active: active leaf container not visible");
    }
    const modActiveLeaves = mainLeaves.filter((leaf) => leaf.containerModActive === true);
    if (!options.allowActiveOutsideMain && modActiveLeaves.length > 1) {
      push(`workspace.dom: ${modActiveLeaves.length} main leaf containers carry mod-active`);
    }
    const modActiveHeaders = mainLeaves.filter((leaf) => leaf.headerModActive === true);
    if (!options.allowActiveOutsideMain && activeLeaf && modActiveHeaders.length !== 1) {
      push(`workspace.dom: expected 1 main header with mod-active got ${modActiveHeaders.length}`);
    }
    if (activeLeaf && modActiveHeaders.some((leaf) => leaf !== activeLeaf)) {
      push("workspace.dom: non-active main tab header carries mod-active");
    }
    if (!mainLeaves.some((leaf) => leaf.containerVisible === true)) {
      push("workspace.dom: no visible main leaf container");
    }
  }

  const focusMode = options.focus ?? "main";
  if (focusMode === "main") {
    if (snapshot.focus?.inMain !== true || snapshot.focus?.inActiveLeaf !== true) {
      push(`focus.main: inMain=${snapshot.focus?.inMain} inActiveLeaf=${snapshot.focus?.inActiveLeaf} tag=${snapshot.focus?.tag}`);
    }
  } else if (focusMode === "live") {
    if (snapshot.focus?.inLiveLeaf !== true) {
      push(`focus.live: not in a live leaf (tag=${snapshot.focus?.tag})`);
    }
  }

  if (diffs.length > 0) {
    const error = new Error(`Live consistency oracle failed:\n- ${diffs.join("\n- ")}`);
    error.liveSnapshot = snapshot;
    error.liveDiffs = diffs;
    throw error;
  }
}

export function assertLiveSnapshot(snapshot, options = {}, label = "") {
  try {
    assertSnapshot(snapshot, options);
    return snapshot;
  } catch (err) {
    if (err instanceof Error && label) err.message = `${label}: ${err.message}`;
    throw err;
  }
}

export async function captureLiveSnapshot(ctx, options = {}) {
  return await ctx.evalJs(`return await (${liveOracleProbe.toString()})(${JSON.stringify(options)});`);
}

export async function assertLiveConsistency(ctx, options = {}, label = "") {
  const snapshot = await captureLiveSnapshot(ctx, options);
  return assertLiveSnapshot(snapshot, options, label);
}
