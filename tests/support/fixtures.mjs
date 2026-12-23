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
    content: `# ${name}\n\nPlaceholder note generated for Omux tests.\n`,
  }));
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
