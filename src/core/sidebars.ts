import type {
  PaneOption,
  PaneVisual,
  SurfaceLayout,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  ViewRegistryLike,
} from "../base/tree";
import type { OmuxSettings, SidebarPreset } from "../base/data";
import { deepClone } from "./utils";
import {
  canonicalizeRoot,
  collectViewTypes,
  isLeaf,
  isTabs,
  walkLeaves,
} from "./tree";

export type SidebarSideId = "left" | "right";

const BUILTIN_VIEW_TYPES: Record<string, true> = {
  markdown: true,
  image: true,
  pdf: true,
  video: true,
  audio: true,
  canvas: true,
  empty: true,
  "release-notes": true,
  webviewer: true,
};

const BUILTIN_PANE_ICONS: Record<string, string> = {
  "file-explorer": "lucide-folder-closed",
  search: "lucide-search",
  bookmarks: "lucide-bookmark",
  backlink: "links-coming-in",
  "outgoing-link": "links-going-out",
  tag: "lucide-tags",
  "all-properties": "lucide-archive",
  outline: "lucide-list",
  "file-properties": "lucide-info",
  graph: "lucide-git-fork",
  localgraph: "lucide-git-fork",
  "daily-notes": "lucide-calendar",
  "recent-files": "lucide-clock",
  calendar: "lucide-calendar-check",
  sync: "lucide-refresh-ccw",
};

export function paneIcon(type: string): string | undefined {
  return BUILTIN_PANE_ICONS[type];
}

export function isBuiltInContentView(type: string): boolean {
  return BUILTIN_VIEW_TYPES[type] === true;
}

const FALLBACK_PANES = [
  "file-explorer",
  "search",
  "bookmarks",
  "backlink",
  "outgoing-link",
  "tag",
  "all-properties",
  "outline",
  "file-properties",
  "graph",
  "localgraph",
  "daily-notes",
];

export function sidebarSide(preset: SidebarPreset, side: SidebarSideId): SurfaceLayout {
  return preset.surfaces[side];
}

export function emptySidebarSurface(): SurfaceLayout {
  return { root: { type: "split", direction: "horizontal", children: [] } };
}

export function emptySidebarPreset(): SidebarPreset {
  return {
    surfaces: {
      left: emptySidebarSurface(),
      right: emptySidebarSurface(),
    },
  };
}

function canonicalizeSide(raw: unknown): SurfaceLayout {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const treeInput = "root" in src ? src.root : "tree" in src ? src.tree : raw;
  const root = canonicalizeRoot(treeInput, { sidebar: true });
  const out: SurfaceLayout = { root };
  if (typeof src.activeLeafId === "string" && src.activeLeafId) out.activeLeafId = src.activeLeafId;
  if (typeof src.open === "boolean") out.open = src.open;
  else if (typeof src.collapsed === "boolean") out.open = !src.collapsed;
  if (typeof src.width === "number") out.width = src.width;
  return out;
}

export function canonicalizeSidebarPreset(raw: unknown): SidebarPreset {
  const src = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const surfaces = src.surfaces && typeof src.surfaces === "object" && !Array.isArray(src.surfaces)
    ? src.surfaces as Record<string, unknown>
    : src;
  const leftRaw = surfaces.left ?? (typeof src.leftOpen === "boolean" ? { open: src.leftOpen } : undefined);
  const rightRaw = surfaces.right ?? (typeof src.rightOpen === "boolean" ? { open: src.rightOpen } : undefined);
  return {
    surfaces: {
      left: canonicalizeSide(leftRaw),
      right: canonicalizeSide(rightRaw),
    },
  };
}

export function sidebarRootForSide(side: SurfaceLayout | null | undefined): TreeSplitNode {
  if (!side) return { type: "split", direction: "horizontal", children: [] };
  return canonicalizeRoot(side.root, { sidebar: true });
}

export function collectSidebarViewTypes(node: TreeNode | null | undefined): string[] {
  return collectViewTypes(node);
}

