import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");
const HOST_PATH = path.join(ROOT, "src/host/obsidian-host.ts");

// Benchmark-only source overlay. It injects an explicit strategy entrypoint into
// ObsidianHost; production source is never edited. Minimal reconcile guards are now
// production defaults, so reconcileTree stays unchanged. Baseline code paths remain
// unchanged unless the benchmark method calls host.__omuxBenchSidebarStrategy(strategy, ...).
const HOST_ANCHOR = "  getSidebarBindingsEmpty(): SidebarBindings {";

const HOST_INJECTION = `
  // Benchmark-only strategy entrypoint injected by tests/bench/sidebar-switch.
  async __omuxBenchSidebarStrategy(
    strategy: string,
    preset: SidebarPreset,
    currentBindings: SidebarBindings,
    cache?: { get(id: string): CapturedPaneState | undefined },
    options: { preserveUncachedHistory?: boolean } = {},
  ): Promise<{ bindings: SidebarBindings; failedViewTypes: string[] }> {
    const release = beginNoTransitions();
    try {
      if (strategy === "occurrence") {
        const target = canonicalizeSidebarPreset(preset);
        const rebound = this.__omuxBenchOccurrenceBindings(target, currentBindings);
        return await this.applySidebarPresetInner(preset, rebound, cache, options);
      }
      if (
        strategy === "changed-side" ||
        strategy === "minimal-diff" ||
        strategy === "ordered-finalize" ||
        strategy === "deferred-hidden"
      ) {
        return await this.__omuxBenchApplyFast(strategy, preset, currentBindings, cache, options);
      }
      if (
        strategy === "sidedock-animate-null" ||
        strategy === "sidedock-finish" ||
        strategy === "sidedock-no-transition-control"
      ) {
        const restore = strategy === "sidedock-no-transition-control"
          ? () => {}
          : this.__omuxBenchWrapSidedockToggles(strategy === "sidedock-animate-null" ? "animate-null" : "finish");
        try {
          return await this.applySidebarPresetInner(preset, currentBindings, cache, options);
        } finally {
          restore();
        }
      }
      throw new Error("omux-bench: unknown sidebar strategy " + strategy);
    } finally {
      release();
    }
  }

  private __omuxBenchOccurrenceBindings(
    target: SidebarPreset,
    currentBindings: SidebarBindings,
  ): SidebarBindings {
    const ws = this.ws;
    const bindings: SidebarBindings = {
      left: new Map(currentBindings.left),
      right: new Map(currentBindings.right),
    };
    for (const side of ["left", "right"] as const) {
      const split = side === "left" ? ws.leftSplit : ws.rightSplit;
      const liveLeaves = collectLiveLeaves(split);
      const reverse = new Map<WorkspaceLeaf, string>();
      for (const [id, leaf] of currentBindings[side]) reverse.set(leaf, id);
      for (const leaf of liveLeaves) {
        if (!reverse.has(leaf)) {
          const id = randomId();
          bindings[side].set(id, leaf);
          reverse.set(leaf, id);
        }
      }
      const queues = new Map<string, Array<{ liveId: string; leaf: WorkspaceLeaf }>>();
      for (const leaf of liveLeaves) {
        const liveId = reverse.get(leaf);
        if (!liveId) continue;
        const type = leafViewTypeFromLive(leaf);
        const queue = queues.get(type) ?? [];
        queue.push({ liveId, leaf });
        queues.set(type, queue);
      }
      for (const targetLeaf of collectLeaves(target.surfaces[side].root)) {
        const queue = queues.get(targetLeaf.viewType);
        if (!queue?.length) continue;
        const match = queue.shift()!;
        if (match.liveId !== targetLeaf.id) bindings[side].delete(match.liveId);
        bindings[side].set(targetLeaf.id, match.leaf);
      }
    }
    return bindings;
  }

  private __omuxBenchWrapSidedockToggles(mode: "animate-null" | "finish"): () => void {
    const ws = this.ws;
    const restores: Array<() => void> = [];
    for (const side of ["left", "right"] as const) {
      const split = (side === "left" ? ws.leftSplit : ws.rightSplit) as unknown as Record<string, unknown> | null;
      if (!split) continue;
      for (const methodName of ["expand", "collapse"] as const) {
        const original = split[methodName];
        if (typeof original !== "function") continue;
        const hadOwn = Object.prototype.hasOwnProperty.call(split, methodName);
        const wrapped = function (this: Record<string, unknown>, ...args: unknown[]) {
          const targetEl = this?.containerEl as (Element & { animate?: unknown }) | null | undefined;
          if (mode === "animate-null") {
            if (!targetEl) return Reflect.apply(original as (...inner: unknown[]) => unknown, this, args);
            const hadOwnAnimate = Object.prototype.hasOwnProperty.call(targetEl, "animate");
            const originalAnimate = targetEl.animate;
            try {
              targetEl.animate = function benchmarkDisableSidedockAnimate() { return null; };
              return Reflect.apply(original as (...inner: unknown[]) => unknown, this, args);
            } finally {
              if (hadOwnAnimate) targetEl.animate = originalAnimate;
              else delete (targetEl as unknown as Record<string, unknown>).animate;
            }
          }
          const result = Reflect.apply(original as (...inner: unknown[]) => unknown, this, args);
          try {
            const animations = targetEl && typeof targetEl.getAnimations === "function" ? targetEl.getAnimations() : [];
            for (const animation of animations) {
              try {
                if (
                  animation.playState !== "finished" &&
                  animation.playState !== "idle" &&
                  typeof animation.finish === "function"
                ) {
                  animation.finish();
                }
              } catch {}
            }
          } catch {}
          return result;
        };
        split[methodName] = wrapped;
        restores.push(() => {
          if (split[methodName] !== wrapped) return;
          if (hadOwn) split[methodName] = original;
          else delete split[methodName];
        });
      }
    }
    return () => {
      for (let index = restores.length - 1; index >= 0; index -= 1) {
        try { restores[index](); } catch {}
      }
    };
  }

  private __omuxBenchTreeMatches(
    desired: TreeNode,
    live: unknown,
    matched: Map<TreeLeafNode, WorkspaceLeaf>,
  ): boolean {
    const node = live as { type?: string; children?: unknown[]; currentTab?: number; isStacked?: boolean; direction?: string; dimension?: number } | null;
    if (isLeaf(desired)) {
      if (!node || Array.isArray(node.children)) return false;
      if (matched.get(desired) !== (live as WorkspaceLeaf)) return false;
      return leafViewTypeFromLive(live as WorkspaceLeaf) === desired.viewType;
    }
    if (!node || !Array.isArray(node.children)) return false;
    if (isTabs(desired)) {
      if (node.type !== "tabs" || desired.children.length !== node.children.length) return false;
      const dcur = Math.max(0, Math.min(desired.children.length - 1, desired.currentTab ?? 0));
      const lcur = Math.max(0, Math.min(node.children.length - 1, typeof node.currentTab === "number" ? node.currentTab : 0));
      if (dcur !== lcur) return false;
      if ((desired.stacked === true) !== (node.isStacked === true)) return false;
      if (typeof desired.dimension === "number") {
        if (typeof node.dimension !== "number" || Math.abs(node.dimension - desired.dimension) >= 0.01) return false;
      }
      return desired.children.every((child, index) =>
        this.__omuxBenchTreeMatches(child, node.children![index], matched),
      );
    }
    if (node.type !== "split" || desired.children.length !== node.children.length) return false;
    if ((desired.direction ?? "horizontal") !== node.direction) return false;
    if (typeof desired.dimension === "number") {
      if (typeof node.dimension !== "number" || Math.abs(node.dimension - desired.dimension) >= 0.01) return false;
    }
    return desired.children.every((child, index) =>
      this.__omuxBenchTreeMatches(child, node.children![index], matched),
    );
  }

  private __omuxBenchApplyOpen(root: unknown, open: number | boolean | undefined): boolean {
    if (typeof open !== "boolean") return false;
    const split = root as { collapsed?: boolean; expand?: () => void; collapse?: () => void };
    if (open && split.collapsed) {
      split.expand?.();
      return true;
    }
    if (!open && !split.collapsed) {
      split.collapse?.();
      return true;
    }
    return false;
  }

  private __omuxBenchApplyWidth(root: unknown, width: number | undefined): boolean {
    if (typeof width !== "number") return false;
    const split = root as { size?: number; setSize?: (size: number) => void };
    if (typeof split.size === "number" && Math.abs(split.size - width) < 0.5) return false;
    if (typeof split.setSize !== "function") throw new Error("omux: sidebar split does not support setSize");
    split.setSize(width);
    return true;
  }

  private __omuxBenchBindMatched(
    desiredRoot: TreeNode,
    liveLeaves: WorkspaceLeaf[],
    base?: Map<TreeLeafNode, WorkspaceLeaf>,
  ): Map<TreeLeafNode, WorkspaceLeaf> {
    const desiredLeaves = collectLeaves(desiredRoot);
    const wanted = new Set(desiredLeaves);
    const matched = new Map<TreeLeafNode, WorkspaceLeaf>();
    if (base) {
      for (const [desired, leaf] of base) {
        if (wanted.has(desired) && liveLeaves.includes(leaf)) matched.set(desired, leaf);
      }
    }
    const used = new Set(matched.values());
    const queues = new Map<string, WorkspaceLeaf[]>();
    for (const leaf of liveLeaves) {
      if (used.has(leaf)) continue;
      const type = leafViewTypeFromLive(leaf);
      const queue = queues.get(type) ?? [];
      queue.push(leaf);
      queues.set(type, queue);
    }
    for (const desired of desiredLeaves) {
      if (matched.has(desired)) continue;
      const queue = queues.get(desired.viewType);
      const leaf = queue?.shift();
      if (leaf) matched.set(desired, leaf);
    }
    return matched;
  }

  private async __omuxBenchApplyFast(
    strategy: string,
    preset: SidebarPreset,
    currentBindings: SidebarBindings,
    cache?: { get(id: string): CapturedPaneState | undefined },
    options: { preserveUncachedHistory?: boolean } = {},
  ): Promise<{ bindings: SidebarBindings; failedViewTypes: string[] }> {
    const ws = this.ws;
    if (isMobileDrawer(ws.leftSplit) || isMobileDrawer(ws.rightSplit)) {
      return await this.applySidebarPresetInner(preset, currentBindings, cache, options);
    }
    const target = canonicalizeSidebarPreset(preset);
    const failed = new Set<string>();
    const nextBindings: SidebarBindings = { left: new Map(), right: new Map() };
    const oldActive = ws.activeLeaf;
    const oldActiveRoot = oldActive?.getRoot?.();
    const oldActiveMain = !!oldActive && oldActiveRoot === ws.rootSplit;
    const minimal = strategy !== "changed-side";
    const ordered = strategy === "ordered-finalize" || strategy === "deferred-hidden";
    const deferHidden = strategy === "deferred-hidden";
    let layoutChanged = false;

    for (const side of ["left", "right"] as const) {
      const surface = target.surfaces[side];
      const sideRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
      const desiredFiltered = filterMissingViews(surface.root, failed, (type) => this.canCreateView(type));
      let desiredRoot: TreeSplitNode = desiredFiltered
        ? canonicalizeRoot(desiredFiltered, { sidebar: true })
        : { type: "split", direction: "horizontal", children: [] };
      let desiredLeaves = collectLeaves(desiredRoot);
      const liveLeaves = collectLiveLeaves(sideRoot);
      let matched = this.__omuxBenchBindMatched(desiredRoot, liveLeaves);
      const structural = this.__omuxBenchTreeMatches(desiredRoot, sideRoot, matched);
      const openNeeds = typeof surface.open === "boolean" &&
        (surface.open ? !!sideRoot.collapsed : !sideRoot.collapsed);
      const widthNeeds = typeof surface.width === "number" &&
        (typeof (sideRoot as unknown as { size?: number }).size !== "number" ||
          Math.abs((sideRoot as unknown as { size?: number }).size! - surface.width) >= 0.5);
      const sideBindings = new Map<string, WorkspaceLeaf>();

      if (!structural) {
        layoutChanged = true;
        for (let attempt = 0; ; attempt += 1) {
          let failedType: string | null = null;
          const createLeaf = async (tabs: unknown, index: number, desired: TreeLeafNode) => {
            try {
              return await this.createSidebarLeaf(sideRoot, desired, tabs, index);
            } catch (err) {
              failedType = desired.viewType;
              throw err;
            }
          };
          try {
            await reconcileTree({
              workspace: ws,
              root: sideRoot,
              desiredRoot,
              matchedLeaves: matched,
              createLeaf,
              applyDimensions: true,
              ...(ordered ? {} : { sidedockWidth: surface.width }),
              requestResize: false,
              ...(deferHidden && surface.open === false ? { loadDeferred: false } : {}),
              ...(minimal ? ({ minimal: true } as Record<string, unknown>) : {}),
            });
            break;
          } catch (err) {
            if (!failedType || attempt >= desiredLeaves.length) throw err;
            failed.add(failedType);
            const omittedType = failedType;
            for (const leaf of collectLeaves(desiredRoot)) {
              if (leaf.viewType === omittedType) matched.delete(leaf);
            }
            const next = omitViewType(desiredRoot, omittedType);
            desiredRoot = next && isSplit(next)
              ? next
              : { type: "split", direction: surface.root.direction, children: next && isTabs(next) ? [next] : [] };
            desiredLeaves = collectLeaves(desiredRoot);
            matched = this.__omuxBenchBindMatched(desiredRoot, collectLiveLeaves(sideRoot), matched);
          }
        }
        const liveAfter = collectLiveLeaves(sideRoot);
        const assigned = new Set<WorkspaceLeaf>();
        for (const desired of desiredLeaves) {
          const leaf = matched.get(desired);
          if (!leaf) continue;
          sideBindings.set(desired.id, leaf);
          assigned.add(leaf);
        }
        for (const leaf of liveAfter) {
          if (assigned.has(leaf)) continue;
          sideBindings.set(randomId(), leaf);
          assigned.add(leaf);
        }
      } else {
        for (const desired of desiredLeaves) {
          const leaf = matched.get(desired);
          if (leaf) sideBindings.set(desired.id, leaf);
        }
        const assigned = new Set(sideBindings.values());
        for (const leaf of liveLeaves) {
          if (assigned.has(leaf)) continue;
          sideBindings.set(randomId(), leaf);
          assigned.add(leaf);
        }
      }

      if (openNeeds) {
        this.__omuxBenchApplyOpen(sideRoot, surface.open);
        layoutChanged = true;
      }
      if (widthNeeds && (ordered || structural)) {
        this.__omuxBenchApplyWidth(sideRoot, surface.width);
        layoutChanged = true;
      }
      nextBindings[side] = sideBindings;
    }

    if (oldActiveMain && oldActive && ws.activeLeaf !== oldActive && oldActive.getRoot() === ws.rootSplit) {
      activateLeaf(ws, oldActive, true);
    } else if (ws.activeLeaf && (ws.activeLeaf.getRoot() === ws.leftSplit || ws.activeLeaf.getRoot() === ws.rightSplit)) {
      const mainLeaf = this.getMostRecentMainLeaf();
      if (mainLeaf) activateLeaf(ws, mainLeaf, true);
    }
    const allSidebarLeaves: WorkspaceLeaf[] = [
      ...collectLiveLeaves(ws.leftSplit),
      ...collectLiveLeaves(ws.rightSplit),
    ];
    for (const leaf of allSidebarLeaves) {
      if (leafViewTypeFromLive(leaf) === "localgraph") this.scheduleCloseLocalGraphSettings(leaf);
    }
    const restore = new Map<WorkspaceLeaf, CapturedPaneState>();
    const historyTargets: Array<{ leaf: WorkspaceLeaf; id: string }> = [];
    for (const side of ["left", "right"] as const) {
      for (const [id, leaf] of nextBindings[side]) {
        const state = cache?.get(id);
        if (state) restore.set(leaf, state);
        historyTargets.push({ leaf, id });
      }
    }
    for (const [leaf, state] of restore) restorePaneState(leaf, state, false);
    if (ordered) {
      for (const { leaf, id } of historyTargets) {
        const cached = cache?.get(id);
        if (cached || !options.preserveUncachedHistory) {
          restoreLeafHistory(leaf, cached?.history ?? null);
        }
      }
    }

    for (const side of ["left", "right"] as const) {
      const surface = target.surfaces[side];
      const sideRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
      if (typeof surface.open === "boolean" && sideRoot.collapsed === surface.open) {
        throw new Error("omux: sidebar " + side + " open state did not match");
      }
      const desiredFiltered = filterMissingViews(surface.root, new Set(), (type) =>
        this.canCreateView(type) && !failed.has(type),
      );
      if (!desiredFiltered) continue;
      const desiredLeaves = collectLeaves(desiredFiltered);
      const bindings = nextBindings[side];
      const liveAfter = collectLiveLeaves(sideRoot);
      const liveSet = new Set(liveAfter);
      const expectedLeaves = new Set<WorkspaceLeaf>();
      for (const desired of desiredLeaves) {
        const leaf = bindings.get(desired.id);
        if (!leaf || !liveSet.has(leaf)) {
          throw new Error("omux: sidebar " + side + " leaf " + desired.id + " was not applied");
        }
        expectedLeaves.add(leaf);
        if (leafViewTypeFromLive(leaf) !== desired.viewType) {
          throw new Error("omux: sidebar " + side + " leaf " + desired.id + " has wrong view type");
        }
        if (!ordered) {
          const cached = cache?.get(desired.id);
          if (cached || !options.preserveUncachedHistory) {
            restoreLeafHistory(leaf, cached?.history ?? null);
          }
        }
      }
      if (liveAfter.some((leaf) => !expectedLeaves.has(leaf))) {
        throw new Error("omux: sidebar " + side + " apply left extra live leaves");
      }
    }
    if (layoutChanged) {
      this.interop.requestResize();
      await this.saveNativeLayout();
    }
    return { bindings: nextBindings, failedViewTypes: [...failed] };
  }

`;

