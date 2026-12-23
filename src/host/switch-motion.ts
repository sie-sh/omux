import type { Workspace } from "obsidian";
import { debugLog } from "../logging";

type AnyMethod = (...args: unknown[]) => unknown;

interface MotionTabsNode {
  type?: string;
  children?: unknown[];
  containerEl?: HTMLElement | null;
  tabsContainerEl?: HTMLElement | null;
  currentTab?: number;
  isStacked?: boolean;
  updateSlidingTabs?: () => void;
  onContainerScroll?: () => void;
  scrollIntoView?: (index: number) => void;
}

export interface SwitchMotionGuard {
  /** Apply one final scroll/geometry/visibility pass before verification and release hooks. */
  finalize(): void;
  release(): void;
}

function findMethodOwner(value: unknown, name: string): Record<string, unknown> | null {
  let current: unknown = value;
  while (current && typeof current === "object") {
    if (Object.prototype.hasOwnProperty.call(current, name)) return current as Record<string, unknown>;
    current = Object.getPrototypeOf(current);
  }
  return null;
}

function mainRootElement(workspace: Workspace): HTMLElement | null {
  try {
    const ws = workspace as unknown as {
      rootSplit?: { containerEl?: HTMLElement };
      containerEl?: HTMLElement;
    };
    return ws.rootSplit?.containerEl ??
      ws.containerEl?.querySelector<HTMLElement>(".workspace-split.mod-root") ??
      ws.containerEl ??
      null;
  } catch {
    return null;
  }
}

function collectMainTabs(workspace: Workspace, root: HTMLElement): MotionTabsNode[] {
  const out: MotionTabsNode[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const live = node as MotionTabsNode;
    const container = live.containerEl;
    if (live.type === "tabs" || typeof live.updateSlidingTabs === "function") {
      if (!container || root.contains(container)) out.push(live);
      return;
    }
    if (Array.isArray(live.children)) {
      for (const child of live.children) walk(child);
    }
  };
  try {
    walk((workspace as unknown as { rootSplit?: unknown }).rootSplit);
  } catch {
    // Missing private root is handled by the caller's normal apply path.
  }
  return out;
}

/**
 * Scopes switch-time motion work to one main-workspace apply:
 * smooth tab scrolling becomes instant, transient stacked geometry/visibility updates are deferred,
 * tab-header WAAPI add/remove animations finish immediately, and all hooks restore in release().
 */
