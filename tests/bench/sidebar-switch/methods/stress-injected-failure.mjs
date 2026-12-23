// sidebar-stress: injected-failure
export default async function stressInjectedFailure(api) {
  return globalThis.__omuxSidebarStress.run(api, "injected-failure");
}
