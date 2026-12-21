import { canonicalizePreset, samePresetModel, dimensionIssues, domIssues } from "../support/model.mjs";
export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  const duplicates = await evalJs(`
    const p = app.plugins.plugins.omux;
    const names = p.sidebars.presetNames;
    const key = (preset) => {
      preset = window.__legacyPreset(preset);
      const norm = (n) => {
        if (!n) return null;
        if (n.type === "leaf") return { t: "leaf", v: n.viewType };
        if (n.type === "tabs") return { t: "tabs", c: (n.children ?? []).map(norm), ...(n.currentTab ? { i: n.currentTab } : {}), ...(n.stacked ? { s: true } : {}), ...(typeof n.dimension === "number" ? { dim: n.dimension } : {}) };
        return { t: "split", d: n.direction, c: (n.children ?? []).map(norm), ...(typeof n.dimension === "number" ? { dim: n.dimension } : {}), ...(typeof n.width === "number" ? { w: n.width } : {}) };
      };
      return JSON.stringify({ left: norm(preset.left), right: norm(preset.right) });
    };
    const byKey = new Map();
    for (const name of names) {
      const k = key(p.sidebars.getPreset(name));
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(name);
    }
    return [...byKey.values()].filter((group) => group.length > 1);
  `);
  if (duplicates.length > 0) console.log(`INFO duplicate structural sidebar presets: ${JSON.stringify(duplicates)}`);

  const scenarios = [
    { name: "file", focus: "main" },
    { name: "data", focus: "main" },
    { name: "merged", focus: "main" },
    { name: "mergedCurrent", focus: "main" },
    { name: "reorderTabs", focus: "main" },
    { name: "reorderTabs2", focus: "main" },
    { name: "reorderGroups", focus: "main" },
    { name: "nested", focus: "main" },
    { name: "nested2", focus: "main" },
    { name: "complex", focus: "main" },
    { name: "empty", focus: "main" },
    { name: "leftonly", focus: "main" },
    { name: "stacked", focus: "main" },
    { name: "toptabs", focus: "main" },
    { name: "topleaf", focus: "main" },
    { name: "custom", focus: "main" },
    { name: "widthA", focus: "main" },
    { name: "widthB", focus: "main" },
    { name: "flexA", focus: "main" },
    { name: "flexB", focus: "main" },
    { name: "focusSteal", focus: "main" },
    { name: "duplicate", focus: "main" },
    { name: "vault", focus: "main" },
    { name: "file", focus: "main" },
    { name: "reorderTabs2", focus: "sidebar" },
    { name: "complex", focus: "sidebar" },
    { name: "merged", focus: "sidebar" },
    { name: "vault", focus: "sidebar" },
    { name: "file", focus: "sidebar" },
  ];

  const modelFailures = [];
  const domFailures = [];
  const dimensionFailures = [];
  const activeFailures = [];
  const focusFailures = [];
  const statusFailures = [];
  for (const scenario of scenarios) {
    const outcome = await evalJs(`
      const p = app.plugins.plugins.omux;
      const ws = app.workspace;
      if (${JSON.stringify(scenario.focus)} === "main") {
        const main = ws.getLeavesOfType("markdown").find((l) => l.getRoot() === ws.rootSplit);
        if (main) ws.setActiveLeaf(main, { focus: true });
      } else {
        const leaves = [];
        const walk = (n) => { if (!n) return; if (n.type === "leaf") { leaves.push(n); return; } for (const c of n.children ?? []) walk(c); };
        walk(ws.rightSplit);
        const target = leaves.find((l) => l.parent?.type === "tabs" && l.parent.children?.[l.parent.currentTab ?? 0] === l) ?? leaves[0];
        if (target) ws.setActiveLeaf(target, { focus: true });
      }
      const ok = await p.sidebars.select(${JSON.stringify(scenario.name)});
      await new Promise((r) => setTimeout(r, 80));
      const snap = window.__sidebarSnap();
      return { ok, snap };
    `);
    const snap = outcome.snap;
    if (!outcome.ok || snap.active !== scenario.name) {
      activeFailures.push({ scenario, ok: outcome.ok, active: snap.active, errors: snap.errors });
    }
    if (!snap.statusText.includes(scenario.name)) {
      statusFailures.push({ scenario, statusText: snap.statusText, active: snap.active });
    }
    const expected = canonicalizePreset(snap.preset);
    const actual = canonicalizePreset(snap.liveCapture);
    if (!samePresetModel(actual, expected, true)) {
      modelFailures.push({ scenario, expected, actual });
    }
    const issues = domIssues(snap);
    if (issues.length > 0) {
      domFailures.push({ scenario, issues, active: snap.active, preset: snap.preset });
    }
    const dimIssues = dimensionIssues(snap);
    if (dimIssues.length > 0) {
      dimensionFailures.push({ scenario, issues: dimIssues });
    }
    if (scenario.focus === "main" && snap.activeLeaf?.root !== "main") {
      focusFailures.push({ scenario, activeLeaf: snap.activeLeaf });
    }
    if (scenario.focus === "sidebar" && snap.activeLeaf?.root !== "right" && canonicalizePreset(snap.preset).right) {
      focusFailures.push({ scenario, activeLeaf: snap.activeLeaf, expectedRoot: "right" });
    }
  }
  const compact = (list) => JSON.stringify(list.slice(0, 6));
  if (activeFailures.length === 0) pass(`All ${scenarios.length} sidebar preset switches completed`);
  else fail("Some sidebar preset switches did not complete", compact(activeFailures));
  if (statusFailures.length === 0) pass("Status bar reflects the active sidebar preset after every switch");
  else fail("Status bar sidebar preset mismatch", compact(statusFailures));
  if (modelFailures.length === 0) pass("Live sidebar model matches every target preset");
  else fail("Sidebar model mismatch after apply", compact(modelFailures));
  if (domFailures.length === 0) pass("Visible sidebar DOM matches model after every switch (headers, containers, order, active, visibility)");
  else fail("Visible sidebar DOM mismatch after switch", compact(domFailures));
  if (dimensionFailures.length === 0) pass("Sidebar width/dimension values round-trip through presets when enabled");
  else fail("Sidebar dimension round-trip mismatch", compact(dimensionFailures));
  if (focusFailures.length === 0) pass("Sidebar switches preserve main focus and restore sidebar focus to the target leaf");
  else fail("Sidebar switch focus mismatch", compact(focusFailures));

}
