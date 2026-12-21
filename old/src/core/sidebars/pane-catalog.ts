import type { PaneOption, ViewRegistryLike } from "../../types";

const PICKER_SCOPE_TYPES: Record<string, true> = {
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
    if (PICKER_SCOPE_TYPES[type] || extensionTypes.has(type)) continue;
    options.push({
      type,
      label: paneLabel(type),
      icon: PANE_META[type]?.icon,
    });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label));
}
