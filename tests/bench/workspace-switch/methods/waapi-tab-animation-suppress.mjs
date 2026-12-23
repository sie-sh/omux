// Suppress the 200ms tab-header Web Animations API expand/collapse animations
// around the existing Omux switch by immediately finishing tab-header
// animations created through Element.animate during the method. The animate
// hook is restored and any still-running tracked animation is finished/cancelled
// in finally.
export default async function waapiTabAnimationSuppress(api) {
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

  const headerEl = mainRoot()?.querySelector?.(".workspace-tab-header") ??
    document.querySelector(".workspace-tab-header");
  const animateOwner = headerEl ? findMethodOwner(headerEl, "animate") : null;
  const tracked = [];
  let suppressed = 0;
  let originalAnimate = null;
  let wrappedAnimate = null;
  let hadOwn = false;

  function isTabHeaderTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    try {
      return !!el.matches?.(".workspace-tab-header") || !!el.closest?.(".workspace-tab-header");
    } catch {
      return false;
    }
  }

  if (animateOwner && typeof animateOwner.animate === "function") {
    originalAnimate = animateOwner.animate;
    hadOwn = Object.prototype.hasOwnProperty.call(animateOwner, "animate");
    wrappedAnimate = function suppressedAnimate(...args) {
      const animation = Reflect.apply(originalAnimate, this, args);
      if (isTabHeaderTarget(this) && animation && typeof animation.finish === "function") {
        tracked.push(animation);
        suppressed += 1;
        try {
          animation.finish();
        } catch {
          try { animation.cancel(); } catch {}
        }
      }
      return animation;
    };
    animateOwner.animate = wrappedAnimate;
  }

  try {
    const ok = await api.plugin.workspaces.load(api.target);
    return { ok, suppressedAnimations: suppressed, trackedAnimations: tracked.length };
  } finally {
    for (const animation of tracked) {
      try {
        if (animation.playState !== "finished" && animation.playState !== "idle") animation.finish();
      } catch {
        try { animation.cancel(); } catch {}
      }
    }
    if (animateOwner && wrappedAnimate && animateOwner.animate === wrappedAnimate) {
      if (hadOwn) animateOwner.animate = originalAnimate;
      else delete animateOwner.animate;
    }
  }
}
