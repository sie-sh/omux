// sidebar-experiment: deferred-hidden
export default async function deferredHidden(api) {
  return globalThis.__omuxSidebarStrategies.run(api, "deferred-hidden");
}