function transformHost(source) {
  if (!source.includes(HOST_ANCHOR)) throw new Error("sidebar experiment overlay: host anchor not found");
  return source.replace(HOST_ANCHOR, `${HOST_INJECTION}${HOST_ANCHOR}`);
}

/**
 * Builds a separate benchmark-only bundle from the current src tree, injecting the
 * experimental strategy entrypoint in memory. Does not modify tracked source or the
 * normal main.js bundle.
 */
export async function buildExperimentalMain(outPath) {
  const experimentalPlugin = {
    name: "sidebar-bench-experiment",
    setup(build) {
      build.onLoad({ filter: /src\/host\/obsidian-host\.ts$/ }, async (args) => {
        const source = await fs.promises.readFile(args.path, "utf8");
        return { contents: transformHost(source), loader: "ts" };
      });
    },
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, "src/main.ts")],
    bundle: true,
    external: [
      "obsidian",
      "electron",
      "@codemirror/autocomplete",
      "@codemirror/collab",
      "@codemirror/commands",
      "@codemirror/language",
      "@codemirror/lint",
      "@codemirror/search",
      "@codemirror/state",
      "@codemirror/view",
      "@lezer/common",
      "@lezer/highlight",
      "@lezer/lr",
      ...builtinModules,
    ],
    format: "cjs",
    target: "es2021",
    logLevel: "silent",
    sourcemap: "inline",
    treeShaking: true,
    outfile: outPath,
    plugins: [experimentalPlugin],
  });
  return outPath;
}
