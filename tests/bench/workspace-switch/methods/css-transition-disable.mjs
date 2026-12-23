// Scoped CSS transition-suppression experiment. Adds `.no-transition` (via
// Obsidian's app.disableCssTransition when available) for the duration of the
// Omux switch and restores the exact pre-switch class state in finally.
export default async function cssTransitionDisable(api) {
  const app = api.app;
  const container = document.querySelector(".app-container");
  if (!container) throw new Error("Missing .app-container");
  const wasNoTransition = container.classList.contains("no-transition");
  let usedAppApi = false;
  let classAfterLoad = null;

  try {
    if (typeof app.disableCssTransition === "function") {
      app.disableCssTransition();
      usedAppApi = true;
    } else {
      container.classList.add("no-transition");
    }
    const ok = await api.plugin.workspaces.load(api.target);
    classAfterLoad = container.classList.contains("no-transition");
    return { ok, usedAppApi, wasNoTransition, classAfterLoad };
  } finally {
    if (usedAppApi && typeof app.enableCssTransition === "function") {
      try { app.enableCssTransition(); } catch {}
    }
    // Restore the exact pre-call class state (Obsidian's hook has no refcount).
    if (wasNoTransition) container.classList.add("no-transition");
    else container.classList.remove("no-transition");
  }
}
