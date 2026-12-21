let transitionLockCount = 0;
let transitionTimer: number | null = null;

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
