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
