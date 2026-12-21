import type {
  OmuxSettings,
  PaneOption,
  SidebarPreset,
  SurfaceLayout,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  ViewRegistryLike,
} from "../types";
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

export function filterSidebarTree(root: TreeSplitNode, excludeIds: Set<string>): TreeSplitNode {
  const filterNode = (node: TreeNode): TreeNode | null => {
    if (isLeaf(node)) return excludeIds.has(node.id) ? null : node;
    if (isTabs(node)) {
      const children = node.children.filter((child) => !excludeIds.has(child.id));
      if (children.length === 0) return null;
      return { ...node, children };
    }
    const children = node.children
      .map((child) => filterNode(child))
      .filter((child): child is TreeTabsNode | TreeSplitNode => !!child);
    if (children.length === 0) return null;
    return { ...node, children };
  };
  return canonicalizeRoot(filterNode(root), { sidebar: true });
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
  let placed = false;
  if (next.children.length === 0) {
    next.children.push({ type: "tabs", children: [leaf], currentTab: 0 });
    placed = true;
  } else {
    const last = next.children[next.children.length - 1];
    if (last && isTabs(last)) {
      last.children.push(leaf);
      last.currentTab = last.children.length - 1;
      placed = true;
    }
  }
  if (!placed) next.children.push({ type: "tabs", children: [leaf], currentTab: 0 });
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
    options.push({ type, label: paneLabel(type) });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
