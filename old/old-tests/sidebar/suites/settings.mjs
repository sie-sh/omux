export async function run(ctx) {
  const { evalJs, pass, fail, assert } = ctx;
  const capabilities = await evalJs(`
    const p = app.plugins.plugins.omux;
    return p.sidebars.host.getSidebarCapabilities();
  `);
  const missingCapabilities = capabilities.filter((capability) => capability.required && !capability.present);
  if (missingCapabilities.length === 0) {
    pass(`Obsidian sidebar API capability probe (${capabilities.length} entries, ${capabilities.filter((c) => c.support === "unofficial").length} unofficial)`, capabilities.filter((c) => !c.present).map((c) => c.api).join(", ") || "all optional entries present");
  } else {
    fail("Required Obsidian sidebar capabilities missing", JSON.stringify(missingCapabilities));
  }
  const defaults = await evalJs(`
    const p = app.plugins.plugins.omux;
    return {
      dims: p.sidebars.getSaveSidebarDimensions(),
      open: p.sidebars.getCaptureSidebarOpenState(),
      storedDims: p.state.settings?.saveSidebarDimensions,
      storedOpen: p.state.settings?.captureSidebarOpenState,
    };
  `);
  assert(defaults.dims === false && defaults.open === true && defaults.storedDims === false && defaults.storedOpen === true, `sidebar settings defaults wrong: ${JSON.stringify(defaults)}`);
  pass("Sidebar settings default to dimensions off and open-state capture on");

  const settingsUi = await evalJs(`
    const setting = app.setting;
    setting.openTabById("omux");
    await new Promise((resolve) => setTimeout(resolve, 250));
    const scope = setting.modalEl ?? document;
    const items = [...scope.querySelectorAll(".setting-item")].map((item) => ({
      name: item.querySelector(".setting-item-name")?.textContent ?? "",
      enabled: item.querySelector(".checkbox-container")?.classList.contains("is-enabled")
        ?? item.querySelector("input[type=checkbox]")?.checked
        ?? null,
    }));
    const sections = [...scope.querySelectorAll(".omux-settings-section-title")].map((el) => el.textContent ?? "");
    const route = scope.querySelector('[data-omux-route="pickerKeybinds"]');
    const cards = scope.querySelectorAll(".omux-settings-card").length;
    setting.close();
    return { items, sections, hasRoute: !!route, cards };
  `);
  const dimSetting = settingsUi.items.find((item) => item.name === "Save Sidebar Dimensions");
  const openSetting = settingsUi.items.find((item) => item.name === "Capture Open Sidebars");
  const debugSetting = settingsUi.items.find((item) => item.name === "Debug Logging");
  assert(dimSetting && openSetting && debugSetting, `sidebar settings toggles missing: ${JSON.stringify(settingsUi)}`);
  assert(dimSetting.enabled === false && openSetting.enabled === true && debugSetting.enabled === false, `sidebar settings toggle values wrong: ${JSON.stringify({ dimSetting, openSetting, debugSetting })}`);
  assert(settingsUi.sections.includes("Sidebar") && settingsUi.sections.includes("General") && settingsUi.sections.includes("Keybinds") && settingsUi.sections.includes("Advanced") && settingsUi.hasRoute && settingsUi.cards >= 4, `settings sections/routes missing: ${JSON.stringify(settingsUi)}`);
  pass("Settings UI exposes grouped sections, keybind route, and dimension/open/debug toggles with correct defaults");

  const dimsOff = await evalJs(`
    const p = app.plugins.plugins.omux;
    const ws = app.workspace;
    const dimsOf = (root) => {
      const out = [];
      const walk = (node) => {
        if (!node || node.type === "leaf") return;
        out.push({ type: node.type, dimension: typeof node.dimension === "number" ? node.dimension : null });
        for (const child of node.children ?? []) walk(child);
      };
      walk(root);
      return out;
    };
    await p.sidebars.select("file");
    await new Promise((r) => setTimeout(r, 80));
    const before = { left: ws.leftSplit.size, right: ws.rightSplit.size, dims: dimsOf(ws.rightSplit) };
    await p.sidebars.select("widthB");
    await new Promise((r) => setTimeout(r, 80));
    const afterWidth = { left: ws.leftSplit.size, right: ws.rightSplit.size, dims: dimsOf(ws.rightSplit) };
    await p.sidebars.select("flexB");
    await new Promise((r) => setTimeout(r, 80));
    const afterFlex = { left: ws.leftSplit.size, right: ws.rightSplit.size, dims: dimsOf(ws.rightSplit) };
    await p.sidebars.select("file");
    await new Promise((r) => setTimeout(r, 80));
    return {
      before,
      afterWidth,
      afterFlex,
      widthStored: window.__legacyPreset(p.sidebars.getPreset("widthB")),
      flexStored: window.__legacyPreset(p.sidebars.getPreset("flexB")),
    };
  `);
  const dimsOffOk = Math.abs(dimsOff.afterWidth.right - dimsOff.before.right) < 0.5
    && dimsOff.widthStored?.right?.width === undefined
    && JSON.stringify(dimsOff.afterWidth.dims) === JSON.stringify(dimsOff.afterFlex.dims)
    && dimsOff.flexStored?.right?.children?.every((child) => child.dimension === undefined);
  if (dimsOffOk) pass("Dimensions are not captured or applied while saving dimensions is off");
  else fail("Dimensions-off behavior failed", JSON.stringify({ before: dimsOff.before, afterWidth: dimsOff.afterWidth, afterFlex: dimsOff.afterFlex, widthStored: dimsOff.widthStored?.right, flexStored: dimsOff.flexStored?.right }));

  const dimsOn = await evalJs(`
    const p = app.plugins.plugins.omux;
    const leaf = (viewType) => ({ type: "leaf", viewType });
    const tabs = (views, extra = {}) => ({ type: "tabs", children: views.map(leaf), ...extra });
    const side = (groups) => ({ type: "split", direction: "horizontal", children: groups.map((g) => Array.isArray(g) ? tabs(g) : g) });
    await p.sidebars.setSaveSidebarDimensions(true);
    p.state.sidebars.presets.widthA = window.__toPreset({ left: null, right: { ...side([["outline"], ["search"]]), width: 260 } });
    p.state.sidebars.presets.widthB = window.__toPreset({ left: null, right: { ...side([["outline"], ["search"]]), width: 340 } });
    p.state.sidebars.presets.flexA = window.__toPreset({ left: null, right: { type: "split", direction: "horizontal", children: [
      { type: "tabs", children: [{ type: "leaf", viewType: "outline" }], dimension: 30 },
      { type: "tabs", children: [{ type: "leaf", viewType: "search" }], dimension: 70 },
    ] } });
    p.state.sidebars.presets.flexB = window.__toPreset({ left: null, right: { type: "split", direction: "horizontal", children: [
      { type: "tabs", children: [{ type: "leaf", viewType: "outline" }], dimension: 60 },
      { type: "tabs", children: [{ type: "leaf", viewType: "search" }], dimension: 40 },
    ] } });
    for (const preset of Object.values(p.state.sidebars.presets)) {
      preset.left.open = true;
      preset.right.open = true;
    }
    const ws = app.workspace;
    if (ws.leftSplit.collapsed) ws.leftSplit.expand?.();
    if (ws.rightSplit.collapsed) ws.rightSplit.expand?.();
    p.state.sidebars.active = "";
    return { enabled: p.sidebars.getSaveSidebarDimensions() };
  `);
  assert(dimsOn.enabled === true, "save sidebar dimensions toggle did not enable");

}
