// sidebar-experiment: changed-side
export default async function changedSide(api) {
  return globalThis.__omuxSidebarStrategies.run(api, "changed-side");
}
