export async function installPageHelpers({ evalJs }) {
  await evalJs(`
    const p = app.plugins.plugins.omux;
    window.__omuxErrors = [];
    if (!window.__origConsoleError) {
      window.__origConsoleError = console.error;
      console.error = (...args) => { window.__omuxErrors.push(args.map(String).join(" ")); window.__origConsoleError(...args); };
    }
    const modelTree = (node) => {
      if (!node) return null;
      if (node.type === "leaf") return { type: "leaf", viewType: node.view?.getViewType?.() ?? node.getViewState?.().type ?? "" };
      if (node.type === "tabs") {
        return {
          type: "tabs",
          currentTab: node.currentTab ?? 0,
          isStacked: node.isStacked === true,
          dimension: typeof node.dimension === "number" ? node.dimension : undefined,
          children: (node.children ?? []).map(modelTree),
        };
      }
      return {
        type: "split",
        direction: node.direction ?? "",
        dimension: typeof node.dimension === "number" ? node.dimension : undefined,
        children: (node.children ?? []).map(modelTree),
      };
    };
    const domTree = (root) => {
      if (!root) return null;
      if (root.type === "leaf") {
        const viewType = root.view?.getViewType?.() ?? root.getViewState?.().type ?? "";
        const style = root.containerEl ? getComputedStyle(root.containerEl) : null;
        return {
          type: "leaf",
          viewType,
          connected: !!root.containerEl?.isConnected,
          display: style?.display ?? "",
          headerActive: !!root.tabHeaderEl?.classList?.contains("is-active"),
          headerConnected: !!root.tabHeaderEl?.isConnected,
          containerParentClass: root.containerEl?.parentElement?.className ?? "",
          headerParentClass: root.tabHeaderEl?.parentElement?.className ?? "",
        };
      }
      if (root.type === "tabs") {
        const kids = root.children ?? [];
        const headerEls = kids.map((k) => k.tabHeaderEl).filter(Boolean);
        const inner = root.tabsInnerEl;
        const tabsContent = root.tabsContainerEl;
        const isStacked = root.isStacked === true;
        // Non-stacked: headers live in tabsInnerEl, containers in tabsContainerEl.
        // Stacked: updateTabDisplay moves both headers and containers into tabsContainerEl.
        const headerHost = isStacked ? tabsContent : inner;
        const domHeaders = headerHost ? Array.from(headerHost.children).filter((el) => headerEls.includes(el)) : [];
        const contentEls = kids.map((k) => k.containerEl).filter(Boolean);
        const domContents = tabsContent ? Array.from(tabsContent.children).filter((el) => contentEls.includes(el)) : [];
        const staleHeaders = headerHost ? Array.from(headerHost.children).filter((el) => el.classList?.contains("workspace-tab-header") && !headerEls.includes(el)).length : 0;
        const staleContents = tabsContent ? Array.from(tabsContent.children).filter((el) => el.classList?.contains("workspace-leaf") && !contentEls.includes(el)).length : 0;
        return {
          type: "tabs",
          currentTab: root.currentTab ?? 0,
          isStacked,
          headerOrder: domHeaders.map((el) => headerEls.indexOf(el)),
          contentOrder: domContents.map((el) => contentEls.indexOf(el)),
          activeHeaders: headerEls.map((el) => el.classList.contains("is-active")),
          visible: kids.map((k) => k.containerEl ? getComputedStyle(k.containerEl).display !== "none" : false),
          staleHeaders,
          staleContents,
          modelChildren: kids.map((k) => k.view?.getViewType?.() ?? k.getViewState?.().type ?? ""),
          children: kids.map(domTree),
        };
      }
      const kids = root.children ?? [];
      const childEls = kids.map((k) => k.containerEl);
      const domKids = root.containerEl ? Array.from(root.containerEl.children).filter((el) => childEls.includes(el)) : [];
      return {
        type: "split",
        direction: root.direction ?? "",
        domChildOrder: domKids.map((el) => childEls.indexOf(el)),
        children: kids.map(domTree),
      };
    };
    const toPreset = (raw) => {
      if (!raw) return { version: 1, left: { tree: null }, right: { tree: null } };
      if (raw.version && raw.left && typeof raw.left === "object" && "tree" in raw.left) return raw;
      const side = (tree, open, width) => {
        const out = { tree: tree ?? null };
        if (typeof open === "boolean") out.open = open;
        if (typeof width === "number") out.width = width;
        else if (tree && typeof tree === "object" && typeof tree.width === "number") out.width = tree.width;
        return out;
      };
      return {
        version: 1,
        left: side(raw.left, raw.leftOpen),
        right: side(raw.right, raw.rightOpen),
      };
    };
    const legacyPreset = (preset) => {
      if (!preset) return null;
      const sideTree = (side) => {
        if (!side) return null;
        if (!("tree" in side)) return side;
        if (!side.tree) return null;
        return typeof side.width === "number" ? { ...side.tree, width: side.width } : side.tree;
      };
      const left = preset.left;
      const right = preset.right;
      return {
        left: sideTree(left),
        right: sideTree(right),
        leftOpen: left && typeof left.open === "boolean" ? left.open : undefined,
        rightOpen: right && typeof right.open === "boolean" ? right.open : undefined,
      };
    };
    window.__toPreset = toPreset;
    window.__legacyPreset = legacyPreset;
    window.__sidebarSnap = () => {
      const ws = app.workspace;
      const active = p.sidebars.activePresetName;
      const preset = legacyPreset(p.sidebars.getPreset(active) ?? null);
      const liveCapture = legacyPreset(p.sidebars.host.captureSidebarPreset());
      const activeLeaf = ws.activeLeaf;
      const hud = document.querySelector(".omux-navigation-hud");
      return {
        active,
        preset,
        liveCapture,
        leftModel: modelTree(ws.leftSplit),
        rightModel: modelTree(ws.rightSplit),
        leftDom: domTree(ws.leftSplit),
        rightDom: domTree(ws.rightSplit),
        leftCollapsed: ws.leftSplit.collapsed === true,
        rightCollapsed: ws.rightSplit.collapsed === true,
        statusText: document.querySelector(".omux-status-sidebar")?.textContent ?? "",
        rootSizes: { left: typeof ws.leftSplit.size === "number" ? ws.leftSplit.size : null, right: typeof ws.rightSplit.size === "number" ? ws.rightSplit.size : null },
        activeLeaf: activeLeaf ? {
          id: activeLeaf.id ?? "",
          type: activeLeaf.view?.getViewType?.() ?? activeLeaf.getViewState?.().type ?? "",
          root: activeLeaf.getRoot?.() === ws.rootSplit ? "main" : activeLeaf.getRoot?.() === ws.leftSplit ? "left" : activeLeaf.getRoot?.() === ws.rightSplit ? "right" : "other",
        } : null,
        focusedClass: document.activeElement?.className ?? "",
        hud: hud ? {
          visible: hud.classList.contains("is-visible"),
          kind: hud.dataset?.kind ?? "",
          current: hud.querySelector(".omux-navigation-hud-current")?.textContent ?? "",
          previous: hud.querySelector(".omux-navigation-hud-previous")?.textContent ?? "",
          next: hud.querySelector(".omux-navigation-hud-next")?.textContent ?? "",
        } : null,
        errors: window.__omuxErrors.slice(),
      };
    };
    window.__trace = [];
    const trace = window.__trace;
    const wrap = (obj, name, label) => {
      if (typeof obj[name] !== "function") return;
      const orig = obj[name];
      obj[name] = async function(...args) {
        const t = performance.now();
        try {
          const res = await orig.apply(this, args);
          trace.push({ t, label, res });
          return res;
        } catch (err) {
          trace.push({ t, label, err: String(err) });
          throw err;
        }
      };
    };
    wrap(p.sidebars, "selectUnlocked", "selectUnlocked");
    wrap(p.sidebars.host, "applySidebarPreset", "host.applySidebarPreset");
    wrap(p.sidebars, "captureLayoutChange", "captureLayoutChange");
    wrap(p.sidebars, "onLayoutChange", "sidebar.onLayoutChange");
    return true;
  `);
}
