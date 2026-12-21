export async function setupSidebar({ evalJs }) {
  return evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const file = app.vault.getAbstractFileByPath("Alpha.md");
    const mainLeaf = ws.getLeaf(false);
    await mainLeaf.openFile(file, { active: true });
    ws.setActiveLeaf(mainLeaf, { focus: true });
    if (ws.leftSplit.collapsed) ws.leftSplit.expand?.();
    if (ws.rightSplit.collapsed) ws.rightSplit.expand?.();
    const leaf = (viewType) => ({ type: "leaf", viewType });
    const tabs = (views, extra = {}) => ({ type: "tabs", children: views.map(leaf), ...extra });
    const side = (groups) => ({
      type: "split",
      direction: "horizontal",
      children: groups.map((g) => Array.isArray(g) ? tabs(g) : g),
    });
    const rawPresets = {
      file: { left: null, right: side([["outline"], ["file-properties"]]) },
      data: { left: null, right: side([["backlink", "outgoing-link"], ["localgraph"]]) },
      vault: { left: null, right: side([["file-explorer", "search"]]) },
      merged: { left: null, right: side([["outline", "file-properties"]], ) },
      mergedCurrent: { left: null, right: { type: "split", direction: "horizontal", children: [tabs(["outline", "file-properties"], { currentTab: 1 })] } },
      reorderTabs: { left: null, right: { type: "split", direction: "horizontal", children: [tabs(["search", "outline", "bookmarks"], { currentTab: 1 })] } },
      reorderTabs2: { left: null, right: { type: "split", direction: "horizontal", children: [tabs(["bookmarks", "search", "outline"], { currentTab: 2 })] } },
      reorderGroups: { left: null, right: side([["file-properties"], ["outline"]]) },
      nested: { left: null, right: { type: "split", direction: "horizontal", children: [
        tabs(["outline"]),
        { type: "split", direction: "vertical", children: [tabs(["search"]), tabs(["backlink"])] },
      ] } },
      nested2: { left: null, right: { type: "split", direction: "horizontal", children: [
        { type: "split", direction: "vertical", children: [tabs(["test-a"]), tabs(["test-b"])] },
        tabs(["localgraph"]),
      ] } },
      complex: {
        left: { type: "split", direction: "horizontal", children: [tabs(["file-explorer", "bookmarks"], { currentTab: 1 })] },
        right: { type: "split", direction: "horizontal", children: [
          tabs(["outline", "search", "search"], { currentTab: 2 }),
          tabs(["bookmarks", "outline"], { currentTab: 1 }),
        ] },
      },
      empty: { left: null, right: null },
      leftonly: { left: { type: "split", direction: "horizontal", children: [tabs(["file-explorer", "bookmarks"], { currentTab: 1 })] }, right: null },
      stacked: { left: null, right: { type: "split", direction: "horizontal", children: [tabs(["outline", "search"], { currentTab: 1, stacked: true })] } },
      toptabs: { left: null, right: tabs(["outline", "search"], { currentTab: 1 }) },
      topleaf: { left: null, right: leaf("outline") },
      duplicate: { left: null, right: side([["outline"], ["file-properties"]]) },
      focusSteal: { left: null, right: side([["test-focus-steal"], ["outline"]]) },
      custom: { left: null, right: side([["test-a", "test-b"], ["test-a"]]) },
      widthA: { left: null, right: { ...side([["outline"], ["search"]]), width: 260 } },
      widthB: { left: null, right: { ...side([["outline"], ["search"]]), width: 340 } },
      flexA: { left: null, right: { type: "split", direction: "horizontal", children: [
        { type: "tabs", children: [{ type: "leaf", viewType: "outline" }], dimension: 30 },
        { type: "tabs", children: [{ type: "leaf", viewType: "search" }], dimension: 70 },
      ] } },
      flexB: { left: null, right: { type: "split", direction: "horizontal", children: [
        { type: "tabs", children: [{ type: "leaf", viewType: "outline" }], dimension: 60 },
        { type: "tabs", children: [{ type: "leaf", viewType: "search" }], dimension: 40 },
      ] } },
    };
    const presets = Object.fromEntries(Object.entries(rawPresets).map(([name, raw]) => [name, window.__toPreset(raw)]));
    p.state.sidebars = { active: "", presets, ...(p.state.sidebars?.mobile ? { mobile: p.state.sidebars.mobile } : {}) };
    p.state.sidebarPresetRecency = Object.keys(presets);
    const ok = await p.sidebars.select("file");
    return { ok, active: p.sidebars.activePresetName, names: p.sidebars.presetNames };
  `);
}
