// Stacked-carousel scroll experiment: run the existing Omux switch while
// converting smooth tab-container scrolling to instant, and suppressing
// Element.scrollIntoView smooth behavior in the main workspace. All hooks and
// final scroll positions are restored in finally.
export default async function instantStackedScroll(api) {
  const ws = api.workspace;
  const mainRoot = () => {
    try {
      return ws.rootSplit?.containerEl ?? ws.containerEl?.querySelector?.(".workspace-split.mod-root") ?? ws.containerEl;
    } catch {
      return null;
    }
  };

  function findMethodOwner(obj, name) {
    let current = obj;
    while (current) {
      if (Object.prototype.hasOwnProperty.call(current, name)) return current;
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function collectTabs(root) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "tabs") out.push(node);
      for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
    };
    walk(root);
    return out;
  }

  function captureScrollState() {
    const root = mainRoot();
    if (!root) return [];
    const els = Array.from(root.querySelectorAll(".workspace-tab-container, .workspace-tab-header-container-inner"));
    return els.map((el) => ({ el, left: el.scrollLeft, top: el.scrollTop }));
  }

  const restores = [];
  function patchMethod(target, name, makeWrapper) {
    if (!target || typeof target[name] !== "function") return;
    const original = target[name];
    const hadOwn = Object.prototype.hasOwnProperty.call(target, name);
    const wrapped = makeWrapper(original);
    target[name] = wrapped;
    restores.push(() => {
      if (target[name] === wrapped) {
        if (hadOwn) target[name] = original;
        else delete target[name];
      }
    });
  }

  const beforeScroll = captureScrollState();
  let afterScroll = null;
  let smoothScrollToConverted = 0;
  let scrollIntoViewConverted = 0;
  let tabsScrollIntoCalls = 0;

  const tabs = collectTabs(ws.rootSplit);
  const tabsOwner = tabs.length > 0 ? findMethodOwner(tabs[0], "scrollIntoView") : null;
  const tabContainer = tabs[0]?.tabsContainerEl ?? tabs[0]?.containerEl?.querySelector?.(".workspace-tab-container") ?? null;
  const scrollToOwner = tabContainer ? findMethodOwner(tabContainer, "scrollTo") : null;
  const scrollIntoViewOwner = findMethodOwner(mainRoot() ?? document.documentElement, "scrollIntoView");

  try {
    patchMethod(tabsOwner, "scrollIntoView", (original) => function instantTabsScrollIntoView(...args) {
      tabsScrollIntoCalls += 1;
      return Reflect.apply(original, this, args);
    });
    patchMethod(scrollToOwner, "scrollTo", (original) => function instantScrollTo(...args) {
      if (this && this.nodeType === 1) {
        const root = mainRoot();
        const isMainTabScroll = !!root && root.contains(this) &&
          typeof this.matches === "function" &&
          this.matches(".workspace-tab-container, .workspace-tab-header-container-inner");
        if (isMainTabScroll && args.length === 1 && args[0] && typeof args[0] === "object" && args[0].behavior === "smooth") {
          smoothScrollToConverted += 1;
          args[0] = { ...args[0], behavior: "auto" };
        }
      }
      return Reflect.apply(original, this, args);
    });
    patchMethod(scrollIntoViewOwner, "scrollIntoView", (original) => function instantScrollIntoView(...args) {
      if (this && this.nodeType === 1) {
        const root = mainRoot();
        if (root && root.contains(this) && args.length === 1 && args[0] && typeof args[0] === "object" && args[0].behavior === "smooth") {
          scrollIntoViewConverted += 1;
          args[0] = { ...args[0], behavior: "auto" };
        }
      }
      return Reflect.apply(original, this, args);
    });

    const ok = await api.plugin.workspaces.load(api.target);
    afterScroll = captureScrollState();
    return {
      ok,
      smoothScrollToConverted,
      scrollIntoViewConverted,
      tabsScrollIntoCalls,
      trackedContainers: afterScroll.length,
    };
  } finally {
    for (let index = restores.length - 1; index >= 0; index -= 1) restores[index]();
    const scrollState = afterScroll ?? beforeScroll;
    for (const item of scrollState) {
      if (!item?.el || !item.el.isConnected) continue;
      try {
        if (item.el.scrollLeft !== item.left) item.el.scrollLeft = item.left;
        if (item.el.scrollTop !== item.top) item.el.scrollTop = item.top;
      } catch {}
    }
  }
}
