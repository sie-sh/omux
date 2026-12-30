// Pure helpers shared by both benchmark renderer entries. Injected before renderer.js so the
// renderer runtime remains self-contained and never needs module loading inside Obsidian.
(() => {
  "use strict";

  function round(value, digits = 2) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function deepClone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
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

  function compileMethod(source) {
    const transformed = source.replace(/^\s*export\s+default\s+/m, "return ");
    if (transformed === source) throw new Error("Method script must have an `export default` function");
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    return new AsyncFunction("api", transformed);
  }

  function findMethodOwner(obj, name) {
    let current = obj;
    while (current) {
      if (Object.prototype.hasOwnProperty.call(current, name)) return current;
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function sidebarRoot(ws, side) {
    return side === "left" ? ws.leftSplit : side === "right" ? ws.rightSplit : null;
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

  function leafId(leaf) {
    if (!leaf || typeof leaf !== "object") return "";
    return typeof leaf.id === "string" ? leaf.id : String(leaf.id ?? "");
  }

  function arraysEqual(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }

  async function writeResult(resultPath, result) {
    await app.vault.adapter.write(resultPath, JSON.stringify(result));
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

  globalThis.__omuxBenchCommon = {
    round,
    deepClone,
    waitFrame,
    compileMethod,
    findMethodOwner,
    sidebarRoot,
    mainRootEl,
    leafId,
    arraysEqual,
    writeResult,
    disablePlugin,
    enablePlugin,
  };
})();
