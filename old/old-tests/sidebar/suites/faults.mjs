import { canonicalizePreset, samePresetModel, domIssues } from "../support/model.mjs";
export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  // Fault injection: apply failure and persistence failure must roll back live + store + HUD.
  const fault = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const main = ws.getLeavesOfType("markdown").find((l) => l.getRoot() === ws.rootSplit);
    if (main) ws.setActiveLeaf(main, { focus: true });
    await p.sidebars.select("file");
    const host = p.sidebars.host;
    const originalApply = host.applySidebarPreset;
    const applyBefore = window.__sidebarSnap();
    let applyThrown = null;
    host.applySidebarPreset = async () => false;
    try { await p.cycleSidebar(1); } catch (e) { applyThrown = String(e); }
    await new Promise((r) => setTimeout(r, 40));
    const applyAfter = window.__sidebarSnap();
    host.applySidebarPreset = originalApply;

    await p.sidebars.select("file");
    const persistBefore = window.__sidebarSnap();
    const originalPersist = p.persistData;
    let persistThrown = null;
    p.persistData = async () => { throw new Error("injected persist failure"); };
    try { await p.sidebars.select("data"); } catch (e) { persistThrown = String(e); }
    await new Promise((r) => setTimeout(r, 40));
    const persistAfter = window.__sidebarSnap();
    const storedActive = p.state.sidebars.active;
    p.persistData = originalPersist;
    return {
      applyThrown,
      applyBefore: { active: applyBefore.active, model: applyBefore.liveCapture, hud: applyBefore.hud },
      applyAfter: { active: applyAfter.active, model: applyAfter.liveCapture, hud: applyAfter.hud },
      persistThrown,
      persistBefore: { active: persistBefore.active, model: persistBefore.liveCapture },
      persistAfter: { active: persistAfter.active, model: persistAfter.liveCapture, statusText: persistAfter.statusText },
      storedActive,
    };
  `);
  const applyRollbackOk = fault.applyAfter.active === "file"
    && samePresetModel(canonicalizePreset(fault.applyAfter.model), canonicalizePreset(fault.applyBefore.model), true)
    && !(fault.applyAfter.hud?.visible);
  if (applyRollbackOk) pass("Failed sidebar apply rolls back active/model and retracts HUD");
  else fail("Failed sidebar apply rollback/HUD mismatch", JSON.stringify(fault));

  const persistRollbackOk = fault.persistAfter.active === "file"
    && fault.storedActive === "file"
    && samePresetModel(canonicalizePreset(fault.persistAfter.model), canonicalizePreset(fault.persistBefore.model), true);
  if (persistRollbackOk) pass("Sidebar persistence failure rolls back active/live state");
  else fail("Sidebar persistence failure did not roll back", JSON.stringify({ persistThrown: fault.persistThrown, before: fault.persistBefore.active, after: fault.persistAfter.active, stored: fault.storedActive, status: fault.persistAfter.statusText }));

  // Overlapping selects must serialize.
  const overlap = await evalJs(`
    const p = app.plugins.plugins.omux;
    const host = p.sidebars.host;
    const original = host.applySidebarPreset;
    let calls = 0;
    host.applySidebarPreset = async function(preset) {
      calls += 1;
      await new Promise((r) => setTimeout(r, 35));
      return original.call(this, preset);
    };
    try {
      await p.sidebars.select("file");
      const [a, b] = await Promise.all([p.sidebars.select("complex"), p.sidebars.select("vault")]);
      await new Promise((r) => setTimeout(r, 60));
      const snap = window.__sidebarSnap();
      return { a, b, calls, active: snap.active, issues: [], snap };
    } finally {
      host.applySidebarPreset = original;
    }
  `);
  const overlapIssues = domIssues(overlap.snap);
  if (overlap.a && overlap.b && overlap.active === "vault" && overlapIssues.length === 0) {
    pass("Overlapping sidebar selects serialize and apply in order");
  } else {
    fail("Overlapping sidebar selects failed", JSON.stringify({ a: overlap.a, b: overlap.b, active: overlap.active, issues: overlapIssues }));
  }

}
