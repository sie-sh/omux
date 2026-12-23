function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function noteText(name, sections, seed) {
  const lines = [`# ${name}`, "", `Sidebar benchmark note (seed ${seed}).`, ""];
  for (let section = 1; section <= sections; section += 1) {
    lines.push(`## Section ${section}`);
    lines.push("");
    lines.push(`Paragraph ${section} in ${name}. Deterministic content for scroll, outline, cursor, and selection checks.`);
    lines.push("");
    lines.push(`- item ${section}.1: alpha beta gamma delta`);
    lines.push(`- item ${section}.2: epsilon zeta eta theta`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function makeIdFactory(seed) {
  let serial = 0;
  return (label) => `sb${(seed >>> 0).toString(16).padStart(8, "0")}-${label}-${(serial += 1).toString(16).padStart(4, "0")}`;
}

function leaf(id, viewType) {
  return { type: "leaf", id, viewType };
}

function tabs(id, children, options = {}) {
  const node = { type: "tabs", id, children };
  if (typeof options.currentTab === "number") node.currentTab = options.currentTab;
  if (options.stacked === true) node.stacked = true;
  if (typeof options.dimension === "number") node.dimension = options.dimension;
  return node;
}

function split(id, children, direction = "vertical", dimension) {
  const node = { type: "split", id, direction, children };
  if (typeof dimension === "number") node.dimension = dimension;
  return node;
}

function surface(root, open, width) {
  return { root, open, width };
}

const COMMON_VIEWS = [
  "file-explorer",
  "outline",
  "search",
  "backlink",
  "tag",
  "all-properties",
  "bookmarks",
  "outgoing-link",
];

function buildStandardPresets(seed) {
  const id = makeIdFactory(seed);
  const presets = {};
  const make = (name, leftViews, rightViews, opts = {}) => {
    const leftLeaves = leftViews.map((viewType, index) => leaf(id(`${name}-l-${index}`), viewType));
    const rightLeaves = rightViews.map((viewType, index) => leaf(id(`${name}-r-${index}`), viewType));
    const leftOpen = opts.leftOpen !== false;
    const rightOpen = opts.rightOpen !== false;
    const leftWidth = opts.leftWidth ?? 300;
    const rightWidth = opts.rightWidth ?? 320;
    const leftTree = opts.leftSplit
      ? split(id(`${name}-ls`), [
          tabs(id(`${name}-lt1`), leftLeaves.slice(0, opts.leftSplit), {
            currentTab: opts.leftTab1 ?? 0,
            stacked: opts.leftStacked1 === true,
          }),
          tabs(id(`${name}-lt2`), leftLeaves.slice(opts.leftSplit), {
            currentTab: opts.leftTab2 ?? 0,
            stacked: opts.leftStacked2 === true,
          }),
        ], "vertical")
      : tabs(id(`${name}-lt`), leftLeaves, {
          currentTab: opts.leftTab ?? 0,
          stacked: opts.leftStacked === true,
        });
    const rightTree = opts.rightSplit
      ? split(id(`${name}-rs`), [
          tabs(id(`${name}-rt1`), rightLeaves.slice(0, opts.rightSplit), {
            currentTab: opts.rightTab1 ?? 0,
          }),
          tabs(id(`${name}-rt2`), rightLeaves.slice(opts.rightSplit), {
            currentTab: opts.rightTab2 ?? 0,
            stacked: opts.rightStacked2 === true,
          }),
        ], "vertical")
      : tabs(id(`${name}-rt`), rightLeaves, {
          currentTab: opts.rightTab ?? 0,
          stacked: opts.rightStacked === true,
        });
    presets[name] = {
      surfaces: {
        left: surface(split(id(`${name}-lroot`), [leftTree], "horizontal"), leftOpen, leftWidth),
        right: surface(split(id(`${name}-rroot`), [rightTree], "horizontal"), rightOpen, rightWidth),
      },
    };
  };

  // Start preset. Shared left side structure with preset-b and preset-d.
  make("preset-a", ["file-explorer", "outline", "search"], ["outline", "backlink"], {
    leftTab: 0,
    rightTab: 1,
    leftWidth: 300,
    rightWidth: 320,
  });
  // Left side structurally identical to preset-a (different leaf IDs); right changes to split + duplicates.
  make("preset-b", ["file-explorer", "outline", "search"], ["backlink", "tag", "outline", "bookmarks", "search"], {
    leftTab: 0,
    rightSplit: 3,
    rightTab1: 2,
    rightTab2: 1,
    rightWidth: 340,
  });
  // Both sides collapsed: left stacked with duplicates, right changed widths/tabs.
  make("preset-c", ["search", "outline", "outline", "file-explorer"], ["tag", "all-properties", "outline", "backlink"], {
    leftOpen: false,
    rightOpen: false,
    leftTab: 2,
    leftStacked: true,
    leftWidth: 280,
    rightTab: 1,
    rightWidth: 300,
  });
  // Structurally identical mirror of preset-a with fresh IDs, used for a full no-op structural switch.
  make("preset-d", ["file-explorer", "outline", "search"], ["outline", "backlink"], {
    leftTab: 0,
    rightTab: 1,
    leftWidth: 300,
    rightWidth: 320,
  });
  return presets;
}

function buildStressPresets(seed) {
  const id = makeIdFactory(seed);
  const presets = {};
  const make = (name, opts) => {
    const {
      leftViews,
      rightViews,
      leftOpen = true,
      rightOpen = true,
      leftWidth = 300,
      rightWidth = 320,
      leftTab = 0,
      rightTab = 0,
      leftStacked = false,
      rightStacked = false,
      leftSplit = null,
      rightSplit = null,
      leftDimension,
      rightDimension,
    } = opts;
    const leftLeaves = leftViews.map((viewType, index) => leaf(id(`${name}-l-${index}`), viewType));
    const rightLeaves = rightViews.map((viewType, index) => leaf(id(`${name}-r-${index}`), viewType));
    const buildSide = (side, leaves, splitAt, tab, stacked, dim) => {
      if (!splitAt) {
        const t = tabs(id(`${name}-${side}t`), leaves, { currentTab: tab, stacked });
        if (typeof dim === "number") t.dimension = dim;
        return t;
      }
      const first = tabs(id(`${name}-${side}t1`), leaves.slice(0, splitAt), {
        currentTab: side === "l" ? tab : 0,
        stacked: side === "l" && stacked,
      });
      const second = tabs(id(`${name}-${side}t2`), leaves.slice(splitAt), {
        currentTab: side === "r" ? tab : 0,
        stacked: side === "r" && stacked,
      });
      return split(id(`${name}-${side}s`), [first, second], "vertical", dim);
    };
    const leftTree = buildSide("l", leftLeaves, leftSplit, leftTab, leftStacked, leftDimension);
    const rightTree = buildSide("r", rightLeaves, rightSplit, rightTab, rightStacked, rightDimension);
    presets[name] = {
      surfaces: {
        left: surface(split(id(`${name}-lroot`), [leftTree], "horizontal"), leftOpen, leftWidth),
        right: surface(split(id(`${name}-rroot`), [rightTree], "horizontal"), rightOpen, rightWidth),
      },
    };
  };

  make("preset-a", {
    leftViews: ["file-explorer", "outline", "search", "outline", "bookmarks"],
    rightViews: ["backlink", "outline", "tag", "backlink", "all-properties"],
    leftViewTab: 0,
    leftTab: 3,
    rightTab: 2,
    leftWidth: 300,
    rightWidth: 330,
    leftStacked: false,
  });
  make("preset-b", {
    leftViews: ["file-explorer", "outline", "search", "outline", "bookmarks"],
    rightViews: ["backlink", "outline", "tag", "backlink", "all-properties", "search", "bookmarks"],
    rightSplit: 4,
    leftTab: 3,
    rightTab: 1,
    rightWidth: 360,
  });
  make("preset-c", {
    leftViews: ["search", "bookmarks", "file-explorer", "outline", "outline", "tag", "backlink"],
    rightViews: ["all-properties", "tag", "outline", "outline", "search"],
    leftOpen: false,
    rightOpen: false,
    leftTab: 4,
    leftStacked: true,
    rightSplit: 2,
    rightTab: 2,
    rightStacked: true,
    leftWidth: 250,
    rightWidth: 290,
  });
  make("preset-d", {
    leftViews: ["file-explorer", "outline", "search", "outline", "bookmarks"],
    rightViews: ["backlink", "outline", "tag", "backlink", "all-properties"],
    leftTab: 3,
    rightTab: 2,
    leftWidth: 300,
    rightWidth: 330,
  });
  return presets;
}

/**
 * Deterministic sidebar-preset fixture for tests/bench/sidebar-switch.
 * Produces one constant main workspace plus standard/stress preset families with shared and
 * changed sides, duplicate view types, split/stacked tabs, widths, and open/collapse state.
 */
export function generateSidebarSwitchFixture(options = {}) {
  const profile = options.profile === "stress" ? "stress" : "standard";
  const seed = options.seed ?? 1;
  const rng = mulberry32(seed);
  const longNotes = profile === "stress";
  const noteCount = options.noteCount ?? (longNotes ? 36 : 14);
  const sections = longNotes ? 36 : 12;
  const notes = [];
  const noteContents = {};
  for (let i = 0; i < noteCount; i += 1) {
    const name = `SideNote-${seed.toString(16)}-${String(i + 1).padStart(2, "0")}`;
    notes.push(name);
    noteContents[name] = noteText(name, sections, seed);
  }
  const notePaths = notes.map((name) => `${name}.md`);
  const selected = shuffle(rng, notePaths).slice(0, 5);
  const workspaceName = `space-${seed.toString(16)}-sidebar`;
  const mainLeaves = selected.map((file, index) => ({
    type: "leaf",
    id: `main-${(seed >>> 0).toString(16)}-${index}`,
    viewType: "markdown",
    viewState: { type: "markdown", state: { file } },
  }));
  const mainRoot = {
    type: "split",
    id: `main-root-${(seed >>> 0).toString(16)}`,
    direction: "vertical",
    children: [{
      type: "tabs",
      id: `main-tabs-${(seed >>> 0).toString(16)}`,
      currentTab: 1,
      children: mainLeaves,
    }],
  };
  const activeLeafId = mainLeaves[1]?.id ?? mainLeaves[0].id;
  const presets = profile === "stress" ? buildStressPresets(seed) : buildStandardPresets(seed);
  const presetNames = Object.keys(presets);
  const startPreset = presetNames[0];
  const sequence = [presetNames[1], presetNames[2], presetNames[1], presetNames[3], presetNames[0]];
  const data = {
    version: 2,
    settings: {
      uniqueSidebarPanes: true,
      saveSidebarWidth: true,
      captureSidebarOpenState: true,
      showNavigationHud: false,
      debugLogging: false,
    },
    workspaces: {
      active: workspaceName,
      items: {
        [workspaceName]: {
          surfaces: {
            main: {
              root: mainRoot,
              activeLeafId,
            },
          },
        },
      },
      recent: [workspaceName],
    },
    sidebars: {
      active: startPreset,
      presets,
      recent: presetNames,
    },
    sidebarSideRecency: ["left", "right"],
    paneRecency: COMMON_VIEWS.slice(0, 6),
  };
  return {
    seed,
    profile,
    notes,
    noteContents,
    workspaceNames: [workspaceName],
    presetNames,
    activeWorkspace: workspaceName,
    activePreset: startPreset,
    startPreset,
    sequence,
    presets,
    data,
  };
}
