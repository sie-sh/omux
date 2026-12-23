// sidebar-experiment: occurrence
// sidebar-stress: injected-failure
export default async function stressInjectedFailureOccurrence(api) {
  const host = api.plugin.host;
  if (typeof host.__omuxBenchSidebarStrategy !== "function") {
    throw new Error("stress-injected-failure-occurrence requires the experimental bundle");
  }
  const hadOwn = Object.prototype.hasOwnProperty.call(host, "applySidebarPreset");
  const original = host.applySidebarPreset;
  host.applySidebarPreset = function occurrenceApply(preset, currentBindings, cache, options) {
    return host.__omuxBenchSidebarStrategy("occurrence", preset, currentBindings, cache, options);
  };
  try {
    return await globalThis.__omuxSidebarStress.run(api, "injected-failure");
  } finally {
    if (hadOwn) host.applySidebarPreset = original;
    else delete host.applySidebarPreset;
  }
}
