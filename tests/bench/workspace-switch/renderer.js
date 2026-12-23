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
    const scrollIntoViewStats = { calls: 0, entries: [] };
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
        if (!inMain) continue;
        mutationStats.records += 1;
        if (firstMutationAt === null) {
          firstMutationAt = now;
          if (phases.firstDomMutationMs === null) phases.firstDomMutationMs = round(now - t0, 2);
        }
        lastMutationAt = now;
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
        scrollIntoViewStats.calls += 1;
        const token = motionToken(tokens, this);
        const className = String(this.className || "").slice(0, 80);
        if (scrollIntoViewStats.entries.length < 50) {
          scrollIntoViewStats.entries.push({ t: round(performance.now() - t0, 2), token, className });
        }
        addEvent("dom.scrollIntoView", { token, className });
      }
      return Reflect.apply(original, this, args);
    }, "Element.scrollIntoView");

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

    function sampleFrame() {
      if (!sampling) return;
      const now = performance.now();
      const dt = Math.max(0, now - previousFrameAt);
      previousFrameAt = now;
      frameIntervals.push(dt);
      const frame = captureDetailedFrame(ws, tokens, previousMotion);
      previousMotion = frame.motionNext ?? previousMotion;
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

    async function waitForSettle(settleOpts) {
      const deadline = performance.now() + settleOpts.settleTimeoutMs;
      while (performance.now() < deadline) {
        const remaining = deadline - performance.now();
        await waitForNextFrame(Math.min(100, Math.max(8, remaining)));
        const now = performance.now();
        if (stableFramesSinceResolve >= settleOpts.stableFrames && (now - lastMutationAt) >= settleOpts.quietMs) {
          phases.visualStableMs = round(now - t0, 2);
          if (methodResolvedAt !== null) phases.settleAfterMethodMs = round(now - methodResolvedAt, 2);
          return { settled: true, timedOut: false, settledAt: now };
        }
      }
      const now = performance.now();
      phases.visualStableMs = round(now - t0, 2);
      if (methodResolvedAt !== null) phases.settleAfterMethodMs = round(now - methodResolvedAt, 2);
      return { settled: false, timedOut: true, settledAt: now };
    }

    function finish() {
      if (finished) return finishedData;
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
      if (longTaskObserver) {
        try { longTaskObserver.disconnect(); } catch {}
        longTaskObserver = null;
      }
      for (let index = restores.length - 1; index >= 0; index -= 1) restores[index]();
      for (const resolve of [...frameWaiters]) resolve();
      frameWaiters.clear();

      if (phases.firstDomMutationMs === null && firstMutationAt !== null) {
        phases.firstDomMutationMs = round(firstMutationAt - t0, 2);
      }
      if (methodResolvedAt === null && methodResolved) methodResolvedAt = performance.now();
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
          entries: scrollIntoViewStats.entries,
        },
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
        stableFrames: params.stableFrames,
        quietMs: params.quietMs,
        maxTraceEvents: params.maxTraceEvents,
        droppedFrameThresholdMs: round(params.droppedFrameThresholdMs ?? (1000 / 60) * 2, 2),
      },
      timing: {},
      phases: {},
      steps: [],
      sequenceSummary: {},
      snapshots: {},
      errors: { method: null, window: [], plugin: [], instrumentation: [] },
      errorCount: 0,
      warnings: [],
      instrumentation: null,
    };
  }

  function buildStepResult(args) {
    const {
      ws, obsData, stepInitialSnapshot, finalSnapshot, stepInitialLayout, finalLayout,
      methodStart, methodResolvedAt, settledAt, settleInfo, validation, sourceValidation,
      pluginErrors, params, tokens, stepInitialHeaderEls, stepInitialLeafEls,
      stepInitialHeaderTokenCount, stepInitialLeafTokenCount, targetName, fromName,
      stepIndex, methodResult, methodError, beforeDomCount, afterDomCount, pluginActiveNameAfter,
    } = args;
    const t0 = obsData.t0;
    const methodErrorInfo = methodError ? errorInfo(methodError) : null;
    const errorCount = (methodErrorInfo ? 1 : 0) +
      obsData.windowErrors.length +
      pluginErrors.length +
      (obsData.cleanup.restored ? 0 : obsData.cleanup.conflicts.length);
    const frameSamples = obsData.frameSamples;
    const changedFrameIndices = frameSamples.filter((frame) => frame.c).map((frame) => frame.i);
    const methodResolvedMs = methodResolvedAt - methodStart;
    const settleMs = settledAt != null && !methodError ? Math.max(0, settledAt - methodResolvedAt) : null;
    const phasesOut = { ...obsData.phases };
    if (settleMs != null && phasesOut.settleAfterMethodMs == null) phasesOut.settleAfterMethodMs = round(settleMs, 2);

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
        totalMs: settleMs != null ? round(Math.max(0, settledAt - methodStart), 3) : null,
        methodStartMs: round(methodStart - t0, 3),
        methodResolvedAtMs: round(methodResolvedAt - t0, 3),
        settledAtMs: settledAt != null ? round(settledAt - t0, 3) : null,
      },
      stability: {
        settled: settleInfo ? settleInfo.settled : false,
        timedOut: settleInfo ? settleInfo.timedOut : false,
        skippedForMethodError: !!methodError,
        stableFrames: params.stableFrames,
        quietMs: params.quietMs,
        settleTimeoutMs: params.settleTimeoutMs,
        lastChangeAtMs: round(Math.max(0, obsData.lastChangeAt - t0), 2),
        lastMutationAtMs: round(Math.max(0, obsData.lastMutationAt - t0), 2),
      },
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
      },
      errorCount,
      warnings: settleInfo?.timedOut ? ["visual stability timeout"] : [],
      instrumentation: {
        ...obsData.cleanup,
        affectsTiming: true,
        notes: "MutationObserver, rAF signature sampling, geometry/motion reads, event listeners, animation/transition listeners, and method spies instrument the measured switch; methodMs includes their overhead.",
      },
    };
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

  function buildSequenceSummary(args) {
    const {
      steps, startName, sequence, startValidation, finalValidationStart,
      sampleInitialSnapshot, sampleFinalSnapshot, sampleInitialHeaderEls, sampleInitialLeafEls,
      sampleFinalHeaderEls, sampleFinalLeafEls, sampleInitialDomCount, sampleFinalDomCount,
      domCounts, persistedModel, droppedFrameThresholdMs,
    } = args;
    const completed = steps.length === sequence.length;
    const stepMethod = numericStats(steps.map((step) => step.timing?.methodMs));
    const stepSettle = numericStats(steps.map((step) => step.timing?.settleMs));
    const stepTotal = numericStats(steps.map((step) => step.timing?.totalMs));
    const totalMethodMs = round(steps.reduce((sum, step) => sum + (step.timing?.methodMs ?? 0), 0), 3);
    const totalSettleMs = round(steps.reduce((sum, step) => sum + (step.timing?.settleMs ?? 0), 0), 3);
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
    return {
      stepCount: sequence.length,
      completedSteps: steps.length,
      completed,
      sequence: sequence.slice(),
      timing: {
        totalMethodMs,
        totalSettleMs,
        totalMs,
        stepMethod,
        stepSettle,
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
      sidebarChanged: sampleInitialSnapshot.sidebar.left !== sampleFinalSnapshot.sidebar.left ||
        sampleInitialSnapshot.sidebar.right !== sampleFinalSnapshot.sidebar.right,
    };
  }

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
      const sampleInitialSnapshot = captureSnapshot(ws, tokens);
      const sampleInitialLayout = mainLayoutSnapshot(ws);
      const sampleInitialDomCount = mainDomElementCount(ws);
      const startValidation = validateAgainst(ws, startItem, sampleInitialSnapshot, { includeFocus: false });
      result.startValidation = startValidation;
      if (!startValidation.targetMatch) {
        throw new Error(`Start state mismatch: ${(startValidation.diffs ?? []).join("; ") || "unknown mismatch"}`);
      }
      const initialRoot = mainRootEl(ws);
      const sampleInitialHeaderEls = new Set(Array.from(initialRoot?.querySelectorAll(".workspace-tab-header") ?? []));
      const sampleInitialLeafEls = new Set(Array.from(initialRoot?.querySelectorAll(".workspace-leaf") ?? []));
      for (const el of sampleInitialHeaderEls) headerToken(tokens, el);
      for (const el of sampleInitialLeafEls) leafContainerToken(tokens, el);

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
          });
          settledAt = settleInfo.settledAt;
        }
        const finalSnapshot = captureSnapshot(ws, tokens);
        const obsData = observation.finish();
        observation = null;
        const finalLayout = mainLayoutSnapshot(ws);
        const afterDomCount = mainDomElementCount(ws);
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

      const finalCellSnapshot = captureSnapshot(ws, tokens);
      sampleFinalSnapshot = finalCellSnapshot;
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
      const sequenceSummary = buildSequenceSummary({
        steps, startName, sequence, startValidation, finalValidationStart,
        sampleInitialSnapshot, sampleFinalSnapshot, sampleInitialHeaderEls, sampleInitialLeafEls,
        sampleFinalHeaderEls, sampleFinalLeafEls, sampleInitialDomCount, sampleFinalDomCount,
        domCounts, persistedModel, droppedFrameThresholdMs,
      });
      result.steps = steps;
      result.sequenceSummary = sequenceSummary;
      result.timing = sequenceSummary.timing;
      result.phases = sequenceSummary.phases;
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
      };
      if (sampleMethodError) {
        result.errors.method = errorInfo(sampleMethodError);
        result.error = result.errors.method;
      }
      const stepWindowErrors = steps.flatMap((step) => (step.errors?.window ?? []).map((entry) => ({ ...entry, step: step.step })));
      const instrumentationConflicts = steps.flatMap((step) => (step.errors?.instrumentation ?? []).map((entry) => ({ step: step.step, conflict: entry })));
      result.errors.window = stepWindowErrors;
      result.errors.plugin = allSamplePluginErrors;
      result.errors.instrumentation = instrumentationConflicts;
      result.errorCount = (result.errors.method ? 1 : 0) + result.errors.window.length + result.errors.plugin.length + result.errors.instrumentation.length;
      result.ok = !sampleMethodError && result.errorCount === 0 && !aborted;
      result.warnings = steps.flatMap((step) => (step.warnings ?? []).map((warning) => ({ step: step.step, warning })));
      result.instrumentation = {
        stepsInstrumented: steps.filter((step) => step.instrumentation).length,
        restored: steps.every((step) => !step.instrumentation || step.instrumentation.restored === true),
        conflicts: instrumentationConflicts,
        affectsTiming: true,
        notes: "Per-switch instrumentation uses MutationObserver, rAF signature/motion sampling, geometry/scroll/transform reads, event and animation listeners, scrollIntoView spy, longtask PerformanceObserver, and method spies; methodMs includes their overhead.",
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
