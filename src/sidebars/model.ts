import type { PaneOption, SidebarNode, SidebarPreset, ViewRegistryLike } from "../types";
import { deepClone, randomLayoutId } from "../utils";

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

export function cleanSidebarPreset(value: unknown): SidebarPreset {
  const normalize = (node: unknown): SidebarNode | null => {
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
    if (type === "tabs") {
      const children = (Array.isArray(raw.children) ? raw.children : [])
        .map((child) => normalize(child))
        .filter((child): child is SidebarNode => !!child && child.type !== "split");
      if (children.length === 0) return null;
      const out: SidebarNode = { type: "tabs", children };
      if (typeof raw.currentTab === "number" && raw.currentTab > 0) {
        out.currentTab = Math.min(Math.floor(raw.currentTab), children.length - 1);
      }
      if (raw.stacked === true) out.stacked = true;
      return out;
    }
    if (type === "split") {
      const children = (Array.isArray(raw.children) ? raw.children : [])
        .map((child) => normalize(child))
        .filter((child): child is SidebarNode => !!child);
      if (children.length === 0) return null;
      const out: SidebarNode = {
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

export function collectSidebarViewTypes(node: SidebarNode | null | undefined): string[] {
  const out: string[] = [];
  const walk = (current: SidebarNode | null | undefined): void => {
    if (!current) return;
    if (current.type === "leaf") {
      if (current.viewType) out.push(current.viewType);
      return;
    }
    for (const child of current.children ?? []) walk(child);
  };
  walk(node);
  return out;
}

export function appendSidebarPane(node: SidebarNode | null, viewType: string): SidebarNode {
  const leaf: SidebarNode = { type: "leaf", viewType };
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
    root.children = [...(root.children ?? []), leaf];
    root.currentTab = root.children.length - 1;
    return root;
  }
  const children = root.children ?? (root.children = []);
  const last = children[children.length - 1];
  if (last && last.type === "tabs") {
    last.children = [...(last.children ?? []), leaf];
    last.currentTab = (last.children?.length ?? 1) - 1;
  } else {
    children.push({ type: "tabs", children: [leaf], currentTab: 0 });
  }
  return root;
}

export function buildSidebarLayout(
  node: SidebarNode | null,
  defaults: Record<string, unknown>,
  currentRoot: unknown,
): Record<string, unknown> {
  const build = (current: SidebarNode): Record<string, unknown> => {
    if (current.type === "leaf") {
      const viewType = current.viewType ?? "empty";
      return {
        id: randomLayoutId(),
        type: "leaf",
        state: {
          type: viewType,
          state: deepClone(defaults[viewType] ?? {}),
        },
      };
    }
    const children = (current.children ?? []).map((child) => build(child));
    if (current.type === "tabs") {
      const out: Record<string, unknown> = { id: randomLayoutId(), type: "tabs", children };
      if (typeof current.currentTab === "number" && current.currentTab > 0 && children.length > 0) {
        out.currentTab = Math.min(current.currentTab, children.length - 1);
      }
      if (current.stacked) out.stacked = true;
      return out;
    }
    const out: Record<string, unknown> = {
      id: randomLayoutId(),
      type: "split",
      direction: current.direction ?? "horizontal",
      children,
    };
    if (typeof current.dimension === "number") out.dimension = current.dimension;
    return out;
  };
  const current = currentRoot && typeof currentRoot === "object" ? (currentRoot as Record<string, unknown>) : {};
  let root: Record<string, unknown>;
  if (!node) {
    root = { id: randomLayoutId(), type: "split", direction: "horizontal", children: [] };
  } else if (node.type === "split") {
    root = build(node);
    root.direction = "horizontal";
  } else {
    root = {
      id: randomLayoutId(),
      type: "split",
      direction: "horizontal",
      children: [build(node)],
    };
  }
  if (typeof current.width === "number") root.width = current.width;
  if (current.collapsed === true) root.collapsed = true;
  return root;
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
