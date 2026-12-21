export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  const openState = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const leaf = (viewType) => ({ type: "leaf", viewType });
    const tabs = (views, extra = {}) => ({ type: "tabs", children: views.map(leaf), ...extra });
    const side = (groups) => ({ type: "split", direction: "horizontal", children: groups.map((g) => Array.isArray(g) ? tabs(g) : g) });
    const presets = p.state.sidebars.presets;
    presets.openBoth = window.__toPreset({ left: side([["file-explorer"]]), right: side([["outline"]]), leftOpen: true, rightOpen: true });
    presets.openClosed = window.__toPreset({ left: side([["file-explorer"]]), right: side([["outline"]]), leftOpen: false, rightOpen: false });
    presets.openRightClosed = window.__toPreset({ left: side([["file-explorer"]]), right: side([["outline"]]), leftOpen: true, rightOpen: false });
    presets.legacyA = window.__toPreset({ left: side([["file-explorer"]]), right: side([["outline"]]) });
    presets.legacyB = window.__toPreset({ left: side([["file-explorer"]]), right: side([["outline"]]) });
    presets.legacyRaw = { left: ["file-explorer"], right: ["outline"], leftOpen: false };
    const migrated = p.sidebars.getPreset("legacyRaw");
    const migratedStored = p.state.sidebars.presets.legacyRaw;
    const migration = {
      version: migrated?.version,
      storedVersion: migratedStored?.version,
      leftOpen: migrated?.left?.open,
      leftType: migrated?.left?.tree?.type,
      rightType: migrated?.right?.tree?.type,
    };
    const main = ws.getLeavesOfType("markdown").find((l) => l.getRoot() === ws.rootSplit);
    const focusMain = () => { if (main) ws.setActiveLeaf(main, { focus: true }); };
    const focusRight = () => {
      const leaves = [];
      const walk = (n) => { if (!n) return; if (n.type === "leaf") { leaves.push(n); return; } for (const c of n.children ?? []) walk(c); };
      walk(ws.rightSplit);
      const target = leaves[0];
      if (target) ws.setActiveLeaf(target, { focus: true });
    };
    focusMain();
    await p.sidebars.select("openBoth");
    await new Promise((r) => setTimeout(r, 80));
    const both = window.__sidebarSnap();
    focusMain();
    await p.sidebars.select("openClosed");
    await new Promise((r) => setTimeout(r, 80));
    const closed = window.__sidebarSnap();
    const storedOpenBoth = window.__legacyPreset(p.sidebars.getPreset("openBoth"));
    await p.sidebars.select("openBoth");
    await new Promise((r) => setTimeout(r, 80));
    const storedClosed = window.__legacyPreset(p.sidebars.getPreset("openClosed"));
    focusRight();
    await p.sidebars.select("openRightClosed");
    await new Promise((r) => setTimeout(r, 80));
    const rightClosed = window.__sidebarSnap();
    await p.sidebars.select("legacyA");
    await new Promise((r) => setTimeout(r, 80));
    const legacyWhileClosed = window.__sidebarSnap();
    await p.sidebars.select("openBoth");
    await new Promise((r) => setTimeout(r, 80));
    await p.sidebars.select("legacyB");
    await new Promise((r) => setTimeout(r, 80));
    const legacyWhileOpen = window.__sidebarSnap();
    await p.sidebars.setCaptureSidebarOpenState(false);
    await p.sidebars.select("openRightClosed");
    await new Promise((r) => setTimeout(r, 80));
    const ignoredWhenOff = window.__sidebarSnap();
    await p.sidebars.select("file");
    await new Promise((r) => setTimeout(r, 80));
    const storedWhenOff = window.__legacyPreset(p.sidebars.getPreset("openRightClosed"));
    await p.sidebars.setCaptureSidebarOpenState(true);
    await p.sidebars.select("openBoth");
    await new Promise((r) => setTimeout(r, 80));
    ws.rightSplit.collapse();
    await new Promise((r) => setTimeout(r, 350));
    const nativeCollapsed = window.__legacyPreset(p.sidebars.getPreset("openBoth"));
    ws.rightSplit.expand();
    await new Promise((r) => setTimeout(r, 350));
    const nativeExpanded = window.__legacyPreset(p.sidebars.getPreset("openBoth"));
    return {
      both: { left: both.leftCollapsed, right: both.rightCollapsed },
      closed: { left: closed.leftCollapsed, right: closed.rightCollapsed },
      rightClosed: { left: rightClosed.leftCollapsed, right: rightClosed.rightCollapsed, activeRoot: rightClosed.activeLeaf?.root },
      storedOpenBoth: { left: storedOpenBoth?.leftOpen, right: storedOpenBoth?.rightOpen },
      storedClosed: { left: storedClosed?.leftOpen, right: storedClosed?.rightOpen },
      legacyWhileClosed: { left: legacyWhileClosed.leftCollapsed, right: legacyWhileClosed.rightCollapsed },
      legacyWhileOpen: { left: legacyWhileOpen.leftCollapsed, right: legacyWhileOpen.rightCollapsed },
      ignoredWhenOff: { left: ignoredWhenOff.leftCollapsed, right: ignoredWhenOff.rightCollapsed },
      storedWhenOff: { left: storedWhenOff?.leftOpen, right: storedWhenOff?.rightOpen },
      nativeCollapsed: nativeCollapsed?.rightOpen,
      nativeExpanded: nativeExpanded?.rightOpen,
      migration,
    };
  `);
  const openStateOk = openState.both.left === false && openState.both.right === false
    && openState.closed.left === true && openState.closed.right === true
    && openState.rightClosed.left === false && openState.rightClosed.right === true
    && openState.rightClosed.activeRoot === "main"
    && openState.storedOpenBoth.left === true && openState.storedOpenBoth.right === true
    && openState.storedClosed.left === false && openState.storedClosed.right === false
    && openState.legacyWhileClosed.left === false && openState.legacyWhileClosed.right === true
    && openState.legacyWhileOpen.left === false && openState.legacyWhileOpen.right === false
    && openState.ignoredWhenOff.left === false && openState.ignoredWhenOff.right === false
    && openState.storedWhenOff.left === undefined && openState.storedWhenOff.right === undefined
    && openState.nativeCollapsed === false && openState.nativeExpanded === true
    && openState.migration.version === 1 && openState.migration.storedVersion === 1
    && openState.migration.leftOpen === false
    && openState.migration.leftType === "split" && openState.migration.rightType === "split";
  if (openStateOk) pass("Open-sidebar capture stores and restores collapse state, autosaves native changes, migrates picked-up presets, and obeys the toggle");
  else fail("Open-sidebar state behavior failed", JSON.stringify(openState));
}
