export async function run(ctx) {
  const { evalJs, pass, fail, assert, waitFor, sleep, runCommand, waitWorkspace } = ctx;
  // Navigation HUD: workspace + sidebar cycling, geometry, settings toggle.
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.create("hud-test"); await p.workspaces.load("research"); return true;`);
  await waitWorkspace("research");
  const readHud = async () => evalJs(`
    const el = document.querySelector(".omux-navigation-hud");
    if (!el) return null;
    const root = app.workspace.rootSplit?.containerEl;
    const r = el.getBoundingClientRect();
    const m = root?.getBoundingClientRect();
    const prev = el.querySelector(".omux-navigation-hud-previous");
    const cur = el.querySelector(".omux-navigation-hud-current");
    const next = el.querySelector(".omux-navigation-hud-next");
    const colorOf = (name) => {
      const probe = document.createElement("div");
      probe.style.color = "var(" + name + ")";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const backgroundColorOf = (name) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(" + name + ")";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    };
    const radiusProbe = document.createElement("div");
    radiusProbe.style.borderRadius = "var(--radius-m)";
    document.body.appendChild(radiusProbe);
    const outerRadius = getComputedStyle(radiusProbe).borderRadius;
    radiusProbe.remove();
    return {
      kind: el.dataset.kind ?? "",
      prev: prev?.textContent ?? "",
      current: cur?.textContent ?? "",
      next: next?.textContent ?? "",
      prevClass: prev?.className ?? "",
      currentClass: cur?.className ?? "",
      nextClass: next?.className ?? "",
      centerDiff: r && m ? Math.abs((r.left + r.width / 2) - (m.left + m.width / 2)) : null,
      bottomDiff: r && m ? Math.abs((m.bottom - 96) - r.bottom) : null,
      currentColor: cur ? getComputedStyle(cur).color : null,
      prevColor: prev ? getComputedStyle(prev).color : null,
      nextColor: next ? getComputedStyle(next).color : null,
      accentColor: colorOf("--text-accent"),
      normalColor: colorOf("--text-normal"),
      faintColor: colorOf("--text-faint"),
      containerBackground: getComputedStyle(el).backgroundColor,
      primaryBackground: backgroundColorOf("--background-primary"),
      prevBackground: prev ? getComputedStyle(prev).backgroundColor : null,
      currentBackground: cur ? getComputedStyle(cur).backgroundColor : null,
      nextBackground: next ? getComputedStyle(next).backgroundColor : null,
      borderRadius: getComputedStyle(el).borderRadius,
      outerRadius,
    };
  `);
  await runCommand("omux:workspace:next");
  const hudNext = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "workspace" && s.current === "hud-test" ? s : null;
  }, 5000, "workspace next HUD");
  assert(hudNext.prev === "research" && hudNext.current === "hud-test" && hudNext.next === "default", `workspace HUD labels wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.currentClass.includes("is-current") && hudNext.prevClass.includes("is-exited"), `workspace HUD classes wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.centerDiff !== null && hudNext.centerDiff <= 2 && hudNext.bottomDiff !== null && hudNext.bottomDiff <= 2, `HUD geometry wrong: ${JSON.stringify(hudNext)}`);
  assert(hudNext.currentColor === hudNext.accentColor, `HUD current should use accent: ${JSON.stringify(hudNext)}`);
  assert(hudNext.prevColor === hudNext.faintColor, `HUD exited row should use deeper/faint text: ${JSON.stringify(hudNext)}`);
  assert(hudNext.nextColor === hudNext.normalColor, `HUD next row should use normal primary text: ${JSON.stringify(hudNext)}`);
  assert(hudNext.containerBackground === hudNext.primaryBackground, `HUD container should use the theme background: ${JSON.stringify(hudNext)}`);
  const rowBackgrounds = [hudNext.prevBackground, hudNext.currentBackground, hudNext.nextBackground];
  assert(rowBackgrounds.every((bg) => bg === "rgba(0, 0, 0, 0)" || bg === "transparent"), `HUD rows should have no separate backgrounds: ${JSON.stringify(hudNext)}`);
  assert(hudNext.borderRadius === hudNext.outerRadius, `HUD outer rounding should use next radius step: ${JSON.stringify(hudNext)}`);
  const immediate = await evalJs(`
    const p = app.plugins.plugins.omux;
    window.__omuxOriginalLoad = p.workspaces.load;
    p.workspaces.load = async function(name) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return window.__omuxOriginalLoad.call(this, name);
    };
    void p.cycleWorkspace(1);
    const el = document.querySelector(".omux-navigation-hud.is-visible");
    const first = {
      visible: !!el,
      kind: el?.dataset.kind ?? "",
      current: el?.querySelector(".omux-navigation-hud-current")?.textContent ?? "",
      activeName: p.workspaces.activeName,
      node: el ?? null,
    };
    window.__omuxHudNode = el;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stillVisible = !!document.querySelector(".omux-navigation-hud.is-visible");
    const sameNode = window.__omuxHudNode === document.querySelector(".omux-navigation-hud");
    const transition = getComputedStyle(document.querySelector(".omux-navigation-hud")).transitionDuration;
    return { ...first, node: undefined, stillVisible, sameNode, transition };
  `);
  assert(immediate.visible && immediate.kind === "workspace" && immediate.current === "default" && immediate.activeName === "hud-test", `HUD should appear immediately before load completes: ${JSON.stringify(immediate)}`);
  assert(immediate.stillVisible === false && immediate.sameNode === true, `HUD should fade out after 400ms and reuse one element: ${JSON.stringify(immediate)}`);
  assert(immediate.transition === "0.1s", `HUD out animation should be 100ms: ${JSON.stringify(immediate)}`);
  await waitWorkspace("default", 15000);
  await evalJs(`const p=app.plugins.plugins.omux; p.workspaces.load = window.__omuxOriginalLoad; await p.workspaces.load("hud-test"); return true;`);
  await waitWorkspace("hud-test");
  const repeatResult = await evalJs(`
    const p = app.plugins.plugins.omux;
    const original = p.workspaces.load;
    window.__omuxRepeatOriginalLoad = original;
    p.workspaces.load = async function(name) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return original.call(this, name);
    };
    void p.cycleWorkspace(1);
    void p.cycleWorkspace(1);
    return true;
  `);
  void repeatResult;
  await waitFor(async () => (await evalJs(`return app.plugins.plugins.omux.workspaces.activeName;`)) === "research", 10000, "two rapid workspace next hits processed");
  const repeatState = await evalJs(`
    const p = app.plugins.plugins.omux;
    p.workspaces.load = window.__omuxRepeatOriginalLoad;
    const el = document.querySelector(".omux-navigation-hud");
    return {
      active: p.workspaces.activeName,
      current: el?.querySelector(".omux-navigation-hud-current")?.textContent ?? "",
      previous: el?.querySelector(".omux-navigation-hud-previous")?.textContent ?? "",
    };
  `);
  assert(repeatState.active === "research" && repeatState.current === "research" && repeatState.previous === "default", `second rapid workspace next hit should not be dropped: ${JSON.stringify(repeatState)}`);
  await evalJs(`await app.plugins.plugins.omux.workspaces.load("hud-test"); return true;`);
  await waitWorkspace("hud-test");
  await runCommand("omux:workspace:previous");
  const hudPrev = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "workspace" && s.current === "research" && s.prev === "default" && s.next === "hud-test" ? s : null;
  }, 5000, "workspace previous HUD");
  assert(hudPrev.nextClass.includes("is-exited"), `workspace previous HUD exited row wrong: ${JSON.stringify(hudPrev)}`);
  assert(hudPrev.nextColor === hudPrev.faintColor && hudPrev.prevColor === hudPrev.normalColor, `workspace previous HUD text colors wrong: ${JSON.stringify(hudPrev)}`);
  await runCommand("omux:sidebar:next");
  const hudSidebarNext = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "sidebar" && s.prev === "work" && s.current === "complex" ? s : null;
  }, 5000, "sidebar next HUD");
  assert(hudSidebarNext.next === "default" && hudSidebarNext.prevClass.includes("is-exited"), `sidebar HUD labels wrong: ${JSON.stringify(hudSidebarNext)}`);
  await runCommand("omux:sidebar:previous");
  const hudSidebarPrev = await waitFor(async () => {
    const s = await readHud();
    return s && s.kind === "sidebar" && s.prev === "default" && s.current === "work" && s.next === "complex" ? s : null;
  }, 5000, "sidebar previous HUD");
  assert(hudSidebarPrev.nextClass.includes("is-exited"), `sidebar previous HUD exited row wrong: ${JSON.stringify(hudSidebarPrev)}`);
  pass("Navigation HUD appears immediately, sits 96px above main workspace, uses theme background, accent/primary/faint text, and no row backgrounds", JSON.stringify({ workspace: { prev: hudNext.prev, current: hudNext.current, next: hudNext.next, centerDiff: hudNext.centerDiff, bottomDiff: hudNext.bottomDiff, immediate: immediate.current }, sidebar: { prev: hudSidebarNext.prev, current: hudSidebarNext.current, next: hudSidebarNext.next } }));

  await evalJs(`await app.plugins.plugins.omux.setNavigationHudEnabled(false); return true;`);
  await waitFor(async () => !(await evalJs(`return !!document.querySelector(".omux-navigation-hud.is-visible");`)), 5000, "HUD hidden after disabling");
  const hudDisabled = await evalJs(`
    const p = app.plugins.plugins.omux;
    void p.cycleWorkspace(1);
    const visible = !!document.querySelector(".omux-navigation-hud.is-visible");
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { enabled: p.getNavigationHudEnabled(), visible };
  `);
  assert(hudDisabled.enabled === false && hudDisabled.visible === false, `HUD toggle should suppress HUD: ${JSON.stringify(hudDisabled)}`);
  await waitWorkspace("hud-test");
  await evalJs(`await app.plugins.plugins.omux.setNavigationHudEnabled(true); return true;`);
  await evalJs(`const p=app.plugins.plugins.omux; await p.workspaces.load("research"); await p.workspaces.delete("hud-test"); return true;`);
  await waitFor(async () => (await evalJs(`const p=app.plugins.plugins.omux; return !p.workspaces.names.includes("hud-test") && p.workspaces.activeName === "research" && p.getNavigationHudEnabled();`)), 5000, "HUD test cleanup");
  pass("Navigation HUD has a settings toggle that suppresses it", JSON.stringify(hudDisabled));

}