export function beginSwitchMotionGuards(workspace: Workspace): SwitchMotionGuard {
  const root = mainRootElement(workspace);
  if (!root) {
    return { finalize() {}, release() {} };
  }
  const restores: Array<() => void> = [];
  const trackedAnimations: Animation[] = [];
  const originalTabs: {
    updateSlidingTabs?: AnyMethod;
    onContainerScroll?: AnyMethod;
    scrollIntoView?: AnyMethod;
  } = {};
  let suppressedGeometry = 0;
  let smoothedToInstant = 0;
  let suppressedAnimations = 0;
  let finalized = false;

  const patch = (owner: Record<string, unknown> | null, name: string, wrap: (original: AnyMethod) => AnyMethod): void => {
    if (!owner) return;
    const original = owner[name];
    if (typeof original !== "function") return;
    const hadOwn = Object.prototype.hasOwnProperty.call(owner, name);
    const wrapped = wrap(original as AnyMethod);
    owner[name] = wrapped;
    restores.push(() => {
      if (owner[name] !== wrapped) return;
      if (hadOwn) owner[name] = original;
      else delete owner[name];
    });
  };

  const isInMain = (value: unknown): value is HTMLElement =>
    value instanceof HTMLElement && root.contains(value);

  const tabContainer = root.querySelector<HTMLElement>(
    ".workspace-tab-container, .workspace-tab-header-container-inner",
  );
  const scrollToOwner = tabContainer ? findMethodOwner(tabContainer, "scrollTo") : null;
  patch(scrollToOwner, "scrollTo", (original) => function instantMainScrollTo(this: unknown, ...args: unknown[]): unknown {
    if (isInMain(this) && this.matches(".workspace-tab-container, .workspace-tab-header-container-inner")) {
      const options = args[0];
      if (options && typeof options === "object" && "behavior" in options && (options as { behavior?: string }).behavior === "smooth") {
        smoothedToInstant += 1;
        args[0] = { ...(options as Record<string, unknown>), behavior: "auto" };
      }
    }
    return Reflect.apply(original, this, args);
  });

  const scrollViewOwner = findMethodOwner(tabContainer ?? root, "scrollIntoView");
  patch(scrollViewOwner, "scrollIntoView", (original) => function instantMainScrollIntoView(this: unknown, ...args: unknown[]): unknown {
    if (isInMain(this)) {
      const options = args[0];
      if (options && typeof options === "object" && "behavior" in options && (options as { behavior?: string }).behavior === "smooth") {
        smoothedToInstant += 1;
        args[0] = { ...(options as Record<string, unknown>), behavior: "auto" };
      }
    }
    return Reflect.apply(original, this, args);
  });

  const header = root.querySelector<HTMLElement>(".workspace-tab-header") ?? root;
  const animateOwner = findMethodOwner(header, "animate");
  patch(animateOwner, "animate", (original) => function finishHeaderAnimation(this: unknown, ...args: unknown[]): unknown {
    const animation = Reflect.apply(original, this, args) as Animation | undefined;
    if (isInMain(this) && this.matches(".workspace-tab-header, .workspace-tab-header *") && animation && typeof animation.finish === "function") {
      trackedAnimations.push(animation);
      suppressedAnimations += 1;
      try {
        animation.finish();
      } catch {
        try { animation.cancel(); } catch { /* optional animation cleanup */ }
      }
    }
    return animation;
  });

  const tabsAtStart = collectMainTabs(workspace, root);
  const tabsOwner = tabsAtStart.length > 0 ? findMethodOwner(tabsAtStart[0], "updateSlidingTabs") : null;
  const onScrollOwner = tabsAtStart.length > 0 ? findMethodOwner(tabsAtStart[0], "onContainerScroll") : null;
  const scrollIntoOwner = tabsAtStart.length > 0 ? findMethodOwner(tabsAtStart[0], "scrollIntoView") : null;
  for (const [name, owner] of [
    ["updateSlidingTabs", tabsOwner],
    ["onContainerScroll", onScrollOwner],
    ["scrollIntoView", scrollIntoOwner],
  ] as const) {
    if (!owner) continue;
    const original = owner[name];
    if (typeof original !== "function") continue;
    originalTabs[name] = original as AnyMethod;
    const hadOwn = Object.prototype.hasOwnProperty.call(owner, name);
    const wrapped = function deferredTabsMotion(this: unknown, ...args: unknown[]): unknown {
      const node = this as MotionTabsNode;
      const el = node.containerEl;
      const inMain = !el || root.contains(el);
      if (inMain && name !== "scrollIntoView") {
        suppressedGeometry += 1;
        return undefined;
      }
      if (inMain && name === "scrollIntoView") {
        // The tabs class delegates to the tab container's scrollTo; keep the call,
        // which the guard converts from smooth to instant above.
        return Reflect.apply(original as AnyMethod, this, args);
      }
      return Reflect.apply(original as AnyMethod, this, args);
    };
    owner[name] = wrapped;
    restores.push(() => {
      if (owner[name] !== wrapped) return;
      if (hadOwn) owner[name] = original;
      else delete owner[name];
    });
  }

  const finalize = (): void => {
    if (finalized) return;
    finalized = true;
    const tabs = collectMainTabs(workspace, root);
    for (const tab of tabs) {
      const el = tab.containerEl;
      if (el && !root.contains(el)) continue;
      if (originalTabs.updateSlidingTabs) {
        try { Reflect.apply(originalTabs.updateSlidingTabs, tab, []); } catch { /* optional geometry refresh */ }
      }
    }
    for (const tab of tabs) {
      const el = tab.containerEl;
      if (el && !root.contains(el)) continue;
      if (tab.isStacked && typeof tab.scrollIntoView === "function") {
        try { tab.scrollIntoView(tab.currentTab ?? 0); } catch { /* optional final scroll */ }
      }
      if (originalTabs.onContainerScroll) {
        try { Reflect.apply(originalTabs.onContainerScroll, tab, []); } catch { /* optional visibility refresh */ }
      }
    }
    debugLog("motion", "switch guard finalized", () => ({
      smoothedToInstant,
      suppressedGeometry,
      suppressedAnimations,
      trackedAnimations: trackedAnimations.length,
    }));
  };

  return {
    finalize,
    release() {
      for (const animation of trackedAnimations) {
        try {
          if (animation.playState !== "finished" && animation.playState !== "idle") animation.finish();
        } catch {
          try { animation.cancel(); } catch { /* optional animation cleanup */ }
        }
      }
      for (let index = restores.length - 1; index >= 0; index -= 1) restores[index]?.();
    },
  };
}
