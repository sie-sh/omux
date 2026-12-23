// Renderer-side adapter for benchmark-only strategies injected into ObsidianHost.
// Methods call globalThis.__omuxSidebarStrategies.run(api, name), which replaces
// host.applySidebarPreset only for the measured select() and restores it in finally.
(() => {
  "use strict";

  async function run(api, strategy) {
    const plugin = api.plugin;
    const host = plugin?.host;
    if (!host || typeof host.__omuxBenchSidebarStrategy !== "function") {
      throw new Error("sidebar strategy requires the experimental bundle built by experiments/experimental-strategies.mjs");
    }
    const hadOwn = Object.prototype.hasOwnProperty.call(host, "applySidebarPreset");
    const original = host.applySidebarPreset;
    host.applySidebarPreset = function benchmarkApply(preset, currentBindings, cache, options) {
      return host.__omuxBenchSidebarStrategy(strategy, preset, currentBindings, cache, options);
    };
    try {
      return await plugin.sidebars.select(api.target);
    } finally {
      if (hadOwn) host.applySidebarPreset = original;
      else delete host.applySidebarPreset;
    }
  }

  globalThis.__omuxSidebarStrategies = { run };
})();
