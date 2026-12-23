// sidebar-stress: high-volume
export default async function stressHighVolume(api) {
  return globalThis.__omuxSidebarStress.run(api, "high-volume");
}
