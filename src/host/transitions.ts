let transitionLockCount = 0;
let transitionFrame: number | null = null;

export function beginNoTransitions(): () => void {
  const container = document.querySelector<HTMLElement>(".app-container");
  if (!container) return () => {};
  if (transitionFrame !== null) {
    window.cancelAnimationFrame(transitionFrame);
    transitionFrame = null;
  }
  transitionLockCount += 1;
  container.classList.add("no-transition");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    transitionLockCount = Math.max(0, transitionLockCount - 1);
    if (transitionLockCount > 0) return;
    transitionFrame = window.requestAnimationFrame(() => {
      transitionFrame = window.requestAnimationFrame(() => {
        transitionFrame = null;
        if (transitionLockCount === 0) container.classList.remove("no-transition");
      });
    });
  };
}