export function sidebarTreeContainsType(node: TreeNode | null | undefined, viewType: string): boolean {
  let found = false;
  walkLeaves(node, (leaf) => {
    if (leaf.viewType === viewType) found = true;
  });
  return found;
}

export function presetHasSidebarPane(preset: SidebarPreset | undefined, viewType: string): boolean {
  if (!preset) return false;
  return sidebarTreeContainsType(preset.surfaces.left.root, viewType) ||
    sidebarTreeContainsType(preset.surfaces.right.root, viewType);
}

export function selectedSidebarLeaves(node: TreeNode | null | undefined): TreeLeafNode[] {
  if (!node) return [];
  if (isLeaf(node)) return [node];
  if (isTabs(node)) {
    if (node.children.length === 0) return [];
    const index = Math.max(0, Math.min(node.children.length - 1, node.currentTab ?? 0));
    const selected = node.children[index];
    return selected ? [selected] : [];
  }
  return node.children.flatMap((child) => selectedSidebarLeaves(child));
}

export function appendSidebarPane(side: SurfaceLayout, viewType: string): SurfaceLayout {
  const root = sidebarRootForSide(side);
  const leaf: TreeLeafNode = { type: "leaf", id: "", viewType };
  // canonicalizeRoot will assign a stable ID to the new leaf.
  const next = deepClone(root);
  const first = next.children[0];
  if (first && isTabs(first)) {
    first.children.push(leaf);
    first.currentTab = first.children.length - 1;
  } else {
    next.children.unshift({ type: "tabs", children: [leaf], currentTab: 0 });
  }
  return { ...side, root: canonicalizeRoot(next, { sidebar: true }) };
}

export function applySidebarCapturePolicy(
  preset: SidebarPreset,
  settings: OmuxSettings | undefined,
): SidebarPreset {
  const out = deepClone(preset);
  if (settings?.saveSidebarWidth !== true) {
    delete out.surfaces.left.width;
    delete out.surfaces.right.width;
  }
  if (settings?.captureSidebarOpenState === false) {
    delete out.surfaces.left.open;
    delete out.surfaces.right.open;
  }
  return out;
}

export function mergePaneVisuals(
  stored: Record<string, PaneVisual> | undefined,
  observed: Record<string, PaneOption>,
): { visuals: Record<string, PaneVisual>; changed: boolean } {
  const visuals: Record<string, PaneVisual> = {};
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const [type, entry] of Object.entries(stored)) {
      if (!type || isBuiltInContentView(type) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const label = typeof entry.label === "string" && entry.label !== type ? entry.label : undefined;
      const icon = typeof entry.icon === "string" && entry.icon ? entry.icon : undefined;
      if (!label && !icon) continue;
      visuals[type] = { ...(label ? { label } : {}), ...(icon ? { icon } : {}) };
    }
  }
  let changed = false;
  for (const [type, visual] of Object.entries(observed)) {
    if (isBuiltInContentView(type)) continue;
    const label = typeof visual.label === "string" && visual.label !== type ? visual.label : undefined;
    const icon = typeof visual.icon === "string" && visual.icon ? visual.icon : undefined;
    if (!label && !icon) continue;
    const previous = visuals[type];
    if ((previous?.label ?? undefined) === label && (previous?.icon ?? undefined) === icon) continue;
    visuals[type] = { ...(label ? { label } : {}), ...(icon ? { icon } : {}) };
    changed = true;
  }
  return { visuals, changed };
}

export function paneLabel(type: string): string {
  return type
    .replace(/^lucide-/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function discoverPanes(registry?: ViewRegistryLike): PaneOption[] {
  const types = new Set<string>(Object.keys(registry?.viewByType ?? {}));
  const extensionTypes = new Set<string>(Object.values(registry?.typeByExtension ?? {}));
  if (types.size === 0) {
    for (const type of FALLBACK_PANES) types.add(type);
  }
  const options: PaneOption[] = [];
  for (const type of types) {
    if (BUILTIN_VIEW_TYPES[type] || extensionTypes.has(type)) continue;
    const icon = paneIcon(type);
    options.push({ type, label: paneLabel(type), ...(icon ? { icon } : {}) });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
