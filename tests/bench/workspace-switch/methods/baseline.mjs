export default async function baseline(api) {
  const p = api.plugin;
  const loadResult = await p.workspaces.load(api.target);
  return { loadResult };
}
