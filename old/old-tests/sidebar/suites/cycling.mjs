import { canonicalizePreset, samePresetModel, domIssues } from "../support/model.mjs";

export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  // Cycling with HUD/status and rapid hits.
  const cycleResult = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const main = ws.getLeavesOfType("markdown").find((l) => l.getRoot() === ws.rootSplit);
    if (main) ws.setActiveLeaf(main, { focus: true });
    const names = p.sidebars.presetNames;
    await p.sidebars.select("file");
    let idx = names.indexOf("file");
    const steps = [];
    const deltas = [1, 1, -1, 1, -1, -1, 1, 1, 1];
    for (const delta of deltas) {
      idx = (idx + delta + names.length) % names.length;
      const expected = names[idx];
      await p.cycleSidebar(delta);
      await new Promise((r) => setTimeout(r, 40));
      const snap = window.__sidebarSnap();
      steps.push({ delta, expected, active: snap.active, ok: snap.active === expected, hud: snap.hud });
      steps[steps.length - 1].snap = snap;
    }
    const rapidDeltas = [1, 1, -1, 1, -1, 1];
    let rapidIdx = names.indexOf(p.sidebars.activePresetName);
    const rapidExpected = [];
    for (const delta of rapidDeltas) { rapidIdx = (rapidIdx + delta + names.length) % names.length; rapidExpected.push(names[rapidIdx]); }
    await Promise.all(rapidDeltas.map((delta) => p.cycleSidebar(delta)));
    await new Promise((r) => setTimeout(r, 120));
    const rapidSnap = window.__sidebarSnap();
    return { steps, rapidExpected: rapidExpected[rapidExpected.length - 1], rapidSnap };
  `);
  const cycleFailures = [];
  for (const step of cycleResult.steps) {
    const issues = domIssues(step.snap);
    const expected = canonicalizePreset(step.snap.preset);
    const actual = canonicalizePreset(step.snap.liveCapture);
    const hudOk = !!step.hud?.visible && step.hud.kind === "sidebar" && step.hud.current === step.expected;
    if (!step.ok || issues.length || !hudOk || !samePresetModel(actual, expected, true)) {
      cycleFailures.push({ delta: step.delta, expected: step.expected, active: step.active, issues, hud: step.hud, modelOk: samePresetModel(actual, expected, true) });
    }
  }
  const rapidIssues = domIssues(cycleResult.rapidSnap);
  const rapidExpected = canonicalizePreset(cycleResult.rapidSnap.preset);
  const rapidActual = canonicalizePreset(cycleResult.rapidSnap.liveCapture);
  const rapidOk = cycleResult.rapidSnap.active === cycleResult.rapidExpected && rapidIssues.length === 0 && samePresetModel(rapidActual, rapidExpected, true);
  if (cycleFailures.length === 0) pass("Next/Previous sidebar cycling completes with model/DOM parity");
  else fail("Sidebar cycling failed", JSON.stringify(cycleFailures.slice(0, 5)));
  if (rapidOk) pass("Rapid sidebar Next/Previous hits apply in order with DOM parity", cycleResult.rapidExpected);
  else fail("Rapid sidebar cycling failed", JSON.stringify({ expected: cycleResult.rapidExpected, active: cycleResult.rapidSnap.active, issues: rapidIssues }));

}
