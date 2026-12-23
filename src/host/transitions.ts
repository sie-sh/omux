let transitionLockCount = 0;
let transitionTimer: number | null = null;

interface SidedockElement {
  animate?: Element["animate"];
}

/**
 * Collapse/expand animate sidedock width with WAAPI for 140ms. Making the dock's
 * own animate return null during one toggle forces Obsidian's synchronous
 * final-style/completion fallback without affecting other elements.
 */
export function withInstantSidedockAnimation<T>(split: unknown, action: () => T): T {
  const containerEl = (split as { containerEl?: SidedockElement } | null | undefined)?.containerEl;
  if (!containerEl || typeof containerEl.animate !== "function") return action();
  const hadOwn = Object.prototype.hasOwnProperty.call(containerEl, "animate");
  const original = containerEl.animate;
  try {
    containerEl.animate = (() => null as unknown as Animation) as Element["animate"];
    return action();
  } finally {
    if (hadOwn) containerEl.animate = original;
    else Reflect.deleteProperty(containerEl, "animate");
  }
}

export function beginNoTransitions(): () => void {
  const container = document.querySelector<HTMLElement>(".app-container");
  if (!container) return () => {};
  if (transitionTimer !== null) {
    window.clearTimeout(transitionTimer);
    transitionTimer = null;
  }
  transitionLockCount += 1;
  container.classList.add("no-transition");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    transitionLockCount = Math.max(0, transitionLockCount - 1);
    if (transitionLockCount > 0) return;
    if (transitionTimer !== null) window.clearTimeout(transitionTimer);
    transitionTimer = window.setTimeout(() => {
      transitionTimer = null;
      if (transitionLockCount === 0) container.classList.remove("no-transition");
    }, 500);
  };
}
