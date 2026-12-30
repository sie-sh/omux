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

function randomSeed() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) {
    const bytes = new Uint32Array(1);
    cryptoObj.getRandomValues(bytes);
    return bytes[0] ?? 1;
  }
  return Math.floor(Math.random() * 0xffffffff) || 1;
}

function idFor(seed, index) {
  return `${(seed >>> 0).toString(16).padStart(8, "0")}${index.toString(16).padStart(8, "0")}`;
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)] ?? list[0];
}

function shuffle(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const SIDEBAR_VIEWS = [
  "outline",
  "backlink",
  "outgoing-link",
  "localgraph",
  "tag",
  "all-properties",
  "file-properties",
  "search",
  "bookmarks",
];

function workspaceTree(seed, index, notes, tabs, rng) {
  const chosen = shuffle(rng, notes).slice(0, Math.min(tabs, notes.length));
  const leaves = chosen.map((note, leafIndex) => ({
    type: "leaf",
    id: idFor(seed + index * 100, leafIndex),
    viewType: "markdown",
    viewState: { type: "markdown", state: { file: note } },
  }));
  const tabsNode = {
    type: "tabs",
    id: idFor(seed + index * 100 + 50, 0),
    currentTab: Math.floor(rng() * leaves.length),
    children: leaves,
  };
  const root = {
    type: "split",
    id: idFor(seed + index * 100 + 60, 0),
    direction: "vertical",
    children: [tabsNode],
  };
  const activeLeaf = leaves[Math.floor(rng() * leaves.length)]?.id;
  return {
    surfaces: {
      main: {
        root,
        ...(activeLeaf ? { activeLeafId: activeLeaf } : {}),
      },
    },
  };
}

function sidebarSurface(seed, index, side, rng, views) {
  const count = 1 + Math.floor(rng() * 3);
  const leaves = [];
  for (let i = 0; i < count; i += 1) {
    leaves.push({
      type: "leaf",
      id: idFor(seed + index * 100 + (side === "left" ? 10 : 20), i),
      viewType: pick(rng, views),
    });
  }
  return {
    root: {
      type: "split",
      id: idFor(seed + index * 100 + (side === "left" ? 30 : 40), 0),
      direction: "horizontal",
      children: [{
        type: "tabs",
        id: idFor(seed + index * 100 + (side === "left" ? 35 : 45), 0),
        currentTab: Math.floor(rng() * leaves.length),
        children: leaves,
      }],
    },
    open: true,
  };
}

export function generateFixture(options = {}) {
  const randomize = options.randomize === true;
  const seed = options.seed ?? (randomize ? randomSeed() : 1);
  const rng = mulberry32(seed);
  const workspaceCount = options.workspaceCount ?? (randomize ? 4 + Math.floor(rng() * 5) : 8);
  const tabsPerWorkspace = options.tabsPerWorkspace ?? (randomize ? 3 + Math.floor(rng() * 4) : 6);
  const presetCount = options.presetCount ?? (randomize ? 3 + Math.floor(rng() * 3) : 3);
  const noteCount = options.noteCount ?? (randomize ? 8 + Math.floor(rng() * 7) : 12);

  const notes = [];
  for (let i = 0; i < noteCount; i += 1) {
    const name = `Note-${seed.toString(16)}-${i + 1}`;
    notes.push(name);
  }
  const notePaths = notes.map((name) => `${name}.md`);

  const items = {};
  const workspaceNames = [];
  for (let i = 0; i < workspaceCount; i += 1) {
    const name = `workspace-${seed.toString(16)}-${i + 1}`;
    workspaceNames.push(name);
    items[name] = workspaceTree(seed, i + 1, notePaths, tabsPerWorkspace, rng);
  }
  const activeWorkspace = pick(rng, workspaceNames);

  const presets = {};
  const presetNames = [];
  const views = SIDEBAR_VIEWS.slice();
  for (let i = 0; i < presetCount; i += 1) {
    const name = `preset-${seed.toString(16)}-${i + 1}`;
    presetNames.push(name);
    presets[name] = {
      surfaces: {
        left: sidebarSurface(seed, i + 1, "left", rng, views),
        right: sidebarSurface(seed, i + 1, "right", rng, views),
      },
    };
  }
  const activePreset = pick(rng, presetNames);

  const data = {
    version: 2,
    settings: {
      uniqueSidebarPanes: true,
      saveSidebarWidth: false,
      captureSidebarOpenState: true,
      showNavigationHud: true,
      debugLogging: false,
    },
    workspaces: {
      active: activeWorkspace,
      items,
      recent: [activeWorkspace, ...shuffle(rng, workspaceNames.filter((name) => name !== activeWorkspace))],
    },
    sidebars: {
      active: activePreset,
      presets,
      recent: [activePreset, ...shuffle(rng, presetNames.filter((name) => name !== activePreset))],
    },
    sidebarSideRecency: ["right", "left"],
    paneRecency: views.slice(0, 5),
  };

  return {
    seed,
    notes,
    workspaceNames,
    presetNames,
    activeWorkspace,
    activePreset,
    data,
  };
}

export function fixtureFiles(fixture) {
  return fixture.notes.map((name) => ({
    path: `${name}.md`,
    content: fixture.noteContents?.[name] ?? `# ${name}\n\nPlaceholder note generated for Omux tests.\n`,
  }));
}

/**
 * Canonical live-test fixture contract: deterministic seed 1 with 8 spaces, 6 tabs per space,
 * 3 sidebar presets, and 12 notes. Future live scenarios should use this (or the stress fixture
 * explicitly) and report the fixture seed in artifacts.
 */
export function generateCanonicalFixture(options = {}) {
  return generateFixture({
    seed: 1,
    randomize: false,
    workspaceCount: 8,
    tabsPerWorkspace: 6,
    presetCount: 3,
    noteCount: 12,
    ...options,
  });
}

function variedActiveIndex(count, offset) {
  if (count <= 1) return 0;
  const bases = [0, 1, 1, 2, 0, 3, 2, 4, 1, 6];
  const base = bases[(count - 1) % bases.length] ?? 0;
  return (base + offset) % count;
}

/**
 * Deterministic broad workspace-switch fixture used by tests/bench/workspace-switch.
 * Existing generateFixture defaults are untouched. The active workspace is the
 * first 1-tab space; workspaceNames is ordered so the benchmark can switch
 * through every space and return to the start.
 */
export function generateWorkspaceSwitchFixture(options = {}) {
  if (options.profile === "stress") return generateWorkspaceSwitchStressFixture(options);
  const seed = options.seed ?? 1;
  const rng = mulberry32(seed);
  const noteCount = Math.max(options.noteCount ?? 14, 10);
  const presetCount = options.presetCount ?? 3;
  const notes = [];
  for (let i = 0; i < noteCount; i += 1) notes.push(`Note-${seed.toString(16)}-${i + 1}`);
  const notePaths = notes.map((name) => `${name}.md`);

  const items = {};
  const workspaceNames = [];
  const spaces = [];
  let spaceSerial = 0;

  function addSpace(descriptor) {
    spaceSerial += 1;
    const spaceIndex = spaceSerial;
    const name = `space-${seed.toString(16)}-${spaceIndex}-${descriptor.label}`;
    const order = shuffle(rng, notePaths);
    const selected = order.slice(0, descriptor.totalTabs);
    let cursor = 0;
    const groupSpecs = descriptor.groups.map((group, groupIndex) => {
      const files = selected.slice(cursor, cursor + group.count);
      cursor += group.count;
      return { ...group, groupIndex, files };
    });
    const leafBase = seed + spaceIndex * 1000;
    const makeTabs = (group) => {
      const leaves = group.files.map((file, leafIndex) => ({
        type: "leaf",
        id: idFor(leafBase + group.groupIndex * 10, leafIndex),
        viewType: "markdown",
        viewState: { type: "markdown", state: { file } },
      }));
      const localActive = group.activeIndex ?? 0;
      const tabs = {
        type: "tabs",
        id: idFor(leafBase + 500 + group.groupIndex * 10, 0),
        currentTab: Math.max(0, Math.min(leaves.length - 1, localActive)),
        children: leaves,
      };
      if (group.stacked) tabs.stacked = true;
      return { tabs, leaves, localActive };
    };
    const builtGroups = groupSpecs.map(makeTabs);
    let root;
    if (builtGroups.length === 1) {
      root = {
        type: "split",
        id: idFor(leafBase + 900, 0),
        direction: descriptor.rootDirection ?? "vertical",
        children: [builtGroups[0].tabs],
      };
    } else {
      root = {
        type: "split",
        id: idFor(leafBase + 900, 0),
        direction: descriptor.rootDirection ?? "horizontal",
        children: builtGroups.map((group) => group.tabs),
      };
    }
    const activeGroup = builtGroups[descriptor.activeGroup ?? 0];
    const activeLeaf = activeGroup.leaves[activeGroup.localActive];
    items[name] = {
      surfaces: {
        main: {
          root,
          ...(activeLeaf ? { activeLeafId: activeLeaf.id } : {}),
        },
      },
    };
    workspaceNames.push(name);
    spaces.push({
      name,
      tabCount: descriptor.totalTabs,
      groups: groupSpecs.map((group) => group.count),
      stacked: descriptor.groups.some((group) => group.stacked === true),
      multiSplit: builtGroups.length > 1,
      activeIndex: descriptor.activeGroup
        ? builtGroups.slice(0, descriptor.activeGroup).reduce((sum, group) => sum + group.leaves.length, 0) + activeGroup.localActive
        : activeGroup.localActive,
      activeTabPosition: activeGroup.localActive,
    });
  }

  // Primary coverage: exactly 1..10 tabs.
  for (let count = 1; count <= 10; count += 1) {
    addSpace({
      label: `tabs-${count}`,
      totalTabs: count,
      groups: [{ count, activeIndex: variedActiveIndex(count, seed % count) }],
      activeGroup: 0,
      rootDirection: "vertical",
    });
  }
  // Duplicate count + stacked tabs.
  addSpace({
    label: "stacked-4",
    totalTabs: 4,
    groups: [{ count: 4, activeIndex: 1, stacked: true }],
    activeGroup: 0,
    rootDirection: "vertical",
  });
  // Duplicate count + multi-split/tabs groups.
  addSpace({
    label: "split-2x3",
    totalTabs: 5,
    groups: [
      { count: 2, activeIndex: 0 },
      { count: 3, activeIndex: 1 },
    ],
    activeGroup: 1,
    rootDirection: "horizontal",
  });

  const activeWorkspace = workspaceNames[0];
  const presets = {};
  const presetNames = [];
  const views = SIDEBAR_VIEWS.slice();
  for (let i = 0; i < presetCount; i += 1) {
    const name = `preset-${seed.toString(16)}-${i + 1}`;
    presetNames.push(name);
    presets[name] = {
      surfaces: {
        left: sidebarSurface(seed, i + 1, "left", rng, views),
        right: sidebarSurface(seed, i + 1, "right", rng, views),
      },
    };
  }
  const activePreset = presetNames[0];

  const data = {
    version: 2,
    settings: {
      uniqueSidebarPanes: true,
      saveSidebarWidth: false,
      captureSidebarOpenState: true,
      showNavigationHud: true,
      debugLogging: false,
    },
    workspaces: {
      active: activeWorkspace,
      items,
      recent: [activeWorkspace, ...workspaceNames.filter((name) => name !== activeWorkspace)],
    },
    sidebars: {
      active: activePreset,
      presets,
      recent: [activePreset, ...presetNames.filter((name) => name !== activePreset)],
    },
    sidebarSideRecency: ["right", "left"],
    paneRecency: views.slice(0, 5),
  };

  return {
    seed,
    notes,
    workspaceNames,
    presetNames,
    activeWorkspace,
    activePreset,
    spaces,
    data,
  };
}

const STRESS_SIDEBAR_PRESETS = [
  {
    left: ["file-explorer", "search"],
    right: ["outline", "backlink", "bookmarks"],
  },
  {
    left: ["file-explorer", "bookmarks"],
    right: ["tag", "all-properties"],
  },
  {
    left: ["file-explorer", "search", "localgraph"],
    right: ["outline", "backlink"],
  },
];

function stressNoteContent(name) {
  const lines = [`# ${name}`, "", "Stress fixture note used for scroll/cursor/restoration checks.", ""];
  for (let section = 1; section <= 48; section += 1) {
    lines.push(`## Section ${section}`);
    lines.push("");
    lines.push(`Paragraph ${section} in ${name}. The benchmark sets deterministic scroll, cursor, and selection state here before switching away and checks that Omux restores it when returning.`);
    lines.push("");
    lines.push(`- item ${section}.1: alpha beta gamma delta`);
    lines.push(`- item ${section}.2: epsilon zeta eta theta`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function generateWorkspaceSwitchStressFixture(options = {}) {
  const seed = options.seed ?? 1;
  const rng = mulberry32(seed);
  const noteCount = Math.max(options.noteCount ?? 40, 24);
  const presetCount = Math.min(Math.max(options.presetCount ?? 3, 1), STRESS_SIDEBAR_PRESETS.length);
  const notes = [];
  const noteContents = {};
  for (let i = 0; i < noteCount; i += 1) {
    const name = `Stress-${seed.toString(16)}-${String(i + 1).padStart(2, "0")}`;
    notes.push(name);
    noteContents[name] = stressNoteContent(name);
  }
  const notePaths = notes.map((name) => `${name}.md`);

  const items = {};
  const workspaceNames = [];
  const spaces = [];
  let spaceSerial = 0;

  function addSpace(descriptor) {
    spaceSerial += 1;
    const spaceIndex = spaceSerial;
    const name = `stress-${seed.toString(16)}-${spaceIndex}-${descriptor.label}`;
    const order = shuffle(rng, notePaths);
    const selected = order.slice(0, descriptor.totalTabs);
    let cursor = 0;
    const groupSpecs = descriptor.groups.map((group, groupIndex) => {
      const files = selected.slice(cursor, cursor + group.count);
      cursor += group.count;
      return { ...group, groupIndex, files };
    });
    const leafBase = seed + spaceIndex * 1000;
    const builtGroups = groupSpecs.map((group) => {
      const leaves = group.files.map((file, leafIndex) => ({
        type: "leaf",
        id: idFor(leafBase + group.groupIndex * 10, leafIndex),
        viewType: "markdown",
        viewState: { type: "markdown", state: { file } },
      }));
      const localActive = Math.max(0, Math.min(leaves.length - 1, group.activeIndex ?? 0));
      const tabs = {
        type: "tabs",
        id: idFor(leafBase + 500 + group.groupIndex * 10, 0),
        currentTab: localActive,
        children: leaves,
      };
      if (group.stacked === true) tabs.stacked = true;
      return { tabs, leaves, localActive, groupIndex: group.groupIndex };
    });
    let root;
    if (builtGroups.length === 1) {
      root = {
        type: "split",
        id: idFor(leafBase + 900, 0),
        direction: descriptor.rootDirection ?? "vertical",
        children: [builtGroups[0].tabs],
      };
    } else if (descriptor.nested) {
      root = {
        type: "split",
        id: idFor(leafBase + 900, 0),
        direction: descriptor.rootDirection ?? "vertical",
        children: [
          builtGroups[0].tabs,
          {
            type: "split",
            id: idFor(leafBase + 910, 0),
            direction: descriptor.nestedDirection ?? "horizontal",
            children: builtGroups.slice(1).map((group) => group.tabs),
          },
        ],
      };
    } else {
      root = {
        type: "split",
        id: idFor(leafBase + 900, 0),
        direction: descriptor.rootDirection ?? "horizontal",
        children: builtGroups.map((group) => group.tabs),
      };
    }
    const activeGroup = builtGroups[descriptor.activeGroup ?? 0];
    const activeLeaf = activeGroup.leaves[activeGroup.localActive];
    items[name] = {
      surfaces: {
        main: {
          root,
          ...(activeLeaf ? { activeLeafId: activeLeaf.id } : {}),
        },
      },
    };
    workspaceNames.push(name);
    spaces.push({
      name,
      profile: "stress",
      tabCount: descriptor.totalTabs,
      groups: groupSpecs.map((group) => group.count),
      stacked: descriptor.groups.some((group) => group.stacked === true),
      multiSplit: builtGroups.length > 1,
      nestedSplits: descriptor.nested === true,
      longNotes: true,
      features: descriptor.features ?? [],
      activeIndex: builtGroups.slice(0, descriptor.activeGroup ?? 0).reduce((sum, group) => sum + group.leaves.length, 0) + activeGroup.localActive,
      activeTabPosition: activeGroup.localActive,
    });
  }

  addSpace({
    label: "tabs-1-long",
    totalTabs: 1,
    groups: [{ count: 1, activeIndex: 0 }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["1-tab", "long-notes"],
  });
  addSpace({
    label: "tabs-4-long",
    totalTabs: 4,
    groups: [{ count: 4, activeIndex: 2 }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["4-tabs", "long-notes"],
  });
  addSpace({
    label: "split-2x3",
    totalTabs: 5,
    groups: [{ count: 2, activeIndex: 1 }, { count: 3, activeIndex: 1 }],
    activeGroup: 1,
    rootDirection: "horizontal",
    features: ["two-groups"],
  });
  addSpace({
    label: "nested-mixed-2x3x1",
    totalTabs: 6,
    groups: [
      { count: 2, activeIndex: 0 },
      { count: 3, activeIndex: 2 },
      { count: 1, activeIndex: 0 },
    ],
    activeGroup: 2,
    rootDirection: "vertical",
    nestedDirection: "horizontal",
    nested: true,
    features: ["nested-splits", "three-groups"],
  });
  addSpace({
    label: "stacked-8",
    totalTabs: 8,
    groups: [{ count: 8, activeIndex: 5, stacked: true }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["stacked-large", "long-notes"],
  });
  addSpace({
    label: "stacked-6",
    totalTabs: 6,
    groups: [{ count: 6, activeIndex: 2, stacked: true }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["stacked-medium"],
  });
  addSpace({
    label: "three-groups-2x2x2",
    totalTabs: 6,
    groups: [
      { count: 2, activeIndex: 0 },
      { count: 2, activeIndex: 1 },
      { count: 2, activeIndex: 1 },
    ],
    activeGroup: 2,
    rootDirection: "horizontal",
    features: ["three-groups"],
  });
  addSpace({
    label: "split-4x4",
    totalTabs: 8,
    groups: [{ count: 4, activeIndex: 3 }, { count: 4, activeIndex: 0 }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["two-large-groups"],
  });
  addSpace({
    label: "tabs-10-long",
    totalTabs: 10,
    groups: [{ count: 10, activeIndex: 6 }],
    activeGroup: 0,
    rootDirection: "vertical",
    features: ["10-tabs", "long-notes"],
  });
  addSpace({
    label: "nested-split-3x3",
    totalTabs: 6,
    groups: [
      { count: 3, activeIndex: 1 },
      { count: 2, activeIndex: 0 },
      { count: 1, activeIndex: 0 },
    ],
    activeGroup: 2,
    rootDirection: "vertical",
    nestedDirection: "horizontal",
    nested: true,
    features: ["nested-splits", "three-groups"],
  });

  const activeWorkspace = workspaceNames[0];
  const presets = {};
  const presetNames = [];
  for (let i = 0; i < presetCount; i += 1) {
    const name = `preset-${seed.toString(16)}-${i + 1}`;
    presetNames.push(name);
    const def = STRESS_SIDEBAR_PRESETS[i % STRESS_SIDEBAR_PRESETS.length];
    const makeSurface = (side, views) => {
      const leaves = views.map((viewType, leafIndex) => ({
        type: "leaf",
        id: idFor(seed + (i + 1) * 100 + (side === "left" ? 10 : 20), leafIndex),
        viewType,
      }));
      return {
        root: {
          type: "split",
          id: idFor(seed + (i + 1) * 100 + (side === "left" ? 30 : 40), 0),
          direction: "horizontal",
          children: [{
            type: "tabs",
            id: idFor(seed + (i + 1) * 100 + (side === "left" ? 35 : 45), 0),
            currentTab: side === "left" ? 0 : (leaves.length > 1 ? 1 : 0),
            children: leaves,
          }],
        },
        open: true,
      };
    };
    presets[name] = {
      surfaces: {
        left: makeSurface("left", def.left),
        right: makeSurface("right", def.right),
      },
    };
  }
  const activePreset = presetNames[0];

  const data = {
    version: 2,
    settings: {
      uniqueSidebarPanes: true,
      saveSidebarWidth: false,
      captureSidebarOpenState: true,
      showNavigationHud: true,
      debugLogging: false,
    },
    workspaces: {
      active: activeWorkspace,
      items,
      recent: [activeWorkspace, ...workspaceNames.filter((name) => name !== activeWorkspace)],
    },
    sidebars: {
      active: activePreset,
      presets,
      recent: [activePreset, ...presetNames.filter((name) => name !== activePreset)],
    },
    sidebarSideRecency: ["right", "left"],
    paneRecency: STRESS_SIDEBAR_PRESETS[0].left.concat(STRESS_SIDEBAR_PRESETS[0].right),
  };

  return {
    seed,
    profile: "stress",
    notes,
    noteContents,
    workspaceNames,
    presetNames,
    activeWorkspace,
    activePreset,
    spaces,
    data,
  };
}
