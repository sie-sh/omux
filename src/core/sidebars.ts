import type {
  PaneOption,
  SidebarPreset,
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
  ViewRegistryLike,
} from "../types";
import { deepClone } from "../utils";
import { walkLeaves } from "./tree";

const PICKER_SCOPE_TYPES = new Set<string>([
  "markdown",
  "image",
  "pdf",
  "video",
  "audio",
  "canvas",
  "empty",
  "release-notes",
  "webviewer",
]);

const PANE_META: Record<string, { label: string; icon?: string }> = {
  "file-explorer": { label: "Files", icon: "lucide-folder-closed" },
  search: { label: "Search", icon: "lucide-search" },
  bookmarks: { label: "Bookmarks", icon: "lucide-bookmark" },
  backlink: { label: "Backlinks", icon: "links-coming-in" },
  "outgoing-link": { label: "Outgoing links", icon: "links-going-out" },
  tag: { label: "Tags", icon: "lucide-tags" },
  "all-properties": { label: "All properties", icon: "lucide-archive" },
  "file-properties": { label: "File properties", icon: "lucide-file" },
  outline: { label: "Outline", icon: "lucide-list" },
  graph: { label: "Graph view", icon: "lucide-git-fork" },
  localgraph: { label: "Local graph", icon: "lucide-git-fork" },
  daily: { label: "Daily notes", icon: "lucide-calendar" },
  "daily-notes": { label: "Daily notes", icon: "lucide-calendar" },
};

export const FILE_BOUND_PANE_TYPES = new Set<string>([
  "outline",
  "backlink",
  "outgoing-link",
  "file-properties",
  "localgraph",
  "footnotes",
]);


function sameDimensionValue(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return Math.abs(a - b) < 0.01;
}

export function sameSidebarTreeNode(a: TreeNode | null, b: TreeNode | null): boolean {
  if (!a || !b) return a === b;
  if (a.type !== b.type) return false;
  if (a.type === "leaf" && b.type === "leaf") return a.viewType === b.viewType;
  if (a.type === "tabs" && b.type === "tabs") {
    return (
      a.currentTab === b.currentTab &&
      a.stacked === b.stacked &&
      sameDimensionValue(a.dimension, b.dimension) &&
      a.children.length === b.children.length &&
      a.children.every((child, index) => sameSidebarTreeNode(child, b.children[index] ?? null))
    );
  }
  if (a.type === "split" && b.type === "split") {
    return (
      a.direction === b.direction &&
      sameDimensionValue(a.dimension, b.dimension) &&
      a.children.length === b.children.length &&
      a.children.every((child, index) => sameSidebarTreeNode(child, b.children[index] ?? null))
    );
  }
  return false;
}

export function sameSidebarPreset(a: SidebarPreset, b: SidebarPreset): boolean {
  return sameSidebarTreeNode(a.left, b.left) && sameSidebarTreeNode(a.right, b.right);
}

/** Leaves visible as the active tab of each tabs group, in tree order. */
export function selectedSidebarLeaves(node: TreeNode | null | undefined): TreeLeafNode[] {
  if (!node) return [];
  if (node.type === "leaf") return [node];
  if (node.type === "tabs") {
    if (node.children.length === 0) return [];
    const index = Math.max(0, Math.min(node.children.length - 1, node.currentTab ?? 0));
    const selected = node.children[index];
    return selected ? [selected] : [];
  }
  return node.children.flatMap((child) => selectedSidebarLeaves(child));
}

