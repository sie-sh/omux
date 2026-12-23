// Self-contained renderer-side runtime. Loaded into Obsidian's renderer once per
// method process via `app.vault.adapter` files from Node. No Node/import access here.
(() => {
  "use strict";

  const BENCH_DIR = ".obsidian/omux-bench";
  const METHOD_PATH = `${BENCH_DIR}/method.js`;
  const RESULT_PATH = `${BENCH_DIR}/result.json`;
  const DEFAULT_MAX_FRAMES = 1500;
  const MAX_META_BYTES = 16384;

  function round(value, digits = 2) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function shortHash(input) {
    let h = 2166136261;
    const str = String(input);
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function errorInfo(err) {
    if (err === null || err === undefined) return null;
    if (typeof err === "string") return { name: "Error", message: err, stack: "" };
    const message = typeof err.message === "string" ? err.message : String(err);
    const name = typeof err.name === "string" ? err.name : "Error";
    const stack = typeof err.stack === "string" ? err.stack.split("\n").slice(0, 8).join("\n") : "";
    const code = typeof err.code === "string" ? err.code : undefined;
    return { name, message, stack, ...(code ? { code } : {}) };
  }

  function serializeMeta(value) {
    if (value === undefined || value === null) return null;
    try {
      const json = JSON.stringify(value);
      if (json === undefined) return null;
      if (json.length > MAX_META_BYTES) return { __truncated: true, type: typeof value, length: json.length };
      return JSON.parse(json);
    } catch (err) {
      return { __unserializable: true, type: typeof value, error: String(err?.message ?? err) };
    }
  }

  function deepClone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function leafId(leaf) {
    if (!leaf || typeof leaf !== "object") return "";
    return typeof leaf.id === "string" ? leaf.id : String(leaf.id ?? "");
  }

  function leafInfo(leaf) {
    let state = null;
    try { state = typeof leaf?.getViewState === "function" ? leaf.getViewState() : null; } catch { state = null; }
    let liveType = "";
    try { liveType = typeof leaf?.view?.getViewType === "function" ? leaf.view.getViewType() : ""; } catch { liveType = ""; }
    let viewState = null;
    try { viewState = typeof leaf?.view?.getState === "function" ? leaf.view.getState() : null; } catch { viewState = null; }
    const stateObj = state && typeof state === "object" && state.state && typeof state.state === "object" ? state.state : {};
    const viewStateObj = viewState && typeof viewState === "object" ? viewState : {};
    const file = typeof stateObj.file === "string"
      ? stateObj.file
      : (typeof viewStateObj.file === "string"
        ? viewStateObj.file
        : (typeof leaf?.view?.file?.path === "string" ? leaf.view.file.path : ""));
    const type = state && typeof state.type === "string" && state.type
      ? state.type
      : (liveType || "empty");
    return {
      type,
      file,
      liveType,
      deferred: !!leaf?.isDeferred,
      viewStateType: typeof state?.type === "string" ? state.type : "",
      viewStateFile: typeof stateObj.file === "string" ? stateObj.file : "",
    };
  }

  function isLiveLeaf(node) {
    return !!node && typeof node === "object" && (
      node.type === "leaf" ||
      (!Array.isArray(node.children) && ("view" in node || typeof node.getViewState === "function"))
    );
  }

  function liveChildren(node) {
    return node && Array.isArray(node.children) ? node.children : [];
  }

  function collectLiveLeaves(root) {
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
  }

  function mainRootEl(ws) {
    try {
      const root = ws.rootSplit;
      if (root?.containerEl) return root.containerEl;
      return ws.containerEl?.querySelector?.(".workspace-split.mod-root") ?? ws.containerEl ?? null;
    } catch {
      return null;
    }
  }

  function treeSummary(node, ws) {
    if (!node) return null;
    if (isLiveLeaf(node)) {
      const info = leafInfo(node);
      return {
        kind: "leaf",
        id: leafId(node),
        type: info.type,
        file: info.file,
        liveType: info.liveType,
        deferred: info.deferred,
        active: ws.activeLeaf === node,
        pinned: !!node.pinned,
      };
    }
    const kids = liveChildren(node);
    const kind = typeof node.type === "string" ? node.type : "container";
    const out = {
      kind,
      id: typeof node.id === "string" ? node.id : null,
      children: kids.map((child) => treeSummary(child, ws)),
    };
    if (kind === "tabs") {
      out.currentTab = typeof node.currentTab === "number" ? node.currentTab : null;
      out.stacked = !!(node.isStacked ?? node.stacked);
    } else {
      out.direction = typeof node.direction === "string" ? node.direction : null;
    }
    return out;
  }

  function treeSignature(node, ws) {
    if (!node) return "0";
    if (isLiveLeaf(node)) {
      const info = leafInfo(node);
      return `L(${leafId(node)}|${info.type}|${info.file}|${info.deferred ? "D" : "L"}${node.pinned ? "|P" : ""}${ws.activeLeaf === node ? "|*" : ""})`;
    }
    const kids = liveChildren(node);
    if (node.type === "tabs") {
      return `T(cur=${node.currentTab ?? -1},st=${node.isStacked ?? node.stacked ? 1 : 0})[${kids.map((k) => treeSignature(k, ws)).join(",")}]`;
    }
    return `S(${node.type ?? ""}|${node.direction ?? ""})[${kids.map((k) => treeSignature(k, ws)).join(",")}]`;
  }

  function createTokenState() {
    return {
      headerTokens: new WeakMap(),
      leafTokens: new WeakMap(),
      motionTokens: new WeakMap(),
      nextHeader: 1,
      nextLeaf: 1,
      nextMotion: 1,
    };
  }

  function headerToken(tokens, el) {
    if (!el || typeof el !== "object") return "";
    if (!tokens.headerTokens.has(el)) tokens.headerTokens.set(el, `h${tokens.nextHeader++}`);
    return tokens.headerTokens.get(el);
  }

  function leafContainerToken(tokens, el) {
    if (!el || typeof el !== "object") return "";
    if (!tokens.leafTokens.has(el)) tokens.leafTokens.set(el, `l${tokens.nextLeaf++}`);
    return tokens.leafTokens.get(el);
  }

  function motionToken(tokens, el) {
    if (!el || typeof el !== "object") return "";
    if (!tokens.motionTokens.has(el)) tokens.motionTokens.set(el, `g${tokens.nextMotion++}`);
    return tokens.motionTokens.get(el);
  }

  function isElementVisible(el) {
    if (!el) return false;
    try {
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
    } catch {
      return false;
    }
  }

  function mainDomElementCount(ws) {
    const root = mainRootEl(ws);
    if (!root) return 0;
    try { return 1 + root.querySelectorAll("*").length; } catch { return 0; }
  }

  function documentElementCount() {
    try { return document.getElementsByTagName("*").length; } catch { return 0; }
  }

  function viewportSnapshot(ws) {
    let rootRect = null;
    try {
      const rect = mainRootEl(ws)?.getBoundingClientRect?.();
      if (rect) rootRect = { x: round(rect.x, 1), y: round(rect.y, 1), width: round(rect.width, 1), height: round(rect.height, 1) };
    } catch {}
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
      rootRect,
    };
  }

  function readRendererCpuUsage() {
    try {
      if (typeof process !== "undefined" && typeof process.cpuUsage === "function") {
        return process.cpuUsage();
      }
    } catch {}
    return null;
  }

  function cpuDelta(start, end) {
    if (!start || !end) return { supported: false };
    const userUs = (end.user ?? 0) - (start.user ?? 0);
    const systemUs = (end.system ?? 0) - (start.system ?? 0);
    const totalUs = userUs + systemUs;
    return {
      supported: true,
      userMs: round(userUs / 1000, 3),
      systemMs: round(systemUs / 1000, 3),
      totalMs: round(totalUs / 1000, 3),
      userUs,
      systemUs,
      totalUs,
    };
  }

  function collectTabsNodes(root) {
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

  function emptyMutationBucket() {
    return {
      records: 0,
      addedElements: 0,
      removedElements: 0,
      attributeChanges: 0,
      characterDataChanges: 0,
    };
  }

  function sidebarSideForRecord(ws, record) {
    const leftRoot = ws.leftSplit?.containerEl ?? null;
    const rightRoot = ws.rightSplit?.containerEl ?? null;
    const elementSide = (el) => {
      if (!el || el.nodeType !== 1) return null;
      try {
        if (leftRoot && (el === leftRoot || leftRoot.contains(el))) return "left";
        if (rightRoot && (el === rightRoot || rightRoot.contains(el))) return "right";
        const dock = el.closest?.(".workspace-split.mod-sidedock") ?? (el.matches?.(".workspace-split.mod-sidedock") ? el : null);
        if (dock) {
          if (dock.classList.contains("mod-left-split") || dock.classList.contains("mod-primary-split")) return "left";
          if (dock.classList.contains("mod-right-split") || dock.classList.contains("mod-secondary-split")) return "right";
        }
      } catch {}
      return null;
    };
    const targetEl = record.target?.nodeType === 1 ? record.target : record.target?.parentElement;
    const direct = elementSide(targetEl);
    if (direct) return direct;
    if (record.type === "childList") {
      for (const node of [...(record.addedNodes ?? []), ...(record.removedNodes ?? [])]) {
        const side = elementSide(node);
        if (side) return side;
      }
    }
    return null;
  }

  /**
   * Reads one sidebar's live/DOM state into a raw capture (for identity/rect comparison) plus a
   * serializable summary. Read-only; a missing split returns exists:false without throwing.
   */
  function captureSidebarRaw(ws, side) {
    const split = sidebarRoot(ws, side);
    if (!split) return { exists: false, side, raw: null, summary: { exists: false, side } };
    const el = split.containerEl ?? null;
    const leaves = collectLiveLeaves(split);
    const leafEls = el ? Array.from(el.querySelectorAll(".workspace-leaf")) : [];
    const headerEls = el ? Array.from(el.querySelectorAll(".workspace-tab-header")) : [];
    const tabsNodes = collectTabsNodes(split);
    const activeHeaderEls = headerEls.filter((header) => header.classList.contains("is-active") || header.classList.contains("mod-active"));
    const leafInfoList = leaves.map((leaf) => {
      const info = leafInfo(leaf);
      const parent = leaf.parent;
      const children = Array.isArray(parent?.children) ? parent.children : [];
      const index = children.indexOf(leaf);
      return {
        id: leafId(leaf),
        type: info.type,
        file: info.file,
        active: ws.activeLeaf === leaf,
        selected: parent?.type === "tabs" ? parent.currentTab === index : true,
        headerClass: leaf.tabHeaderEl?.className ?? "",
        headerEl: leaf.tabHeaderEl ?? null,
        containerEl: leaf.containerEl ?? null,
      };
    });
    const rect = el?.getBoundingClientRect?.() ?? null;
    const tabsState = tabsNodes.map((tabs) => ({
      id: tabs.id ?? "",
      currentTab: typeof tabs.currentTab === "number" ? tabs.currentTab : null,
      stacked: !!(tabs.isStacked ?? tabs.stacked),
      leafIds: (Array.isArray(tabs.children) ? tabs.children : []).map(leafId),
    }));
    const summary = {
      exists: true,
      side,
      type: split.type ?? null,
      collapsed: split.collapsed === true,
      open: split.collapsed !== true,
      size: typeof split.size === "number" ? round(split.size, 2) : null,
      direction: split.direction ?? null,
      rect: rect ? {
        x: round(rect.x, 1),
        y: round(rect.y, 1),
        width: round(rect.width, 1),
        height: round(rect.height, 1),
      } : null,
      leafCount: leaves.length,
      headerCount: headerEls.length,
      leafContainerCount: leafEls.length,
      activeHeaderCount: activeHeaderEls.length,
      activeHeaderTexts: activeHeaderEls.map((header) => (header.textContent ?? "").trim().slice(0, 60)),
      leaves: leafInfoList.map(({ headerEl, containerEl, ...rest }) => rest),
      tabs: tabsState,
    };
    return {
      exists: true,
      side,
      summary,
      raw: {
        split,
        el,
        leafIds: leaves.map(leafId),
        leafEls: new Set(leafEls),
        headerEls: new Set(headerEls),
        leafElsByLeaf: new Map(leafInfoList.map((leaf) => [leaf.id, leaf.containerEl])),
        headerElsByLeaf: new Map(leafInfoList.map((leaf) => [leaf.id, leaf.headerEl])),
        activeHeaderEls: new Set(activeHeaderEls),
        tabsState,
      },
    };
  }

  function captureSidebarState(ws) {
    return { left: captureSidebarRaw(ws, "left"), right: captureSidebarRaw(ws, "right") };
  }

  function summarizeSidebarState(state) {
    return {
      left: state?.left?.summary ?? { exists: false, side: "left" },
      right: state?.right?.summary ?? { exists: false, side: "right" },
    };
  }

  function identityStats(initialSet, finalSet) {
    return {
      initial: initialSet.size,
      final: finalSet.size,
      reused: [...finalSet].filter((item) => initialSet.has(item)).length,
      created: [...finalSet].filter((item) => !initialSet.has(item)).length,
      removed: [...initialSet].filter((item) => !finalSet.has(item)).length,
    };
  }

  /**
   * Compares before/after sidebar raw captures for structural preservation: leaf/header/container
   * identity and order, active header/tabs, collapsed/open, size, and rounded rect (1.5px tolerance).
   * Pure; returns preserved=false on any structural or layout mismatch.
   */
  function compareSidebarSurface(before, after) {
    if (!before?.raw || !after?.raw) {
      const bothMissing = !before?.raw && !after?.raw;
      return {
        existsBefore: !!before?.raw,
        existsAfter: !!after?.raw,
        preserved: bothMissing,
        leaves: { initial: 0, final: 0, reused: 0, created: 0, removed: 0 },
        headers: { initial: 0, final: 0, reused: 0, created: 0, removed: 0 },
        leafContainers: { initial: 0, final: 0, reused: 0, created: 0, removed: 0 },
      };
    }
    const b = before.raw;
    const a = after.raw;
    const leafIdentity = identityStats(new Set(b.leafIds), new Set(a.leafIds));
    const leafContainers = identityStats(
      new Set([...b.leafElsByLeaf.values()].filter(Boolean)),
      new Set([...a.leafElsByLeaf.values()].filter(Boolean)),
    );
    const headers = identityStats(b.headerEls, a.headerEls);
    const leafOrderPreserved = arraysEqual(b.leafIds, a.leafIds);
    const activeHeaderPreserved = arraysEqual([...b.activeHeaderEls], [...a.activeHeaderEls]);
    const tabsPreserved = JSON.stringify(b.tabsState) === JSON.stringify(a.tabsState);
    const collapsedBefore = before.summary.collapsed;
    const collapsedAfter = after.summary.collapsed;
    const collapsedPreserved = collapsedBefore === collapsedAfter;
    const sizeBefore = before.summary.size;
    const sizeAfter = after.summary.size;
    const sizePreserved = sizeBefore == null && sizeAfter == null
      ? true
      : Math.abs((sizeBefore ?? 0) - (sizeAfter ?? 0)) <= 1;
    const rectBefore = before.summary.rect;
    const rectAfter = after.summary.rect;
    const dimensionsPreserved = !rectBefore && !rectAfter
      ? true
      : !!rectBefore && !!rectAfter && ["x", "y", "width", "height"].every((key) => Math.abs(rectBefore[key] - rectAfter[key]) <= 1.5);
    const preserved = leafOrderPreserved &&
      leafIdentity.created === 0 && leafIdentity.removed === 0 &&
      leafContainers.created === 0 && leafContainers.removed === 0 &&
      headers.created === 0 && headers.removed === 0 &&
      activeHeaderPreserved && tabsPreserved && collapsedPreserved && sizePreserved && dimensionsPreserved;
    return {
      existsBefore: true,
      existsAfter: true,
      preserved,
      leafOrderPreserved,
      activeHeaderPreserved,
      tabsPreserved,
      collapsedPreserved,
      sizePreserved,
      dimensionsPreserved,
      leaves: leafIdentity,
      headers,
      leafContainers,
      addedLeafIds: a.leafIds.filter((id) => !b.leafIds.includes(id)),
      removedLeafIds: b.leafIds.filter((id) => !a.leafIds.includes(id)),
      collapsedBefore,
      collapsedAfter,
      sizeBefore,
      sizeAfter,
      rectBefore,
      rectAfter,
    };
  }

  function compareSidebars(beforeState, afterState, sidebarMutations) {
    const left = compareSidebarSurface(beforeState?.left, afterState?.left);
    const right = compareSidebarSurface(beforeState?.right, afterState?.right);
    return {
      left,
      right,
      preserved: left.preserved === true && right.preserved === true,
      mutations: sidebarMutations ?? null,
    };
  }

  function captureHookSnapshot(ws, appInstance) {
    const entries = [];
    const add = (label, target, names) => {
      if (!target) return;
      for (const name of names) {
        let hadOwn = false;
        let value;
        try {
          hadOwn = Object.prototype.hasOwnProperty.call(target, name);
          value = target[name];
        } catch {}
        entries.push({ label: `${label}.${name}`, target, name, hadOwn, value });
      }
    };
    const root = mainRootEl(ws) ?? document.documentElement;
    add("scrollTo", findMethodOwner(root, "scrollTo"), ["scrollTo"]);
    add("scrollIntoView", findMethodOwner(root, "scrollIntoView"), ["scrollIntoView"]);
    add("animate", findMethodOwner(root, "animate"), ["animate"]);
    add("app", appInstance, ["disableCssTransition", "enableCssTransition"]);
    add("workspace", ws ?? appInstance?.workspace, ["changeLayout", "setActiveLeaf", "revealLeaf", "getLayout", "requestSaveLayout"]);
    const tabs = collectTabsNodes(ws?.rootSplit)[0] ?? null;
    if (tabs) {
      const tabsOwner = findMethodOwner(tabs, "scrollIntoView");
      add("tabs", tabsOwner, ["scrollIntoView", "updateTabDisplay", "selectTabIndex", "setStacked"]);
    }
    const leaf = collectLiveLeaves(ws?.rootSplit)[0] ?? null;
    if (leaf) {
      const leafOwner = findMethodOwner(leaf, "setViewState");
      add("leaf", leafOwner, ["setViewState", "detach"]);
    }
    return entries;
  }

  function diffHookSnapshot(before, after) {
    const afterMap = new Map((after ?? []).map((entry) => [entry.label, entry]));
    const changed = [];
    for (const entry of before ?? []) {
      const next = afterMap.get(entry.label);
      if (!next) {
        changed.push(`${entry.label}:missing`);
        continue;
      }
      if (next.hadOwn !== entry.hadOwn || next.value !== entry.value) changed.push(entry.label);
    }
    return changed;
  }

  function appContainerSnapshot() {
    const el = document.querySelector(".app-container");
    if (!el) return { exists: false, className: "", noTransition: false };
    return {
      exists: true,
      className: String(el.className ?? ""),
      noTransition: el.classList.contains("no-transition"),
    };
  }

  function parseAnimationDurationMs(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (trimmed.endsWith("ms")) return Number.parseFloat(trimmed) || 0;
    if (trimmed.endsWith("s")) return (Number.parseFloat(trimmed) || 0) * 1000;
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /**
   * Snapshots document.getAnimations() affecting the main root: counts running/finite/WAAPI/CSS
   * animations and a bounded item list. Read-only; unsupported APIs yield { supported:false }.
   */
  function runningAnimationsSnapshot(ws) {
    const root = mainRootEl(ws);
    const out = {
      supported: false,
      total: 0,
      running: 0,
      finiteRunning: 0,
      waapiRunning: 0,
      cssAnimationRunning: 0,
      cssTransitionRunning: 0,
      finiteTotal: 0,
      infiniteTotal: 0,
      items: [],
    };
    if (!root) return out;
    let list = [];
    try {
      if (typeof document.getAnimations === "function") {
        list = document.getAnimations();
      } else if (typeof root.getAnimations === "function") {
        list = root.getAnimations({ subtree: true });
      } else {
        return out;
      }
      out.supported = true;
    } catch {
      return out;
    }
    for (const animation of list) {
      let target = null;
      try { target = animation?.effect?.target ?? null; } catch {}
      if (!target || (target !== root && !root.contains(target))) continue;
      out.total += 1;
      const ctor = animation?.constructor?.name ?? "";
      let timing = null;
      try { timing = animation?.effect?.getComputedTiming?.() ?? null; } catch {}
      const endTime = timing?.endTime;
      const finite = typeof endTime === "number" && Number.isFinite(endTime);
      if (finite) out.finiteTotal += 1;
      else out.infiniteTotal += 1;
      const running = animation?.playState === "running" || animation?.playState === "pending";
      if (!running) continue;
      out.running += 1;
      if (finite) out.finiteRunning += 1;
      if (ctor === "CSSAnimation") out.cssAnimationRunning += 1;
      else if (ctor === "CSSTransition") out.cssTransitionRunning += 1;
      else out.waapiRunning += 1;
      if (out.items.length < 20) {
        out.items.push({
          type: ctor || "Animation",
          playState: animation.playState,
          targetClass: String(target.className ?? target.tagName ?? "").slice(0, 80),
          durationMs: typeof timing?.duration === "number" ? round(timing.duration, 2) : null,
          endTime: typeof endTime === "number" && Number.isFinite(endTime) ? round(endTime, 2) : null,
          name: animation.animationName ?? animation.transitionProperty ?? "",
        });
      }
    }
    return out;
  }

  /** Reads file, selection/cursor/ephemeral state, and scroll metrics from a leaf; read-only, nulls on unavailable APIs. */
  function readEditorState(leaf) {
    const view = leaf?.view ?? null;
    const editor = view?.editor ?? null;
    const scroller = leaf?.containerEl?.querySelector?.(".cm-scroller") ?? null;
    let selection = null;
    let ephemeral = null;
    let lineCount = null;
    let cursor = null;
    try { if (typeof editor?.getSelection === "function") selection = editor.getSelection(); } catch {}
    try { if (typeof leaf?.getEphemeralState === "function") ephemeral = leaf.getEphemeralState(); } catch {}
    try { if (typeof editor?.getCursor === "function") cursor = editor.getCursor(); } catch {}
    try { if (typeof editor?.lineCount === "function") lineCount = editor.lineCount(); } catch {}
    let scrollTop = null;
    let scrollHeight = null;
    let clientHeight = null;
    if (scroller) {
      scrollTop = Number.isFinite(scroller.scrollTop) ? round(scroller.scrollTop, 2) : null;
      scrollHeight = Number.isFinite(scroller.scrollHeight) ? scroller.scrollHeight : null;
      clientHeight = Number.isFinite(scroller.clientHeight) ? scroller.clientHeight : null;
    }
    return {
      leafId: leafId(leaf),
      file: leaf?.getViewState?.()?.state?.file ?? leaf?.view?.file?.path ?? null,
      viewType: view?.getViewType?.() ?? null,
      editor: !!editor,
      lineCount,
      cursor,
      selection,
      ephemeralCursor: ephemeral?.cursor ?? null,
      scrollTop,
      scrollHeight,
      clientHeight,
      scrollMax: scrollTop != null && scrollHeight != null && clientHeight != null ? Math.max(0, scrollHeight - clientHeight) : null,
    };
  }

  function findFileExplorerLeaf(ws) {
    const leaves = [];
    for (const side of ["left", "right"]) {
      const split = sidebarRoot(ws, side);
      if (split) for (const leaf of collectLiveLeaves(split)) leaves.push({ side, leaf });
    }
    for (const entry of leaves) {
      try {
        if (entry.leaf?.view?.getViewType?.() === "file-explorer") return entry;
      } catch {}
    }
    return null;
  }

  function readFileExplorerState(ws) {
    const found = findFileExplorerLeaf(ws);
    if (!found) return { applicable: false, reason: "no file-explorer leaf" };
    const { side, leaf } = found;
    const view = leaf.view;
    const scroller = leaf.containerEl?.querySelector?.(".nav-files-container") ?? view?.navFileContainerEl ?? null;
    const fileItems = view?.fileItems && typeof view.fileItems === "object" ? view.fileItems : {};
    const expandedFolders = [];
    let folderCount = 0;
    for (const [itemPath, item] of Object.entries(fileItems)) {
      if (item?.collapsible === true) {
        folderCount += 1;
        if (item.collapsed === false) expandedFolders.push(itemPath);
      }
    }
    expandedFolders.sort();
    return {
      applicable: true,
      side,
      leafId: leafId(leaf),
      fileExplorerReady: view?.ready !== false,
      scrollTop: scroller && Number.isFinite(scroller.scrollTop) ? round(scroller.scrollTop, 2) : null,
      scrollHeight: scroller && Number.isFinite(scroller.scrollHeight) ? scroller.scrollHeight : null,
      clientHeight: scroller && Number.isFinite(scroller.clientHeight) ? scroller.clientHeight : null,
      scrollMax: scroller && Number.isFinite(scroller.scrollHeight) && Number.isFinite(scroller.clientHeight) ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : null,
      expandedFolders,
      folderCount,
      fileItemCount: Object.keys(fileItems).length,
    };
  }

  function capturePaneStateSnapshot(ws) {
    return {
      main: readEditorState(ws.activeLeaf),
      fileExplorer: readFileExplorerState(ws),
    };
  }

  /**
   * Pre-sample pane baseline: selects a deterministic non-empty line/range, waits for CodeMirror's
   * cursor reveal to settle, then imposes explicit editor and file-explorer scroll positions.
   * Waits frames and returns the post-setup expected snapshot + applicability. Only scroll/selection
   * state is changed; missing markdown/explorer views are recorded as non-applicable, never errors.
   */
  async function setupPaneState(ws) {
    const leaf = ws.activeLeaf;
    const setup = {
      attempted: true,
      mainApplicable: false,
      mainScrollable: false,
      fileExplorerApplicable: false,
    };
    const view = leaf?.view ?? null;
    const editor = view?.editor ?? null;
    const scroller = leaf?.containerEl?.querySelector?.(".cm-scroller") ?? null;
    if (view?.getViewType?.() === "markdown" && editor && scroller) {
      setup.mainApplicable = true;
      let lineCount = 1;
      try { if (typeof editor.lineCount === "function") lineCount = Math.max(1, editor.lineCount()); } catch {}
      let line = Math.min(Math.max(1, Math.floor(lineCount * 0.35)), Math.max(0, lineCount - 1));
      let lineText = "";
      const readLine = (candidate) => {
        try { return typeof editor.getLine === "function" ? editor.getLine(candidate) ?? "" : ""; } catch { return ""; }
      };
      lineText = readLine(line);
      if (!lineText) {
        for (let delta = 1; delta <= 20 && !lineText; delta += 1) {
          const next = line + delta;
          if (next >= lineCount) break;
          lineText = readLine(next);
          if (lineText) line = next;
        }
      }
      const fromCh = Math.min(4, Math.max(0, lineText.length));
      const toCh = Math.min(Math.max(fromCh + 3, 6), Math.max(fromCh, lineText.length));
      try {
        if (typeof editor.setSelection === "function") editor.setSelection({ line, ch: fromCh }, { line, ch: toCh });
        else if (typeof editor.setCursor === "function") editor.setCursor({ line, ch: fromCh });
      } catch {}
      // CodeMirror reveals the cursor into view asynchronously; settle that before
      // imposing the explicit scroll position we expect to survive the round trip.
      await waitFrame(80);
      await waitFrame(80);
      const maxScroll = Math.max(0, (scroller.scrollHeight ?? 0) - (scroller.clientHeight ?? 0));
      setup.mainScrollable = maxScroll > 0;
      const targetScrollTop = maxScroll > 0 ? Math.min(420, Math.max(1, Math.round(maxScroll * 0.25))) : 0;
      setup.targetScrollTop = targetScrollTop;
      setup.targetSelection = { from: { line, ch: fromCh }, to: { line, ch: toCh } };
      try { scroller.scrollTop = targetScrollTop; } catch {}
      await waitFrame(80);
      try { scroller.scrollTop = targetScrollTop; } catch {}
    }
    const fe = findFileExplorerLeaf(ws);
    if (fe) {
      const feScroller = fe.leaf.containerEl?.querySelector?.(".nav-files-container") ?? fe.leaf.view?.navFileContainerEl ?? null;
      if (feScroller) {
        setup.fileExplorerApplicable = true;
        const maxScroll = Math.max(0, (feScroller.scrollHeight ?? 0) - (feScroller.clientHeight ?? 0));
        setup.fileExplorerScrollable = maxScroll > 0;
        const targetScrollTop = maxScroll > 0 ? Math.min(240, Math.max(1, Math.round(maxScroll * 0.35))) : 0;
        setup.fileExplorerTargetScrollTop = targetScrollTop;
        try { feScroller.scrollTop = targetScrollTop; } catch {}
      }
    }
    await waitFrame(80);
    await waitFrame(80);
    const expected = capturePaneStateSnapshot(ws);
    return {
      ...setup,
      expected,
      mainScrollable: setup.mainApplicable ? (expected.main.scrollMax ?? 0) > 0 : false,
      fileExplorerScrollable: setup.fileExplorerApplicable ? (expected.fileExplorer.scrollMax ?? 0) > 0 : false,
    };
  }

  function cursorEqual(a, b) {
    if (!a || !b) return a === b;
    const aFrom = a.from ?? a;
    const bFrom = b.from ?? b;
    const aTo = a.to ?? a;
    const bTo = b.to ?? b;
    return !!aFrom && !!bFrom && !!aTo && !!bTo &&
      aFrom.line === bFrom.line && aFrom.ch === bFrom.ch &&
      aTo.line === bTo.line && aTo.ch === bTo.ch;
  }

  /**
   * Compares the post-sequence pane snapshot against the setup baseline (file, editor scroll within
   * 2px, cursor equality, explorer scroll within 2px, expanded folders). Pure; non-applicable
   * criteria are null and excluded from `restored`.
   */
  function comparePaneState(setup, actual) {
    if (!setup) return { applied: false, restored: null };
    const expected = setup.expected ?? {};
    const expMain = expected.main ?? {};
    const actMain = actual?.main ?? {};
    const expFe = expected.fileExplorer ?? {};
    const actFe = actual?.fileExplorer ?? {};
    const mainFileMatches = !!expMain.file && expMain.file === actMain.file;
    const mainScrollApplicable = setup.mainApplicable === true && setup.mainScrollable === true;
    const mainScrollRestored = mainScrollApplicable
      ? mainFileMatches && expMain.scrollTop != null && actMain.scrollTop != null && Math.abs(actMain.scrollTop - expMain.scrollTop) <= 2
      : null;
    const mainCursorApplicable = setup.mainApplicable === true;
    const expCursor = expMain.ephemeralCursor ?? expMain.selection ?? null;
    const actCursor = actMain.ephemeralCursor ?? actMain.selection ?? null;
    const mainCursorRestored = mainCursorApplicable
      ? mainFileMatches && cursorEqual(expCursor, actCursor)
      : null;
    const feScrollApplicable = setup.fileExplorerApplicable === true && setup.fileExplorerScrollable === true;
    const feScrollRestored = feScrollApplicable
      ? expFe.scrollTop != null && actFe.scrollTop != null && Math.abs(actFe.scrollTop - expFe.scrollTop) <= 2
      : null;
    const feFoldersApplicable = setup.fileExplorerApplicable === true;
    const feFoldersRestored = feFoldersApplicable
      ? JSON.stringify(expFe.expandedFolders ?? []) === JSON.stringify(actFe.expandedFolders ?? [])
      : null;
    const checks = [];
    if (mainScrollApplicable) checks.push(mainScrollRestored === true);
    if (mainCursorApplicable) checks.push(mainCursorRestored === true);
    if (feScrollApplicable) checks.push(feScrollRestored === true);
    if (feFoldersApplicable) checks.push(feFoldersRestored === true);
    const applicable = checks.length > 0;
    return {
      applied: true,
      applicable,
      restored: applicable ? checks.every(Boolean) : null,
      main: {
        applicable: setup.mainApplicable === true,
        file: expMain.file,
        fileAfter: actMain.file,
        scrollable: setup.mainScrollable === true,
        targetScrollTop: setup.targetScrollTop ?? null,
        expectedScrollTop: expMain.scrollTop ?? null,
        actualScrollTop: actMain.scrollTop ?? null,
        scrollRestored: mainScrollRestored,
        targetSelection: setup.targetSelection ?? null,
        expectedCursor: expCursor,
        actualCursor: actCursor,
        cursorRestored: mainCursorRestored,
      },
      fileExplorer: {
        applicable: setup.fileExplorerApplicable === true,
        scrollable: setup.fileExplorerScrollable === true,
        targetScrollTop: setup.fileExplorerTargetScrollTop ?? null,
        expectedScrollTop: expFe.scrollTop ?? null,
        actualScrollTop: actFe.scrollTop ?? null,
        scrollRestored: feScrollRestored,
        expectedExpandedFolders: expFe.expandedFolders ?? [],
        actualExpandedFolders: actFe.expandedFolders ?? [],
        foldersRestored: feFoldersRestored,
      },
    };
  }

  function rectOf(el) {
    try {
      const rect = el.getBoundingClientRect();
      return [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
    } catch {
      return [0, 0, 0, 0];
    }
  }

  function domVisual(ws, tokens) {
    const root = mainRootEl(ws);
    if (!root) return { sig: "DOM(0)", headers: [], leaves: [] };
    const headerEls = Array.from(root.querySelectorAll(".workspace-tab-header"));
    const leafEls = Array.from(root.querySelectorAll(".workspace-leaf"));
    const headers = headerEls.map((el) => {
      const cls = el.classList;
      const flags = `${cls.contains("mod-active") ? "A" : ""}${cls.contains("is-active") ? "I" : ""}${cls.contains("mod-cta") ? "C" : ""}`;
      const text = (el.textContent ?? "").trim().slice(0, 60);
      return { token: headerToken(tokens, el), flags, text, rect: rectOf(el) };
    });
    const leaves = leafEls.map((el) => {
      const cls = el.classList;
      const flags = `${cls.contains("mod-active") ? "A" : ""}${cls.contains("is-active") ? "I" : ""}`;
      const visible = isElementVisible(el);
      return { token: leafContainerToken(tokens, el), flags, visible, rect: rectOf(el) };
    });
    const sig = `H[${headers.map((h) => `${h.token}:${h.flags}:${h.text}:${h.rect.join("/")}`).join(",")}]|L[${leaves.map((l) => `${l.token}:${l.flags}:${l.visible ? "V" : "H"}:${l.rect.join("/")}`).join(",")}]`;
    return { sig, headers, leaves };
  }

  function focusInfo(ws) {
    const ae = document.activeElement;
    if (!ae) return { sig: "F(0)", inMain: false, inActiveLeaf: false, tag: "", cls: "", focusedLeafId: "", isBody: false };
    const root = mainRootEl(ws);
    const inMain = !!root && root.contains(ae);
    const active = ws.activeLeaf;
    const inActiveLeaf = !!active?.containerEl && active.containerEl.contains(ae);
    let focusedLeafId = "";
    for (const leaf of collectLiveLeaves(ws.rootSplit)) {
      if (leaf.containerEl?.contains?.(ae)) {
        focusedLeafId = leafId(leaf);
        break;
      }
    }
    const tag = ae.tagName || "";
    const cls = String(ae.className || "").trim().slice(0, 80);
    const isBody = ae === document.body;
    return {
      sig: `F(${inMain ? 1 : 0}|${inActiveLeaf ? 1 : 0}|${focusedLeafId}|${tag}|${cls})`,
      inMain,
      inActiveLeaf,
      tag,
      cls,
      focusedLeafId,
      isBody,
    };
  }

  function composeSignature(ws, liveSig, domSig, focusSig) {
    return `T:${liveSig}|A:${leafId(ws.activeLeaf)}|G:${ws.activeTabGroup?.id ?? ""}|${domSig}|${focusSig}`;
  }

  function treeContentSig(node, ws) {
    if (!node) return "0";
    if (isLiveLeaf(node)) {
      const info = leafInfo(node);
      return `L(${info.type}|${info.file})`;
    }
    const kids = liveChildren(node);
    if (node.type === "tabs") {
      return `T(st=${node.isStacked ?? node.stacked ? 1 : 0})[${kids.map((k) => treeContentSig(k, ws)).join(",")}]`;
    }
    return `S(${node.direction ?? ""})[${kids.map((k) => treeContentSig(k, ws)).join(",")}]`;
  }

  function expectedContentSig(tree) {
    if (!tree) return "0";
    if (tree.kind === "leaf") return `L(${tree.type}|${tree.file})`;
    if (tree.kind === "tabs") return `T(st=${tree.stacked ? 1 : 0})[${(tree.children ?? []).map(expectedContentSig).join(",")}]`;
    return `S(${tree.direction ?? ""})[${(tree.children ?? []).map(expectedContentSig).join(",")}]`;
  }

  const MOTION_SELECTOR = ".workspace-tabs, .workspace-tab-container, .workspace-tab-header-container, .workspace-tab-header, .workspace-tab-header-inner";

  function rawRect(el) {
    try {
      const rect = el.getBoundingClientRect();
      return [rect.x, rect.y, rect.width, rect.height];
    } catch {
      return [0, 0, 0, 0];
    }
  }

  function computedTransform(el) {
    try {
      const style = window.getComputedStyle(el);
      return style.transform || style.webkitTransform || "none";
    } catch {
      return "none";
    }
  }

  function readMotionState(ws, tokens) {
    const state = { geometry: new Map(), scroll: new Map(), transform: new Map() };
    const root = mainRootEl(ws);
    if (!root) return state;
    let els = [];
    try { els = Array.from(root.querySelectorAll(MOTION_SELECTOR)); } catch {}
    for (const el of els) {
      const token = motionToken(tokens, el);
      state.geometry.set(token, rawRect(el));
      state.scroll.set(token, [el.scrollLeft ?? 0, el.scrollTop ?? 0]);
      state.transform.set(token, computedTransform(el));
    }
    return state;
  }

  /**
   * Computes per-frame tab/header strip geometry, scroll, and transform deltas against the previous
   * motion snapshot. Pure; a missing previous frame yields zero changes and never mutates snapshots.
   */
  function diffMotionState(previous, next) {
    const out = {
      geometry: { changedCount: 0, maxDelta: 0, totalDelta: 0 },
      scroll: { changes: 0, leftChanges: 0, topChanges: 0, totalAbsDelta: 0, maxAbsDelta: 0 },
      transform: { changes: 0 },
    };
    if (previous) {
      for (const [token, rect] of next.geometry) {
        const old = previous.geometry.get(token);
        if (!old) continue;
        let maxDelta = 0;
        let total = 0;
        for (let i = 0; i < 4; i += 1) {
          const delta = Math.abs(rect[i] - old[i]);
          if (delta > maxDelta) maxDelta = delta;
          total += delta;
        }
        if (maxDelta > 0.05) {
          out.geometry.changedCount += 1;
          out.geometry.totalDelta += total;
          if (maxDelta > out.geometry.maxDelta) out.geometry.maxDelta = maxDelta;
        }
      }
      for (const [token, scroll] of next.scroll) {
        const old = previous.scroll.get(token);
        if (!old) continue;
        const deltaLeft = Math.abs(scroll[0] - old[0]);
        const deltaTop = Math.abs(scroll[1] - old[1]);
        if (deltaLeft > 0.01) {
          out.scroll.changes += 1;
          out.scroll.leftChanges += 1;
          out.scroll.totalAbsDelta += deltaLeft;
          if (deltaLeft > out.scroll.maxAbsDelta) out.scroll.maxAbsDelta = deltaLeft;
        }
        if (deltaTop > 0.01) {
          out.scroll.changes += 1;
          out.scroll.topChanges += 1;
          out.scroll.totalAbsDelta += deltaTop;
          if (deltaTop > out.scroll.maxAbsDelta) out.scroll.maxAbsDelta = deltaTop;
        }
      }
      for (const [token, transform] of next.transform) {
        const old = previous.transform.get(token);
        if (old !== undefined && old !== transform) out.transform.changes += 1;
      }
    }
    return out;
  }

  function captureFrame(ws, tokens) {
    try {
      const liveSig = treeSignature(ws.rootSplit, ws);
      const dom = domVisual(ws, tokens);
      const focus = focusInfo(ws);
      const sig = composeSignature(ws, liveSig, dom.sig, focus.sig);
      return {
        sig,
        hash: shortHash(sig),
        leafIds: collectLiveLeaves(ws.rootSplit).map(leafId),
      };
    } catch (err) {
      const sig = `ERR:${err?.message ?? err}`;
      return { sig, hash: shortHash(sig), leafIds: [], error: String(err?.message ?? err) };
    }
  }

  /**
   * Captures one observational rAF frame: composed signature, live leaves, visible DOM headers/leaves,
   * focus, motion deltas, and active-model expectations. Read-only; unexpected errors are returned in
   * `frame.error` with fallback fields so observation can continue without breaking the switch.
   */
  function captureDetailedFrame(ws, tokens, previousMotion) {
    try {
      const root = mainRootEl(ws);
      const liveLeaves = collectLiveLeaves(ws.rootSplit);
      const dom = domVisual(ws, tokens);
      const focus = focusInfo(ws);
      const liveSig = treeSignature(ws.rootSplit, ws);
      const sig = composeSignature(ws, liveSig, dom.sig, focus.sig);
      const leafInfoList = liveLeaves.map((leaf) => {
        const info = leafInfo(leaf);
        const parent = leaf.parent;
        const parentChildren = Array.isArray(parent?.children) ? parent.children : [];
        const indexInParent = parentChildren.indexOf(leaf);
        const selected = parent?.type === "tabs" ? parent.currentTab === indexInParent : true;
        return {
          id: leafId(leaf),
          type: info.type,
          file: info.file,
          liveType: info.liveType,
          deferred: info.deferred,
          active: ws.activeLeaf === leaf,
          selected,
          headerToken: leaf.tabHeaderEl ? headerToken(tokens, leaf.tabHeaderEl) : "",
          containerToken: leaf.containerEl ? leafContainerToken(tokens, leaf.containerEl) : "",
        };
      });
      const leafHeaderTokens = leafInfoList.map((leaf) => leaf.headerToken);
      const leafContainerTokens = leafInfoList.map((leaf) => leaf.containerToken);
      const domHeaderTokens = dom.headers.map((header) => header.token);
      const domLeafTokens = dom.leaves.map((leafEl) => leafEl.token);
      const headerOrderMatch = arraysEqual(leafHeaderTokens, domHeaderTokens);
      const headerCountMatch = dom.headers.length === liveLeaves.length;
      const leafOrderMatch = arraysEqual(leafContainerTokens, domLeafTokens);
      const leafCountMatch = dom.leaves.length === liveLeaves.length;
      const liveHeaderSet = new Set(leafHeaderTokens.filter(Boolean));
      const liveContainerSet = new Set(leafContainerTokens.filter(Boolean));
      const orphanHeaderCount = dom.headers.filter((header) => !liveHeaderSet.has(header.token)).length;
      const orphanLeafContainerCount = dom.leaves.filter((leafEl) => !liveContainerSet.has(leafEl.token)).length;
      const missingLiveHeaderCount = leafHeaderTokens.filter((token) => !token).length;
      const liveHeaderDuplicates = leafHeaderTokens.length - liveHeaderSet.size;
      const headerTextCounts = new Map();
      for (const header of dom.headers) {
        if (!header.text) continue;
        headerTextCounts.set(header.text, (headerTextCounts.get(header.text) ?? 0) + 1);
      }
      let duplicateHeaderTextCount = 0;
      for (const count of headerTextCounts.values()) if (count > 1) duplicateHeaderTextCount += count - 1;
      const duplicateHeader = orphanHeaderCount > 0 || duplicateHeaderTextCount > 0 || liveHeaderDuplicates > 0;

      const liveByContainerToken = new Map(leafInfoList.map((leaf) => [leaf.containerToken, leaf]));
      const visibleLeafSigs = [];
      let visibleLeafCount = 0;
      let visibleOrphanContainerCount = 0;
      for (const leafEl of dom.leaves) {
        if (!leafEl.visible) continue;
        visibleLeafCount += 1;
        const live = liveByContainerToken.get(leafEl.token);
        if (live) visibleLeafSigs.push(`${live.type}|${live.file}`);
        else visibleOrphanContainerCount += 1;
      }
      const activeLeaf = ws.activeLeaf;
      const activeIndex = activeLeaf ? liveLeaves.indexOf(activeLeaf) : -1;
      const activeInMain = activeIndex >= 0;
      const activeParent = activeLeaf?.parent;
      const activeParentChildren = Array.isArray(activeParent?.children) ? activeParent.children : [];
      const activeIndexInParent = activeLeaf ? activeParentChildren.indexOf(activeLeaf) : -1;
      const tabSelected = !activeInMain ? false : (activeParent?.type === "tabs" ? activeParent.currentTab === activeIndexInParent : true);
      const groupMatch = !activeInMain ? false : (activeParent?.type === "tabs" ? ws.activeTabGroup === activeParent : true);
      const activeInfo = activeLeaf ? leafInfo(activeLeaf) : null;
      const activeSig = activeInfo ? `${activeInfo.type}|${activeInfo.file}` : null;
      const activeModelOk = activeInMain && tabSelected && groupMatch;
      const activeContainerToken = activeLeaf?.containerEl ? leafContainerToken(tokens, activeLeaf.containerEl) : "";
      const activeHeaderToken = activeLeaf?.tabHeaderEl ? headerToken(tokens, activeLeaf.tabHeaderEl) : "";
      const domActiveLeafContainers = dom.leaves.filter((leafEl) => leafEl.flags.includes("A"));
      const activeContainerOk = !!activeContainerToken && domActiveLeafContainers.length === 1 && domActiveLeafContainers[0].token === activeContainerToken;
      const headerByToken = new Map(dom.headers.map((header) => [header.token, header]));
      const activeHeader = activeHeaderToken ? headerByToken.get(activeHeaderToken) : null;
      const activeHeaderOk = !!activeHeader && activeHeader.flags.includes("A") && activeHeader.flags.includes("I");
      let selectedHeaderMismatchCount = 0;
      for (let index = 0; index < leafInfoList.length; index += 1) {
        const leaf = leafInfoList[index];
        const header = leaf.headerToken ? headerByToken.get(leaf.headerToken) : null;
        const actualSelected = !!(header && header.flags.includes("I"));
        if (actualSelected !== leaf.selected) selectedHeaderMismatchCount += 1;
        const actualModActive = !!(header && header.flags.includes("A"));
        if (index === activeIndex) {
          if (!actualModActive) selectedHeaderMismatchCount += 1;
        } else if (actualModActive) {
          selectedHeaderMismatchCount += 1;
        }
      }
      const activeDomOk = activeContainerOk && activeHeaderOk && selectedHeaderMismatchCount === 0;

      const motionNext = readMotionState(ws, tokens);
      const motion = diffMotionState(previousMotion, motionNext);

      const emptyMain = !root || liveLeaves.length === 0 || dom.leaves.length === 0;
      const zeroVisibleLeaf = visibleLeafCount === 0;
      const headerMismatch = !headerOrderMatch || !headerCountMatch;
      const leafMismatch = !leafOrderMatch || !leafCountMatch || orphanLeafContainerCount > 0;

      return {
        sig,
        hash: shortHash(sig),
        leafIds: liveLeaves.map(leafId),
        leafSeq: leafInfoList.map((leaf) => `${leaf.type}|${leaf.file}`),
        contentSig: treeContentSig(ws.rootSplit, ws),
        liveLeaves: leafInfoList,
        dom,
        focus,
        headerCountMatch,
        headerOrderMatch,
        leafCountMatch,
        leafOrderMatch,
        orphanHeaderCount,
        orphanLeafContainerCount,
        missingLiveHeaderCount,
        duplicateHeaderTextCount,
        duplicateHeader,
        visibleLeafCount,
        visibleLeafSigs,
        visibleOrphanContainerCount,
        active: {
          id: leafId(activeLeaf),
          inMain: activeInMain,
          sig: activeSig,
          tabSelected,
          groupMatch,
          modelOk: activeModelOk,
          domOk: activeDomOk,
          containerOk: activeContainerOk,
          headerOk: activeHeaderOk,
          selectedHeaderMismatchCount,
        },
        motion,
        motionNext,
        emptyMain,
        zeroVisibleLeaf,
        headerMismatch,
        leafMismatch,
      };
    } catch (err) {
      const sig = `ERR:${err?.message ?? err}`;
      return {
        sig,
        hash: shortHash(sig),
        leafIds: [],
        leafSeq: [],
        contentSig: "ERR",
        liveLeaves: [],
        dom: { sig: "ERR", headers: [], leaves: [] },
        focus: focusInfo(ws),
        headerCountMatch: false,
        headerOrderMatch: false,
        leafCountMatch: false,
        leafOrderMatch: false,
        orphanHeaderCount: 0,
        orphanLeafContainerCount: 0,
        missingLiveHeaderCount: 0,
        duplicateHeaderTextCount: 0,
        duplicateHeader: false,
        visibleLeafCount: 0,
        visibleLeafSigs: [],
        visibleOrphanContainerCount: 0,
        active: { id: "", inMain: false, sig: null, tabSelected: false, groupMatch: false, modelOk: false, domOk: false, containerOk: false, headerOk: false, selectedHeaderMismatchCount: 0 },
        motion: { geometry: { changedCount: 0, maxDelta: 0, totalDelta: 0 }, scroll: { changes: 0, leftChanges: 0, topChanges: 0, totalAbsDelta: 0, maxAbsDelta: 0 }, transform: { changes: 0 } },
        motionNext: previousMotion,
        emptyMain: true,
        zeroVisibleLeaf: true,
        headerMismatch: true,
        leafMismatch: true,
        error: String(err?.message ?? err),
      };
    }
  }

  /**
   * Captures live main tree/leaves/focus/DOM/sidebar signatures for validation and churn; returns a
   * JSON-safe snapshot. Read-only; unexpected errors are returned in `snapshot.error` with minimal fallback.
   */
  function captureSnapshot(ws, tokens) {
    let error = null;
    try {
      const root = ws.rootSplit;
      const liveLeaves = collectLiveLeaves(root);
      const dom = domVisual(ws, tokens);
      const leaves = liveLeaves.map((leaf) => {
        const info = leafInfo(leaf);
        return {
          id: leafId(leaf),
          type: info.type,
          file: info.file,
          liveType: info.liveType,
          deferred: info.deferred,
          active: ws.activeLeaf === leaf,
          pinned: !!leaf.pinned,
          headerToken: leaf.tabHeaderEl ? headerToken(tokens, leaf.tabHeaderEl) : "",
          containerToken: leaf.containerEl ? leafContainerToken(tokens, leaf.containerEl) : "",
        };
      });
      const tree = treeSummary(root, ws);
      const focus = focusInfo(ws);
      const liveSig = treeSignature(root, ws);
      const sig = composeSignature(ws, liveSig, dom.sig, focus.sig);
      return {
        sig,
        hash: shortHash(sig),
        activeLeafId: leafId(ws.activeLeaf),
        activeTabGroupId: ws.activeTabGroup?.id ?? "",
        leaves,
        tree,
        dom,
        focus,
        sidebar: {
          left: treeSignature(ws.leftSplit, ws),
          right: treeSignature(ws.rightSplit, ws),
        },
        error,
      };
    } catch (err) {
      error = errorInfo(err);
      return { sig: `ERR:${err?.message ?? err}`, hash: shortHash(`ERR:${err?.message ?? err}`), activeLeafId: "", activeTabGroupId: "", leaves: [], tree: null, dom: { sig: "ERR", headers: [], leaves: [] }, focus: focusInfo(ws), sidebar: { left: "", right: "" }, error };
    }
  }

  function mainLayoutSnapshot(ws) {
    try {
      const layout = ws.getLayout();
      return { main: layout?.main ?? null, activeLeafId: leafId(ws.activeLeaf) };
    } catch (err) {
      return { error: String(err?.message ?? err) };
    }
  }

  function flattenTree(node, out = []) {
    if (!node) return out;
    if (node.kind === "leaf") {
      out.push(node);
      return out;
    }
    for (const child of node.children ?? []) flattenTree(child, out);
    return out;
  }

  function desiredLeafParts(node) {
    const vs = node?.viewState && typeof node.viewState === "object" ? node.viewState : {};
    const state = vs.state && typeof vs.state === "object" ? vs.state : {};
    const type = typeof vs.type === "string" && vs.type
      ? vs.type
      : (typeof node?.viewType === "string" && node.viewType ? node.viewType : "empty");
    const file = typeof state.file === "string" ? state.file : "";
    return { type, file };
  }

  function buildExpectedTree(node, cursor, activeIndex) {
    if (!node) return null;
    if (node.type === "leaf") {
      const parts = desiredLeafParts(node);
      return { kind: "leaf", id: node.id ?? null, type: parts.type, file: parts.file, index: cursor.i++, selected: false };
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "tabs") {
      const startIndex = cursor.i;
      const children = kids.map((child) => buildExpectedTree(child, cursor, activeIndex));
      let currentTab = Number.isInteger(node.currentTab) ? node.currentTab : 0;
      if (activeIndex >= startIndex && activeIndex < cursor.i) currentTab = activeIndex - startIndex;
      currentTab = children.length === 0 ? 0 : Math.max(0, Math.min(children.length - 1, currentTab));
      if (children[currentTab]?.kind === "leaf") children[currentTab].selected = true;
      return { kind: "tabs", id: node.id ?? null, currentTab, stacked: node.stacked === true, children };
    }
    return {
      kind: "split",
      id: node.id ?? null,
      direction: node.direction ?? "horizontal",
      children: kids.map((child) => buildExpectedTree(child, cursor, activeIndex)),
    };
  }

  function expectedFromItem(item) {
    const main = item?.surfaces?.main ?? {};
    const root = main.root;
    const leaves = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === "leaf") {
        const parts = desiredLeafParts(node);
        leaves.push({ id: node.id ?? null, type: parts.type, file: parts.file });
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(root);
    const activeLeafId = typeof main.activeLeafId === "string" ? main.activeLeafId : null;
    let activeIndex = activeLeafId ? leaves.findIndex((leaf) => leaf.id === activeLeafId) : -1;
    if (activeIndex < 0) activeIndex = leaves.findIndex((leaf) => leaf.type !== "empty");
    if (activeIndex < 0 && leaves.length > 0) activeIndex = 0;
    const tree = buildExpectedTree(root, { i: 0 }, activeIndex);
    return {
      activeLeafId,
      activeIndex,
      activeLeaf: activeIndex >= 0 ? leaves[activeIndex] : null,
      leaves,
      tree,
      leafCount: leaves.length,
    };
  }

  function compareTrees(expected, actual, path, diffs) {
    if (expected === null && actual === null) return;
    if (!expected || !actual) {
      diffs.push(`${path}: expected ${expected?.kind ?? "null"} got ${actual?.kind ?? "null"}`);
      return;
    }
    if (expected.kind !== actual.kind) {
      diffs.push(`${path}: expected ${expected.kind} got ${actual.kind}`);
      return;
    }
    if (expected.kind === "leaf") {
      if (expected.type !== actual.type || expected.file !== actual.file) {
        diffs.push(`${path}: expected ${expected.type}|${expected.file} got ${actual.type}|${actual.file}`);
      }
      return;
    }
    if (expected.kind === "tabs") {
      if (expected.currentTab !== actual.currentTab) diffs.push(`${path}.currentTab: expected ${expected.currentTab} got ${actual.currentTab}`);
      if (expected.stacked !== actual.stacked) diffs.push(`${path}.stacked: expected ${expected.stacked} got ${actual.stacked}`);
    } else if (expected.direction !== actual.direction) {
      diffs.push(`${path}.direction: expected ${expected.direction} got ${actual.direction}`);
    }
    const ec = expected.children ?? [];
    const ac = actual.children ?? [];
    if (ec.length !== ac.length) diffs.push(`${path}.children: expected ${ec.length} got ${ac.length}`);
    const count = Math.min(ec.length, ac.length);
    for (let i = 0; i < count; i += 1) compareTrees(ec[i], ac[i], `${path}.children[${i}]`, diffs);
  }

  function arraysEqual(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }

  /**
   * Validates live workspace + snapshot against a pristine Omux workspace item: structure, active
   * leaf/tab selection, DOM active classes/order, and optionally focus. Pure; returns match booleans
   * and bounded human-readable diffs (max 25) without mutating state.
   */
  function validateAgainst(ws, item, snapshot, opts = {}) {
    const includeFocus = opts.includeFocus !== false;
    const expected = expectedFromItem(item);
    const diffs = [];
    compareTrees(expected.tree, snapshot.tree, "main", diffs);
    const structureMatch = diffs.length === 0;
    const actualLeaves = flattenTree(snapshot.tree);
    const expectedLeaves = expected.leaves;

    const activeLeaf = ws.activeLeaf;
    const mainLeaves = collectLiveLeaves(ws.rootSplit);
    const activeInMain = !!activeLeaf && mainLeaves.includes(activeLeaf);
    const activeInfo = activeLeaf ? leafInfo(activeLeaf) : null;
    const activeMatch = !!expected.activeLeaf && activeInMain && !!activeInfo &&
      activeInfo.type === expected.activeLeaf.type && activeInfo.file === expected.activeLeaf.file;
    if (!activeMatch) {
      diffs.push(`active: expected ${expected.activeLeaf ? `${expected.activeLeaf.type}|${expected.activeLeaf.file}` : "none"} got ${activeInfo ? `${activeInfo.type}|${activeInfo.file}${activeInMain ? "" : " (outside main)"}` : "none"}`);
    }

    let activeTabSelected = false;
    if (activeLeaf?.parent && activeLeaf.parent.type === "tabs" && Array.isArray(activeLeaf.parent.children)) {
      const index = activeLeaf.parent.children.indexOf(activeLeaf);
      activeTabSelected = index >= 0 && activeLeaf.parent.currentTab === index;
    } else if (activeLeaf) {
      activeTabSelected = true;
    }
    if (!activeTabSelected) diffs.push("active.tabSelected: false");

    const leafHeaderTokens = snapshot.leaves.map((leaf) => leaf.headerToken);
    const domHeaderTokens = snapshot.dom.headers.map((header) => header.token);
    const headerOrderMatch = arraysEqual(leafHeaderTokens, domHeaderTokens);
    if (!headerOrderMatch) diffs.push(`dom.headerOrder: expected [${leafHeaderTokens.join(",")}] got [${domHeaderTokens.join(",")}]`);

    const leafContainerTokens = snapshot.leaves.map((leaf) => leaf.containerToken);
    const domLeafTokens = snapshot.dom.leaves.map((leaf) => leaf.token);
    const leafOrderMatch = arraysEqual(leafContainerTokens, domLeafTokens);
    if (!leafOrderMatch) diffs.push(`dom.leafOrder: expected [${leafContainerTokens.join(",")}] got [${domLeafTokens.join(",")}]`);

    const expectedSelected = [];
    const collectExpectedSelected = (node) => {
      if (!node) return;
      if (node.kind === "leaf") {
        expectedSelected.push(node.selected === true);
        return;
      }
      for (const child of node.children ?? []) collectExpectedSelected(child);
    };
    collectExpectedSelected(expected.tree);
    const headerByToken = new Map(snapshot.dom.headers.map((header) => [header.token, header]));
    let selectedHeaderMismatch = false;
    const selectedHeaderDiffs = [];
    snapshot.leaves.forEach((leaf, index) => {
      const header = headerByToken.get(leaf.headerToken);
      const actualSelected = !!(header && header.flags.includes("I"));
      const wantSelected = expectedSelected[index] === true;
      if (actualSelected !== wantSelected) {
        selectedHeaderMismatch = true;
        if (selectedHeaderDiffs.length < 6) selectedHeaderDiffs.push(`leaf[${index}] selected expected ${wantSelected} got ${actualSelected}`);
      }
    });
    if (selectedHeaderMismatch) diffs.push(`dom.selectedHeaders: ${selectedHeaderDiffs.join("; ")}`);

    const activeSnap = snapshot.leaves.find((leaf) => leaf.id === snapshot.activeLeafId);
    const activeHeaderToken = activeSnap?.headerToken ?? null;
    const activeHeader = activeHeaderToken ? headerByToken.get(activeHeaderToken) : null;
    const activeHeaderModActiveOk = !!activeHeader && activeHeader.flags.includes("A") && activeHeader.flags.includes("I");
    const inactiveModActive = snapshot.dom.headers.filter((header) => header.flags.includes("A") && header.token !== activeHeaderToken);
    const activeHeaderOk = activeHeaderModActiveOk && inactiveModActive.length === 0;
    if (!activeHeaderOk) diffs.push(`dom.activeHeader: token=${activeHeaderToken ?? "none"} header=${activeHeader ? activeHeader.flags : "none"} nonActiveModActive=[${inactiveModActive.map((h) => h.token).join(",")}]`);

    const activeLeafContainerToken = activeSnap?.containerToken ?? null;
    const activeLeafContainers = snapshot.dom.leaves.filter((leaf) => leaf.flags.includes("A"));
    const activeLeafContainerOk = !!activeLeafContainerToken && activeLeafContainers.length === 1 && activeLeafContainers[0].token === activeLeafContainerToken;
    if (!activeLeafContainerOk) diffs.push(`dom.activeLeafContainer: token=${activeLeafContainerToken ?? "none"} active=[${activeLeafContainers.map((l) => l.token).join(",")}]`);

    const domMatch = headerOrderMatch && leafOrderMatch && !selectedHeaderMismatch && activeHeaderOk && activeLeafContainerOk;
    const focusOk = !!snapshot.focus.inActiveLeaf && !!snapshot.focus.inMain && !!activeLeaf;
    if (includeFocus && !focusOk) diffs.push(`focus: inMain=${snapshot.focus.inMain} inActiveLeaf=${snapshot.focus.inActiveLeaf} tag=${snapshot.focus.tag}`);

    const targetMatch = structureMatch && activeMatch && activeTabSelected && domMatch && (includeFocus ? focusOk : true);
    const diffCount = diffs.length;
    return {
      targetMatch,
      structureMatch,
      activeMatch,
      activeTabSelected,
      domMatch,
      selectedHeaderMatch: !selectedHeaderMismatch,
      focusOk,
      diffs: diffs.slice(0, 25),
      diffCount,
      expected: {
        activeLeafId: expected.activeLeafId,
        activeIndex: expected.activeIndex,
        activeLeaf: expected.activeLeaf,
        leafCount: expected.leafCount,
        leaves: expectedLeaves,
        tree: expected.tree,
      },
      actual: {
        activeLeafId: snapshot.activeLeafId,
        activeLeaf: activeInfo ? { type: activeInfo.type, file: activeInfo.file, inMain: activeInMain } : null,
        leafCount: actualLeaves.length,
        leaves: snapshot.leaves.map((leaf) => ({ id: leaf.id, type: leaf.type, file: leaf.file, active: leaf.active })),
      },
    };
  }

  /** Wraps a method module (export-default rewrite, no imports) as an AsyncFunction receiving `api`; throws if no default export. */
  function compileMethod(source) {
    const transformed = source.replace(/^\s*export\s+default\s+/m, "return ");
    if (transformed === source) throw new Error("Method script must have an `export default` function");
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    return new AsyncFunction("api", transformed);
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

  async function waitQuiet(options = {}) {
    const ws = app.workspace;
    const stableFrames = options.stableFrames ?? 2;
    const quietMs = options.quietMs ?? 30;
    const timeoutMs = options.timeoutMs ?? 1500;
    const tokens = createTokenState();
    const start = performance.now();
    let previous = captureFrame(ws, tokens).sig;
    let lastChange = start;
    let stable = 0;
    let frames = 0;
    while (performance.now() - start < timeoutMs) {
      await waitFrame(Math.min(100, Math.max(10, timeoutMs - (performance.now() - start))));
      frames += 1;
      const now = performance.now();
      const frame = captureFrame(ws, tokens);
      if (frame.sig !== previous) {
        previous = frame.sig;
        lastChange = now;
        stable = 0;
      } else {
        stable += 1;
      }
      if (stable >= stableFrames && (now - lastChange) >= quietMs) {
        return { settled: true, ms: round(now - start, 2), frames };
      }
    }
    return { settled: false, ms: round(performance.now() - start, 2), frames };
  }

  function findMethodOwner(obj, name) {
    let current = obj;
    while (current) {
      if (Object.prototype.hasOwnProperty.call(current, name)) return current;
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function summarizeViewStateArg(viewState) {
    const obj = viewState && typeof viewState === "object" ? viewState : {};
    const state = obj.state && typeof obj.state === "object" ? obj.state : {};
    return {
      type: typeof obj.type === "string" ? obj.type : "",
      file: typeof state.file === "string" ? state.file : "",
      active: typeof obj.active === "boolean" ? obj.active : null,
    };
  }

  function newConditionStats() {
    return {
      frames: 0,
      totalMs: 0,
      peakMs: 0,
      peakFrames: 0,
      firstFrame: null,
      lastFrame: null,
      frameIndices: [],
      _currentMs: 0,
      _currentFrames: 0,
    };
  }

  function updateConditionStats(stats, active, dt, frameIndex) {
    if (!active) {
      stats._currentMs = 0;
      stats._currentFrames = 0;
      return;
    }
    stats.frames += 1;
    stats.totalMs += dt;
    if (stats.firstFrame === null) stats.firstFrame = frameIndex;
    stats.lastFrame = frameIndex;
    if (stats.frameIndices.length < 200) stats.frameIndices.push(frameIndex);
    stats._currentMs += dt;
    stats._currentFrames += 1;
    if (stats._currentMs > stats.peakMs) {
      stats.peakMs = stats._currentMs;
      stats.peakFrames = stats._currentFrames;
    }
  }

  function finalizeConditionStats(stats) {
    return {
      frames: stats.frames,
      totalMs: round(stats.totalMs, 2),
      peakMs: round(stats.peakMs, 2),
      peakFrames: stats.peakFrames,
      firstFrame: stats.firstFrame,
      lastFrame: stats.lastFrame,
      frameIndices: stats.frameIndices,
    };
  }

  function frameHealthFromIntervals(intervals, thresholdMs) {
    const values = intervals.filter((value) => typeof value === "number" && Number.isFinite(value));
    if (values.length === 0) {
      return {
        frameCount: 0,
        meanIntervalMs: null,
        maxIntervalMs: null,
        p95IntervalMs: null,
        droppedFrames: 0,
        droppedFrameThresholdMs: round(thresholdMs, 2),
      };
    }
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    const total = values.reduce((sum, value) => sum + value, 0);
    return {
      frameCount: values.length,
      meanIntervalMs: round(total / values.length, 2),
      maxIntervalMs: round(sorted[sorted.length - 1], 2),
      p95IntervalMs: round(sorted[index], 2),
      droppedFrames: values.filter((value) => value > thresholdMs).length,
      droppedFrameThresholdMs: round(thresholdMs, 2),
    };
  }

  /**
   * Creates one switch's observational session: installs MutationObserver/rAF sampling, animation
   * and scroll listeners, WAAPI/scroll/method spies, and error capture. Returns { start,
   * markMethodResolved, waitForSettle, finish }; start() arms measurement and finish() is the
   * idempotent restore boundary that disconnects/restores all instrumentation.
   */
  function createObservation(ws, opts) {
    const initialSnapshot = opts.initialSnapshot;
    const tokens = opts.tokens;
    const maxTraceEvents = opts.maxTraceEvents ?? 2000;
    const maxFrames = opts.maxFrames ?? DEFAULT_MAX_FRAMES;
    const droppedFrameThresholdMs = opts.droppedFrameThresholdMs ?? (1000 / 60) * 2;
    const targetExpected = opts.targetExpected ?? null;
    let t0 = performance.now();
    const events = [];
    const traceCounts = {};
    const durationSums = {};
    let droppedEvents = 0;
    const windowErrors = [];
    const restores = [];
    const conflicts = [];
    const frameWaiters = new Set();
    const seenLeafIds = new Set(initialSnapshot.leaves.map((leaf) => leaf.id));
    const mutationStats = {
      records: 0,
      addedElements: 0,
      removedElements: 0,
      addedTextNodes: 0,
      removedTextNodes: 0,
      attributeChanges: 0,
      characterDataChanges: 0,
      byAttribute: {},
      byCategory: {},
      headersAdded: 0,
      headersRemoved: 0,
      leafContainersAdded: 0,
      leafContainersRemoved: 0,
    };
    const conditions = {};
    for (const name of [
      "emptyMain",
      "zeroVisibleLeaf",
      "headerMismatch",
      "duplicateHeader",
      "leafMismatch",
      "activeModelMismatch",
      "activeDomMismatch",
      "focusOutsideMainLeaf",
      "anyIssue",
    ]) conditions[name] = newConditionStats();
    const phases = {
      firstDomMutationMs: null,
      firstTargetLeafVisibleMs: null,
      firstTargetActiveLeafVisibleMs: null,
      targetActivationCompleteMs: null,
      allTargetHeadersLeavesPresentMs: null,
      targetFocusCompleteMs: null,
      methodSettledMs: null,
      visualStableMs: null,
      visualSettleAfterMethodMs: null,
      quietSettledMs: null,
      settleAfterMethodMs: null,
    };
    const targetLeafSigs = new Set((targetExpected?.leaves ?? []).map((leaf) => `${leaf.type}|${leaf.file}`));
    const targetActiveSig = targetExpected?.activeLeaf
      ? `${targetExpected.activeLeaf.type}|${targetExpected.activeLeaf.file}`
      : null;
    const targetContentSig = opts.targetContentSig ?? expectedContentSig(targetExpected?.tree);

    const animations = {
      start: 0,
      end: 0,
      cancel: 0,
      pending: 0,
      byName: {},
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    const transitions = {
      run: 0,
      start: 0,
      end: 0,
      cancel: 0,
      pending: 0,
      byProperty: {},
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    const activeAnimations = new Map();
    const activeTransitions = new Map();
    const sidebarMutations = {
      left: emptyMutationBucket(),
      right: emptyMutationBucket(),
      total: emptyMutationBucket(),
    };
    const scrollIntoViewStats = { calls: 0, entries: [], smoothCalls: 0 };
    const waapi = {
      calls: 0,
      candidates: 0,
      durationMsTotal: 0,
      byDurationMs: {},
      byTargetClass: {},
      callsByMethod: { play: 0, pause: 0, finish: 0, cancel: 0 },
      entries: [],
    };
    const nativeScroll = {
      scrollToCalls: 0,
      smoothScrollToCalls: 0,
      instantScrollToCalls: 0,
      byBehavior: {},
      entries: [],
      tabsScrollIntoCalls: 0,
      tabsScrollIntoViewSmoothCalls: 0,
      tabsScrollIntoViewEntries: [],
      scrollEvents: 0,
      scrollEventEntries: [],
      scrollTargets: {},
    };
    const trackedAnimations = new Set();
    const animationTrace = {
      framesWithAnyRunning: 0,
      framesWithFiniteRunning: 0,
      framesWithWaapiRunning: 0,
      maxConcurrentRunning: 0,
      maxConcurrentFinite: 0,
      maxConcurrentWaapi: 0,
      lastFiniteAnimationAtMs: null,
      lastScrollActivityAtMs: null,
    };
    const lateMutations = {
      afterMethod: 0,
      afterVisualStable: 0,
      firstAfterMethodAtMs: null,
      lastAfterMethodAtMs: null,
      lastAfterVisualStableAtMs: null,
    };
    const geometryStats = { framesChanged: 0, changes: 0, maxDeltaPx: 0, totalAbsDeltaPx: 0 };
    const scrollStats = { framesChanged: 0, changes: 0, leftChanges: 0, topChanges: 0, totalAbsDeltaPx: 0, maxAbsDeltaPx: 0 };
    const transformStats = { framesChanged: 0, changes: 0 };
    const longTasks = { supported: false, count: 0, totalMs: 0, maxMs: 0, entries: [] };
    let longTaskObserver = null;

    let frameIndex = 0;
    const frameSamples = [];
    const frameIntervals = [];
    let framesDropped = 0;
    let changedFrameCount = 0;
    let lastChangedFrameIndex = -1;
    let previousSig = initialSnapshot.sig;
    let lastChangeAt = t0;
    let firstMutationAt = null;
    let lastMutationAt = t0;
    let previousFrameAt = t0;
    let methodResolved = false;
    let methodResolvedAt = null;
    let visualStableAt = null;
    let quietSettledAt = null;
    let quietSettled = false;
    let animationQuiet = false;
    let scrollIdle = false;
    let settledWhileAnimating = false;
    let pendingAtVisualStable = null;
    let lastFiniteAnimationAt = null;
    let lastScrollActivityAt = null;
    let framesAtResolve = 0;
    let stableFramesSinceResolve = 0;
    let maxLeafCount = initialSnapshot.leaves.length;
    let sampling = false;
    let started = false;
    let rafHandle = null;
    let finished = false;
    let observerDisconnected = false;
    let finishedData = null;
    let previousMotion = readMotionState(ws, tokens);

    function addEvent(kind, data = {}) {
      traceCounts[kind] = (traceCounts[kind] ?? 0) + 1;
      if (typeof data.durationMs === "number") {
        durationSums[kind] = round((durationSums[kind] ?? 0) + data.durationMs, 3);
      }
      if (events.length < maxTraceEvents) {
        events.push({ t: round(performance.now() - t0, 2), kind, ...data });
      } else {
        droppedEvents += 1;
      }
    }

    function eventInMain(target) {
      const root = mainRootEl(ws);
      const el = target && target.nodeType === 1 ? target : target?.parentElement;
      if (!root || !el) return false;
      try { return el === root || root.contains(el); } catch { return false; }
    }

    function matchAllNodes(node, selector) {
      if (!node || node.nodeType !== 1) return [];
      const out = [];
      try {
        if (node.matches?.(selector)) out.push(node);
        for (const el of node.querySelectorAll?.(selector) ?? []) out.push(el);
      } catch {}
      return out;
    }

    function nodeInMain(node, root) {
      if (!node || node.nodeType !== 1) return false;
      if (root && (node === root || root.contains(node))) return true;
      try {
        if (node.matches?.(".workspace-split.mod-root")) return true;
        if (node.querySelector?.(".workspace-split.mod-root")) return true;
      } catch {}
      return false;
    }

    function categoryOf(node) {
      const el = node && node.nodeType === 1 ? node : node?.parentElement;
      if (!el) return "other";
      try {
        if (el.closest?.(".workspace-tab-header")) return "tabHeader";
        if (el.closest?.(".workspace-leaf")) return "leaf";
        if (el.closest?.(".workspace-tabs")) return "tabs";
        if (el.closest?.(".workspace-split")) return "split";
      } catch {}
      return "other";
    }

    /**
     * Classifies DOM mutation records into main-churn stats, sidebar mutation buckets, and
     * leaf/header phase timestamps; records before start() or outside both workspace areas are ignored.
     * Observational only; does not mutate workspace state.
     */
    function processMutationRecords(records) {
      if (!started || !records || records.length === 0) return;
      const now = performance.now();
      const root = mainRootEl(ws);
      for (const record of records) {
        const targetEl = record.target?.nodeType === 1 ? record.target : record.target?.parentElement;
        let inMain = !!(root && targetEl && root.contains(targetEl));
        if (!inMain && record.type === "childList") {
          for (const node of [...record.addedNodes, ...record.removedNodes]) {
            if (nodeInMain(node, root)) {
              inMain = true;
              break;
            }
          }
        }
        if (!inMain) {
          const side = sidebarSideForRecord(ws, record);
          if (side) {
            const bucket = sidebarMutations[side];
            const total = sidebarMutations.total;
            for (const target of [bucket, total]) {
              target.records += 1;
              if (record.type === "childList") {
                for (const node of record.addedNodes ?? []) if (node.nodeType === 1) target.addedElements += 1;
                for (const node of record.removedNodes ?? []) if (node.nodeType === 1) target.removedElements += 1;
              } else if (record.type === "attributes") {
                target.attributeChanges += 1;
              } else if (record.type === "characterData") {
                target.characterDataChanges += 1;
              }
            }
          }
          continue;
        }
        mutationStats.records += 1;
        if (firstMutationAt === null) {
          firstMutationAt = now;
          if (phases.firstDomMutationMs === null) phases.firstDomMutationMs = round(now - t0, 2);
        }
        lastMutationAt = now;
        if (methodResolvedAt !== null) {
          lateMutations.afterMethod += 1;
          if (lateMutations.firstAfterMethodAtMs === null) lateMutations.firstAfterMethodAtMs = round(now - t0, 2);
          lateMutations.lastAfterMethodAtMs = round(now - t0, 2);
          if (visualStableAt !== null) {
            lateMutations.afterVisualStable += 1;
            lateMutations.lastAfterVisualStableAtMs = round(now - t0, 2);
          }
        }
        const category = categoryOf(record.target);
        mutationStats.byCategory[category] = (mutationStats.byCategory[category] ?? 0) + 1;
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1) {
              mutationStats.addedElements += 1;
              const headers = matchAllNodes(node, ".workspace-tab-header");
              if (headers.length > 0) {
                mutationStats.headersAdded += headers.length;
                for (const el of headers) headerToken(tokens, el);
              }
              const leafEls = matchAllNodes(node, ".workspace-leaf");
              if (leafEls.length > 0) {
                mutationStats.leafContainersAdded += leafEls.length;
                for (const el of leafEls) leafContainerToken(tokens, el);
              }
            } else if (node.nodeType === 3) {
              mutationStats.addedTextNodes += 1;
            }
          }
          for (const node of record.removedNodes) {
            if (node.nodeType === 1) {
              mutationStats.removedElements += 1;
              const headers = matchAllNodes(node, ".workspace-tab-header");
              if (headers.length > 0) {
                mutationStats.headersRemoved += headers.length;
                for (const el of headers) headerToken(tokens, el);
              }
              const leafEls = matchAllNodes(node, ".workspace-leaf");
              if (leafEls.length > 0) {
                mutationStats.leafContainersRemoved += leafEls.length;
                for (const el of leafEls) leafContainerToken(tokens, el);
              }
            } else if (node.nodeType === 3) {
              mutationStats.removedTextNodes += 1;
            }
          }
        } else if (record.type === "attributes") {
          mutationStats.attributeChanges += 1;
          const name = record.attributeName ?? "(unknown)";
          mutationStats.byAttribute[name] = (mutationStats.byAttribute[name] ?? 0) + 1;
        } else if (record.type === "characterData") {
          mutationStats.characterDataChanges += 1;
        }
      }
    }

    const observer = new MutationObserver((records) => processMutationRecords(records));
    const observeRoot = ws.containerEl ?? mainRootEl(ws);
    try {
      observer.observe(observeRoot, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    } catch (err) {
      addEvent("observation.error", { message: String(err?.message ?? err) });
    }

    /**
     * Replaces target[name] with an observational wrapper and registers its exact restore in the
     * LIFO restore list. If another owner replaces the wrapper before finish(), restoration records
     * a conflict instead of overwriting the external change.
     */
    function patchMethod(target, name, makeWrapper, label) {
      if (!target || typeof target[name] !== "function") return;
      const original = target[name];
      const hadOwn = Object.prototype.hasOwnProperty.call(target, name);
      const wrapped = makeWrapper(original);
      target[name] = wrapped;
      restores.push(() => {
        if (target[name] === wrapped) {
          if (hadOwn) target[name] = original;
          else delete target[name];
        } else {
          conflicts.push(label);
        }
      });
    }

    const initialLeaf = collectLiveLeaves(ws.rootSplit)[0] ?? null;
    const setViewStateOwner = initialLeaf ? findMethodOwner(initialLeaf, "setViewState") : null;
    patchMethod(setViewStateOwner, "setViewState", (original) => function wrappedSetViewState(viewState, ...rest) {
      const leaf = this;
      const summary = summarizeViewStateArg(viewState);
      const start = performance.now();
      addEvent("leaf.setViewState", { leafId: leafId(leaf), type: summary.type, file: summary.file, active: summary.active });
      let result;
      try {
        result = Reflect.apply(original, this, [viewState, ...rest]);
      } catch (err) {
        addEvent("leaf.setViewState.error", { leafId: leafId(leaf), error: String(err?.message ?? err) });
        throw err;
      }
      if (result && typeof result.then === "function") {
        return result.then(
          (value) => {
            addEvent("leaf.setViewState.done", { leafId: leafId(leaf), durationMs: round(performance.now() - start, 3) });
            return value;
          },
          (err) => {
            addEvent("leaf.setViewState.error", { leafId: leafId(leaf), durationMs: round(performance.now() - start, 3), error: String(err?.message ?? err) });
            throw err;
          },
        );
      }
      addEvent("leaf.setViewState.done", { leafId: leafId(leaf), durationMs: round(performance.now() - start, 3) });
      return result;
    }, "leaf.setViewState");

    const detachOwner = initialLeaf ? findMethodOwner(initialLeaf, "detach") : null;
    patchMethod(detachOwner, "detach", (original) => function wrappedDetach(...args) {
      const info = leafInfo(this);
      addEvent("leaf.detach", { leafId: leafId(this), type: info.type, file: info.file });
      return Reflect.apply(original, this, args);
    }, "leaf.detach");

    patchMethod(ws, "setActiveLeaf", (original) => function wrappedSetActiveLeaf(leaf, ...rest) {
      const first = rest[0];
      const focus = first && typeof first === "object" && "focus" in first
        ? !!first.focus
        : (typeof rest[1] === "boolean" ? rest[1] : null);
      addEvent("ws.setActiveLeaf", { leafId: leafId(leaf), focus });
      return Reflect.apply(original, this, [leaf, ...rest]);
    }, "ws.setActiveLeaf");

    patchMethod(ws, "revealLeaf", (original) => function wrappedRevealLeaf(leaf, ...rest) {
      addEvent("ws.revealLeaf", { leafId: leafId(leaf) });
      return Reflect.apply(original, this, [leaf, ...rest]);
    }, "ws.revealLeaf");

    patchMethod(ws, "createLeafInParent", (original) => function wrappedCreateLeafInParent(parent, index, ...rest) {
      addEvent("ws.createLeafInParent", { parentType: parent?.type ?? "", parentId: parent?.id ?? "", index });
      const leaf = Reflect.apply(original, this, [parent, index, ...rest]);
      addEvent("ws.createLeafInParent.done", { leafId: leafId(leaf) });
      return leaf;
    }, "ws.createLeafInParent");

    patchMethod(ws, "getLayout", (original) => function wrappedGetLayout(...args) {
      const start = performance.now();
      const result = Reflect.apply(original, this, args);
      let leafCount = null;
      try {
        const countLeaves = (node) => {
          if (!node || typeof node !== "object") return 0;
          if (node.type === "leaf") return 1;
          return (Array.isArray(node.children) ? node.children : []).reduce((sum, child) => sum + countLeaves(child), 0);
        };
        leafCount = countLeaves(result?.main);
      } catch {}
      addEvent("ws.getLayout", { durationMs: round(performance.now() - start, 3), mainLeafCount: leafCount });
      return result;
    }, "ws.getLayout");

    const scrollIntoViewOwner = findMethodOwner(mainRootEl(ws) ?? document.documentElement, "scrollIntoView");
    patchMethod(scrollIntoViewOwner, "scrollIntoView", (original) => function wrappedScrollIntoView(...args) {
      if (started && eventInMain(this)) {
        const now = performance.now();
        const firstArg = args[0];
        const behavior = firstArg && typeof firstArg === "object" && typeof firstArg.behavior === "string"
          ? firstArg.behavior
          : "auto";
        const smooth = behavior === "smooth";
        scrollIntoViewStats.calls += 1;
        if (smooth) scrollIntoViewStats.smoothCalls += 1;
        const token = motionToken(tokens, this);
        const className = String(this.className || "").slice(0, 80);
        if (scrollIntoViewStats.entries.length < 50) {
          scrollIntoViewStats.entries.push({ t: round(now - t0, 2), token, className, behavior });
        }
        addEvent("dom.scrollIntoView", { token, className, behavior });
        lastScrollActivityAt = now;
      }
      return Reflect.apply(original, this, args);
    }, "Element.scrollIntoView");

    const scrollToOwner = findMethodOwner(mainRootEl(ws) ?? document.documentElement, "scrollTo");
    patchMethod(scrollToOwner, "scrollTo", (original) => function wrappedScrollTo(...args) {
      if (started && this && this.nodeType === 1 && eventInMain(this)) {
        const now = performance.now();
        let behavior = "auto";
        let left = null;
        let top = null;
        let callKind = "positional";
        const first = args[0];
        if (first && typeof first === "object") {
          callKind = "options";
          behavior = typeof first.behavior === "string" ? first.behavior : "auto";
          if (typeof first.left === "number") left = first.left;
          if (typeof first.top === "number") top = first.top;
        } else {
          if (typeof first === "number") left = first;
          if (typeof args[1] === "number") top = args[1];
        }
        nativeScroll.scrollToCalls += 1;
        nativeScroll.byBehavior[behavior] = (nativeScroll.byBehavior[behavior] ?? 0) + 1;
        if (behavior === "smooth") nativeScroll.smoothScrollToCalls += 1;
        else nativeScroll.instantScrollToCalls += 1;
        const beforeLeft = typeof this.scrollLeft === "number" ? round(this.scrollLeft, 2) : null;
        const beforeTop = typeof this.scrollTop === "number" ? round(this.scrollTop, 2) : null;
        const targetClass = String(this.className || this.tagName || "").slice(0, 80);
        nativeScroll.scrollTargets[targetClass] = (nativeScroll.scrollTargets[targetClass] ?? 0) + 1;
        if (nativeScroll.entries.length < 60) {
          nativeScroll.entries.push({ t: round(now - t0, 2), targetClass, behavior, left, top, beforeLeft, beforeTop, callKind });
        }
        addEvent("dom.scrollTo", { targetClass, behavior, left, top });
        lastScrollActivityAt = now;
      }
      return Reflect.apply(original, this, args);
    }, "Element.scrollTo");

    const tabsForScroll = collectTabsNodes(ws.rootSplit)[0] ?? null;
    const tabsScrollOwner = tabsForScroll ? findMethodOwner(tabsForScroll, "scrollIntoView") : null;
    patchMethod(tabsScrollOwner, "scrollIntoView", (original) => function wrappedTabsScrollIntoView(...args) {
      if (!started) return Reflect.apply(original, this, args);
      const now = performance.now();
      const index = typeof args[0] === "number" ? args[0] : null;
      const stacked = !!(this?.isStacked ?? this?.stacked);
      const container = this?.tabsContainerEl ?? null;
      const beforeLeft = container && typeof container.scrollLeft === "number" ? round(container.scrollLeft, 2) : null;
      nativeScroll.tabsScrollIntoCalls += 1;
      if (stacked) nativeScroll.tabsScrollIntoViewSmoothCalls += 1;
      lastScrollActivityAt = now;
      let result;
      let error = null;
      const start = performance.now();
      try {
        result = Reflect.apply(original, this, args);
        return result;
      } catch (err) {
        error = String(err?.message ?? err);
        throw err;
      } finally {
        const afterLeft = container && typeof container.scrollLeft === "number" ? round(container.scrollLeft, 2) : null;
        if (nativeScroll.tabsScrollIntoViewEntries.length < 60) {
          nativeScroll.tabsScrollIntoViewEntries.push({
            t: round(now - t0, 2),
            index,
            stacked,
            currentTab: typeof this?.currentTab === "number" ? this.currentTab : null,
            beforeScrollLeft: beforeLeft,
            afterScrollLeft: afterLeft,
            durationMs: round(performance.now() - start, 3),
            ...(error ? { error } : {}),
          });
        }
        addEvent("tabs.scrollIntoView", { index, stacked, beforeScrollLeft: beforeLeft, afterScrollLeft: afterLeft });
      }
    }, "WorkspaceTabs.scrollIntoView");

    const animateOwner = findMethodOwner(mainRootEl(ws) ?? document.documentElement, "animate");
    patchMethod(animateOwner, "animate", (original) => function wrappedAnimate(...args) {
      const animation = Reflect.apply(original, this, args);
      if (!started) return animation;
      try {
        const target = this;
        const inMain = eventInMain(target) || (target?.nodeType === 1 && (target.matches?.(".workspace-tab-header") || !!target.closest?.(".workspace-tab-header")));
        if (inMain) {
          const now = performance.now();
          const timingArg = args[1] && typeof args[1] === "object"
            ? args[1]
            : (args[0] && typeof args[0] === "object" && !Array.isArray(args[0]) ? args[0] : {});
          const durationMs = parseAnimationDurationMs(timingArg.duration);
          waapi.calls += 1;
          if (durationMs != null) {
            waapi.durationMsTotal += durationMs;
            waapi.byDurationMs[String(durationMs)] = (waapi.byDurationMs[String(durationMs)] ?? 0) + 1;
          }
          const targetClass = String(target.className || target.tagName || "").slice(0, 80);
          waapi.byTargetClass[targetClass] = (waapi.byTargetClass[targetClass] ?? 0) + 1;
          if (waapi.entries.length < 60) {
            const keyframes = args[0];
            let keyframeProps = [];
            try {
              if (Array.isArray(keyframes) && keyframes[0] && typeof keyframes[0] === "object") keyframeProps = Object.keys(keyframes[0]).slice(0, 12);
              else if (keyframes && typeof keyframes === "object") keyframeProps = Object.keys(keyframes).slice(0, 12);
            } catch {}
            waapi.entries.push({
              t: round(now - t0, 2),
              targetClass,
              durationMs,
              easing: typeof timingArg.easing === "string" ? timingArg.easing : null,
              keyframeProps,
            });
          }
          addEvent("waapi.animate", { targetClass, durationMs });
          lastFiniteAnimationAt = now;
          if (animation) {
            trackedAnimations.add(animation);
            for (const method of ["play", "pause", "finish", "cancel"]) {
              if (typeof animation[method] === "function") {
                try {
                  const originalMethod = animation[method];
                  const wrappedMethod = function instrumentedAnimationMethod(...methodArgs) {
                    waapi.callsByMethod[method] = (waapi.callsByMethod[method] ?? 0) + 1;
                    lastFiniteAnimationAt = performance.now();
                    return Reflect.apply(originalMethod, animation, methodArgs);
                  };
                  Object.defineProperty(animation, method, { value: wrappedMethod, configurable: true, writable: true });
                } catch {}
              }
            }
          }
        }
      } catch {}
      return animation;
    }, "Element.animate");

    const onScrollCapture = (event) => {
      if (!started) return;
      const target = event.target;
      if (!target || target.nodeType !== 1 || !eventInMain(target)) return;
      nativeScroll.scrollEvents += 1;
      const now = performance.now();
      lastScrollActivityAt = now;
      const targetClass = String(target.className || target.tagName || "").slice(0, 80);
      if (nativeScroll.scrollEventEntries.length < 60) {
        nativeScroll.scrollEventEntries.push({
          t: round(now - t0, 2),
          targetClass,
          scrollLeft: typeof target.scrollLeft === "number" ? round(target.scrollLeft, 2) : null,
          scrollTop: typeof target.scrollTop === "number" ? round(target.scrollTop, 2) : null,
        });
      }
    };
    document.addEventListener("scroll", onScrollCapture, true);

    let layoutRef = null;
    let activeRef = null;
    try {
      layoutRef = ws.on("layout-change", () => addEvent("event.layout-change", { activeLeafId: leafId(ws.activeLeaf) }));
    } catch {}
    try {
      activeRef = ws.on("active-leaf-change", (leaf) => addEvent("event.active-leaf-change", { leafId: leafId(leaf ?? ws.activeLeaf) }));
    } catch {}

    const onWindowError = (event) => {
      windowErrors.push({
        kind: "error",
        message: String(event?.message ?? event?.error?.message ?? event),
        filename: typeof event?.filename === "string" ? event.filename : "",
      });
    };
    const onUnhandledRejection = (event) => {
      windowErrors.push({
        kind: "unhandledrejection",
        message: String(event?.reason?.message ?? event?.reason ?? "unhandled rejection"),
      });
    };
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    const animationHandler = (event) => {
      if (!started || !eventInMain(event.target)) return;
      const name = event.animationName || "(unknown)";
      const key = `${motionToken(tokens, event.target)}|${name}`;
      if (event.type === "animationstart") {
        animations.start += 1;
        animations.byName[name] = (animations.byName[name] ?? 0) + 1;
        if (!activeAnimations.has(key)) activeAnimations.set(key, { startedAt: performance.now() });
        return;
      }
      const record = activeAnimations.get(key);
      const now = performance.now();
      const durationMs = record
        ? Math.max(0, now - record.startedAt)
        : Math.max(0, (typeof event.elapsedTime === "number" ? event.elapsedTime : 0) * 1000);
      if (record) activeAnimations.delete(key);
      if (event.type === "animationcancel") animations.cancel += 1;
      else animations.end += 1;
      animations.totalDurationMs += durationMs;
      if (durationMs > animations.maxDurationMs) animations.maxDurationMs = durationMs;
    };
    for (const type of ["animationstart", "animationend", "animationcancel"]) {
      document.addEventListener(type, animationHandler, true);
    }

    const transitionHandler = (event) => {
      if (!started || !eventInMain(event.target)) return;
      const property = event.propertyName || "(unknown)";
      const key = `${motionToken(tokens, event.target)}|${property}`;
      if (event.type === "transitionrun" || event.type === "transitionstart") {
        if (event.type === "transitionrun") {
          transitions.run += 1;
          transitions.byProperty[property] = (transitions.byProperty[property] ?? 0) + 1;
        } else {
          transitions.start += 1;
        }
        if (!activeTransitions.has(key)) activeTransitions.set(key, { startedAt: performance.now() });
        return;
      }
      const record = activeTransitions.get(key);
      const now = performance.now();
      const durationMs = record
        ? Math.max(0, now - record.startedAt)
        : Math.max(0, (typeof event.elapsedTime === "number" ? event.elapsedTime : 0) * 1000);
      if (record) activeTransitions.delete(key);
      if (event.type === "transitioncancel") transitions.cancel += 1;
      else transitions.end += 1;
      transitions.totalDurationMs += durationMs;
      if (durationMs > transitions.maxDurationMs) transitions.maxDurationMs = durationMs;
    };
    for (const type of ["transitionrun", "transitionstart", "transitionend", "transitioncancel"]) {
      document.addEventListener(type, transitionHandler, true);
    }

    try {
      if (typeof PerformanceObserver === "function") {
        longTaskObserver = new PerformanceObserver((list) => {
          if (!started) return;
          for (const entry of list.getEntries()) {
            longTasks.count += 1;
            longTasks.totalMs += entry.duration;
            if (entry.duration > longTasks.maxMs) longTasks.maxMs = entry.duration;
            if (longTasks.entries.length < 50) {
              longTasks.entries.push({ t: round(entry.startTime - t0, 2), durationMs: round(entry.duration, 2) });
            }
          }
        });
        longTaskObserver.observe({ entryTypes: ["longtask"] });
        longTasks.supported = true;
      }
    } catch {
      longTasks.supported = false;
      longTaskObserver = null;
    }

    function recordPhase(name, condition, now) {
      if (condition && phases[name] === null) phases[name] = round(now - t0, 2);
    }

    /**
     * rAF sampler for one frame: computes dt, captures structural/motion signature, updates transient
     * frame health and animation/scroll traces. Only runs while sampling is armed; read-only.
     */
    function sampleFrame() {
      if (!sampling) return;
      const now = performance.now();
      const dt = Math.max(0, now - previousFrameAt);
      previousFrameAt = now;
      frameIntervals.push(dt);
      const frame = captureDetailedFrame(ws, tokens, previousMotion);
      previousMotion = frame.motionNext ?? previousMotion;
      const runningAnimations = runningAnimationsSnapshot(ws);
      if (runningAnimations.running > 0) {
        animationTrace.framesWithAnyRunning += 1;
        if (runningAnimations.finiteRunning > 0) {
          animationTrace.framesWithFiniteRunning += 1;
          lastFiniteAnimationAt = now;
        }
        if (runningAnimations.waapiRunning > 0) animationTrace.framesWithWaapiRunning += 1;
        if (runningAnimations.running > animationTrace.maxConcurrentRunning) animationTrace.maxConcurrentRunning = runningAnimations.running;
        if (runningAnimations.finiteRunning > animationTrace.maxConcurrentFinite) animationTrace.maxConcurrentFinite = runningAnimations.finiteRunning;
        if (runningAnimations.waapiRunning > animationTrace.maxConcurrentWaapi) animationTrace.maxConcurrentWaapi = runningAnimations.waapiRunning;
      }
      const changed = frame.sig !== previousSig;
      if (changed) {
        changedFrameCount += 1;
        lastChangedFrameIndex = frameIndex;
        lastChangeAt = now;
      }
      if (methodResolved) {
        if (changed) stableFramesSinceResolve = 0;
        else stableFramesSinceResolve += 1;
      }
      for (const id of frame.leafIds) seenLeafIds.add(id);
      if (frame.leafIds.length > maxLeafCount) maxLeafCount = frame.leafIds.length;

      const activeModelMismatch = !frame.active.modelOk;
      const activeDomMismatch = !frame.active.domOk;
      const conditionInputs = {
        emptyMain: frame.emptyMain,
        zeroVisibleLeaf: frame.zeroVisibleLeaf,
        headerMismatch: frame.headerMismatch,
        duplicateHeader: frame.duplicateHeader,
        leafMismatch: frame.leafMismatch,
        activeModelMismatch,
        activeDomMismatch,
        focusOutsideMainLeaf: !(frame.focus.inMain && frame.focus.inActiveLeaf),
      };
      let anyIssue = false;
      for (const [name, active] of Object.entries(conditionInputs)) {
        updateConditionStats(conditions[name], active, dt, frameIndex);
        if (active) anyIssue = true;
      }
      updateConditionStats(conditions.anyIssue, anyIssue, dt, frameIndex);

      if (frame.motion) {
        if (frame.motion.geometry.changedCount > 0) {
          geometryStats.framesChanged += 1;
          geometryStats.changes += frame.motion.geometry.changedCount;
          geometryStats.totalAbsDeltaPx += frame.motion.geometry.totalDelta;
          if (frame.motion.geometry.maxDelta > geometryStats.maxDeltaPx) geometryStats.maxDeltaPx = frame.motion.geometry.maxDelta;
        }
        if (frame.motion.scroll.changes > 0) {
          scrollStats.framesChanged += 1;
          scrollStats.changes += frame.motion.scroll.changes;
          scrollStats.leftChanges += frame.motion.scroll.leftChanges;
          scrollStats.topChanges += frame.motion.scroll.topChanges;
          scrollStats.totalAbsDeltaPx += frame.motion.scroll.totalAbsDelta;
          if (frame.motion.scroll.maxAbsDelta > scrollStats.maxAbsDeltaPx) scrollStats.maxAbsDeltaPx = frame.motion.scroll.maxAbsDelta;
          lastScrollActivityAt = now;
        }
        if (frame.motion.transform.changes > 0) {
          transformStats.framesChanged += 1;
          transformStats.changes += frame.motion.transform.changes;
        }
      }

      recordPhase("firstTargetLeafVisibleMs", frame.visibleLeafSigs.some((sig) => targetLeafSigs.has(sig)), now);
      recordPhase("firstTargetActiveLeafVisibleMs", !!targetActiveSig && frame.visibleLeafSigs.includes(targetActiveSig), now);
      recordPhase(
        "targetActivationCompleteMs",
        !!targetActiveSig && frame.active.inMain && frame.active.sig === targetActiveSig && frame.active.modelOk && frame.active.domOk,
        now,
      );
      recordPhase(
        "allTargetHeadersLeavesPresentMs",
        frame.contentSig === targetContentSig &&
        frame.headerCountMatch &&
        frame.headerOrderMatch &&
        frame.leafCountMatch &&
        frame.leafOrderMatch,
        now,
      );
      recordPhase(
        "targetFocusCompleteMs",
        !!targetActiveSig && frame.active.sig === targetActiveSig && frame.focus.inMain && frame.focus.inActiveLeaf,
        now,
      );

      if (frameSamples.length < maxFrames) {
        frameSamples.push({
          i: frameIndex,
          t: round(now - t0, 2),
          dt: round(dt, 2),
          h: frame.hash,
          c: changed ? 1 : 0,
          sc: frame.motion?.scroll.changes ?? 0,
          tr: frame.motion?.transform.changes ?? 0,
          gc: frame.motion?.geometry.changedCount ?? 0,
          g: round(frame.motion?.geometry.maxDelta ?? 0, 2),
          ar: runningAnimations.running,
          af: runningAnimations.finiteRunning,
          aw: runningAnimations.waapiRunning,
        });
      } else {
        framesDropped += 1;
      }
      previousSig = frame.sig;
      frameIndex += 1;
      for (const resolve of [...frameWaiters]) resolve();
      rafHandle = requestAnimationFrame(sampleFrame);
    }

    function start(startAt = performance.now()) {
      t0 = startAt;
      started = true;
      previousFrameAt = startAt;
      lastChangeAt = startAt;
      lastMutationAt = startAt;
      lastFiniteAnimationAt = null;
      lastScrollActivityAt = null;
      animationTrace.lastFiniteAnimationAtMs = null;
      animationTrace.lastScrollActivityAtMs = null;
      sampling = true;
      rafHandle = requestAnimationFrame(sampleFrame);
      return t0;
    }

    function markMethodResolved(now = performance.now()) {
      methodResolved = true;
      methodResolvedAt = now;
      framesAtResolve = frameIndex;
      stableFramesSinceResolve = 0;
      if (phases.methodSettledMs === null) phases.methodSettledMs = round(now - t0, 2);
    }

    function waitForNextFrame(timeoutMs = 100) {
      return new Promise((resolve) => {
        let done = false;
        let timer = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (timer !== null) window.clearTimeout(timer);
          frameWaiters.delete(finish);
          resolve();
        };
        frameWaiters.add(finish);
        timer = window.setTimeout(finish, timeoutMs);
      });
    }

    /**
     * Waits on rAF until visual stability (structural stable + mutation quiet) and then finite-animation
     * and scroll quiescence, bounded by settleTimeoutMs. Records visual/quiet settle phase times and
     * flags; never restores instrumentation (finish() owns cleanup).
     */
    async function waitForSettle(settleOpts) {
      const animationQuietMs = settleOpts.animationQuietMs ?? 50;
      const scrollIdleMs = settleOpts.scrollIdleMs ?? 80;
      const deadline = performance.now() + settleOpts.settleTimeoutMs;
      let visualMet = false;
      while (performance.now() < deadline) {
        const remaining = deadline - performance.now();
        await waitForNextFrame(Math.min(100, Math.max(8, remaining)));
        const now = performance.now();
        const visualReady = stableFramesSinceResolve >= settleOpts.stableFrames && (now - lastMutationAt) >= settleOpts.quietMs;
        if (visualReady && !visualMet) {
          visualMet = true;
          visualStableAt = now;
          phases.visualStableMs = round(now - t0, 2);
          phases.visualSettleAfterMethodMs = methodResolvedAt !== null ? round(now - methodResolvedAt, 2) : null;
          pendingAtVisualStable = runningAnimationsSnapshot(ws);
          const recentScroll = lastScrollActivityAt !== null && (now - lastScrollActivityAt) < scrollIdleMs;
          settledWhileAnimating = pendingAtVisualStable.finiteRunning > 0 ||
            pendingAtVisualStable.waapiRunning > 0 ||
            recentScroll;
        }
        if (!visualMet || !visualReady) continue;
        const animIdle = lastFiniteAnimationAt === null || (now - lastFiniteAnimationAt) >= animationQuietMs;
        const scrollIsIdle = lastScrollActivityAt === null || (now - lastScrollActivityAt) >= scrollIdleMs;
        const mutationQuiet = (now - lastMutationAt) >= settleOpts.quietMs;
        if (animIdle && scrollIsIdle && mutationQuiet) {
          quietSettled = true;
          quietSettledAt = now;
          animationQuiet = true;
          scrollIdle = true;
          phases.visualStableMs = phases.visualStableMs ?? round((visualStableAt ?? now) - t0, 2);
          phases.quietSettledMs = round(now - t0, 2);
          phases.settleAfterMethodMs = methodResolvedAt !== null ? round(now - methodResolvedAt, 2) : null;
          return {
            settled: true,
            quietSettled: true,
            timedOut: false,
            settledAt: now,
            visualSettledAt: visualStableAt ?? now,
            animationQuiet: true,
            scrollIdle: true,
          };
        }
      }
      const now = performance.now();
      if (!visualMet) {
        visualStableAt = null;
        phases.visualStableMs = round(now - t0, 2);
      }
      quietSettled = false;
      quietSettledAt = now;
      animationQuiet = lastFiniteAnimationAt === null || (now - lastFiniteAnimationAt) >= animationQuietMs;
      scrollIdle = lastScrollActivityAt === null || (now - lastScrollActivityAt) >= scrollIdleMs;
      phases.quietSettledMs = round(now - t0, 2);
      if (methodResolvedAt !== null) phases.settleAfterMethodMs = round(now - methodResolvedAt, 2);
      return {
        settled: visualMet,
        quietSettled: false,
        timedOut: true,
        settledAt: now,
        visualSettledAt: visualStableAt,
        animationQuiet,
        scrollIdle,
      };
    }

    /**
     * Restore/finalization boundary for the observation: stops sampling, drains/disconnects the
     * MutationObserver and listeners, restores all spies/hooks, and returns finalized immutable data.
     * Idempotent; conflicts and pending animations are surfaced in cleanup issues, not swallowed.
     */
    function finish() {
      if (finished) return finishedData;
      // 1. Stop sampling and disconnect observers/listeners before restoring any hooks.
      finished = true;
      sampling = false;
      if (rafHandle !== null) {
        try { cancelAnimationFrame(rafHandle); } catch {}
        rafHandle = null;
      }
      try { processMutationRecords(observer.takeRecords()); } catch {}
      started = false;
      try { observer.disconnect(); } catch {}
      observerDisconnected = true;
      try { if (layoutRef) ws.offref(layoutRef); } catch {}
      try { if (activeRef) ws.offref(activeRef); } catch {}
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      for (const type of ["animationstart", "animationend", "animationcancel"]) {
        document.removeEventListener(type, animationHandler, true);
      }
      for (const type of ["transitionrun", "transitionstart", "transitionend", "transitioncancel"]) {
        document.removeEventListener(type, transitionHandler, true);
      }
      document.removeEventListener("scroll", onScrollCapture, true);
      if (longTaskObserver) {
        try { longTaskObserver.disconnect(); } catch {}
        longTaskObserver = null;
      }
      // 2. Restore method hooks in LIFO order; conflicts pushed during restore are reported later.
      for (let index = restores.length - 1; index >= 0; index -= 1) restores[index]();
      for (const resolve of [...frameWaiters]) resolve();
      frameWaiters.clear();

      // 3. Finalize snapshot/trace outputs; no live-workspace mutation happens here.

      if (phases.firstDomMutationMs === null && firstMutationAt !== null) {
        phases.firstDomMutationMs = round(firstMutationAt - t0, 2);
      }
      if (methodResolvedAt === null && methodResolved) methodResolvedAt = performance.now();
      animationTrace.lastFiniteAnimationAtMs = lastFiniteAnimationAt !== null ? round(lastFiniteAnimationAt - t0, 2) : null;
      animationTrace.lastScrollActivityAtMs = lastScrollActivityAt !== null ? round(lastScrollActivityAt - t0, 2) : null;
      const pendingAtFinish = runningAnimationsSnapshot(ws);
      const trackedStates = { running: 0, pending: 0, finished: 0, idle: 0, paused: 0, other: 0 };
      for (const animation of trackedAnimations) {
        const state = animation?.playState ?? "unknown";
        if (state === "running") trackedStates.running += 1;
        else if (state === "pending") trackedStates.pending += 1;
        else if (state === "finished") trackedStates.finished += 1;
        else if (state === "idle") trackedStates.idle += 1;
        else if (state === "paused") trackedStates.paused += 1;
        else trackedStates.other += 1;
      }
      const finalizedConditions = {};
      for (const [name, stats] of Object.entries(conditions)) finalizedConditions[name] = finalizeConditionStats(stats);
      const animationsOut = {
        ...animations,
        pending: activeAnimations.size,
        totalDurationMs: round(animations.totalDurationMs, 2),
        maxDurationMs: round(animations.maxDurationMs, 2),
      };
      const transitionsOut = {
        ...transitions,
        pending: activeTransitions.size,
        totalDurationMs: round(transitions.totalDurationMs, 2),
        maxDurationMs: round(transitions.maxDurationMs, 2),
      };
      finishedData = {
        t0,
        frameIndex,
        frameSamples,
        frameIntervals,
        framesDropped,
        changedFrameCount,
        lastChangedFrameIndex,
        framesAtResolve,
        methodResolvedAt,
        lastChangeAt,
        firstMutationAt,
        lastMutationAt,
        mutationStats,
        events,
        traceCounts,
        durationSums,
        droppedEvents,
        windowErrors,
        seenLeafIds,
        maxLeafCount,
        conditions: finalizedConditions,
        phases: { ...phases },
        frameHealth: frameHealthFromIntervals(frameIntervals, droppedFrameThresholdMs),
        animations: animationsOut,
        transitions: transitionsOut,
        scrollIntoView: {
          calls: scrollIntoViewStats.calls,
          smoothCalls: scrollIntoViewStats.smoothCalls,
          entries: scrollIntoViewStats.entries,
        },
        waapi: {
          calls: waapi.calls,
          durationMsTotal: round(waapi.durationMsTotal, 2),
          byDurationMs: waapi.byDurationMs,
          byTargetClass: waapi.byTargetClass,
          callsByMethod: waapi.callsByMethod,
          entries: waapi.entries,
          trackedTotal: trackedAnimations.size,
          trackedStates,
          pendingTracked: trackedStates.running + trackedStates.pending,
        },
        nativeScroll: {
          scrollToCalls: nativeScroll.scrollToCalls,
          smoothScrollToCalls: nativeScroll.smoothScrollToCalls,
          instantScrollToCalls: nativeScroll.instantScrollToCalls,
          byBehavior: nativeScroll.byBehavior,
          entries: nativeScroll.entries,
          tabsScrollIntoCalls: nativeScroll.tabsScrollIntoCalls,
          tabsScrollIntoViewSmoothCalls: nativeScroll.tabsScrollIntoViewSmoothCalls,
          tabsScrollIntoViewEntries: nativeScroll.tabsScrollIntoViewEntries,
          scrollEvents: nativeScroll.scrollEvents,
          scrollEventEntries: nativeScroll.scrollEventEntries,
          scrollTargets: nativeScroll.scrollTargets,
        },
        animationTrace: {
          framesWithAnyRunning: animationTrace.framesWithAnyRunning,
          framesWithFiniteRunning: animationTrace.framesWithFiniteRunning,
          framesWithWaapiRunning: animationTrace.framesWithWaapiRunning,
          maxConcurrentRunning: animationTrace.maxConcurrentRunning,
          maxConcurrentFinite: animationTrace.maxConcurrentFinite,
          maxConcurrentWaapi: animationTrace.maxConcurrentWaapi,
          lastFiniteAnimationAtMs: animationTrace.lastFiniteAnimationAtMs,
          lastScrollActivityAtMs: animationTrace.lastScrollActivityAtMs,
          pendingAtFinish,
          pendingAtVisualStable,
        },
        lateMutations: { ...lateMutations },
        stability: {
          visualStableAtMs: visualStableAt !== null ? round(visualStableAt - t0, 2) : null,
          quietSettledAtMs: quietSettledAt !== null ? round(quietSettledAt - t0, 2) : null,
          quietSettled,
          animationQuiet,
          scrollIdle,
          settledWhileAnimating,
          pendingAtVisualStable,
          pendingAtFinish,
        },
        sidebarMutations,
        geometry: {
          framesChanged: geometryStats.framesChanged,
          changes: geometryStats.changes,
          maxDeltaPx: round(geometryStats.maxDeltaPx, 2),
          totalAbsDeltaPx: round(geometryStats.totalAbsDeltaPx, 2),
        },
        scroll: {
          framesChanged: scrollStats.framesChanged,
          changes: scrollStats.changes,
          leftChanges: scrollStats.leftChanges,
          topChanges: scrollStats.topChanges,
          totalAbsDeltaPx: round(scrollStats.totalAbsDeltaPx, 2),
          maxAbsDeltaPx: round(scrollStats.maxAbsDeltaPx, 2),
        },
        transform: {
          framesChanged: transformStats.framesChanged,
          changes: transformStats.changes,
        },
        longTasks: {
          supported: longTasks.supported,
          count: longTasks.count,
          totalMs: round(longTasks.totalMs, 2),
          maxMs: round(longTasks.maxMs, 2),
          entries: longTasks.entries,
        },
        cleanup: {
          restored: conflicts.length === 0,
          conflicts,
          observerDisconnected,
          samplingStopped: !sampling,
          spiesRestored: restores.length,
        },
      };
      return finishedData;
    }

    return {
      get t0() { return t0; },
      start,
      markMethodResolved,
      waitForSettle,
      finish,
    };
  }

  async function writeResult(resultPath, result) {
    const adapter = app.vault.adapter;
    await adapter.write(resultPath, JSON.stringify(result));
  }

  function pluginErrorEntries(plugin) {
    try {
      const bundle = JSON.parse(plugin.getErrorBundle());
      const entries = Array.isArray(bundle?.entries) ? bundle.entries : [];
      return entries.filter((entry) => entry?.level === "error");
    } catch {
      return [];
    }
  }

  function numericStats(values) {
    const nums = values.filter((value) => typeof value === "number" && Number.isFinite(value));
    if (nums.length === 0) return { count: 0, minMs: null, medianMs: null, p95Ms: null, maxMs: null };
    const sorted = [...nums].sort((a, b) => a - b);
    const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
    return {
      count: nums.length,
      minMs: round(sorted[0], 2),
      medianMs: round(pick(50), 2),
      p95Ms: round(pick(95), 2),
      maxMs: round(sorted[sorted.length - 1], 2),
    };
  }

  function compactValidation(validation) {
    if (!validation) return null;
    return {
      targetMatch: validation.targetMatch,
      structureMatch: validation.structureMatch,
      activeMatch: validation.activeMatch,
      activeTabSelected: validation.activeTabSelected,
      domMatch: validation.domMatch,
      selectedHeaderMatch: validation.selectedHeaderMatch,
      focusOk: validation.focusOk,
      diffs: validation.diffs,
      diffCount: validation.diffCount,
    };
  }

  function itemLeafCount(item) {
    let count = 0;
    const walk = (node) => {
      if (!node) return;
      if (node.type === "leaf") {
        count += 1;
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(item?.surfaces?.main?.root);
    return count;
  }

  async function readAdapterJson(relPath) {
    try {
      const raw = await app.vault.adapter.read(relPath);
      if (!raw) return { readable: false, error: "empty" };
      return { readable: true, data: JSON.parse(raw) };
    } catch (err) {
      return { readable: false, error: String(err?.message ?? err) };
    }
  }

  /** Creates the serializable sample-result skeleton (config + empty metric containers) before measurement; pure. */
  function baseSampleResult(params) {
    return {
      method: params.methodName,
      sampleIndex: params.sampleIndex,
      measured: !!params.measured,
      ok: false,
      error: null,
      start: params.startName,
      sequence: params.sequence,
      stepCount: Array.isArray(params.sequence) ? params.sequence.length : 0,
      config: {
        methodTimeoutMs: params.methodTimeoutMs,
        settleTimeoutMs: params.settleTimeoutMs,
        animationQuietMs: params.animationQuietMs ?? 50,
        scrollIdleMs: params.scrollIdleMs ?? 80,
        stableFrames: params.stableFrames,
        quietMs: params.quietMs,
        maxTraceEvents: params.maxTraceEvents,
        droppedFrameThresholdMs: round(params.droppedFrameThresholdMs ?? (1000 / 60) * 2, 2),
        profile: params.profile ?? null,
        seed: params.seed ?? null,
        resetMode: params.resetMode ?? "warm",
        cpuThrottle: params.cpuThrottle ?? 1,
        viewportRequested: params.viewportRequested ?? null,
        artifactDetail: params.artifactDetail ?? "compact",
      },
      viewport: params.viewportActual ?? null,
      timing: {},
      phases: {},
      steps: [],
      sequenceSummary: {},
      snapshots: {},
      cleanup: {},
      errors: { method: null, window: [], plugin: [], instrumentation: [], cleanup: [] },
      errorCount: 0,
      warnings: [],
      instrumentation: null,
    };
  }

  /**
   * Assembles one switch result from observation data and validation: cleanup/error accounting,
   * timing/stability, reuse/churn/transient identity, sidebar comparison, trace, and compact-detail
   * trimming. Pure; observation lifecycle remains owned by runSample().
   */
  function buildStepResult(args) {
    const {
      ws, obsData, stepInitialSnapshot, finalSnapshot, stepInitialLayout, finalLayout,
      methodStart, methodResolvedAt, settledAt, settleInfo, validation, sourceValidation,
      pluginErrors, params, tokens, stepInitialHeaderEls, stepInitialLeafEls,
      stepInitialHeaderTokenCount, stepInitialLeafTokenCount, targetName, fromName,
      stepIndex, methodResult, methodError, beforeDomCount, afterDomCount, pluginActiveNameAfter,
      sidebarComparison, hookDiff, appBefore, appAfter, docBefore, docAfter,
    } = args;
    const t0 = obsData.t0;
    const methodErrorInfo = methodError ? errorInfo(methodError) : null;
    const pendingAtFinish = obsData.stability?.pendingAtFinish ?? null;
    const pendingFinite = pendingAtFinish?.finiteRunning ?? 0;
    const pendingWaapi = pendingAtFinish?.waapiRunning ?? 0;
    // 1. Cleanup/error accounting and timing boundaries.
    const cleanupIssues = [];
    if (hookDiff && hookDiff.length > 0) cleanupIssues.push(...hookDiff.map((entry) => `hook:${entry}`));
    if (!obsData.cleanup.restored) cleanupIssues.push(...obsData.cleanup.conflicts.map((entry) => `observer:${entry}`));
    if (pendingWaapi > 0) cleanupIssues.push(`pendingWaapi:${pendingWaapi}`);
    if (pendingFinite > 0) cleanupIssues.push(`pendingFiniteAnimations:${pendingFinite}`);
    const errorCount = (methodErrorInfo ? 1 : 0) +
      obsData.windowErrors.length +
      pluginErrors.length +
      (obsData.cleanup.restored ? 0 : obsData.cleanup.conflicts.length) +
      cleanupIssues.length;
    const frameSamples = obsData.frameSamples;
    const changedFrameIndices = frameSamples.filter((frame) => frame.c).map((frame) => frame.i);
    const methodResolvedMs = methodResolvedAt - methodStart;
    const settleMs = settledAt != null && !methodError ? Math.max(0, settledAt - methodResolvedAt) : null;
    const visualSettledAt = settleInfo?.visualSettledAt ?? settledAt;
    const visualSettleMs = visualSettledAt != null && !methodError ? Math.max(0, visualSettledAt - methodResolvedAt) : null;
    const phasesOut = { ...obsData.phases };
    if (settleMs != null && phasesOut.settleAfterMethodMs == null) phasesOut.settleAfterMethodMs = round(settleMs, 2);

    // 2. Leaf/header identity, reuse/churn, transient IDs, and sidebar comparison summaries.
    const initialById = new Map(stepInitialSnapshot.leaves.map((leaf) => [leaf.id, leaf]));
    const finalById = new Map(finalSnapshot.leaves.map((leaf) => [leaf.id, leaf]));
    const reusedIds = finalSnapshot.leaves.filter((leaf) => initialById.has(leaf.id)).map((leaf) => leaf.id);
    const createdIds = finalSnapshot.leaves.filter((leaf) => !initialById.has(leaf.id)).map((leaf) => leaf.id);
    const removedIds = stepInitialSnapshot.leaves.filter((leaf) => !finalById.has(leaf.id)).map((leaf) => leaf.id);
    const viewStateChangedIds = reusedIds.filter((id) => {
      const before = initialById.get(id);
      const after = finalById.get(id);
      return before && after && (before.type !== after.type || before.file !== after.file);
    });
    const seenIds = new Set(obsData.seenLeafIds);
    for (const event of obsData.events) {
      if (typeof event.leafId === "string" && event.leafId) seenIds.add(event.leafId);
      if (typeof event.createdLeafId === "string" && event.createdLeafId) seenIds.add(event.createdLeafId);
    }
    const transientIds = [...seenIds].filter((id) => !initialById.has(id) && !finalById.has(id));

    const finalRoot = mainRootEl(ws);
    const finalHeaderEls = Array.from(finalRoot?.querySelectorAll(".workspace-tab-header") ?? []);
    const finalLeafEls = Array.from(finalRoot?.querySelectorAll(".workspace-leaf") ?? []);
    // 3. Assemble the step result, then apply compact-detail trimming.
    const stepResult = {
      step: stepIndex,
      stepNumber: stepIndex + 1,
      from: fromName,
      target: targetName,
      ok: errorCount === 0 && !methodError,
      error: methodErrorInfo,
      meta: serializeMeta(methodResult),
      timing: {
        methodMs: round(methodResolvedMs, 3),
        settleMs: settleMs != null ? round(settleMs, 3) : null,
        visualSettleMs: visualSettleMs != null ? round(visualSettleMs, 3) : null,
        totalMs: settleMs != null ? round(Math.max(0, settledAt - methodStart), 3) : null,
        visualTotalMs: visualSettleMs != null ? round(Math.max(0, methodResolvedMs) + visualSettleMs, 3) : null,
        methodStartMs: round(methodStart - t0, 3),
        methodResolvedAtMs: round(methodResolvedAt - t0, 3),
        settledAtMs: settledAt != null ? round(settledAt - t0, 3) : null,
      },
      stability: {
        settled: settleInfo ? settleInfo.settled : false,
        quietSettled: settleInfo ? settleInfo.quietSettled === true : false,
        timedOut: settleInfo ? settleInfo.timedOut : false,
        animationQuiet: settleInfo ? settleInfo.animationQuiet === true : null,
        scrollIdle: settleInfo ? settleInfo.scrollIdle === true : null,
        skippedForMethodError: !!methodError,
        stableFrames: params.stableFrames,
        quietMs: params.quietMs,
        animationQuietMs: params.animationQuietMs ?? 50,
        scrollIdleMs: params.scrollIdleMs ?? 80,
        settleTimeoutMs: params.settleTimeoutMs,
        lastChangeAtMs: round(Math.max(0, obsData.lastChangeAt - t0), 2),
        lastMutationAtMs: round(Math.max(0, obsData.lastMutationAt - t0), 2),
        visualStableAtMs: obsData.stability?.visualStableAtMs ?? null,
        quietSettledAtMs: obsData.stability?.quietSettledAtMs ?? null,
        settledWhileAnimating: obsData.stability?.settledWhileAnimating === true,
        pendingAtVisualStable: obsData.stability?.pendingAtVisualStable ?? null,
        pendingAtFinish,
        lateMutations: obsData.lateMutations,
      },
      waapi: obsData.waapi,
      nativeScroll: obsData.nativeScroll,
      animationTrace: obsData.animationTrace,
      lateMutations: obsData.lateMutations,
      sidebars: sidebarComparison ?? null,
      frames: {
        count: obsData.frameIndex,
        changedCount: obsData.changedFrameCount,
        framesToFinal: obsData.lastChangedFrameIndex >= 0 ? obsData.lastChangedFrameIndex + 1 : 0,
        lastChangedFrameIndex: obsData.lastChangedFrameIndex,
        framesAtResolve: obsData.framesAtResolve,
        settleFrames: Math.max(0, obsData.frameIndex - obsData.framesAtResolve),
        framesAfterResolve: Math.max(0, obsData.frameIndex - obsData.framesAtResolve),
        framesDropped: obsData.framesDropped,
        changedFrameIndices: changedFrameIndices.slice(0, 200),
        samples: frameSamples,
      },
      frameHealth: obsData.frameHealth,
      mutations: {
        ...obsData.mutationStats,
        firstAtMs: obsData.firstMutationAt != null ? round(obsData.firstMutationAt - t0, 2) : null,
        lastAtMs: round(Math.max(0, obsData.lastMutationAt - t0), 2),
      },
      transient: {
        ...obsData.conditions,
        runtimeErrors: {
          window: obsData.windowErrors.length,
          plugin: pluginErrors.length,
        },
      },
      phases: phasesOut,
      animation: {
        animations: obsData.animations,
        transitions: obsData.transitions,
      },
      scrollIntoView: obsData.scrollIntoView,
      motion: {
        geometry: obsData.geometry,
        scroll: obsData.scroll,
        transform: obsData.transform,
      },
      longTasks: obsData.longTasks,
      cleanup: {
        valid: cleanupIssues.length === 0,
        issues: cleanupIssues,
        hooksRestored: !hookDiff || hookDiff.length === 0,
        hookConflicts: hookDiff ?? [],
        appContainerBefore: appBefore ?? null,
        appContainerAfter: appAfter ?? null,
        noTransitionRestored: !appBefore || !appAfter ? true : appBefore.noTransition === appAfter.noTransition,
        pendingWaapi,
        pendingFiniteAnimations: pendingFinite,
        pendingRunning: pendingAtFinish?.running ?? 0,
        pendingAtFinish,
        documentElementsBefore: docBefore ?? null,
        documentElementsAfter: docAfter ?? null,
      },
      trace: {
        eventCount: obsData.events.length,
        totalEvents: Object.values(obsData.traceCounts).reduce((sum, n) => sum + n, 0),
        counts: obsData.traceCounts,
        durations: obsData.durationSums,
        truncated: obsData.droppedEvents > 0,
        droppedEvents: obsData.droppedEvents,
        maxEvents: params.maxTraceEvents,
        events: obsData.events,
      },
      leaves: {
        initialCount: stepInitialSnapshot.leaves.length,
        finalCount: finalSnapshot.leaves.length,
        reused: reusedIds.length,
        created: createdIds.length,
        removed: removedIds.length,
        reusedIds: reusedIds.slice(0, 100),
        createdIds: createdIds.slice(0, 100),
        removedIds: removedIds.slice(0, 100),
        viewStateChanged: viewStateChangedIds.length,
        viewStateChangedIds: viewStateChangedIds.slice(0, 100),
        transientSeen: transientIds.length,
        transientIds: transientIds.slice(0, 100),
        peakCount: obsData.maxLeafCount,
        setViewStateCalls: obsData.traceCounts["leaf.setViewState"] ?? 0,
        detachCalls: obsData.traceCounts["leaf.detach"] ?? 0,
        createLeafCalls: obsData.traceCounts["ws.createLeafInParent"] ?? 0,
      },
      headers: {
        initialCount: stepInitialHeaderEls.size,
        finalCount: finalHeaderEls.length,
        reused: finalHeaderEls.filter((el) => stepInitialHeaderEls.has(el)).length,
        created: finalHeaderEls.filter((el) => !stepInitialHeaderEls.has(el)).length,
        removed: [...stepInitialHeaderEls].filter((el) => !finalHeaderEls.includes(el)).length,
        addedNodes: obsData.mutationStats.headersAdded,
        removedNodes: obsData.mutationStats.headersRemoved,
        newDuringRun: Math.max(0, (tokens.nextHeader - 1) - stepInitialHeaderTokenCount),
      },
      leafContainers: {
        initialCount: stepInitialLeafEls.size,
        finalCount: finalLeafEls.length,
        reused: finalLeafEls.filter((el) => stepInitialLeafEls.has(el)).length,
        created: finalLeafEls.filter((el) => !stepInitialLeafEls.has(el)).length,
        removed: [...stepInitialLeafEls].filter((el) => !finalLeafEls.includes(el)).length,
        addedNodes: obsData.mutationStats.leafContainersAdded,
        removedNodes: obsData.mutationStats.leafContainersRemoved,
        newDuringRun: Math.max(0, (tokens.nextLeaf - 1) - stepInitialLeafTokenCount),
      },
      validation,
      sourceValidation: compactValidation(sourceValidation),
      snapshots: {
        initial: {
          activeLeafId: stepInitialSnapshot.activeLeafId,
          activeTabGroupId: stepInitialSnapshot.activeTabGroupId,
          tree: stepInitialSnapshot.tree,
          leaves: stepInitialSnapshot.leaves,
          focus: stepInitialSnapshot.focus,
          layout: stepInitialLayout,
        },
        final: {
          activeLeafId: finalSnapshot.activeLeafId,
          activeTabGroupId: finalSnapshot.activeTabGroupId,
          tree: finalSnapshot.tree,
          leaves: finalSnapshot.leaves,
          dom: finalSnapshot.dom,
          focus: finalSnapshot.focus,
          layout: finalLayout,
        },
        sidebarChanged: stepInitialSnapshot.sidebar.left !== finalSnapshot.sidebar.left ||
          stepInitialSnapshot.sidebar.right !== finalSnapshot.sidebar.right,
      },
      domNodeCount: {
        mainBefore: beforeDomCount,
        mainAfter: afterDomCount,
        mainDelta: afterDomCount - beforeDomCount,
        documentBefore: docBefore ?? null,
        documentAfter: docAfter ?? null,
        documentDelta: typeof docBefore === "number" && typeof docAfter === "number" ? docAfter - docBefore : null,
        before: beforeDomCount,
        after: afterDomCount,
        delta: afterDomCount - beforeDomCount,
      },
      model: {
        pluginActiveNameAfter,
        expectedTarget: targetName,
        activeNameMatchesTarget: pluginActiveNameAfter === targetName,
      },
      errors: {
        method: methodErrorInfo,
        window: obsData.windowErrors,
        plugin: pluginErrors,
        instrumentation: obsData.cleanup.restored ? [] : obsData.cleanup.conflicts,
        cleanup: cleanupIssues,
      },
      errorCount,
      warnings: settleInfo?.timedOut ? ["visual stability timeout"] : [],
      instrumentation: {
        ...obsData.cleanup,
        affectsTiming: true,
        notes: "MutationObserver, rAF signature/motion sampling, WAAPI/native scroll spies, animation/transition listeners, geometry reads, and method spies instrument the measured switch; methodMs includes their overhead.",
      },
    };
    if ((params.artifactDetail ?? "compact") === "compact") {
      if (stepResult.snapshots?.initial) delete stepResult.snapshots.initial.layout;
      if (stepResult.snapshots?.final) delete stepResult.snapshots.final.layout;
      if (stepResult.validation?.expected) delete stepResult.validation.expected.tree;
      if (stepResult.validation?.actual) stepResult.validation.actual = { ...stepResult.validation.actual, leaves: stepResult.validation.actual.leaves?.slice(0, 40) };
      if (stepResult.trace) stepResult.trace.events = stepResult.trace.events?.slice(0, 300) ?? [];
      if (stepResult.sidebars) {
        // Keep per-step sidebar summaries compact; detailed DOM lists are not serialized here.
      }
    }
    return stepResult;
  }

  function aggregateTransient(steps) {
    const names = [
      "emptyMain",
      "zeroVisibleLeaf",
      "headerMismatch",
      "duplicateHeader",
      "leafMismatch",
      "activeModelMismatch",
      "activeDomMismatch",
      "focusOutsideMainLeaf",
      "anyIssue",
    ];
    const out = {};
    for (const name of names) {
      let frames = 0;
      let totalMs = 0;
      let peakMs = 0;
      let peakFrames = 0;
      let stepsWithFrames = 0;
      for (const step of steps) {
        const stat = step.transient?.[name];
        if (!stat) continue;
        frames += stat.frames ?? 0;
        totalMs += stat.totalMs ?? 0;
        if ((stat.peakMs ?? 0) > peakMs) peakMs = stat.peakMs;
        if ((stat.peakFrames ?? 0) > peakFrames) peakFrames = stat.peakFrames;
        if ((stat.frames ?? 0) > 0) stepsWithFrames += 1;
      }
      out[name] = { frames, totalMs: round(totalMs, 2), peakMs: round(peakMs, 2), peakFrames, stepsWithFrames };
    }
    return out;
  }

  /** Aggregates per-step CSS animation/transition counts and durations into sequence totals; pure. */
  function aggregateAnimation(steps) {
    const animations = { start: 0, end: 0, cancel: 0, pendingAtStepEnd: 0, byName: {}, totalDurationMs: 0, maxDurationMs: 0 };
    const transitions = { run: 0, start: 0, end: 0, cancel: 0, pendingAtStepEnd: 0, byProperty: {}, totalDurationMs: 0, maxDurationMs: 0 };
    for (const step of steps) {
      const anim = step.animation?.animations;
      if (anim) {
        animations.start += anim.start ?? 0;
        animations.end += anim.end ?? 0;
        animations.cancel += anim.cancel ?? 0;
        animations.pendingAtStepEnd += anim.pending ?? 0;
        animations.totalDurationMs += anim.totalDurationMs ?? 0;
        if ((anim.maxDurationMs ?? 0) > animations.maxDurationMs) animations.maxDurationMs = anim.maxDurationMs;
        for (const [name, count] of Object.entries(anim.byName ?? {})) {
          animations.byName[name] = (animations.byName[name] ?? 0) + count;
        }
      }
      const trans = step.animation?.transitions;
      if (trans) {
        transitions.run += trans.run ?? 0;
        transitions.start += trans.start ?? 0;
        transitions.end += trans.end ?? 0;
        transitions.cancel += trans.cancel ?? 0;
        transitions.pendingAtStepEnd += trans.pending ?? 0;
        transitions.totalDurationMs += trans.totalDurationMs ?? 0;
        if ((trans.maxDurationMs ?? 0) > transitions.maxDurationMs) transitions.maxDurationMs = trans.maxDurationMs;
        for (const [property, count] of Object.entries(trans.byProperty ?? {})) {
          transitions.byProperty[property] = (transitions.byProperty[property] ?? 0) + count;
        }
      }
    }
    animations.totalDurationMs = round(animations.totalDurationMs, 2);
    animations.maxDurationMs = round(animations.maxDurationMs, 2);
    transitions.totalDurationMs = round(transitions.totalDurationMs, 2);
    transitions.maxDurationMs = round(transitions.maxDurationMs, 2);
    return { animations, transitions };
  }

  function aggregateMotion(steps) {
    const out = {
      geometry: { framesChanged: 0, changes: 0, maxDeltaPx: 0, totalAbsDeltaPx: 0 },
      scroll: { framesChanged: 0, changes: 0, leftChanges: 0, topChanges: 0, totalAbsDeltaPx: 0, maxAbsDeltaPx: 0 },
      transform: { framesChanged: 0, changes: 0 },
    };
    for (const step of steps) {
      const motion = step.motion;
      if (!motion) continue;
      out.geometry.framesChanged += motion.geometry?.framesChanged ?? 0;
      out.geometry.changes += motion.geometry?.changes ?? 0;
      out.geometry.totalAbsDeltaPx += motion.geometry?.totalAbsDeltaPx ?? 0;
      if ((motion.geometry?.maxDeltaPx ?? 0) > out.geometry.maxDeltaPx) out.geometry.maxDeltaPx = motion.geometry.maxDeltaPx;
      out.scroll.framesChanged += motion.scroll?.framesChanged ?? 0;
      out.scroll.changes += motion.scroll?.changes ?? 0;
      out.scroll.leftChanges += motion.scroll?.leftChanges ?? 0;
      out.scroll.topChanges += motion.scroll?.topChanges ?? 0;
      out.scroll.totalAbsDeltaPx += motion.scroll?.totalAbsDeltaPx ?? 0;
      if ((motion.scroll?.maxAbsDeltaPx ?? 0) > out.scroll.maxAbsDeltaPx) out.scroll.maxAbsDeltaPx = motion.scroll.maxAbsDeltaPx;
      out.transform.framesChanged += motion.transform?.framesChanged ?? 0;
      out.transform.changes += motion.transform?.changes ?? 0;
    }
    out.geometry.maxDeltaPx = round(out.geometry.maxDeltaPx, 2);
    out.geometry.totalAbsDeltaPx = round(out.geometry.totalAbsDeltaPx, 2);
    out.scroll.maxAbsDeltaPx = round(out.scroll.maxAbsDeltaPx, 2);
    out.scroll.totalAbsDeltaPx = round(out.scroll.totalAbsDeltaPx, 2);
    return out;
  }

  function aggregateScrollIntoView(steps) {
    const entries = [];
    let calls = 0;
    for (const step of steps) {
      const scroll = step.scrollIntoView;
      if (!scroll) continue;
      calls += scroll.calls ?? 0;
      for (const entry of scroll.entries ?? []) {
        if (entries.length < 100) entries.push({ ...entry, step: step.step });
      }
    }
    return { calls, entries };
  }

  function aggregateLongTasks(steps) {
    const out = { supported: false, count: 0, totalMs: 0, maxMs: 0, entries: [] };
    for (const step of steps) {
      const tasks = step.longTasks;
      if (!tasks) continue;
      if (tasks.supported) out.supported = true;
      out.count += tasks.count ?? 0;
      out.totalMs += tasks.totalMs ?? 0;
      if ((tasks.maxMs ?? 0) > out.maxMs) out.maxMs = tasks.maxMs;
      for (const entry of tasks.entries ?? []) {
        if (out.entries.length < 100) out.entries.push({ ...entry, step: step.step });
      }
    }
    out.totalMs = round(out.totalMs, 2);
    out.maxMs = round(out.maxMs, 2);
    return out;
  }

  /** Sums per-step main-workspace mutation counters into a sequence total; pure. */
  function sumMutationStats(steps) {
    const out = {
      records: 0,
      addedElements: 0,
      removedElements: 0,
      addedTextNodes: 0,
      removedTextNodes: 0,
      attributeChanges: 0,
      characterDataChanges: 0,
      headersAdded: 0,
      headersRemoved: 0,
      leafContainersAdded: 0,
      leafContainersRemoved: 0,
      byAttribute: {},
      byCategory: {},
    };
    for (const step of steps) {
      const m = step.mutations;
      if (!m) continue;
      for (const key of [
        "records",
        "addedElements",
        "removedElements",
        "addedTextNodes",
        "removedTextNodes",
        "attributeChanges",
        "characterDataChanges",
        "headersAdded",
        "headersRemoved",
        "leafContainersAdded",
        "leafContainersRemoved",
      ]) out[key] += m[key] ?? 0;
      for (const [name, count] of Object.entries(m.byAttribute ?? {})) out.byAttribute[name] = (out.byAttribute[name] ?? 0) + count;
      for (const [name, count] of Object.entries(m.byCategory ?? {})) out.byCategory[name] = (out.byCategory[name] ?? 0) + count;
    }
    return out;
  }

  /**
   * Aggregates per-step sidebar preservation/mutation stats and initial-vs-final comparisons for
   * both sides. Pure; empty steps still produce zeroed counts and preserved=false.
   */
  function aggregateSidebars(steps, initialSidebars, finalSidebars) {
    const sides = ["left", "right"];
    const summary = {};
    for (const side of sides) {
      const stepSides = steps.map((step) => step.sidebars?.[side]).filter(Boolean);
      const sumField = (path) => stepSides.reduce((total, item) => total + (path(item) ?? 0), 0);
      summary[side] = {
        stepsPreserved: stepSides.filter((item) => item.preserved === true).length,
        leaves: {
          totalReused: sumField((item) => item.leaves?.reused),
          totalCreated: sumField((item) => item.leaves?.created),
          totalRemoved: sumField((item) => item.leaves?.removed),
          finalLeavesNotInitial: finalSidebars?.[side]?.raw
            ? finalSidebars[side].raw.leafIds.filter((id) => !new Set(initialSidebars?.[side]?.raw?.leafIds ?? []).has(id)).length
            : null,
        },
        headers: {
          totalReused: sumField((item) => item.headers?.reused),
          totalCreated: sumField((item) => item.headers?.created),
          totalRemoved: sumField((item) => item.headers?.removed),
        },
        leafContainers: {
          totalReused: sumField((item) => item.leafContainers?.reused),
          totalCreated: sumField((item) => item.leafContainers?.created),
          totalRemoved: sumField((item) => item.leafContainers?.removed),
        },
        mutations: stepSides.reduce((acc, item) => {
          const m = item.mutations;
          if (!m) return acc;
          acc.records += m.records ?? 0;
          acc.addedElements += m.addedElements ?? 0;
          acc.removedElements += m.removedElements ?? 0;
          acc.attributeChanges += m.attributeChanges ?? 0;
          return acc;
        }, { records: 0, addedElements: 0, removedElements: 0, attributeChanges: 0 }),
        activeHeaderPreservedAll: stepSides.length > 0 && stepSides.every((item) => item.activeHeaderPreserved === true),
        collapsedPreservedAll: stepSides.length > 0 && stepSides.every((item) => item.collapsedPreserved === true),
        dimensionsPreservedAll: stepSides.length > 0 && stepSides.every((item) => item.dimensionsPreserved === true),
      };
    }
    const initialFinal = compareSidebars(initialSidebars, finalSidebars, null);
    const stepsPreserved = steps.every((step) => step.sidebars?.preserved === true);
    return {
      preserved: stepsPreserved && initialFinal.preserved === true,
      stepsPreserved: steps.filter((step) => step.sidebars?.preserved === true).length,
      stepCount: steps.length,
      initial: summarizeSidebarState(initialSidebars),
      final: summarizeSidebarState(finalSidebars),
      initialFinalComparison: {
        preserved: initialFinal.preserved,
        left: initialFinal.left,
        right: initialFinal.right,
      },
      left: summary.left,
      right: summary.right,
    };
  }

  function aggregateMetaNumbers(steps) {
    const sums = {};
    const flags = {};
    for (const step of steps) {
      const meta = step.meta;
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) continue;
      for (const [key, value] of Object.entries(meta)) {
        if (typeof value === "number" && Number.isFinite(value)) {
          sums[key] = round((sums[key] ?? 0) + value, 3);
        } else if (typeof value === "boolean") {
          flags[key] = (flags[key] ?? 0) + (value ? 1 : 0);
        }
      }
    }
    return { numericSums: sums, booleanTrueCounts: flags };
  }

  /**
   * Reads plugin active state, data.json, and native workspaces.json and compares them with the
   * requested sequence and live final workspace. Read-only; read errors are recorded in result fields
   * and reported as stale flags/diffs, never thrown.
   */
  async function checkPersistedModel(args) {
    const { ws, plugin, startName, sequence, finalSnapshot, finalValidationStart, pluginActivePath } = args;
    const model = plugin.state?.workspaces ?? {};
    const modelActive = typeof model.active === "string" ? model.active : null;
    const modelItems = model.items && typeof model.items === "object" ? model.items : {};
    const modelItem = modelActive ? modelItems[modelActive] : null;
    const modelItemValidation = modelItem ? validateAgainst(ws, modelItem, finalSnapshot, { includeFocus: false }) : null;
    const modelKeys = Object.keys(modelItems).sort();

    const dataJsonRead = await readAdapterJson(".obsidian/plugins/omux/data.json");
    const dataJson = dataJsonRead.readable ? dataJsonRead.data : null;
    const dataJsonActive = typeof dataJson?.workspaces?.active === "string" ? dataJson.workspaces.active : null;
    const dataJsonItems = dataJson?.workspaces?.items && typeof dataJson.workspaces.items === "object" ? dataJson.workspaces.items : null;
    const dataJsonKeys = dataJsonItems ? Object.keys(dataJsonItems).sort() : [];

    const nativeRead = await readAdapterJson(".obsidian/workspaces.json");
    const native = nativeRead.readable ? nativeRead.data : null;
    const nativeActive = typeof native?.active === "string" ? native.active : null;
    const nativeItems = native?.workspaces && typeof native.workspaces === "object" ? native.workspaces : null;
    const nativeKeys = nativeItems ? Object.keys(nativeItems).sort() : [];

    const emptyWorkspaces = [];
    for (const [name, item] of Object.entries(modelItems)) {
      if (itemLeafCount(item) === 0) emptyWorkspaces.push(name);
    }
    const expectedPath = sequence.slice();
    const activePathAfter = pluginActivePath.slice(1);
    const activePathMatches = activePathAfter.length === expectedPath.length &&
      expectedPath.every((target, index) => activePathAfter[index] === target);
    const flags = [];
    if (modelActive !== startName) flags.push("model-active-name");
    if (!modelItemValidation?.targetMatch) flags.push("model-active-item-vs-live");
    if (!dataJsonRead.readable) flags.push("data-json-unreadable");
    else {
      if (dataJsonActive !== modelActive) flags.push("data-json-active-vs-model");
      if (!arraysEqual(dataJsonKeys, modelKeys)) flags.push("data-json-keys-vs-model");
    }
    if (!nativeRead.readable) flags.push("native-workspaces-unreadable");
    else {
      if (nativeActive !== modelActive) flags.push("native-active-vs-model");
      if (!arraysEqual(nativeKeys, modelKeys)) flags.push("native-keys-vs-model");
    }
    if (!finalValidationStart?.targetMatch) flags.push("live-final-vs-start");

    return {
      expectedActiveName: startName,
      expectedPath,
      pluginActiveName: modelActive,
      pluginActivePath,
      pluginActivePathMatchesSequence: activePathMatches,
      pluginActiveItemMatchesLive: modelItemValidation?.targetMatch ?? false,
      pluginActiveItemDiffs: modelItemValidation?.diffs?.slice(0, 10) ?? [],
      fixtureStartItemMatchesLive: finalValidationStart?.targetMatch ?? false,
      fixtureStartItemDiffs: finalValidationStart?.diffs?.slice(0, 10) ?? [],
      dataJson: {
        readable: dataJsonRead.readable,
        error: dataJsonRead.error ?? null,
        path: ".obsidian/plugins/omux/data.json",
        active: dataJsonActive,
        matchesModelActive: dataJsonActive === modelActive,
        workspaceKeysMatchModel: arraysEqual(dataJsonKeys, modelKeys),
        keys: dataJsonKeys,
      },
      nativeWorkspaces: {
        readable: nativeRead.readable,
        error: nativeRead.error ?? null,
        path: ".obsidian/workspaces.json",
        active: nativeActive,
        matchesModelActive: nativeActive === modelActive,
        workspaceKeysMatchModel: arraysEqual(nativeKeys, modelKeys),
        keys: nativeKeys,
      },
      emptyWorkspaces,
      stale: flags.length > 0,
      staleFlags: flags,
    };
  }

  /**
   * Aggregates all steps and sample-boundary captures into the sequence summary: timing/phases,
   * validation, transient/frame health, churn/reuse/leaks, sidebars/pane/cleanup, animations/WAAPI/
   * scroll, motion, CPU/viewport/meta, and persisted-model checks. Pure; returns a JSON-safe object.
   */
  function buildSequenceSummary(args) {
    // 1. Timing, phases, validation, transient frames, and frame health.
    const {
      steps, startName, sequence, startValidation, finalValidationStart,
      sampleInitialSnapshot, sampleFinalSnapshot, sampleInitialHeaderEls, sampleInitialLeafEls,
      sampleFinalHeaderEls, sampleFinalLeafEls, sampleInitialDomCount, sampleFinalDomCount,
      domCounts, persistedModel, droppedFrameThresholdMs,
      sampleInitialSidebars, sampleFinalSidebars, paneState, rendererCpu,
      viewportAtStart, viewportAtEnd, documentInitialCount, documentFinalCount,
    } = args;
    const completed = steps.length === sequence.length;
    const stepMethod = numericStats(steps.map((step) => step.timing?.methodMs));
    const stepSettle = numericStats(steps.map((step) => step.timing?.settleMs));
    const stepVisualSettle = numericStats(steps.map((step) => step.timing?.visualSettleMs));
    const stepTotal = numericStats(steps.map((step) => step.timing?.totalMs));
    const totalMethodMs = round(steps.reduce((sum, step) => sum + (step.timing?.methodMs ?? 0), 0), 3);
    const totalSettleMs = round(steps.reduce((sum, step) => sum + (step.timing?.settleMs ?? 0), 0), 3);
    const totalVisualSettleMs = round(steps.reduce((sum, step) => sum + (step.timing?.visualSettleMs ?? 0), 0), 3);
    const totalMs = round(steps.reduce((sum, step) => sum + (step.timing?.totalMs ?? 0), 0), 3);
    const phaseNames = [
      "firstDomMutationMs",
      "firstTargetLeafVisibleMs",
      "firstTargetActiveLeafVisibleMs",
      "targetActivationCompleteMs",
      "allTargetHeadersLeavesPresentMs",
      "targetFocusCompleteMs",
      "methodSettledMs",
      "visualStableMs",
      "visualSettleAfterMethodMs",
      "quietSettledMs",
      "settleAfterMethodMs",
    ];
    const phaseStats = {};
    for (const name of phaseNames) phaseStats[name] = numericStats(steps.map((step) => step.phases?.[name]));

    const allIntervals = [];
    for (const step of steps) {
      for (const frame of step.frames?.samples ?? []) {
        if (typeof frame.dt === "number" && Number.isFinite(frame.dt)) allIntervals.push(frame.dt);
      }
    }
    const frameHealth = frameHealthFromIntervals(allIntervals, droppedFrameThresholdMs);

    const failingSteps = steps
      .filter((step) => step.validation?.targetMatch !== true)
      .map((step) => ({
        step: step.step,
        from: step.from,
        target: step.target,
        diffs: step.validation?.diffs ?? ["validation missing"],
      }));
    const lastStep = steps[steps.length - 1] ?? null;
    const returnStep = lastStep && lastStep.target === startName ? lastStep : null;
    const returnToStart = {
      completed,
      step: returnStep?.step ?? null,
      target: startName,
      targetMatch: completed && returnStep?.validation?.targetMatch === true,
      activeMatch: returnStep?.validation?.activeMatch === true,
      focusOk: returnStep?.validation?.focusOk === true,
      sourceMatch: returnStep?.sourceValidation?.targetMatch === true,
      diffs: returnStep?.validation?.diffs ?? [],
    };

    const initialLeafIds = new Set(sampleInitialSnapshot.leaves.map((leaf) => leaf.id));
    const finalLeafIds = new Set(sampleFinalSnapshot.leaves.map((leaf) => leaf.id));
    const finalLeavesNotInInitial = sampleFinalSnapshot.leaves.filter((leaf) => !initialLeafIds.has(leaf.id)).length;
    const initialLeavesNotInFinal = sampleInitialSnapshot.leaves.filter((leaf) => !finalLeafIds.has(leaf.id)).length;
    const transientIdUnion = new Set();
    for (const step of steps) {
      for (const id of step.leaves?.transientIds ?? []) transientIdUnion.add(id);
    }
    const sumStep = (path) => {
      let total = 0;
      for (const step of steps) {
        const value = path(step);
        if (typeof value === "number") total += value;
      }
      return total;
    };
    const leafCountDelta = sampleFinalSnapshot.leaves.length - sampleInitialSnapshot.leaves.length;
    const headerCountDelta = sampleFinalHeaderEls.length - sampleInitialHeaderEls.size;
    const leafContainerCountDelta = sampleFinalLeafEls.length - sampleInitialLeafEls.size;
    const domElementCountDelta = sampleFinalDomCount - sampleInitialDomCount;
    const finalHeadersNotInitial = sampleFinalHeaderEls.filter((el) => !sampleInitialHeaderEls.has(el)).length;
    const finalLeafContainersNotInitial = sampleFinalLeafEls.filter((el) => !sampleInitialLeafEls.has(el)).length;

    const emptyWorkspaces = persistedModel?.emptyWorkspaces ?? [];
    // 2. Churn/reuse, animation/WAAPI/native-scroll, settling, motion, leaks, and meta aggregates.
    const waapiAggregate = {
      calls: 0,
      durationMsTotal: 0,
      byDurationMs: {},
      byTargetClass: {},
      callsByMethod: { play: 0, pause: 0, finish: 0, cancel: 0 },
      entries: [],
      trackedTotal: 0,
      trackedStates: { running: 0, pending: 0, finished: 0, idle: 0, paused: 0, other: 0 },
      pendingTrackedTotal: 0,
      stepsWithCalls: 0,
    };
    const nativeScrollAggregate = {
      scrollToCalls: 0,
      smoothScrollToCalls: 0,
      instantScrollToCalls: 0,
      byBehavior: {},
      tabsScrollIntoCalls: 0,
      tabsScrollIntoViewSmoothCalls: 0,
      scrollEvents: 0,
      scrollTargets: {},
      entries: [],
      tabsScrollIntoViewEntries: [],
      scrollEventEntries: [],
      entriesTruncated: false,
    };
    const animationTraceAggregate = {
      framesWithAnyRunning: 0,
      framesWithFiniteRunning: 0,
      framesWithWaapiRunning: 0,
      maxConcurrentRunning: 0,
      maxConcurrentFinite: 0,
      maxConcurrentWaapi: 0,
      lastFiniteAnimationAtMs: null,
      lastScrollActivityAtMs: null,
    };
    const lateMutationsAggregate = {
      afterMethod: 0,
      afterVisualStable: 0,
      firstAfterMethodAtMs: null,
      lastAfterMethodAtMs: null,
      lastAfterVisualStableAtMs: null,
    };
    const settlingAggregate = {
      stepsSettled: 0,
      stepsQuietSettled: 0,
      stepsTimedOut: 0,
      stepsSettledWhileAnimating: 0,
      stepsAnimationQuiet: 0,
      stepsScrollIdle: 0,
      pendingAtFinishFiniteTotal: 0,
      pendingAtFinishWaapiTotal: 0,
      pendingAtFinishRunningTotal: 0,
      pendingAtFinishMaxTotal: 0,
      maxFiniteRunningAtFinish: 0,
    };
    const cleanupAggregate = {
      valid: true,
      invalidSteps: [],
      hooksRestored: true,
      observerRestored: true,
      pendingWaapiTotal: 0,
      pendingFiniteTotal: 0,
      noTransitionRestoredSteps: 0,
      appContainerNoTransitionBefore: 0,
      appContainerNoTransitionAfter: 0,
    };
    for (const step of steps) {
      const wa = step.waapi;
      if (wa) {
        if ((wa.calls ?? 0) > 0) waapiAggregate.stepsWithCalls += 1;
        waapiAggregate.calls += wa.calls ?? 0;
        waapiAggregate.durationMsTotal += wa.durationMsTotal ?? 0;
        for (const [key, value] of Object.entries(wa.byDurationMs ?? {})) waapiAggregate.byDurationMs[key] = (waapiAggregate.byDurationMs[key] ?? 0) + value;
        for (const [key, value] of Object.entries(wa.byTargetClass ?? {})) waapiAggregate.byTargetClass[key] = (waapiAggregate.byTargetClass[key] ?? 0) + value;
        for (const key of Object.keys(waapiAggregate.callsByMethod)) waapiAggregate.callsByMethod[key] += wa.callsByMethod?.[key] ?? 0;
        waapiAggregate.trackedTotal += wa.trackedTotal ?? 0;
        for (const key of Object.keys(waapiAggregate.trackedStates)) waapiAggregate.trackedStates[key] += wa.trackedStates?.[key] ?? 0;
        waapiAggregate.pendingTrackedTotal += wa.pendingTracked ?? 0;
        for (const entry of wa.entries ?? []) {
          if (waapiAggregate.entries.length < 120) waapiAggregate.entries.push({ ...entry, step: step.step });
        }
      }
      const ns = step.nativeScroll;
      if (ns) {
        nativeScrollAggregate.scrollToCalls += ns.scrollToCalls ?? 0;
        nativeScrollAggregate.smoothScrollToCalls += ns.smoothScrollToCalls ?? 0;
        nativeScrollAggregate.instantScrollToCalls += ns.instantScrollToCalls ?? 0;
        for (const [key, value] of Object.entries(ns.byBehavior ?? {})) nativeScrollAggregate.byBehavior[key] = (nativeScrollAggregate.byBehavior[key] ?? 0) + value;
        nativeScrollAggregate.tabsScrollIntoCalls += ns.tabsScrollIntoCalls ?? 0;
        nativeScrollAggregate.tabsScrollIntoViewSmoothCalls += ns.tabsScrollIntoViewSmoothCalls ?? 0;
        nativeScrollAggregate.scrollEvents += ns.scrollEvents ?? 0;
        for (const [key, value] of Object.entries(ns.scrollTargets ?? {})) nativeScrollAggregate.scrollTargets[key] = (nativeScrollAggregate.scrollTargets[key] ?? 0) + value;
        for (const entry of ns.entries ?? []) {
          if (nativeScrollAggregate.entries.length < 120) nativeScrollAggregate.entries.push({ ...entry, step: step.step });
          else nativeScrollAggregate.entriesTruncated = true;
        }
        for (const entry of ns.tabsScrollIntoViewEntries ?? []) {
          if (nativeScrollAggregate.tabsScrollIntoViewEntries.length < 120) nativeScrollAggregate.tabsScrollIntoViewEntries.push({ ...entry, step: step.step });
        }
        for (const entry of ns.scrollEventEntries ?? []) {
          if (nativeScrollAggregate.scrollEventEntries.length < 120) nativeScrollAggregate.scrollEventEntries.push({ ...entry, step: step.step });
        }
      }
      const at = step.animationTrace;
      if (at) {
        animationTraceAggregate.framesWithAnyRunning += at.framesWithAnyRunning ?? 0;
        animationTraceAggregate.framesWithFiniteRunning += at.framesWithFiniteRunning ?? 0;
        animationTraceAggregate.framesWithWaapiRunning += at.framesWithWaapiRunning ?? 0;
        if ((at.maxConcurrentRunning ?? 0) > animationTraceAggregate.maxConcurrentRunning) animationTraceAggregate.maxConcurrentRunning = at.maxConcurrentRunning;
        if ((at.maxConcurrentFinite ?? 0) > animationTraceAggregate.maxConcurrentFinite) animationTraceAggregate.maxConcurrentFinite = at.maxConcurrentFinite;
        if ((at.maxConcurrentWaapi ?? 0) > animationTraceAggregate.maxConcurrentWaapi) animationTraceAggregate.maxConcurrentWaapi = at.maxConcurrentWaapi;
        if (at.lastFiniteAnimationAtMs != null) animationTraceAggregate.lastFiniteAnimationAtMs = Math.max(animationTraceAggregate.lastFiniteAnimationAtMs ?? 0, at.lastFiniteAnimationAtMs);
        if (at.lastScrollActivityAtMs != null) animationTraceAggregate.lastScrollActivityAtMs = Math.max(animationTraceAggregate.lastScrollActivityAtMs ?? 0, at.lastScrollActivityAtMs);
      }
      const lm = step.lateMutations;
      if (lm) {
        lateMutationsAggregate.afterMethod += lm.afterMethod ?? 0;
        lateMutationsAggregate.afterVisualStable += lm.afterVisualStable ?? 0;
        if (lm.firstAfterMethodAtMs != null) lateMutationsAggregate.firstAfterMethodAtMs = lateMutationsAggregate.firstAfterMethodAtMs == null ? lm.firstAfterMethodAtMs : Math.min(lateMutationsAggregate.firstAfterMethodAtMs, lm.firstAfterMethodAtMs);
        if (lm.lastAfterMethodAtMs != null) lateMutationsAggregate.lastAfterMethodAtMs = Math.max(lateMutationsAggregate.lastAfterMethodAtMs ?? 0, lm.lastAfterMethodAtMs);
        if (lm.lastAfterVisualStableAtMs != null) lateMutationsAggregate.lastAfterVisualStableAtMs = Math.max(lateMutationsAggregate.lastAfterVisualStableAtMs ?? 0, lm.lastAfterVisualStableAtMs);
      }
      const st = step.stability;
      if (st) {
        if (st.settled === true) settlingAggregate.stepsSettled += 1;
        if (st.quietSettled === true) settlingAggregate.stepsQuietSettled += 1;
        if (st.timedOut === true) settlingAggregate.stepsTimedOut += 1;
        if (st.settledWhileAnimating === true) settlingAggregate.stepsSettledWhileAnimating += 1;
        if (st.animationQuiet === true) settlingAggregate.stepsAnimationQuiet += 1;
        if (st.scrollIdle === true) settlingAggregate.stepsScrollIdle += 1;
        const pending = st.pendingAtFinish ?? {};
        settlingAggregate.pendingAtFinishFiniteTotal += pending.finiteRunning ?? 0;
        settlingAggregate.pendingAtFinishWaapiTotal += pending.waapiRunning ?? 0;
        settlingAggregate.pendingAtFinishRunningTotal += pending.running ?? 0;
        if ((pending.running ?? 0) > settlingAggregate.pendingAtFinishMaxTotal) settlingAggregate.pendingAtFinishMaxTotal = pending.running;
        if ((pending.finiteRunning ?? 0) > settlingAggregate.maxFiniteRunningAtFinish) settlingAggregate.maxFiniteRunningAtFinish = pending.finiteRunning;
      }
      const cl = step.cleanup;
      if (cl) {
        if (cl.valid !== true) {
          cleanupAggregate.valid = false;
          cleanupAggregate.invalidSteps.push({ step: step.step, target: step.target, issues: cl.issues ?? [] });
        }
        if (cl.hooksRestored !== true) cleanupAggregate.hooksRestored = false;
        if (step.instrumentation?.restored === false) cleanupAggregate.observerRestored = false;
        cleanupAggregate.pendingWaapiTotal += cl.pendingWaapi ?? 0;
        cleanupAggregate.pendingFiniteTotal += cl.pendingFiniteAnimations ?? 0;
        if (cl.noTransitionRestored === true) cleanupAggregate.noTransitionRestoredSteps += 1;
        if (cl.appContainerBefore?.noTransition) cleanupAggregate.appContainerNoTransitionBefore += 1;
        if (cl.appContainerAfter?.noTransition) cleanupAggregate.appContainerNoTransitionAfter += 1;
      }
    }
    waapiAggregate.durationMsTotal = round(waapiAggregate.durationMsTotal, 2);
    // 3. Sidebar/pane/CPU/cleanup summary and sequence result assembly.
    const sidebarsAggregate = aggregateSidebars(steps, sampleInitialSidebars, sampleFinalSidebars);
    const cleanupValid = cleanupAggregate.valid && cleanupAggregate.hooksRestored && cleanupAggregate.observerRestored && cleanupAggregate.pendingWaapiTotal === 0 && cleanupAggregate.pendingFiniteTotal === 0;
    const docElementDelta = typeof documentInitialCount === "number" && typeof documentFinalCount === "number" ? documentFinalCount - documentInitialCount : null;
    return {
      stepCount: sequence.length,
      completedSteps: steps.length,
      completed,
      sequence: sequence.slice(),
      timing: {
        totalMethodMs,
        totalSettleMs,
        totalVisualSettleMs,
        totalMs,
        stepMethod,
        stepSettle,
        stepVisualSettle,
        stepTotal,
      },
      phases: phaseStats,
      validation: {
        targetMatch: completed && failingSteps.length === 0 && startValidation?.targetMatch === true,
        startMatch: startValidation?.targetMatch === true,
        allStepsMatch: steps.length > 0 && steps.every((step) => step.validation?.targetMatch === true),
        matchedSteps: steps.filter((step) => step.validation?.targetMatch === true).length,
        failedSteps: failingSteps.length,
        failingSteps,
        restoredToInitial: finalValidationStart?.targetMatch === true,
        returnToStart,
      },
      transient: aggregateTransient(steps),
      runtimeErrors: {
        window: steps.reduce((sum, step) => sum + (step.errors?.window?.length ?? 0), 0),
        plugin: steps.reduce((sum, step) => sum + (step.errors?.plugin?.length ?? 0), 0),
        stepErrors: steps.filter((step) => step.errorCount > 0).length,
      },
      frameHealth,
      animation: aggregateAnimation(steps),
      waapi: waapiAggregate,
      nativeScroll: nativeScrollAggregate,
      animationTrace: animationTraceAggregate,
      lateMutations: lateMutationsAggregate,
      settling: settlingAggregate,
      motion: aggregateMotion(steps),
      scrollIntoView: aggregateScrollIntoView(steps),
      longTasks: aggregateLongTasks(steps),
      mutations: sumMutationStats(steps),
      leaves: {
        initialCount: sampleInitialSnapshot.leaves.length,
        finalCount: sampleFinalSnapshot.leaves.length,
        leafCountDelta,
        totalReused: sumStep((step) => step.leaves?.reused),
        totalCreated: sumStep((step) => step.leaves?.created),
        totalRemoved: sumStep((step) => step.leaves?.removed),
        totalViewStateChanged: sumStep((step) => step.leaves?.viewStateChanged),
        totalSetViewStateCalls: sumStep((step) => step.leaves?.setViewStateCalls),
        totalDetachCalls: sumStep((step) => step.leaves?.detachCalls),
        totalCreateLeafCalls: sumStep((step) => step.leaves?.createLeafCalls),
        finalLeavesNotInInitialIds: finalLeavesNotInInitial,
        initialLeavesNotInFinalIds: initialLeavesNotInFinal,
        transientIdsUnion: transientIdUnion.size,
        peakCount: Math.max(sampleInitialSnapshot.leaves.length, sampleFinalSnapshot.leaves.length, ...steps.map((step) => step.leaves?.peakCount ?? 0)),
      },
      headers: {
        initialCount: sampleInitialHeaderEls.size,
        finalCount: sampleFinalHeaderEls.length,
        countDelta: headerCountDelta,
        totalReused: sumStep((step) => step.headers?.reused),
        totalCreated: sumStep((step) => step.headers?.created),
        totalRemoved: sumStep((step) => step.headers?.removed),
        totalAddedNodes: sumStep((step) => step.headers?.addedNodes),
        totalRemovedNodes: sumStep((step) => step.headers?.removedNodes),
        finalHeadersNotInitialElements: finalHeadersNotInitial,
      },
      leafContainers: {
        initialCount: sampleInitialLeafEls.size,
        finalCount: sampleFinalLeafEls.length,
        countDelta: leafContainerCountDelta,
        totalReused: sumStep((step) => step.leafContainers?.reused),
        totalCreated: sumStep((step) => step.leafContainers?.created),
        totalRemoved: sumStep((step) => step.leafContainers?.removed),
        totalAddedNodes: sumStep((step) => step.leafContainers?.addedNodes),
        totalRemovedNodes: sumStep((step) => step.leafContainers?.removedNodes),
        finalLeafContainersNotInitialElements: finalLeafContainersNotInitial,
      },
      domNodeGrowth: {
        initial: sampleInitialDomCount,
        perStep: domCounts.slice(1),
        final: sampleFinalDomCount,
        delta: domElementCountDelta,
        peak: Math.max(...domCounts, sampleFinalDomCount),
        documentInitial: documentInitialCount ?? null,
        documentFinal: documentFinalCount ?? null,
        documentDelta: docElementDelta,
      },
      leaks: {
        leafCountDelta,
        headerCountDelta,
        leafContainerCountDelta,
        domElementCountDelta,
        leakedLeaves: Math.max(0, leafCountDelta),
        leakedHeaders: Math.max(0, headerCountDelta),
        leakedLeafContainers: Math.max(0, leafContainerCountDelta),
        leakedDomElements: Math.max(0, domElementCountDelta),
        finalLeavesNotInInitialIds: finalLeavesNotInInitial,
        finalHeadersNotInitialElements: finalHeadersNotInitial,
        emptyWorkspaces,
      },
      persistedModel,
      sidebars: sidebarsAggregate,
      sidebarsPreserved: sidebarsAggregate.preserved === true,
      cleanup: cleanupAggregate,
      cleanupValid,
      paneState: paneState ?? { applied: false, restored: null },
      cpu: rendererCpu ?? { supported: false },
      viewport: { start: viewportAtStart ?? null, end: viewportAtEnd ?? null },
      metaAggregates: aggregateMetaNumbers(steps),
      sidebarChanged: sampleInitialSnapshot.sidebar.left !== sampleFinalSnapshot.sidebar.left ||
        sampleInitialSnapshot.sidebar.right !== sampleFinalSnapshot.sidebar.right,
    };
  }

  /**
   * Runs one sample in the renderer: validates the pristine start, establishes pane-state baseline,
   * executes every switch under per-switch observation, captures final/persisted state, and writes
   * the result file. Method failures abort remaining switches; observation cleanup runs on error and
   * the result is committed as ok:false before returning.
   */
  async function runSample(params) {
    const ws = app.workspace;
    const plugin = app.plugins.plugins.omux;
    const result = baseSampleResult(params);
    const tokens = createTokenState();
    const sequence = Array.isArray(params.sequence) ? [...params.sequence] : [params.targetName];
    result.sequence = sequence;
    result.stepCount = sequence.length;
    let observation = null;
    try {
      if (!plugin?.initialized) throw new Error("Omux plugin is not initialized");
      const startName = params.startName;
      if (plugin.workspaces.activeName !== startName) {
        throw new Error(`Expected active workspace ${startName}, got ${plugin.workspaces.activeName}`);
      }
      const pristineItems = {};
      for (const name of new Set([startName, ...sequence])) {
        const item = plugin.state?.workspaces?.items?.[name];
        if (!item) throw new Error(`Missing fixture workspace item for ${name}`);
        pristineItems[name] = deepClone(item);
      }
      const startItem = pristineItems[startName];
      // 1. Preflight the pristine start, establish deterministic pane state, and snapshot the baseline.
      const prePaneSnapshot = captureSnapshot(ws, tokens);
      const startValidation = validateAgainst(ws, startItem, prePaneSnapshot, { includeFocus: false });
      result.startValidation = startValidation;
      if (!startValidation.targetMatch) {
        throw new Error(`Start state mismatch: ${(startValidation.diffs ?? []).join("; ") || "unknown mismatch"}`);
      }
      const paneSetup = await setupPaneState(ws);
      const sampleInitialSnapshot = captureSnapshot(ws, tokens);
      const sampleInitialLayout = mainLayoutSnapshot(ws);
      const sampleInitialDomCount = mainDomElementCount(ws);
      const sampleInitialSidebars = captureSidebarState(ws);
      const documentInitialCount = documentElementCount();
      const viewportAtStart = viewportSnapshot(ws);
      result.viewport = { requested: params.viewportRequested ?? null, initial: viewportAtStart };
      const cpuStart = readRendererCpuUsage();
      const sampleWallStart = performance.now();
      const initialRoot = mainRootEl(ws);
      const sampleInitialHeaderEls = new Set(Array.from(initialRoot?.querySelectorAll(".workspace-tab-header") ?? []));
      const sampleInitialLeafEls = new Set(Array.from(initialRoot?.querySelectorAll(".workspace-leaf") ?? []));
      for (const el of sampleInitialHeaderEls) headerToken(tokens, el);
      for (const el of sampleInitialLeafEls) leafContainerToken(tokens, el);

      // 2. Run each switch under observation; method failure stops the sequence after cleanup.
      const fixtureInfo = params.fixtureInfo ?? {};
      const source = await app.vault.adapter.read(METHOD_PATH);
      const factory = compileMethod(source);
      const droppedFrameThresholdMs = params.droppedFrameThresholdMs ?? (1000 / 60) * 2;
      const pluginErrorsBaseline = pluginErrorEntries(plugin).length;
      const steps = [];
      const domCounts = [sampleInitialDomCount];
      const pluginActivePath = [plugin.workspaces.activeName];
      let previousTarget = startName;
      let sampleFinalSnapshot = sampleInitialSnapshot;
      let sampleFinalLayout = sampleInitialLayout;
      let sampleFinalDomCount = sampleInitialDomCount;
      let sampleMethodError = null;
      let aborted = false;

      for (let stepIndex = 0; stepIndex < sequence.length; stepIndex += 1) {
        const targetName = sequence[stepIndex];
        const fromName = stepIndex === 0 ? startName : previousTarget;
        const targetItem = pristineItems[targetName];
        const targetExpected = expectedFromItem(targetItem);
        const targetContentSig = expectedContentSig(targetExpected.tree);
        const stepInitialSnapshot = captureSnapshot(ws, tokens);
        const stepInitialLayout = mainLayoutSnapshot(ws);
        const beforeDomCount = mainDomElementCount(ws);
        const sidebarBefore = captureSidebarState(ws);
        const hookBefore = captureHookSnapshot(ws, app);
        const appBefore = appContainerSnapshot();
        const docBefore = documentElementCount();
        const sourceValidation = validateAgainst(ws, pristineItems[fromName], stepInitialSnapshot, { includeFocus: false });
        const rootBefore = mainRootEl(ws);
        const stepInitialHeaderEls = new Set(Array.from(rootBefore?.querySelectorAll(".workspace-tab-header") ?? []));
        const stepInitialLeafEls = new Set(Array.from(rootBefore?.querySelectorAll(".workspace-leaf") ?? []));
        for (const el of stepInitialHeaderEls) headerToken(tokens, el);
        for (const el of stepInitialLeafEls) leafContainerToken(tokens, el);
        const stepInitialHeaderTokenCount = tokens.nextHeader - 1;
        const stepInitialLeafTokenCount = tokens.nextLeaf - 1;
        const pluginErrorsBefore = pluginErrorEntries(plugin).length;
        const api = {
          app,
          workspace: ws,
          plugin,
          start: startName,
          from: fromName,
          target: targetName,
          startItem: deepClone(startItem),
          fromItem: deepClone(pristineItems[fromName]),
          targetItem: deepClone(targetItem),
          step: stepIndex,
          stepNumber: stepIndex + 1,
          stepCount: sequence.length,
          sequenceIndex: stepIndex,
          sequence: sequence.slice(),
          fixture: fixtureInfo,
          now: () => performance.now(),
        };
        let exported;
        try {
          exported = await factory(api);
        } catch (err) {
          sampleMethodError = err;
          const stepResult = {
            step: stepIndex,
            stepNumber: stepIndex + 1,
            from: fromName,
            target: targetName,
            ok: false,
            error: errorInfo(err),
            meta: null,
            timing: { methodMs: 0, settleMs: null, totalMs: null },
            validation: null,
            sourceValidation: compactValidation(sourceValidation),
            errors: { method: errorInfo(err), window: [], plugin: [], instrumentation: [] },
            errorCount: 1,
            instrumentation: null,
            warnings: [],
          };
          steps.push(stepResult);
          aborted = true;
          break;
        }
        if (typeof exported !== "function") {
          const err = new Error("Method default export must be a function");
          sampleMethodError = err;
          steps.push({
            step: stepIndex,
            stepNumber: stepIndex + 1,
            from: fromName,
            target: targetName,
            ok: false,
            error: errorInfo(err),
            meta: null,
            timing: { methodMs: 0, settleMs: null, totalMs: null },
            validation: null,
            sourceValidation: compactValidation(sourceValidation),
            errors: { method: errorInfo(err), window: [], plugin: [], instrumentation: [] },
            errorCount: 1,
            instrumentation: null,
            warnings: [],
          });
          aborted = true;
          break;
        }

        observation = createObservation(ws, {
          initialSnapshot: stepInitialSnapshot,
          tokens,
          maxTraceEvents: params.maxTraceEvents,
          targetExpected,
          targetContentSig,
          droppedFrameThresholdMs,
        });
        const methodStart = performance.now();
        observation.start(methodStart);
        let methodResult = null;
        let methodError = null;
        let timeoutHandle = null;
        try {
          const timeoutPromise = new Promise((_, reject) => {
            timeoutHandle = window.setTimeout(() => {
              const err = new Error(`Method timed out after ${params.methodTimeoutMs}ms`);
              err.code = "METHOD_TIMEOUT";
              reject(err);
            }, params.methodTimeoutMs);
          });
          const call = Promise.resolve().then(() => exported(api));
          methodResult = await Promise.race([call, timeoutPromise]);
        } catch (err) {
          methodError = err;
        } finally {
          if (timeoutHandle !== null) window.clearTimeout(timeoutHandle);
        }
        const methodResolvedAt = performance.now();
        observation.markMethodResolved(methodResolvedAt);
        let settleInfo = null;
        let settledAt = null;
        if (!methodError) {
          settleInfo = await observation.waitForSettle({
            settleTimeoutMs: params.settleTimeoutMs,
            stableFrames: params.stableFrames,
            quietMs: params.quietMs,
            animationQuietMs: params.animationQuietMs ?? 50,
            scrollIdleMs: params.scrollIdleMs ?? 80,
          });
          settledAt = settleInfo.settledAt;
        }
        const finalSnapshot = captureSnapshot(ws, tokens);
        const obsData = observation.finish();
        observation = null;
        const finalLayout = mainLayoutSnapshot(ws);
        const afterDomCount = mainDomElementCount(ws);
        const sidebarAfter = captureSidebarState(ws);
        const hookAfter = captureHookSnapshot(ws, app);
        const appAfter = appContainerSnapshot();
        const docAfter = documentElementCount();
        const hookDiff = diffHookSnapshot(hookBefore, hookAfter);
        const sidebarComparison = compareSidebars(sidebarBefore, sidebarAfter, obsData.sidebarMutations);
        const pluginErrors = pluginErrorEntries(plugin).slice(pluginErrorsBefore).map((entry) => ({
          timestamp: entry.timestamp,
          scope: entry.scope,
          event: entry.event,
          ...(entry.details !== undefined ? { details: serializeMeta(entry.details) } : {}),
        }));
        const validation = methodError ? null : validateAgainst(ws, targetItem, finalSnapshot, { includeFocus: true });
        const pluginActiveNameAfter = plugin.workspaces.activeName;
        const stepResult = buildStepResult({
          ws, obsData, stepInitialSnapshot, finalSnapshot, stepInitialLayout, finalLayout,
          methodStart, methodResolvedAt, settledAt, settleInfo, validation, sourceValidation,
          pluginErrors, params, tokens, stepInitialHeaderEls, stepInitialLeafEls,
          stepInitialHeaderTokenCount, stepInitialLeafTokenCount, targetName, fromName,
          stepIndex, methodResult, methodError, beforeDomCount, afterDomCount, pluginActiveNameAfter,
          sidebarComparison, hookDiff, appBefore, appAfter, docBefore, docAfter,
        });
        steps.push(stepResult);
        domCounts.push(afterDomCount);
        pluginActivePath.push(pluginActiveNameAfter);
        sampleFinalSnapshot = finalSnapshot;
        sampleFinalLayout = finalLayout;
        sampleFinalDomCount = afterDomCount;
        previousTarget = targetName;
        if (methodError) {
          sampleMethodError = methodError;
          aborted = true;
          break;
        }
      }

      // 3. Capture final live state, pane restoration, and model/mirror checks.
      const finalCellSnapshot = captureSnapshot(ws, tokens);
      sampleFinalSnapshot = finalCellSnapshot;
      const sampleFinalSidebars = captureSidebarState(ws);
      const documentFinalCount = documentElementCount();
      const viewportAtEnd = viewportSnapshot(ws);
      const cpuEnd = readRendererCpuUsage();
      const sampleWallMs = round(Math.max(0, performance.now() - sampleWallStart), 3);
      const rendererCpuBase = cpuDelta(cpuStart, cpuEnd);
      const rendererCpu = rendererCpuBase.supported
        ? {
          ...rendererCpuBase,
          wallMs: sampleWallMs,
          cpuWallRatio: sampleWallMs > 0 ? round(rendererCpuBase.totalMs / sampleWallMs, 4) : null,
        }
        : { supported: false, wallMs: sampleWallMs };
      const paneAfter = capturePaneStateSnapshot(ws);
      const paneState = comparePaneState(paneSetup, paneAfter);
      const finalRoot = mainRootEl(ws);
      const sampleFinalHeaderEls = Array.from(finalRoot?.querySelectorAll(".workspace-tab-header") ?? []);
      const sampleFinalLeafEls = Array.from(finalRoot?.querySelectorAll(".workspace-leaf") ?? []);
      const finalValidationStart = validateAgainst(ws, pristineItems[startName], sampleFinalSnapshot, { includeFocus: true });
      const allSamplePluginErrors = pluginErrorEntries(plugin).slice(pluginErrorsBaseline).map((entry) => ({
        timestamp: entry.timestamp,
        scope: entry.scope,
        event: entry.event,
        ...(entry.details !== undefined ? { details: serializeMeta(entry.details) } : {}),
      }));
      const persistedModel = await checkPersistedModel({
        ws, plugin, startName, sequence, finalSnapshot: sampleFinalSnapshot,
        finalValidationStart, pluginActivePath,
      });
      // 4. Aggregate metrics and cleanup/error accounting, then commit the sample artifact result.
      const sequenceSummary = buildSequenceSummary({
        steps, startName, sequence, startValidation, finalValidationStart,
        sampleInitialSnapshot, sampleFinalSnapshot, sampleInitialHeaderEls, sampleInitialLeafEls,
        sampleFinalHeaderEls, sampleFinalLeafEls, sampleInitialDomCount, sampleFinalDomCount,
        domCounts, persistedModel, droppedFrameThresholdMs,
        sampleInitialSidebars, sampleFinalSidebars, paneState, rendererCpu,
        viewportAtStart, viewportAtEnd, documentInitialCount, documentFinalCount,
      });
      result.steps = steps;
      result.sequenceSummary = sequenceSummary;
      result.timing = sequenceSummary.timing;
      result.phases = sequenceSummary.phases;
      result.viewport = { requested: params.viewportRequested ?? null, initial: viewportAtStart, final: viewportAtEnd };
      result.cleanup = {
        valid: sequenceSummary.cleanupValid === true,
        cleanup: sequenceSummary.cleanup,
        sidebarsPreserved: sequenceSummary.sidebarsPreserved === true,
      };
      result.snapshots = {
        initial: {
          activeLeafId: sampleInitialSnapshot.activeLeafId,
          activeTabGroupId: sampleInitialSnapshot.activeTabGroupId,
          tree: sampleInitialSnapshot.tree,
          leaves: sampleInitialSnapshot.leaves,
          focus: sampleInitialSnapshot.focus,
          layout: sampleInitialLayout,
          domElementCount: sampleInitialDomCount,
        },
        final: {
          activeLeafId: sampleFinalSnapshot.activeLeafId,
          activeTabGroupId: sampleFinalSnapshot.activeTabGroupId,
          tree: sampleFinalSnapshot.tree,
          leaves: sampleFinalSnapshot.leaves,
          dom: sampleFinalSnapshot.dom,
          focus: sampleFinalSnapshot.focus,
          layout: sampleFinalLayout,
          domElementCount: sampleFinalDomCount,
        },
        initialHeaderCount: sampleInitialHeaderEls.size,
        finalHeaderCount: sampleFinalHeaderEls.length,
        initialLeafContainerCount: sampleInitialLeafEls.size,
        finalLeafContainerCount: sampleFinalLeafEls.length,
        sidebarChanged: sequenceSummary.sidebarChanged,
        sidebars: {
          initial: summarizeSidebarState(sampleInitialSidebars),
          final: summarizeSidebarState(sampleFinalSidebars),
        },
        viewport: { initial: viewportAtStart, final: viewportAtEnd },
      };
      if (sampleMethodError) {
        result.errors.method = errorInfo(sampleMethodError);
        result.error = result.errors.method;
      }
      const stepWindowErrors = steps.flatMap((step) => (step.errors?.window ?? []).map((entry) => ({ ...entry, step: step.step })));
      const instrumentationConflicts = steps.flatMap((step) => (step.errors?.instrumentation ?? []).map((entry) => ({ step: step.step, conflict: entry })));
      const cleanupErrors = steps.flatMap((step) => (step.errors?.cleanup ?? []).map((issue) => ({ step: step.step, issue })));
      result.errors.window = stepWindowErrors;
      result.errors.plugin = allSamplePluginErrors;
      result.errors.instrumentation = instrumentationConflicts;
      result.errors.cleanup = cleanupErrors;
      result.errorCount = (result.errors.method ? 1 : 0) + result.errors.window.length + result.errors.plugin.length + result.errors.instrumentation.length + result.errors.cleanup.length;
      result.ok = !sampleMethodError && result.errorCount === 0 && !aborted && sequenceSummary.cleanupValid === true;
      result.warnings = steps.flatMap((step) => (step.warnings ?? []).map((warning) => ({ step: step.step, warning })));
      result.instrumentation = {
        stepsInstrumented: steps.filter((step) => step.instrumentation).length,
        restored: steps.every((step) => !step.instrumentation || step.instrumentation.restored === true),
        hooksRestored: sequenceSummary.cleanup.hooksRestored === true,
        cleanupValid: sequenceSummary.cleanupValid === true,
        conflicts: instrumentationConflicts,
        affectsTiming: true,
        notes: "Per-switch instrumentation uses MutationObserver, rAF signature/motion sampling, WAAPI and native scroll spies, animation/transition listeners, geometry reads, longtask PerformanceObserver, and method spies; methodMs includes their overhead.",
      };
      await writeResult(RESULT_PATH, result);
      return {
        ok: result.ok,
        targetMatch: sequenceSummary.validation.targetMatch,
        error: result.errors.method?.message ?? null,
      };
    } catch (err) {
      if (observation) {
        try { observation.finish(); } catch {}
      }
      result.error = errorInfo(err);
      result.errors.method = result.error;
      result.ok = false;
      result.errorCount = 1;
      try { await writeResult(RESULT_PATH, result); } catch {}
      return { ok: false, error: result.error.message };
    }
  }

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
    waitQuiet,
    disablePlugin,
    enablePlugin,
  };
})();
