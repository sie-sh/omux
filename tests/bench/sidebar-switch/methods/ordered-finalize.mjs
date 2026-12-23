// sidebar-experiment: ordered-finalize
export default async function orderedFinalize(api) {
  return globalThis.__omuxSidebarStrategies.run(api, "ordered-finalize");
}