export function cleanSidebarPreset(value: unknown): SidebarPreset {
  const normalize = (node: unknown): TreeNode | null => {
    if (Array.isArray(node)) {
      const views = node.filter((item): item is string => typeof item === "string" && item.length > 0);
      if (views.length === 0) return null;
      return {
        type: "split",
        direction: "horizontal",
        children: [
          {
            type: "tabs",
            children: views.map((viewType) => ({ type: "leaf" as const, viewType })),
          },
        ],
      };
    }
    if (!node || typeof node !== "object") return null;
    const raw = node as Record<string, unknown>;
    const type = raw.type;
    if (type === "leaf") {
      const rawState = raw.state as Record<string, unknown> | undefined;
      const viewType =
        typeof raw.viewType === "string"
          ? raw.viewType
          : typeof rawState?.type === "string"
            ? rawState.type
            : undefined;
      if (!viewType) return null;
      return { type: "leaf", viewType };
    }
    if (type === "tabs" || type === "mobile-drawer") {
      const children = (Array.isArray(raw.children) ? raw.children : [])
        .map((child) => normalize(child))
        .filter((child): child is TreeLeafNode => !!child && child.type === "leaf");
      if (children.length === 0) return null;
      const out: TreeTabsNode = { type: "tabs", children };
      if (typeof raw.currentTab === "number" && raw.currentTab > 0) {
        out.currentTab = Math.min(Math.floor(raw.currentTab), children.length - 1);
      }
      if (raw.stacked === true) out.stacked = true;
      if (typeof raw.dimension === "number") out.dimension = raw.dimension;
      return out;
    }
    if (type === "split") {
      const children: Array<TreeTabsNode | TreeSplitNode> = [];
      for (const child of Array.isArray(raw.children) ? raw.children : []) {
        const normalized = normalize(child);
        if (!normalized) continue;
        if (normalized.type === "leaf") {
          children.push({ type: "tabs", children: [normalized] });
        } else if (normalized.type === "tabs" || normalized.type === "split") {
          children.push(normalized);
        }
      }
      if (children.length === 0) return null;
      const out: TreeSplitNode = {
        type: "split",
        direction: raw.direction === "vertical" ? "vertical" : "horizontal",
        children,
      };
      if (typeof raw.dimension === "number") out.dimension = raw.dimension;
      return out;
    }
    return null;
  };
  const src = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return { left: normalize(src.left), right: normalize(src.right) };
}

export function collectSidebarViewTypes(node: TreeNode | null | undefined): string[] {
  const out: string[] = [];
  walkLeaves(node, (leaf) => {
    if (leaf.viewType) out.push(leaf.viewType);
  });
  return out;
}

export function appendSidebarPane(node: TreeNode | null, viewType: string): TreeNode {
  const leaf: TreeLeafNode = { type: "leaf", viewType };
  if (!node) {
    return {
      type: "split",
      direction: "horizontal",
      children: [{ type: "tabs", children: [leaf], currentTab: 0 }],
    };
  }
  const root = deepClone(node);
  if (root.type === "leaf") {
    return {
      type: "split",
      direction: "horizontal",
      children: [{ type: "tabs", children: [root, leaf], currentTab: 1 }],
    };
  }
  if (root.type === "tabs") {
    root.children = [...root.children, leaf];
    root.currentTab = root.children.length - 1;
    return root;
  }
  const last = root.children[root.children.length - 1];
  if (last && last.type === "tabs") {
    last.children = [...last.children, leaf];
    last.currentTab = last.children.length - 1;
  } else {
    root.children.push({ type: "tabs", children: [leaf], currentTab: 0 });
  }
  return root;
}

export function sidebarRootForPreset(node: TreeNode | null): TreeSplitNode {
  if (!node) return { type: "split", direction: "horizontal", children: [] };
  const root = deepClone(node);
  if (root.type === "split") {
    root.direction = "horizontal";
    return root;
  }
  return {
    type: "split",
    direction: "horizontal",
    children: [root.type === "tabs" ? root : { type: "tabs", children: [root], currentTab: 0 }],
  };
}

export function paneLabel(type: string): string {
  if (PANE_META[type]?.label) return PANE_META[type].label;
  return type
    .replace(/^lucide-/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function getAvailablePanes(registry?: ViewRegistryLike): PaneOption[] {
  const types = new Set<string>(Object.keys(registry?.viewByType ?? {}));
  const extensionTypes = new Set<string>(Object.values(registry?.typeByExtension ?? {}));
  if (types.size === 0) {
    for (const type of ["file-explorer", "search", "bookmarks", "backlink", "outgoing-link", "tag", "all-properties", "outline"]) {
      types.add(type);
    }
  }
  const options: PaneOption[] = [];
  for (const type of types) {
    if (PICKER_SCOPE_TYPES.has(type) || extensionTypes.has(type)) continue;
    options.push({
      type,
      label: paneLabel(type),
      icon: PANE_META[type]?.icon,
    });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
