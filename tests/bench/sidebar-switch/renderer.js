// Self-contained renderer-side runtime for tests/bench/sidebar-switch.
// Loaded into headless Obsidian once per method process via app.vault.adapter files.
(() => {
  "use strict";

  const BENCH_DIR = ".obsidian/omux-bench";
  const METHOD_PATH = `${BENCH_DIR}/method.js`;
  const RESULT_PATH = `${BENCH_DIR}/result.json`;
  const STRESS_MARKERS = ["stress-high-volume", "stress-injected-failure"];

  function round(value, digits = 2) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function deepClone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function errorInfo(err) {
    if (err === null || err === undefined) return null;
    if (typeof err === "string") return { name: "Error", message: err, stack: "" };
    return {
      name: typeof err.name === "string" ? err.name : "Error",
      message: typeof err.message === "string" ? err.message : String(err),
      stack: typeof err.stack === "string" ? err.stack.split("\n").slice(0, 8).join("\n") : "",
    };
  }

  function serializeMeta(value) {
    if (value === undefined || value === null) return null;
    try {
      const json = JSON.stringify(value);
      if (json === undefined) return null;
      if (json.length > 65536) return { __truncated: true, type: typeof value, length: json.length };
      return JSON.parse(json);
    } catch (err) {
      return { __unserializable: true, type: typeof value, error: String(err?.message ?? err) };
    }
  }

  function waitFrame(timeoutMs = 80) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer !== null) window.clearTimeout(timer);
        resolve();
      };
      const id = requestAnimationFrame(() => {
        window.clearTimeout(timer);
        finish();
      });
      timer = window.setTimeout(() => {
        try { cancelAnimationFrame(id); } catch {}
        finish();
      }, timeoutMs);
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function leafId(leaf) {
    return leaf && typeof leaf === "object" ? String(leaf.id ?? "") : "";
  }

  function leafType(leaf) {
    try {
      const live = leaf?.view?.getViewType?.();
      if (typeof live === "string" && live) return live;
    } catch {}
    try {
      const state = leaf?.getViewState?.();
      if (typeof state?.type === "string" && state.type) return state.type;
    } catch {}
    return "";
  }

  function leafFile(leaf) {
    try {
      const state = leaf?.getViewState?.();
      if (typeof state?.state?.file === "string") return state.state.file;
    } catch {}
    try {
      if (typeof leaf?.view?.file?.path === "string") return leaf.view.file.path;
    } catch {}
    return "";
  }

  function isLiveLeaf(node) {
    return !!node && typeof node === "object" && (node.type === "leaf" || "view" in node || typeof node.getViewState === "function");
  }

  function collectLiveLeaves(root) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (isLiveLeaf(node)) {
        out.push(node);
        return;
      }
      for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
    };
    walk(root);
    return out;
  }

  function collectLiveTabs(root) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "tabs") out.push(node);
      for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
    };
    walk(root);
    return out;
  }

  function sidebarRoot(ws, side) {
    return side === "left" ? ws.leftSplit : side === "right" ? ws.rightSplit : null;
  }

  function mainRootEl(ws) {
    try {
      return ws.rootSplit?.containerEl ?? ws.containerEl?.querySelector?.(".workspace-split.mod-root") ?? ws.containerEl ?? null;
    } catch {
      return null;
    }
  }

  function normalizeCurrentTab(node) {
    const count = Array.isArray(node?.children) ? node.children.length : 0;
    if (count === 0) return 0;
    const value = typeof node?.currentTab === "number" ? node.currentTab : 0;
    return Math.max(0, Math.min(count - 1, value));
  }

  function liveTreeSummary(node, ws) {
    if (!node) return null;
    if (isLiveLeaf(node)) {
      return {
        kind: "leaf",
        id: leafId(node),
        type: leafType(node),
        file: leafFile(node),
        active: ws.activeLeaf === node,
      };
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "tabs") {
      return {
        kind: "tabs",
        id: typeof node.id === "string" ? node.id : null,
        currentTab: normalizeCurrentTab(node),
        stacked: node.isStacked === true || node.stacked === true,
        dimension: typeof node.dimension === "number" ? node.dimension : null,
        children: kids.map((child) => liveTreeSummary(child, ws)),
      };
    }
    return {
      kind: "split",
      id: typeof node.id === "string" ? node.id : null,
      direction: typeof node.direction === "string" ? node.direction : null,
      dimension: typeof node.dimension === "number" ? node.dimension : null,
      children: kids.map((child) => liveTreeSummary(child, ws)),
    };
  }

  function expectedTreeSummary(node) {
    if (!node) return null;
    if (node.type === "leaf") return { kind: "leaf", type: node.viewType };
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "tabs") {
      const clamped = normalizeCurrentTab(node);
      return {
        kind: "tabs",
        currentTab: clamped,
        stacked: node.stacked === true,
        ...(typeof node.dimension === "number" ? { dimension: node.dimension } : {}),
        children: kids.map(expectedTreeSummary),
      };
    }
    return {
      kind: "split",
      direction: node.direction === "horizontal" ? "horizontal" : "vertical",
      ...(typeof node.dimension === "number" ? { dimension: node.dimension } : {}),
      children: kids.map(expectedTreeSummary),
    };
  }

  function compareTree(expected, actual, path, diffs) {
    if (!expected || !actual) {
      if (expected?.kind !== actual?.kind) diffs.push(`${path}: expected ${expected?.kind ?? "null"} got ${actual?.kind ?? "null"}`);
      return;
    }
    if (expected.kind !== actual.kind) {
      diffs.push(`${path}: expected ${expected.kind} got ${actual.kind}`);
      return;
    }
    if (expected.kind === "leaf") {
      if (expected.type !== actual.type) diffs.push(`${path}: expected ${expected.type} got ${actual.type}`);
      return;
    }
    if (expected.kind === "tabs") {
      if (expected.currentTab !== actual.currentTab) diffs.push(`${path}.currentTab: expected ${expected.currentTab} got ${actual.currentTab}`);
      if (expected.stacked !== actual.stacked) diffs.push(`${path}.stacked: expected ${expected.stacked} got ${actual.stacked}`);
    } else if (expected.direction !== actual.direction) {
      diffs.push(`${path}.direction: expected ${expected.direction} got ${actual.direction}`);
    }
    if (typeof expected.dimension === "number") {
      if (typeof actual.dimension !== "number" || Math.abs(expected.dimension - actual.dimension) > 0.01) {
        diffs.push(`${path}.dimension: expected ${expected.dimension} got ${actual.dimension}`);
      }
    }
    const ec = expected.children ?? [];
    const ac = actual.children ?? [];
    if (ec.length !== ac.length) diffs.push(`${path}.children: expected ${ec.length} got ${ac.length}`);
    for (let index = 0; index < Math.min(ec.length, ac.length); index += 1) {
      compareTree(ec[index], ac[index], `${path}.children[${index}]`, diffs);
    }
  }

  function treeShapeSig(node) {
    if (!node) return "";
    const kind = node.kind ?? node.type;
    if (kind === "leaf") {
      const viewType = node.viewType ?? (node.kind === "leaf" ? node.type : "");
      return `L(${viewType})`;
    }
    if (kind === "tabs") {
      const cur = normalizeCurrentTab(node);
      return `T(${cur},${node.stacked === true ? 1 : 0}${typeof node.dimension === "number" ? `,d${round(node.dimension, 2)}` : ""})[${(node.children ?? []).map(treeShapeSig).join(",")}]`;
    }
    return `S(${node.direction}${typeof node.dimension === "number" ? `,d${round(node.dimension, 2)}` : ""})[${(node.children ?? []).map(treeShapeSig).join(",")}]`;
  }

  function presetShapeSig(preset) {
    const side = (name) => {
      const surface = preset?.surfaces?.[name];
      if (!surface) return "missing";
      const root = surface.root ?? { type: "split", direction: "horizontal", children: [] };
      return `${treeShapeSig(root)}|open=${surface.open}|width=${typeof surface.width === "number" ? round(surface.width, 2) : "none"}`;
    };
    return `L:${side("left")}\nR:${side("right")}`;
  }

  function arraysEqual(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }

  function findMethodOwner(obj, name) {
    let current = obj;
    while (current) {
      if (Object.prototype.hasOwnProperty.call(current, name)) return current;
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function readSlice(target, name) {
    if (!target) return null;
    return {
      target,
      name,
      hadOwn: Object.prototype.hasOwnProperty.call(target, name),
      value: target[name],
    };
  }

  function sliceEqual(a, b) {
    if (!a || !b) return a === b;
    return a.target === b.target && a.hadOwn === b.hadOwn && a.value === b.value;
  }

  function patchMethod(target, name, makeWrapper) {
    if (!target || typeof target[name] !== "function") return null;
    const hadOwn = Object.prototype.hasOwnProperty.call(target, name);
    const original = target[name];
    const wrapped = makeWrapper(original);
    target[name] = wrapped;
    return {
      restore() {
        if (target[name] !== wrapped) return;
        if (hadOwn) target[name] = original;
        else delete target[name];
      },
    };
  }

  function mainFocusInfo(ws) {
    const active = ws?.activeLeaf;
    const leafEl = active?.containerEl ?? null;
    const focused = document.activeElement;
    const inActiveLeaf = !!leafEl && !!focused && (focused === leafEl || leafEl.contains(focused));
    const mainLeaves = collectLiveLeaves(ws?.rootSplit);
    const inMain = !!leafEl && mainLeaves.includes(active);
    return {
      inMain,
      inActiveLeaf,
      activeInMain: !!active && mainLeaves.includes(active),
      tag: focused?.tagName ?? null,
      className: typeof focused?.className === "string" ? focused.className.slice(0, 100) : "",
    };
  }

  function captureMainState(ws) {
    const active = ws.activeLeaf;
    const root = ws.rootSplit;
    return {
      treeSig: treeShapeSig(root ? liveTreeSummary(root, ws) : null),
      tree: liveTreeSummary(root, ws),
      activeId: leafId(active),
      activeType: active ? leafType(active) : "",
      activeFile: active ? leafFile(active) : "",
      activeInMain: !!active && collectLiveLeaves(root).includes(active),
      focusInActiveLeaf: mainFocusInfo(ws).inActiveLeaf,
      domLeaves: mainRootEl(ws)?.querySelectorAll(".workspace-leaf")?.length ?? 0,
      domHeaders: mainRootEl(ws)?.querySelectorAll(".workspace-tab-header")?.length ?? 0,
    };
  }

  function mainStatesEqual(a, b) {
    return !!a && !!b &&
      a.treeSig === b.treeSig &&
      a.activeId === b.activeId &&
      a.activeType === b.activeType &&
      a.activeFile === b.activeFile &&
      a.activeInMain === true &&
      b.activeInMain === true &&
      a.domLeaves === b.domLeaves &&
      a.domHeaders === b.domHeaders;
  }

  function sidebarDomOrder(ws, side) {
    const split = sidebarRoot(ws, side);
    const leaves = collectLiveLeaves(split);
    const rootEl = split?.containerEl ?? null;
    const headers = rootEl ? Array.from(rootEl.querySelectorAll(".workspace-tab-header")) : [];
    const containers = rootEl ? Array.from(rootEl.querySelectorAll(".workspace-leaf")) : [];
    const leafHeaders = leaves.map((leaf) => leaf.tabHeaderEl ?? null);
    const leafContainers = leaves.map((leaf) => leaf.containerEl ?? null);
    return {
      split,
      leaves,
      rootEl,
      headers,
      containers,
      headerOrderMatch: headers.length === leafHeaders.length && arraysEqual(headers, leafHeaders),
      containerOrderMatch: containers.length === leafContainers.length && arraysEqual(containers, leafContainers),
      headerCount: headers.length,
      containerCount: containers.length,
      leafCount: leaves.length,
    };
  }

  /**
   * Validates one sidebar preset's live tree, DOM order, tabs selection, focus, open state, and
   * width against the pristine fixture preset. Read-only; returns match flags and bounded diffs.
   */
  function validateSidebarPreset(ws, preset, options = {}) {
    const includeFocus = options.includeFocus !== false;
    const includeWidth = options.includeWidth !== false;
    const diffs = [];
    const sideResults = {};
    for (const side of ["left", "right"]) {
      const surface = preset?.surfaces?.[side] ?? {};
      const split = sidebarRoot(ws, side);
      const expectedRoot = surface.root ?? { type: "split", direction: "horizontal", children: [] };
      const expected = expectedTreeSummary(expectedRoot);
      const actual = split ? liveTreeSummary(split, ws) : null;
      compareTree(expected, actual, side, diffs);
      const structureMatch = !diffs.some((diff) => diff.startsWith(`${side}`));
      const openExpected = typeof surface.open === "boolean" ? surface.open : null;
      const collapsed = split?.collapsed === true;
      const openMatch = openExpected === null || collapsed === !openExpected;
      if (!openMatch) diffs.push(`${side}.open: expected ${openExpected} got collapsed=${collapsed}`);
      const rect = split?.containerEl?.getBoundingClientRect?.() ?? null;
      const sizeValue = typeof split?.size === "number" ? split.size : (rect ? rect.width : null);
      const widthExpected = typeof surface.width === "number" ? surface.width : null;
      const widthMatch = !includeWidth || widthExpected === null ||
        (typeof sizeValue === "number" && Math.abs(sizeValue - widthExpected) <= 2);
      if (!widthMatch) diffs.push(`${side}.width: expected ${widthExpected} got ${sizeValue}`);
      const dom = sidebarDomOrder(ws, side);
      if (!dom.headerOrderMatch) {
        diffs.push(`${side}.dom.headers: expected ${dom.leafCount} got ${dom.headerCount} orderMatch=false`);
      }
      if (!dom.containerOrderMatch) {
        diffs.push(`${side}.dom.containers: expected ${dom.leafCount} got ${dom.containerCount} orderMatch=false`);
      }
      // Each tabs node's selected child must carry is-active, siblings must not.
      let selectedHeadersMatch = true;
      const selectedDiffs = [];
      for (const tabs of collectLiveTabs(split)) {
        const current = normalizeCurrentTab(tabs);
        tabs.children.forEach((leaf, index) => {
          const header = leaf?.tabHeaderEl;
          if (!header) return;
          const selected = index === current;
          const hasActive = header.classList?.contains("is-active") === true;
          if (selected !== hasActive) {
            selectedHeadersMatch = false;
            if (selectedDiffs.length < 6) selectedDiffs.push(`${side}:${leafType(leaf)}#${index} selected=${selected} isActive=${hasActive}`);
          }
        });
      }
      if (!selectedHeadersMatch) diffs.push(`${side}.dom.selectedHeaders: ${selectedDiffs.join("; ")}`);
      sideResults[side] = {
        structureMatch,
        openExpected,
        collapsed,
        openMatch,
        widthExpected,
        widthActual: typeof sizeValue === "number" ? round(sizeValue, 1) : null,
        widthMatch,
        leafCount: dom.leafCount,
        headerCount: dom.headerCount,
        containerCount: dom.containerCount,
        headerOrderMatch: dom.headerOrderMatch,
        containerOrderMatch: dom.containerOrderMatch,
        selectedHeadersMatch,
        leafTypes: collectLiveLeaves(split).map((leaf) => leafType(leaf)),
      };
    }
    const focus = mainFocusInfo(ws);
    const focusOk = focus.inActiveLeaf && focus.inMain;
    if (includeFocus && !focusOk) diffs.push(`focus: inMain=${focus.inMain} inActiveLeaf=${focus.inActiveLeaf}`);
    const structureMatch = Object.values(sideResults).every((side) => side.structureMatch);
    const openMatch = Object.values(sideResults).every((side) => side.openMatch);
    const widthMatch = Object.values(sideResults).every((side) => side.widthMatch);
    const domMatch = Object.values(sideResults).every((side) =>
      side.headerOrderMatch && side.containerOrderMatch && side.selectedHeadersMatch &&
      side.headerCount === side.leafCount && side.containerCount === side.leafCount,
    );
    return {
      targetMatch: structureMatch && openMatch && widthMatch && domMatch && (includeFocus ? focusOk : true),
      structureMatch,
      openMatch,
      widthMatch,
      domMatch,
      focusOk,
      sides: sideResults,
      diffs: diffs.slice(0, 25),
      diffCount: diffs.length,
    };
  }

  function captureSidebarIdentity(ws) {
    const out = {};
    for (const side of ["left", "right"]) {
      const dom = sidebarDomOrder(ws, side);
      out[side] = {
        leaves: dom.leaves,
        headers: dom.headers,
        containers: dom.containers,
        leafSet: new Set(dom.leaves),
        headerSet: new Set(dom.headers),
        containerSet: new Set(dom.containers),
        leafIds: dom.leaves.map(leafId),
        leafTypes: dom.leaves.map(leafType),
        domElementCount: dom.rootEl ? dom.rootEl.querySelectorAll("*").length : 0,
      };
    }
    return out;
  }

  function identityStats(beforeSet, afterSet) {
    let reused = 0;
    let created = 0;
    let removed = 0;
    for (const item of afterSet) {
      if (beforeSet.has(item)) reused += 1;
      else created += 1;
    }
    for (const item of beforeSet) if (!afterSet.has(item)) removed += 1;
    return { before: beforeSet.size, after: afterSet.size, reused, created, removed };
  }

  function compareSidebarIdentity(before, after) {
    const out = {};
    for (const side of ["left", "right"]) {
      out[side] = {
        leaves: identityStats(before[side].leafSet, after[side].leafSet),
        headers: identityStats(before[side].headerSet, after[side].headerSet),
        containers: identityStats(before[side].containerSet, after[side].containerSet),
        leafTypesBefore: before[side].leafTypes,
        leafTypesAfter: after[side].leafTypes,
      };
    }
    return out;
  }

  function documentElementCount() {
    return 1 + (document.querySelectorAll("*").length);
  }

  function pluginErrorEntries(plugin) {
    try {
      const parsed = JSON.parse(plugin.getErrorBundle());
      return Array.isArray(parsed?.entries) ? parsed.entries : [];
    } catch {
      return [];
    }
  }

  function isExpectedInjectedError(entry) {
    try {
      return JSON.stringify(entry).includes("omux bench injected sidebar failure");
    } catch {
      return false;
    }
  }

  function emptyMutationBucket() {
    return {
      records: 0,
      addedElements: 0,
      removedElements: 0,
      addedHeaders: 0,
      removedHeaders: 0,
      addedLeafContainers: 0,
      removedLeafContainers: 0,
      attributeChanges: 0,
      characterDataChanges: 0,
    };
  }

  function startMutationTracker(ws) {
    const buckets = { left: emptyMutationBucket(), right: emptyMutationBucket(), main: emptyMutationBucket() };
    const roots = {
      left: sidebarRoot(ws, "left")?.containerEl ?? null,
      right: sidebarRoot(ws, "right")?.containerEl ?? null,
      main: mainRootEl(ws),
    };
    const state = { lastMutationAt: 0, records: 0, totalAddedElements: 0, totalRemovedElements: 0 };
    const classify = (record) => {
      const targetEl = record.target?.nodeType === 1 ? record.target : record.target?.parentElement ?? null;
      const contains = (rootEl, el) => !!rootEl && !!el && (el === rootEl || rootEl.contains(el));
      if (contains(roots.left, targetEl)) return "left";
      if (contains(roots.right, targetEl)) return "right";
      if (contains(roots.main, targetEl)) return "main";
      if (record.type === "childList") {
        for (const node of [...(record.addedNodes ?? []), ...(record.removedNodes ?? [])]) {
          const el = node?.nodeType === 1 ? node : node?.parentElement ?? null;
          if (contains(roots.left, el)) return "left";
          if (contains(roots.right, el)) return "right";
          if (contains(roots.main, el)) return "main";
        }
      }
      return null;
    };
    const countHeaders = (node) => {
      if (!node) return 0;
      if (node.nodeType !== 1) return 0;
      let count = 0;
      try {
        if (node.matches?.(".workspace-tab-header")) count += 1;
        count += node.querySelectorAll?.(".workspace-tab-header")?.length ?? 0;
      } catch {}
      return count;
    };
    const countLeafContainers = (node) => {
      if (!node) return 0;
      if (node.nodeType !== 1) return 0;
      let count = 0;
      try {
        if (node.matches?.(".workspace-leaf")) count += 1;
        count += node.querySelectorAll?.(".workspace-leaf")?.length ?? 0;
      } catch {}
      return count;
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const side = classify(record);
        if (!side) continue;
        const bucket = buckets[side];
        bucket.records += 1;
        state.records += 1;
        if (record.type === "childList") {
          for (const node of record.addedNodes ?? []) {
            if (node.nodeType !== 1) continue;
            bucket.addedElements += 1;
            state.totalAddedElements += 1;
            bucket.addedHeaders += countHeaders(node);
            bucket.addedLeafContainers += countLeafContainers(node);
          }
          for (const node of record.removedNodes ?? []) {
            if (node.nodeType !== 1) continue;
            bucket.removedElements += 1;
            state.totalRemovedElements += 1;
            bucket.removedHeaders += countHeaders(node);
            bucket.removedLeafContainers += countLeafContainers(node);
          }
        } else if (record.type === "attributes") {
          bucket.attributeChanges += 1;
        } else if (record.type === "characterData") {
          bucket.characterDataChanges += 1;
        }
      }
      state.lastMutationAt = performance.now();
    });
    for (const el of [roots.left, roots.right, roots.main]) {
      if (!el) continue;
      observer.observe(el, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
        attributesFilter: undefined,
      });
    }
    return {
      record: { buckets, state },
      lastMutationAt: () => state.lastMutationAt,
      stop() {
        try { observer.disconnect(); } catch {}
      },
    };
  }

  function sidebarFiniteAnimationRunning(ws) {
    try {
      if (typeof document.getAnimations !== "function") return false;
      const roots = [sidebarRoot(ws, "left")?.containerEl, sidebarRoot(ws, "right")?.containerEl].filter(Boolean);
      if (roots.length === 0) return false;
      for (const animation of document.getAnimations()) {
        const target = animation?.effect?.target;
        if (!target || !roots.some((root) => root === target || root.contains(target))) continue;
        if (animation.playState !== "running" && animation.playState !== "pending") continue;
        let endTime = null;
        try { endTime = animation.effect?.getComputedTiming?.()?.endTime; } catch {}
        if (typeof endTime === "number" && Number.isFinite(endTime)) return true;
      }
    } catch {}
    return false;
  }

  function settleSignature(ws) {
    const side = (name) => {
      const split = sidebarRoot(ws, name);
      return {
        tree: liveTreeSummary(split, ws),
        collapsed: split?.collapsed === true,
        size: typeof split?.size === "number" ? round(split.size, 1) : null,
        headers: sidebarRoot(ws, name)?.containerEl?.querySelectorAll?.(".workspace-tab-header")?.length ?? 0,
        leaves: sidebarRoot(ws, name)?.containerEl?.querySelectorAll?.(".workspace-leaf")?.length ?? 0,
      };
    };
    const main = ws.rootSplit ? liveTreeSummary(ws.rootSplit, ws) : null;
    return JSON.stringify({
      left: side("left"),
      right: side("right"),
      mainSig: treeShapeSig(main),
      activeId: leafId(ws.activeLeaf),
      focus: mainFocusInfo(ws).inActiveLeaf,
    });
  }

  async function waitForSettle(ws, params = {}, mutationTracker = null) {
    const timeoutMs = Math.max(200, params.settleTimeoutMs ?? 2500);
    const stableFrames = Math.max(1, params.stableFrames ?? 2);
    const quietMs = Math.max(0, params.quietMs ?? 40);
    const start = performance.now();
    let previous = settleSignature(ws);
    let lastChange = start;
    let stable = 0;
    let frames = 0;
    let animationBlockedFrames = 0;
    while (performance.now() - start < timeoutMs) {
      await waitFrame(Math.min(80, Math.max(10, timeoutMs - (performance.now() - start))));
      frames += 1;
      const now = performance.now();
      const sig = settleSignature(ws);
      if (sig !== previous) {
        previous = sig;
        lastChange = now;
        stable = 0;
      } else {
        stable += 1;
      }
      const lastMutation = mutationTracker?.lastMutationAt?.() ?? 0;
      if (lastMutation > lastChange) lastChange = lastMutation;
      const animationRunning = sidebarFiniteAnimationRunning(ws);
      if (animationRunning) animationBlockedFrames += 1;
      if (stable >= stableFrames && now - lastChange >= quietMs && !animationRunning) {
        return {
          settled: true,
          timedOut: false,
          ms: round(now - start),
          frames,
          stableFrames: stable,
          animationBlockedFrames,
        };
      }
    }
    return {
      settled: false,
      timedOut: true,
      ms: round(timeoutMs),
      frames,
      stableFrames: stable,
      animationBlockedFrames,
    };
  }

  function readHistoryState(leaf) {
    try {
      const history = leaf?.history;
      if (!history) return null;
      const back = Array.isArray(history.backHistory) ? deepClone(history.backHistory) : [];
      const forward = Array.isArray(history.forwardHistory) ? deepClone(history.forwardHistory) : [];
      return { back, forward };
    } catch {
      return null;
    }
  }

  function seedHistoryState(leaf, label) {
    try {
      const history = leaf?.history;
      if (!history || typeof history.deserialize !== "function") return { supported: false };
      const type = leafType(leaf) || "empty";
      const entry = (suffix) => ({
        title: `${label}-${suffix}`,
        state: { type, state: {} },
        eState: null,
      });
      history.deserialize({
        backHistory: [entry("back-1"), entry("back-2")],
        forwardHistory: [entry("fwd-1")],
      });
      return { supported: true };
    } catch (err) {
      return { supported: false, error: String(err?.message ?? err) };
    }
  }

  function normalizeScrollKey(el) {
    const className = typeof el.className === "string" ? el.className : "";
    const classes = className.split(/\s+/).filter(Boolean).sort().join(".");
    return `${el.tagName}${classes ? "." + classes : ""}`;
  }

  function captureLeafPaneState(leaf) {
    const type = leafType(leaf);
    const state = {
      type,
      history: readHistoryState(leaf),
      fileExplorer: null,
      scrolls: [],
    };
    if (type === "file-explorer") {
      try {
        const view = leaf.view;
        const items = view?.fileItems && typeof view.fileItems === "object" ? view.fileItems : {};
        const expandedFolders = [];
        for (const [path, item] of Object.entries(items)) {
          if (path && item?.collapsible === true && item.collapsed === false) expandedFolders.push(path);
        }
        expandedFolders.sort();
        const scroller = view?.navFileContainerEl ?? leaf.containerEl?.querySelector?.(".nav-files-container") ?? null;
        state.fileExplorer = {
          expandedFolders,
          scrollTop: scroller ? round(scroller.scrollTop ?? 0, 2) : null,
          scrollMax: scroller ? Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0)) : 0,
        };
      } catch {
        state.fileExplorer = { expandedFolders: [], scrollTop: null, scrollMax: 0 };
      }
    }
    try {
      const elements = leaf.containerEl?.querySelectorAll?.(".view-content, .nav-files-container, .cm-scroller") ?? [];
      const counts = new Map();
      for (const el of elements) {
        const key = normalizeScrollKey(el);
        const index = counts.get(key) ?? 0;
        counts.set(key, index + 1);
        const scrollable = (el.scrollHeight ?? 0) > (el.clientHeight ?? 0) + 1 || (el.scrollTop ?? 0) > 0;
        if (!scrollable) continue;
        state.scrolls.push({
          key: `${key}#${index}`,
          top: round(el.scrollTop ?? 0, 2),
          left: round(el.scrollLeft ?? 0, 2),
          scrollHeight: el.scrollHeight ?? null,
          clientHeight: el.clientHeight ?? null,
        });
      }
    } catch {}
    return state;
  }

  function captureSidebarPaneState(ws) {
    const entries = [];
    for (const side of ["left", "right"]) {
      const leaves = collectLiveLeaves(sidebarRoot(ws, side));
      leaves.forEach((leaf, index) => {
        const state = captureLeafPaneState(leaf);
        entries.push({
          key: `${side}:${index}:${state.type}`,
          side,
          index,
          leafId: leafId(leaf),
          ...state,
        });
      });
    }
    return entries;
  }

  function historiesEqual(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function comparePaneStates(expected, actual) {
    const diffs = [];
    const actualByKey = new Map((actual ?? []).map((entry) => [entry.key, entry]));
    let checked = 0;
    let historyChecked = 0;
    let scrollChecked = 0;
    let fileExplorerChecked = 0;
    for (const exp of expected ?? []) {
      const act = actualByKey.get(exp.key);
      if (!act) {
        diffs.push(`${exp.key}: missing after round trip`);
        continue;
      }
      checked += 1;
      if (exp.history && exp.history.back.length + exp.history.forward.length > 0) {
        historyChecked += 1;
        if (!historiesEqual(exp.history, act.history)) {
          diffs.push(`${exp.key}.history: expected ${JSON.stringify(exp.history)} got ${JSON.stringify(act.history)}`);
        }
      }
      if (exp.fileExplorer) {
        fileExplorerChecked += 1;
        if (JSON.stringify(exp.fileExplorer.expandedFolders) !== JSON.stringify(act.fileExplorer?.expandedFolders ?? [])) {
          diffs.push(`${exp.key}.fileExplorer.folders: expected ${JSON.stringify(exp.fileExplorer.expandedFolders)} got ${JSON.stringify(act.fileExplorer?.expandedFolders)}`);
        }
        if (exp.fileExplorer.scrollTop !== null && exp.fileExplorer.scrollTop > 0) {
          if (act.fileExplorer?.scrollTop == null || Math.abs(exp.fileExplorer.scrollTop - act.fileExplorer.scrollTop) > 2) {
            diffs.push(`${exp.key}.fileExplorer.scrollTop: expected ${exp.fileExplorer.scrollTop} got ${act.fileExplorer?.scrollTop}`);
          }
        }
      }
      for (const expScroll of exp.scrolls) {
        if (!(expScroll.top > 0)) continue;
        scrollChecked += 1;
        const actScroll = (act.scrolls ?? []).find((entry) => entry.key === expScroll.key);
        if (!actScroll || Math.abs(expScroll.top - actScroll.top) > 2) {
          diffs.push(`${exp.key}.scroll[${expScroll.key}]: expected ${expScroll.top} got ${actScroll?.top}`);
        }
      }
    }
    return {
      restored: diffs.length === 0,
      checkedEntries: checked,
      historyChecked,
      scrollChecked,
      fileExplorerChecked,
      diffs: diffs.slice(0, 25),
      diffCount: diffs.length,
    };
  }

  function ensureBenchFolders(app) {
    const adapter = app.vault.adapter;
    const exists = async (path) => {
      try { return await adapter.exists(path); } catch { return false; }
    };
    return (async () => {
      const folders = ["BenchFolderA", "BenchFolderB"];
      for (const folder of folders) {
        if (!(await exists(folder))) {
          try { await app.vault.createFolder(folder); } catch {}
        }
        for (let index = 0; index < 10; index += 1) {
          const path = `${folder}/Entry-${index}.md`;
          if (!(await exists(path))) {
            try { await app.vault.create(path, `# ${path}\n\nBench folder note ${index}.\n`); } catch {}
          }
        }
      }
    })();
  }

  async function setupSidebarPaneState(app, ws, tag) {
    await ensureBenchFolders(app);
    await sleep(120);
    const leaves = [];
    for (const side of ["left", "right"]) {
      collectLiveLeaves(sidebarRoot(ws, side)).forEach((leaf, index) => leaves.push({ side, index, leaf }));
    }
    const setup = { historySupported: 0, historyUnsupported: 0, scrollTouched: 0, fileExplorerTouched: 0 };
    for (const { side, index, leaf } of leaves) {
      const type = leafType(leaf);
      if (type === "file-explorer") {
        try {
          const view = leaf.view;
          const items = view?.fileItems ?? {};
          const folderA = items["BenchFolderA"];
          const folderB = items["BenchFolderB"];
          if (folderA?.setCollapsed) await folderA.setCollapsed(false, false);
          if (folderB?.setCollapsed) await folderB.setCollapsed(true, false);
          const scroller = view?.navFileContainerEl ?? leaf.containerEl?.querySelector?.(".nav-files-container") ?? null;
          if (scroller) {
            const max = Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0));
            const target = max > 0 ? Math.min(48, Math.max(2, Math.round(max * 0.35))) : 0;
            scroller.scrollTop = target;
            setup.fileExplorerTouched += 1;
          }
          await waitFrame();
        } catch {}
      }
      try {
        const scrollers = leaf.containerEl?.querySelectorAll?.(".view-content, .cm-scroller") ?? [];
        for (const scroller of scrollers) {
          const max = Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0));
          if (max > 0) {
            scroller.scrollTop = Math.min(80, Math.max(4, Math.round(max * 0.25)));
            setup.scrollTouched += 1;
          }
        }
      } catch {}
      const seeded = seedHistoryState(leaf, `${tag}-${side}-${index}-${type}`);
      if (seeded.supported) setup.historySupported += 1;
      else setup.historyUnsupported += 1;
    }
    await waitFrame(80);
    await waitFrame(80);
    await sleep(80);
    return { tag, setup, expected: captureSidebarPaneState(ws) };
  }

  function readEditorPaneState(leaf) {
    const view = leaf?.view ?? null;
    const editor = view?.editor ?? null;
    const scroller = leaf?.containerEl?.querySelector?.(".cm-scroller") ?? null;
    let cursor = null;
    let selection = null;
    try { if (typeof editor?.getCursor === "function") cursor = editor.getCursor(); } catch {}
    try { if (typeof editor?.getSelection === "function") selection = editor.getSelection(); } catch {}
    return {
      leafId: leafId(leaf),
      file: leafFile(leaf),
      viewType: leaf ? leafType(leaf) : "",
      editor: !!editor,
      cursor,
      selection,
      scrollTop: scroller && Number.isFinite(scroller.scrollTop) ? round(scroller.scrollTop, 2) : null,
      scrollMax: scroller ? Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0)) : null,
    };
  }

  async function setupMainPaneState(ws) {
    const leaf = ws.activeLeaf;
    const view = leaf?.view ?? null;
    const editor = view?.editor ?? null;
    const scroller = leaf?.containerEl?.querySelector?.(".cm-scroller") ?? null;
    const setup = { applicable: false, scrollable: false };
    if (leaf && leafType(leaf) === "markdown" && editor && scroller) {
      setup.applicable = true;
      let lineCount = 1;
      try { if (typeof editor.lineCount === "function") lineCount = Math.max(1, editor.lineCount()); } catch {}
      const line = Math.min(Math.max(1, Math.floor(lineCount * 0.35)), Math.max(0, lineCount - 1));
      let text = "";
      try { text = typeof editor.getLine === "function" ? editor.getLine(line) ?? "" : ""; } catch {}
      const fromCh = Math.min(4, Math.max(0, text.length));
      const toCh = Math.min(Math.max(fromCh + 3, 6), Math.max(fromCh, text.length));
      try {
        if (typeof editor.setSelection === "function") editor.setSelection({ line, ch: fromCh }, { line, ch: toCh });
        else if (typeof editor.setCursor === "function") editor.setCursor({ line, ch: fromCh });
      } catch {}
      await waitFrame(80);
      await waitFrame(80);
      const max = Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0));
      setup.scrollable = max > 0;
      const target = max > 0 ? Math.min(420, Math.max(1, Math.round(max * 0.25))) : 0;
      scroller.scrollTop = target;
      await waitFrame(80);
      scroller.scrollTop = target;
    }
    await waitFrame(80);
    return { setup, expected: readEditorPaneState(ws.activeLeaf) };
  }

  function cursorEqual(a, b) {
    const aFrom = a?.from ?? a;
    const bFrom = b?.from ?? b;
    const aTo = a?.to ?? a;
    const bTo = b?.to ?? b;
    return !!aFrom && !!bFrom && aFrom.line === bFrom.line && aFrom.ch === bFrom.ch &&
      !!aTo && !!bTo && aTo.line === bTo.line && aTo.ch === bTo.ch;
  }

  function compareMainPaneState(setup, expected, actual) {
    if (!setup?.applicable) return { applicable: false, restored: null, diffs: [] };
    const diffs = [];
    if (expected.file !== actual.file) diffs.push(`file: expected ${expected.file} got ${actual.file}`);
    const expectedCursor = expected.selection && typeof expected.selection === "object" ? expected.selection : expected.cursor;
    const actualCursor = actual.selection && typeof actual.selection === "object" ? actual.selection : actual.cursor;
    if (expected.editor && !cursorEqual(expectedCursor, actualCursor)) {
      diffs.push(`cursor: expected ${JSON.stringify(expectedCursor)} got ${JSON.stringify(actualCursor)}`);
    }
    if (setup.scrollable && expected.scrollTop > 0) {
      if (actual.scrollTop == null || Math.abs(expected.scrollTop - actual.scrollTop) > 2) {
        diffs.push(`scrollTop: expected ${expected.scrollTop} got ${actual.scrollTop}`);
      }
    }
    return {
      applicable: true,
      scrollable: setup.scrollable,
      restored: diffs.length === 0,
      expected: { file: expected.file, scrollTop: expected.scrollTop, cursor: expected.cursor },
      actual: { file: actual.file, scrollTop: actual.scrollTop, cursor: actual.cursor },
      diffs,
    };
  }

  async function readPersistedState(app, plugin, activePresetName, fixturePreset) {
    const adapter = app.vault.adapter;
    const readJson = async (path) => {
      try {
        const raw = await adapter.read(path);
        return { readable: true, data: JSON.parse(raw) };
      } catch (err) {
        return { readable: false, error: String(err?.message ?? err), data: null };
      }
    };
    const dataFile = await readJson(".obsidian/plugins/omux/data.json");
    const workspacesFile = await readJson(".obsidian/workspaces.json");
    const workspaceFile = await readJson(".obsidian/workspace.json");
    const activeWorkspace = plugin.workspaces.activeName;
    const storedPreset = dataFile.data?.sidebars?.presets?.[activePresetName] ?? null;
    const expectedSig = fixturePreset ? presetShapeSig(fixturePreset) : null;
    const storedSig = storedPreset ? presetShapeSig(storedPreset) : null;
    const checks = {
      dataReadable: dataFile.readable,
      activePresetMatches: dataFile.data?.sidebars?.active === activePresetName,
      activePresetStored: !!storedPreset,
      storedPresetStructureMatches: expectedSig !== null && storedSig !== null ? storedSig === expectedSig : null,
      storedShapeExpected: expectedSig,
      storedShapeActual: storedSig,
      nativeWorkspacesReadable: workspacesFile.readable,
      nativeWorkspacesActiveMatches: workspacesFile.data?.active === activeWorkspace,
      nativeWorkspacesHasMain: !!workspacesFile.data?.workspaces?.[activeWorkspace]?.main,
      nativeLayoutReadable: workspaceFile.readable,
      nativeLayoutHasMain: !!workspaceFile.data?.main,
      nativeLayoutHasLeft: !!workspaceFile.data?.left,
      nativeLayoutHasRight: !!workspaceFile.data?.right,
      nativeLayoutHasActive: typeof workspaceFile.data?.active === "string" && workspaceFile.data.active.length > 0,
      errors: [dataFile, workspacesFile, workspaceFile].filter((file) => !file.readable).map((file) => file.error),
    };
    return {
      checks,
      ok: checks.dataReadable && checks.activePresetMatches && checks.activePresetStored &&
        checks.storedPresetStructureMatches !== false &&
        checks.nativeWorkspacesReadable && checks.nativeWorkspacesActiveMatches && checks.nativeWorkspacesHasMain &&
        checks.nativeLayoutReadable && checks.nativeLayoutHasMain && checks.nativeLayoutHasLeft &&
        checks.nativeLayoutHasRight && checks.nativeLayoutHasActive,
    };
  }

  function compileMethod(source) {
    const transformed = source.replace(/^\s*export\s+default\s+/m, "return ");
    if (transformed === source) throw new Error("Method script must have an `export default` function");
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    return new AsyncFunction("api", transformed);
  }

  function installStepSpies(host) {
    const counts = {
      createSidebarLeaf: 0,
      createLeafInParent: 0,
      detach: 0,
      requestResize: 0,
      workspaceRequestResize: 0,
      saveNativeLayout: 0,
      captureCurrent: 0,
      applyPreset: 0,
      captureCurrentMs: 0,
      applyPresetMs: 0,
      saveNativeLayoutMs: 0,
    };
    const waapi = {
      calls: 0,
      sidebarRootCalls: 0,
      callsBySide: { left: 0, right: 0 },
      durations: [],
      noTransitionAtCall: 0,
      events: [],
      sidebarAnimations: [],
    };
    const patches = [];
    const ws = host.ws ?? host.app?.workspace ?? app.workspace;
    const runtime = app.plugins.plugins.omux?.sidebars?.runtime;
    const addPatch = (target, name, makeWrapper) => {
      const handle = patchMethod(target, name, makeWrapper);
      if (handle) patches.push(handle);
    };
    addPatch(host, "createSidebarLeaf", (original) => function countedCreateSidebarLeaf(...args) {
      counts.createSidebarLeaf += 1;
      return original.apply(this, args);
    });
    addPatch(host, "saveNativeLayout", (original) => function countedSaveNativeLayout(...args) {
      counts.saveNativeLayout += 1;
      const start = performance.now();
      const result = original.apply(this, args);
      if (result && typeof result.then === "function") {
        return result.finally(() => { counts.saveNativeLayoutMs += performance.now() - start; });
      }
      counts.saveNativeLayoutMs += performance.now() - start;
      return result;
    });
    addPatch(host.interop, "requestResize", (original) => function countedRequestResize(...args) {
      counts.requestResize += 1;
      return original.apply(this, args);
    });
    addPatch(ws, "requestResize", (original) => function countedWorkspaceRequestResize(...args) {
      counts.workspaceRequestResize += 1;
      return original.apply(this, args);
    });
    addPatch(ws, "createLeafInParent", (original) => function countedCreateLeafInParent(...args) {
      counts.createLeafInParent += 1;
      return original.apply(this, args);
    });
    addPatch(runtime, "captureCurrent", (original) => function countedCaptureCurrent(...args) {
      counts.captureCurrent += 1;
      const start = performance.now();
      const result = original.apply(this, args);
      counts.captureCurrentMs += performance.now() - start;
      return result;
    });
    addPatch(runtime, "applyPreset", (original) => function countedApplyPreset(...args) {
      counts.applyPreset += 1;
      const start = performance.now();
      const result = original.apply(this, args);
      if (result && typeof result.then === "function") {
        return result.finally(() => { counts.applyPresetMs += performance.now() - start; });
      }
      counts.applyPresetMs += performance.now() - start;
      return result;
    });
    const leafSample = collectLiveLeaves(ws.leftSplit)[0] ?? collectLiveLeaves(ws.rootSplit)[0] ?? null;
    const detachOwner = leafSample ? findMethodOwner(leafSample, "detach") : null;
    if (detachOwner) {
      addPatch(detachOwner, "detach", (original) => function countedDetach(...args) {
        counts.detach += 1;
        return original.apply(this, args);
      });
    }
    const elementProto = typeof Element !== "undefined" ? Element.prototype : null;
    if (elementProto) {
      addPatch(elementProto, "animate", (original) => function countedAnimate(...args) {
        const animation = original.apply(this, args);
        waapi.calls += 1;
        try {
          let side = null;
          if (this === ws.leftSplit?.containerEl) side = "left";
          else if (this === ws.rightSplit?.containerEl) side = "right";
          if (side) {
            waapi.sidebarRootCalls += 1;
            waapi.callsBySide[side] += 1;
            const timing = args[1] && typeof args[1] === "object" ? args[1] : {};
            const duration = typeof timing.duration === "number" ? round(timing.duration, 2) : null;
            if (duration !== null) waapi.durations.push(duration);
            const noTransition = !!document.querySelector(".app-container.no-transition");
            if (noTransition) waapi.noTransitionAtCall += 1;
            if (waapi.events.length < 20) {
              waapi.events.push({
                side,
                duration,
                noTransition,
                atMs: round(performance.now(), 2),
                playState: animation?.playState ?? null,
              });
            }
            if (animation) waapi.sidebarAnimations.push(animation);
          }
        } catch {}
        return animation;
      });
    }
    const snapshots = () => {
      const states = { running: 0, pending: 0, finished: 0, idle: 0, other: 0 };
      for (const animation of waapi.sidebarAnimations) {
        const state = animation?.playState;
        if (state === "running") states.running += 1;
        else if (state === "pending") states.pending += 1;
        else if (state === "finished") states.finished += 1;
        else if (state === "idle") states.idle += 1;
        else states.other += 1;
      }
      return {
        calls: waapi.calls,
        sidebarRootCalls: waapi.sidebarRootCalls,
        callsBySide: { ...waapi.callsBySide },
        durationMin: waapi.durations.length > 0 ? round(Math.min(...waapi.durations), 2) : null,
        durationMax: waapi.durations.length > 0 ? round(Math.max(...waapi.durations), 2) : null,
        durations: waapi.durations.slice(0, 20),
        noTransitionAtCallEvents: waapi.noTransitionAtCall,
        events: waapi.events.slice(0, 20),
        animations: {
          ...states,
          active: states.running + states.pending,
          total: waapi.sidebarAnimations.length,
        },
      };
    };
    return {
      counts,
      waapi: { snapshot: snapshots },
      ws,
      runtime,
      detachOwner,
      restoreAll() {
        for (let index = patches.length - 1; index >= 0; index -= 1) {
          try { patches[index].restore(); } catch {}
        }
      },
    };
  }

  function captureHookBaseline(host, ws, runtime, leafDetachOwner) {
    const slices = [
      readSlice(host, "applySidebarPreset"),
      readSlice(host, "createSidebarLeaf"),
      readSlice(host, "saveNativeLayout"),
      readSlice(host.interop, "requestResize"),
      readSlice(ws, "createLeafInParent"),
      readSlice(ws, "requestResize"),
      readSlice(runtime, "captureCurrent"),
      readSlice(runtime, "applyPreset"),
      leafDetachOwner ? readSlice(leafDetachOwner, "detach") : null,
      typeof Element !== "undefined" ? readSlice(Element.prototype, "animate") : null,
    ].filter(Boolean);
    for (const side of ["left", "right"]) {
      const split = sidebarRoot(ws, side);
      if (!split) continue;
      slices.push(readSlice(split, "expand"), readSlice(split, "collapse"));
      if (split.containerEl) slices.push(readSlice(split.containerEl, "animate"));
    }
    return slices;
  }

  /**
   * Runs one measured sample: preflights fixture state, establishes deterministic pane state,
   * executes each preset switch under mutation/timing instrumentation, validates live state,
   * pane restoration, persistence, and leaks, then writes the sample result artifact.
   */
  async function runSample(params) {
    const ws = app.workspace;
    const plugin = app.plugins.plugins.omux;
    const host = plugin?.host ?? null;
    const runtime = plugin?.sidebars?.runtime ?? null;
    const result = {
      method: params.methodName,
      sampleIndex: params.sampleIndex,
      measured: params.measured !== false,
      ok: false,
      error: null,
      startPreset: params.startPreset,
      presetSequence: params.presetSequence,
      stepCount: Array.isArray(params.presetSequence) ? params.presetSequence.length : 0,
      stressMode: params.stressMode ?? null,
      stressSwitches: params.stressSwitches ?? null,
      steps: [],
      errors: { method: null, window: [], plugin: [], instrumentation: [], cleanup: [] },
      errorCount: 0,
    };
    let mutationTracker = null;
    let spies = null;
    let winHandlers = null;
    let activeSamplePaneExpected = null;
    try {
      if (!plugin?.initialized) throw new Error("Omux plugin is not initialized");
      const presets = params.presets ?? {};
      const startPreset = params.startPreset;
      if (!presets[startPreset]) throw new Error(`Missing fixture start preset ${startPreset}`);
      const sequence = Array.isArray(params.presetSequence) && params.presetSequence.length > 0
        ? params.presetSequence
        : [startPreset];
      result.presetSequence = sequence;
      result.stepCount = sequence.length;
      const startValidation = validateSidebarPreset(ws, presets[startPreset]);
      result.startValidation = startValidation;
      if (!startValidation.targetMatch) {
        throw new Error(`Start sidebar mismatch: ${startValidation.diffs.join("; ") || "unknown mismatch"}`);
      }
      await ensureBenchFolders(app);
      const mainPaneSetup = await setupMainPaneState(ws);
      const mainPaneExpected = mainPaneSetup.expected;
      const startPaneSetup = await setupSidebarPaneState(app, ws, "start");
      activeSamplePaneExpected = startPaneSetup.expected;
      const sampleInitialIdentity = captureSidebarIdentity(ws);
      const sampleInitialMain = captureMainState(ws);
      const initialDomCount = documentElementCount();
      const sampleInitialSidebarDomCount =
        sampleInitialIdentity.left.domElementCount + sampleInitialIdentity.right.domElementCount;
      const source = await app.vault.adapter.read(METHOD_PATH);
      const factory = compileMethod(source);
      const paneChecks = new Map([[startPreset, { expected: startPaneSetup.expected, tag: "start", checked: false }]]);
      let previousTarget = startPreset;
      let aborted = false;
      let sampleMethodError = null;
      const steps = [];
      let documentFinalCount = initialDomCount;

      for (let stepIndex = 0; stepIndex < sequence.length; stepIndex += 1) {
        const targetName = sequence[stepIndex];
        const fromName = stepIndex === 0 ? startPreset : previousTarget;
        const targetPreset = presets[targetName] ?? null;
        if (!targetPreset) throw new Error(`Missing fixture preset ${targetName}`);
        if (!host || !runtime) throw new Error("Omux host/runtime unavailable");
        const stepInitialIdentity = captureSidebarIdentity(ws);
        const stepInitialMain = captureMainState(ws);
        const pluginErrorsBefore = pluginErrorEntries(plugin).length;
        const winErrors = [];
        const onError = (event) => winErrors.push({ kind: "error", message: String(event?.message ?? event) });
        const onRejection = (event) => winErrors.push({ kind: "unhandledrejection", message: String(event?.reason?.message ?? event?.reason ?? "") });
        window.addEventListener("error", onError);
        window.addEventListener("unhandledrejection", onRejection);
        winHandlers = { onError, onRejection };
        const detachSample = collectLiveLeaves(ws.leftSplit)[0] ?? collectLiveLeaves(ws.rootSplit)[0] ?? null;
        const preDetachOwner = detachSample ? findMethodOwner(detachSample, "detach") : null;
        const fullHookBaseline = captureHookBaseline(host, ws, runtime, preDetachOwner);
        mutationTracker = startMutationTracker(ws);
        spies = installStepSpies(host);
        const api = {
          app,
          workspace: ws,
          plugin,
          start: startPreset,
          from: fromName,
          target: targetName,
          startPreset,
          targetPreset: deepClone(targetPreset),
          presets: deepClone(presets),
          presetNames: Object.keys(presets),
          targetItem: deepClone(targetPreset),
          fromItem: deepClone(presets[fromName]),
          step: stepIndex,
          stepNumber: stepIndex + 1,
          stepCount: sequence.length,
          sequenceIndex: stepIndex,
          sequence: sequence.slice(),
          fixture: params.fixtureInfo ?? {},
          params,
          stressSwitches: params.stressSwitches ?? 200,
          now: () => performance.now(),
        };
        const openBefore = {
          left: ws.leftSplit?.collapsed === true,
          right: ws.rightSplit?.collapsed === true,
        };
        const methodStart = performance.now();
        let methodResult = null;
        let methodError = null;
        let timeoutHandle = null;
        try {
          const timeoutMs = Math.max(100, params.methodTimeoutMs ?? 10000);
          const timeoutPromise = new Promise((_, reject) => {
            timeoutHandle = window.setTimeout(() => {
              const err = new Error(`Method timed out after ${timeoutMs}ms`);
              err.code = "METHOD_TIMEOUT";
              reject(err);
            }, timeoutMs);
          });
          const exported = await factory(api);
          if (typeof exported !== "function") {
            throw new Error("Method default export must be a function");
          }
          const call = Promise.resolve().then(() => exported(api));
          methodResult = await Promise.race([call, timeoutPromise]);
        } catch (err) {
          methodError = err;
        } finally {
          if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);
        }
        const methodResolvedAt = performance.now();
        const methodMs = methodResolvedAt - methodStart;
        const waapiAtMethodResolve = spies?.waapi?.snapshot?.() ?? null;
        const noTransitionAtMethodResolve = !!document.querySelector(".app-container.no-transition");
        let settleInfo = {
          settled: false,
          timedOut: false,
          ms: 0,
          frames: 0,
          animationBlockedFrames: 0,
        };
        if (!methodError) {
          settleInfo = await waitForSettle(ws, params, mutationTracker);
        }
        const waapiAtSettle = spies?.waapi?.snapshot?.() ?? null;
        const noTransitionAtSettle = !!document.querySelector(".app-container.no-transition");
        const countSnapshot = spies.counts;
        const spyHandle = spies;
        spies = null;
        spyHandle.restoreAll();
        mutationTracker.stop();
        const mutationData = mutationTracker.record;
        mutationTracker = null;
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
        winHandlers = null;
        const hookAfterAll = fullHookBaseline.map((before) => before ? readSlice(before.target, before.name) : null);
        const hookDiffNames = fullHookBaseline
          .filter((before, index) => before && !sliceEqual(before, hookAfterAll[index]))
          .map((before) => before.name);
        const hooksRestored = hookDiffNames.length === 0;
        if (!hooksRestored) {
          result.errors.cleanup.push({ step: stepIndex, issue: `method hooks not restored: ${hookDiffNames.join(",")}` });
        }
        const stepFinalIdentity = captureSidebarIdentity(ws);
        const validation = validateSidebarPreset(ws, targetPreset);
        const openAfter = {
          left: ws.leftSplit?.collapsed === true,
          right: ws.rightSplit?.collapsed === true,
        };
        const openChange = {
          before: openBefore,
          after: openAfter,
          left: openBefore.left !== openAfter.left,
          right: openBefore.right !== openAfter.right,
          any: openBefore.left !== openAfter.left || openBefore.right !== openAfter.right,
        };
        const stepMainAfter = captureMainState(ws);
        const mainUnchanged = mainStatesEqual(stepInitialMain, stepMainAfter);
        const focusMain = mainFocusInfo(ws);
        const pluginErrorsAll = pluginErrorEntries(plugin);
        const newPluginErrors = pluginErrorsAll.slice(pluginErrorsBefore).map((entry) => ({
          timestamp: entry.timestamp,
          scope: entry.scope,
          event: entry.event,
          ...(entry.details !== undefined ? { details: serializeMeta(entry.details) } : {}),
          expectedInjected: params.stressMode === "injected-failure" && isExpectedInjectedError(entry),
        }));
        const expectedPluginErrors = newPluginErrors.filter((entry) => entry.expectedInjected);
        const unexpectedPluginErrors = newPluginErrors.filter((entry) => !entry.expectedInjected);
        const identityComparison = compareSidebarIdentity(stepInitialIdentity, stepFinalIdentity);
        let paneCheck = null;
        const pending = paneChecks.get(targetName);
        if (pending?.expected && !pending.checked && (targetName !== startPreset || stepIndex > 0)) {
          const actualPane = captureSidebarPaneState(ws);
          const compared = comparePaneStates(pending.expected, actualPane);
          paneCheck = { tag: pending.tag, ...compared };
          pending.checked = true;
          pending.result = paneCheck;
        }
        const widthChecks = {
          left: validation.sides.left?.widthMatch ?? false,
          right: validation.sides.right?.widthMatch ?? false,
          leftActual: validation.sides.left?.widthActual,
          rightActual: validation.sides.right?.widthActual,
        };
        const stepErrors = {
          method: methodError ? errorInfo(methodError) : null,
          window: winErrors,
          plugin: unexpectedPluginErrors,
          expectedPlugin: expectedPluginErrors,
          instrumentation: [],
          cleanup: [],
        };
        const errorCount = (stepErrors.method ? 1 : 0) + stepErrors.window.length +
          stepErrors.plugin.length + stepErrors.instrumentation.length + stepErrors.cleanup.length;
        const stepResult = {
          step: stepIndex,
          from: fromName,
          target: targetName,
          ok: errorCount === 0 && validation.targetMatch && hooksRestored && mainUnchanged &&
            focusMain.inActiveLeaf && focusMain.inMain && (!paneCheck || paneCheck.restored),
          timing: {
            methodMs: round(methodMs),
            settleMs: round(settleInfo.ms),
            totalMs: round(methodMs + settleInfo.ms),
            captureMs: round(countSnapshot.captureCurrentMs),
            applyMs: round(countSnapshot.applyPresetMs),
            saveNativeLayoutMs: round(countSnapshot.saveNativeLayoutMs),
          },
          settle: settleInfo,
          calls: {
            createSidebarLeaf: countSnapshot.createSidebarLeaf,
            createLeafInParent: countSnapshot.createLeafInParent,
            detach: countSnapshot.detach,
            requestResize: countSnapshot.requestResize,
            workspaceRequestResize: countSnapshot.workspaceRequestResize,
            saveNativeLayout: countSnapshot.saveNativeLayout,
            captureCurrent: countSnapshot.captureCurrent,
            applyPreset: countSnapshot.applyPreset,
          },
          openChange,
          noTransition: {
            atMethodResolve: noTransitionAtMethodResolve,
            atSettle: noTransitionAtSettle,
          },
          waapi: {
            atMethodResolve: waapiAtMethodResolve,
            atSettle: waapiAtSettle,
          },
          mutations: mutationData.buckets,
          totalMutations: mutationData.state.records,
          identity: identityComparison,
          validation,
          main: {
            unchanged: mainUnchanged,
            focusRetained: focusMain.inActiveLeaf && focusMain.inMain,
            treeSigBefore: stepInitialMain.treeSig,
            treeSigAfter: stepMainAfter.treeSig,
            activeFileBefore: stepInitialMain.activeFile,
            activeFileAfter: stepMainAfter.activeFile,
            domMutationRecords: mutationData.buckets.main.records,
          },
          width: widthChecks,
          paneCheck,
          hooksRestored,
          expectedFailure: expectedPluginErrors.length > 0,
          expectedPluginErrors: expectedPluginErrors.length,
          meta: serializeMeta(methodResult),
          errors: stepErrors,
          errorCount,
        };
        steps.push(stepResult);
        previousTarget = targetName;
        documentFinalCount = documentElementCount();
        // Establish pane state for the first non-start preset after its first successful arrival;
        // a later revisit verifies cache/scroll/history restoration.
        if (!paneChecks.has(targetName) && targetName !== startPreset && !methodError) {
          const expected = await setupSidebarPaneState(app, ws, `target-${targetName}`);
          paneChecks.set(targetName, { expected: expected.expected, tag: `target-${targetName}`, checked: false });
        }
        if (methodError) {
          sampleMethodError = methodError;
          aborted = true;
          break;
        }
      }

      // Final validation, pane/main restoration, persisted state, and leak accounting.
      const finalIdentity = captureSidebarIdentity(ws);
      const finalMain = captureMainState(ws);
      const finalValidation = validateSidebarPreset(ws, presets[result.presetSequence[result.presetSequence.length - 1]]);
      const finalPaneActual = captureSidebarPaneState(ws);
      const finalPaneCompare = comparePaneStates(activeSamplePaneExpected, finalPaneActual);
      const mainPaneActual = readEditorPaneState(ws.activeLeaf);
      const mainPaneCompare = compareMainPaneState(mainPaneSetup.setup, mainPaneExpected, mainPaneActual);
      const persisted = await readPersistedState(app, plugin, plugin.sidebars.activePresetName, presets[plugin.sidebars.activePresetName]);
      const expectedPreset = presets[plugin.sidebars.activePresetName];
      const actualLeafCount = finalIdentity.left.leaves.length + finalIdentity.right.leaves.length;
      const actualHeaderCount = finalIdentity.left.headers.length + finalIdentity.right.headers.length;
      const actualContainerCount = finalIdentity.left.containers.length + finalIdentity.right.containers.length;
      const expectedCount = expectedPreset
        ? (collectExpectedLeafCount(expectedPreset.surfaces.left.root) + collectExpectedLeafCount(expectedPreset.surfaces.right.root))
        : actualLeafCount;
      const leaks = {
        expectedLeafCount: expectedCount,
        finalLeafCount: actualLeafCount,
        finalHeaderCount: actualHeaderCount,
        finalContainerCount: actualContainerCount,
        leafCountDelta: actualLeafCount - expectedCount,
        headerCountDelta: actualHeaderCount - expectedCount,
        containerCountDelta: actualContainerCount - expectedCount,
        duplicateHeaderCount: Math.max(0, actualHeaderCount - actualLeafCount),
        orphanContainerCount: Math.max(0, actualContainerCount - actualLeafCount),
        initialDocumentElements: initialDomCount,
        finalDocumentElements: documentFinalCount,
        documentElementDelta: documentFinalCount - initialDomCount,
        initialSidebarDomElements: sampleInitialSidebarDomCount,
        finalSidebarDomElements: finalIdentity.left.domElementCount + finalIdentity.right.domElementCount,
        sidebarDomElementDelta:
          (finalIdentity.left.domElementCount + finalIdentity.right.domElementCount) - sampleInitialSidebarDomCount,
      };
      const unexpectedPluginErrors = pluginErrorEntries(plugin)
        .map((entry) => ({
          timestamp: entry.timestamp,
          scope: entry.scope,
          event: entry.event,
          ...(entry.details !== undefined ? { details: serializeMeta(entry.details) } : {}),
        }))
        .filter((entry) => !(params.stressMode === "injected-failure" && isExpectedInjectedError(entry)));
      const stepErrorsTotal = steps.reduce((total, step) => total + (step.errors?.window?.length ?? 0) + (step.errors?.plugin?.length ?? 0), 0);
      const allStepsMatch = steps.every((step) => step.validation?.targetMatch === true &&
        step.main?.unchanged === true && step.main?.focusRetained === true && step.hooksRestored === true);
      const stressMetadataOk = steps.every((step) =>
        !step.meta || typeof step.meta !== "object" || step.meta.allBatchesOk !== false,
      );
      const sampleOk = !sampleMethodError && !aborted &&
        steps.every((step) => step.errorCount === 0) &&
        allStepsMatch &&
        stressMetadataOk &&
        finalValidation.targetMatch &&
        mainStatesEqual(sampleInitialMain, finalMain) &&
        finalPaneCompare.restored &&
        (mainPaneCompare.restored !== false) &&
        persisted.ok &&
        leaks.leafCountDelta === 0 && leaks.headerCountDelta === 0 && leaks.containerCountDelta === 0 &&
        result.errors.cleanup.length === 0 &&
        unexpectedPluginErrors.length === 0;
      result.ok = sampleOk;
      result.steps = steps;
      result.main = {
        preserved: mainStatesEqual(sampleInitialMain, finalMain),
        focusRetained: finalMain.focusInActiveLeaf,
        pane: mainPaneCompare,
        initial: sampleInitialMain,
        final: finalMain,
      };
      result.paneState = {
        restored: finalPaneCompare.restored,
        ...finalPaneCompare,
        checks: [...paneChecks.values()].filter((entry) => entry.result).map((entry) => ({ tag: entry.tag, ...entry.result })),
      };
      result.persisted = persisted;
      result.leaks = leaks;
      result.identity = compareSidebarIdentity(sampleInitialIdentity, finalIdentity);
      result.finalValidation = finalValidation;
      result.allStepsMatch = allStepsMatch;
      result.timing = {
        methodMsMedian: round(median(steps.map((step) => step.timing.methodMs))),
        settleMsMedian: round(median(steps.map((step) => step.timing.settleMs))),
        applyMsMedian: round(median(steps.map((step) => step.timing.applyMs))),
        captureMsMedian: round(median(steps.map((step) => step.timing.captureMs))),
        totalMs: round(steps.reduce((total, step) => total + (step.timing.totalMs ?? 0), 0)),
        steps: steps.length,
      };
      result.errors.plugin = unexpectedPluginErrors;
      result.errors.window = steps.flatMap((step) => (step.errors?.window ?? []).map((entry) => ({ step: step.step, ...entry })));
      result.errorCount = (result.errors.method ? 1 : 0) + result.errors.window.length +
        result.errors.plugin.length + result.errors.instrumentation.length + result.errors.cleanup.length;
      if (sampleMethodError) {
        result.errors.method = errorInfo(sampleMethodError);
        result.error = result.errors.method;
        result.errorCount += 1;
        result.ok = false;
      }
      await writeResult(RESULT_PATH, result);
      return { ok: result.ok, error: result.error?.message ?? null };
    } catch (err) {
      if (spies) { try { spies.restoreAll(); } catch {} }
      if (mutationTracker) { try { mutationTracker.stop(); } catch {} }
      if (winHandlers) {
        try { window.removeEventListener("error", winHandlers.onError); } catch {}
        try { window.removeEventListener("unhandledrejection", winHandlers.onRejection); } catch {}
      }
      result.error = errorInfo(err);
      result.errors.method = result.error;
      result.errorCount = 1;
      result.ok = false;
      try { await writeResult(RESULT_PATH, result); } catch {}
      return { ok: false, error: result.error.message };
    } finally {
      activeSamplePaneExpected = null;
    }
  }

  function collectExpectedLeafCount(node) {
    if (!node) return 0;
    if (node.type === "leaf") return 1;
    return (Array.isArray(node.children) ? node.children : []).reduce((total, child) => total + collectExpectedLeafCount(child), 0);
  }

  function median(values) {
    const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
    if (nums.length === 0) return 0;
    const mid = Math.floor(nums.length / 2);
    return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
  }

  async function writeResult(path, result) {
    await app.vault.adapter.write(path, JSON.stringify(result));
  }

  /**
   * High-volume stress runner called by stress-* methods through globalThis.__omuxSidebarStress.
   * Exercises direct select spam, coalesced cycle bursts, interleaved calls, and an optional
   * injected apply failure with rollback; validates after each quiescent batch and returns
   * bounded per-batch evidence metadata.
   */
  async function runStress(api, mode) {
    const plugin = api.plugin;
    const ws = api.workspace;
    const host = plugin.host;
    const presetNames = api.presetNames?.length ? api.presetNames.slice() : Object.keys(api.presets ?? {});
    const presets = api.presets ?? {};
    const startPreset = api.startPreset;
    const totalRequested = Math.max(10, Number(api.stressSwitches) || 200);
    const startMain = captureMainState(ws);
    const startPaneExpected = captureSidebarPaneState(ws);
    const startValidation = validateSidebarPreset(ws, presets[startPreset]);
    if (!startValidation.targetMatch) throw new Error(`Stress start validation failed: ${startValidation.diffs.join("; ")}`);
    const batches = [];
    let totalCalls = 0;
    let totalSelectCalls = 0;
    let totalCycleCalls = 0;
    let totalFalseReturns = 0;
    let totalRejected = 0;
    let expectedFailures = 0;
    let applyCalls = 0;
    let failNext = false;
    const originalApply = host.applySidebarPreset;
    const hadOwnApply = Object.prototype.hasOwnProperty.call(host, "applySidebarPreset");
    const wrappedApply = async function (...args) {
      applyCalls += 1;
      if (failNext) {
        failNext = false;
        const applied = await Reflect.apply(originalApply, this, args);
        void applied;
        throw new Error("omux bench injected sidebar failure");
      }
      return await Reflect.apply(originalApply, this, args);
    };
    host.applySidebarPreset = wrappedApply;
    try {
      const verifyBatch = async (label, expectedActive, extra = {}) => {
        const settle = await waitForSettle(ws, api.params ?? {}, null);
        const activeName = plugin.sidebars.activePresetName;
        const expected = presets[expectedActive ?? activeName] ?? null;
        const validation = expected ? validateSidebarPreset(ws, expected) : { targetMatch: false, diffs: ["unknown active preset"] };
        const mainNow = captureMainState(ws);
        const persisted = await readPersistedState(api.app, plugin, activeName, expected);
        const paneActual = captureSidebarPaneState(ws);
        const paneCompare = activeName === startPreset
          ? comparePaneStates(startPaneExpected, paneActual)
          : { restored: null, diffs: [] };
        const liveLeft = collectLiveLeaves(sidebarRoot(ws, "left"));
        const liveRight = collectLiveLeaves(sidebarRoot(ws, "right"));
        const leafCount = liveLeft.length + liveRight.length;
        const headerCount = (sidebarRoot(ws, "left")?.containerEl?.querySelectorAll?.(".workspace-tab-header")?.length ?? 0) +
          (sidebarRoot(ws, "right")?.containerEl?.querySelectorAll?.(".workspace-tab-header")?.length ?? 0);
        const containerCount = (sidebarRoot(ws, "left")?.containerEl?.querySelectorAll?.(".workspace-leaf")?.length ?? 0) +
          (sidebarRoot(ws, "right")?.containerEl?.querySelectorAll?.(".workspace-leaf")?.length ?? 0);
        const expectedLeafCount = expected
          ? collectExpectedLeafCount(expected.surfaces.left.root) + collectExpectedLeafCount(expected.surfaces.right.root)
          : leafCount;
        const leaks = {
          expectedLeafCount,
          leafCount,
          headerCount,
          containerCount,
          leafDelta: leafCount - expectedLeafCount,
          headerDelta: headerCount - leafCount,
          containerDelta: containerCount - leafCount,
          orphanHeaders: Math.max(0, headerCount - leafCount),
          orphanContainers: Math.max(0, containerCount - leafCount),
        };
        const mainPreserved = mainStatesEqual(startMain, mainNow);
        const focusMain = mainNow.focusInActiveLeaf && mainNow.activeInMain;
        const ok = settle.settled &&
          validation.targetMatch &&
          (expectedActive ? activeName === expectedActive : presetNames.includes(activeName)) &&
          mainPreserved && focusMain && persisted.ok &&
          (paneCompare.restored !== false) &&
          leaks.leafDelta === 0 && leaks.headerDelta === 0 && leaks.containerDelta === 0;
        return {
          ok,
          settle,
          activeName,
          expectedActive: expectedActive ?? null,
          validation,
          mainPreserved,
          focusMain,
          persisted,
          paneRestored: paneCompare.restored,
          paneDiffs: paneCompare.diffs,
          leaks,
          ...extra,
        };
      };

      const runSelectBatch = async (label, count) => {
        const beforeApply = applyCalls;
        const start = performance.now();
        let lastTarget = plugin.sidebars.activePresetName;
        let falseReturns = 0;
        let rejected = 0;
        for (let index = 0; index < count; index += 1) {
          const target = presetNames[(index + 1) % presetNames.length];
          lastTarget = target;
          totalSelectCalls += 1;
          totalCalls += 1;
          try {
            const ok = await plugin.sidebars.select(target);
            if (ok === false) {
              falseReturns += 1;
              totalFalseReturns += 1;
            }
          } catch {
            rejected += 1;
            totalRejected += 1;
          }
        }
        const elapsedMs = round(performance.now() - start);
        const verification = await verifyBatch(label, lastTarget, {
          calls: count,
          selectCalls: count,
          cycleCalls: 0,
          applyCalls: applyCalls - beforeApply,
          elapsedMs,
          falseReturns,
          rejected,
        });
        batches.push({ label, ...verification });
        return verification;
      };

      const runCycleBatch = async (label, count) => {
        const beforeApply = applyCalls;
        const start = performance.now();
        const ops = [];
        for (let index = 0; index < count; index += 1) {
          totalCycleCalls += 1;
          totalCalls += 1;
          ops.push(plugin.sidebars.cycle(index % 2 === 0 ? 1 : -1).catch(() => { totalRejected += 1; }));
        }
        await Promise.all(ops);
        const elapsedMs = round(performance.now() - start);
        const batchApply = applyCalls - beforeApply;
        const verification = await verifyBatch(label, null, {
          calls: count,
          selectCalls: 0,
          cycleCalls: count,
          applyCalls: batchApply,
          coalesced: batchApply < count,
          elapsedMs,
          falseReturns: 0,
          rejected: 0,
        });
        batches.push({ label, ...verification });
        return verification;
      };

      const runInterleavedBatch = async (label, count) => {
        const beforeApply = applyCalls;
        const start = performance.now();
        let falseReturns = 0;
        let rejected = 0;
        let selectCalls = 0;
        let cycleCalls = 0;
        for (let index = 0; index < count; index += 1) {
          totalCalls += 1;
          if (index % 3 === 0) {
            totalSelectCalls += 1;
            selectCalls += 1;
            const target = presetNames[(index + 1) % presetNames.length];
            try {
              const ok = await plugin.sidebars.select(target);
              if (ok === false) { falseReturns += 1; totalFalseReturns += 1; }
            } catch {
              rejected += 1;
              totalRejected += 1;
            }
          } else if (index % 3 === 1) {
            totalCycleCalls += 1;
            cycleCalls += 1;
            try {
              await plugin.sidebars.cycle(index % 2 === 0 ? 1 : -1);
            } catch {
              rejected += 1;
              totalRejected += 1;
            }
          } else {
            totalSelectCalls += 1;
            selectCalls += 1;
            const target = presetNames[(index + 2) % presetNames.length];
            try {
              const ok = await plugin.sidebars.select(target);
              if (ok === false) { falseReturns += 1; totalFalseReturns += 1; }
            } catch {
              rejected += 1;
              totalRejected += 1;
            }
          }
        }
        const elapsedMs = round(performance.now() - start);
        const verification = await verifyBatch(label, null, {
          calls: count,
          selectCalls,
          cycleCalls,
          applyCalls: applyCalls - beforeApply,
          elapsedMs,
          falseReturns,
          rejected,
        });
        batches.push({ label, ...verification });
        return verification;
      };

      if (mode === "injected-failure") {
        // Establish a known active start and pane state, then fail one apply mid-stream.
        await plugin.sidebars.select(startPreset);
        await waitForSettle(ws, api.params ?? {}, null);
        const preCount = Math.max(2, Math.min(12, Math.floor(totalRequested * 0.08)));
        await runSelectBatch("pre-failure-selects", preCount);
        await plugin.sidebars.select(startPreset);
        await waitForSettle(ws, api.params ?? {}, null);
        const targetName = presetNames.find((name) => name !== startPreset) ?? startPreset;
        const targetBefore = JSON.stringify(plugin.state?.sidebars?.presets?.[targetName] ?? null);
        const activeBefore = plugin.sidebars.activePresetName;
        const beforeInjectedApply = applyCalls;
        failNext = true;
        const injectedStart = performance.now();
        let injectedResult = null;
        let injectedError = null;
        try {
          const ok = await plugin.sidebars.select(targetName);
          injectedResult = ok;
        } catch (err) {
          injectedError = errorInfo(err);
        }
        expectedFailures = 1;
        const injectedElapsedMs = round(performance.now() - injectedStart);
        const afterInjectedSettle = await waitForSettle(ws, api.params ?? {}, null);
        const failureActive = plugin.sidebars.activePresetName;
        const failureLive = validateSidebarPreset(ws, presets[failureActive]);
        const failurePersisted = await readPersistedState(api.app, plugin, failureActive, presets[failureActive]);
        const failureMain = captureMainState(ws);
        const failurePane = comparePaneStates(startPaneExpected, captureSidebarPaneState(ws));
        const targetUnchanged = JSON.stringify(plugin.state?.sidebars?.presets?.[targetName] ?? null) === targetBefore;
        const failureObserved = injectedResult === false;
        const batchFailure = {
          label: "injected-failure",
          ok: failureObserved && failureActive === activeBefore && failureLive.targetMatch &&
            failurePersisted.ok && mainStatesEqual(startMain, failureMain) &&
            targetUnchanged && failurePane.restored !== false,
          settle: afterInjectedSettle,
          activeName: failureActive,
          expectedActive: activeBefore,
          injectedResult,
          injectedError,
          applyCalls: applyCalls - beforeInjectedApply,
          elapsedMs: injectedElapsedMs,
          failureObserved,
          targetUnchanged,
          validation: failureLive,
          persisted: failurePersisted,
          mainPreserved: mainStatesEqual(startMain, failureMain),
          focusMain: failureMain.focusInActiveLeaf,
          paneRestored: failurePane.restored,
          paneDiffs: failurePane.diffs,
        };
        batches.push(batchFailure);
        const remaining = Math.max(1, totalRequested - preCount - 1);
        const selectPart = Math.max(1, Math.floor(remaining * 0.35));
        const cyclePart = Math.max(1, Math.floor(remaining * 0.3));
        const interleavedPart = Math.max(1, remaining - selectPart - cyclePart);
        await runSelectBatch("post-failure-selects", selectPart);
        await runCycleBatch("post-failure-cycles", cyclePart);
        await runInterleavedBatch("post-failure-interleaved", interleavedPart);
      } else {
        const selectPart = Math.max(1, Math.floor(totalRequested * 0.4));
        const cyclePart = Math.max(2, Math.floor(totalRequested * 0.3));
        const interleavedPart = Math.max(1, totalRequested - selectPart - cyclePart);
        await runSelectBatch("select-spam", selectPart);
        await runCycleBatch("cycle-coalesced", cyclePart);
        await runInterleavedBatch("interleaved-select-cycle", interleavedPart);
      }
      // Always return to start for deterministic outer validation and pane restoration.
      const finalSelectCalls = 1;
      totalSelectCalls += 1;
      totalCalls += 1;
      const beforeFinalApply = applyCalls;
      let finalSelect = null;
      try { finalSelect = await plugin.sidebars.select(startPreset); } catch (err) {
        totalRejected += 1;
        finalSelect = errorInfo(err);
      }
      const finalSettle = await waitForSettle(ws, api.params ?? {}, null);
      const finalValidation = validateSidebarPreset(ws, presets[startPreset]);
      const finalMain = captureMainState(ws);
      const finalPersisted = await readPersistedState(api.app, plugin, plugin.sidebars.activePresetName, presets[startPreset]);
      const finalPane = comparePaneStates(startPaneExpected, captureSidebarPaneState(ws));
      const finalBatch = {
        label: "final-return",
        ok: finalValidation.targetMatch && plugin.sidebars.activePresetName === startPreset &&
          mainStatesEqual(startMain, finalMain) && finalPersisted.ok && finalPane.restored,
        settle: finalSettle,
        activeName: plugin.sidebars.activePresetName,
        expectedActive: startPreset,
        finalSelect,
        calls: finalSelectCalls,
        applyCalls: applyCalls - beforeFinalApply,
        validation: finalValidation,
        mainPreserved: mainStatesEqual(startMain, finalMain),
        focusMain: finalMain.focusInActiveLeaf,
        persisted: finalPersisted,
        paneRestored: finalPane.restored,
        paneDiffs: finalPane.diffs,
      };
      batches.push(finalBatch);
      const pluginErrorTotal = pluginErrorEntries(plugin).filter((entry) => isExpectedInjectedError(entry)).length;
      const expectedPluginErrors = mode === "injected-failure" ? Math.max(0, pluginErrorTotal) : 0;
      const unexpectedPluginErrors = pluginErrorEntries(plugin).filter((entry) => !isExpectedInjectedError(entry)).length;
      const allBatchesOk = batches.every((batch) => batch.ok === true);
      const metadata = {
        mode,
        totalRequested,
        totalCalls,
        totalSelectCalls,
        totalCycleCalls,
        applyCalls,
        expectedFailures: mode === "injected-failure" ? 1 : 0,
        expectedFailureObserved: mode === "injected-failure" ? batches.some((batch) => batch.label === "injected-failure" && batch.failureObserved) : null,
        expectedPluginErrors,
        unexpectedPluginErrors,
        falseReturns: totalFalseReturns,
        rejected: totalRejected,
        batches: batches.map((batch) => ({
          label: batch.label,
          ok: batch.ok,
          activeName: batch.activeName,
          expectedActive: batch.expectedActive ?? null,
          calls: batch.calls ?? null,
          applyCalls: batch.applyCalls ?? 0,
          coalesced: batch.coalesced ?? null,
          elapsedMs: batch.elapsedMs ?? null,
          settleMs: batch.settle?.ms ?? null,
          validation: {
            targetMatch: batch.validation?.targetMatch ?? false,
            structureMatch: batch.validation?.structureMatch ?? false,
            openMatch: batch.validation?.openMatch ?? false,
            widthMatch: batch.validation?.widthMatch ?? false,
            domMatch: batch.validation?.domMatch ?? false,
            focusOk: batch.validation?.focusOk ?? false,
            diffs: batch.validation?.diffs ?? [],
          },
          mainPreserved: batch.mainPreserved ?? null,
          focusMain: batch.focusMain ?? null,
          persistedOk: batch.persisted?.ok ?? null,
          persistedChecks: batch.persisted?.checks ?? null,
          paneRestored: batch.paneRestored ?? null,
          paneDiffs: batch.paneDiffs ?? [],
          leaks: batch.leaks ?? null,
          failureObserved: batch.failureObserved ?? null,
          targetUnchanged: batch.targetUnchanged ?? null,
          injectedResult: batch.injectedResult ?? null,
          injectedError: batch.injectedError ?? null,
          falseReturns: batch.falseReturns ?? 0,
          rejected: batch.rejected ?? 0,
        })),
        allBatchesOk,
        finalValidationOk: finalValidation.targetMatch,
        finalPersistedOk: finalPersisted.ok,
        finalPaneRestored: finalPane.restored,
      };
      if (!allBatchesOk) {
        const failed = batches.find((batch) => batch.ok !== true);
        metadata.failedBatch = {
          label: failed?.label ?? "unknown",
          diffs: failed?.validation?.diffs ?? failed?.paneDiffs ?? [],
          activeName: failed?.activeName ?? null,
          expectedActive: failed?.expectedActive ?? null,
          persisted: failed?.persisted?.checks ?? null,
          leaks: failed?.leaks ?? null,
        };
      }
      return metadata;
    } finally {
      if (hadOwnApply) host.applySidebarPreset = originalApply;
      else delete host.applySidebarPreset;
    }
  }

  globalThis.__omuxSidebarStress = { run: runStress };

  async function disablePlugin() {
    const pm = app.plugins;
    await pm.disablePlugin("omux");
    return { has: !!pm.plugins.omux };
  }

  async function enablePlugin() {
    const pm = app.plugins;
    const ok = await pm.enablePlugin("omux");
    return { ok, has: !!pm.plugins.omux };
  }

  globalThis.__omuxBench = {
    version: 1,
    runSample,
    waitForSettle,
    disablePlugin,
    enablePlugin,
  };
})();
