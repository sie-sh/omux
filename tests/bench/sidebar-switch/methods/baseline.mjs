export default async function baseline(api) {
  return { ok: await api.plugin.sidebars.select(api.target) };
}
