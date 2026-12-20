import type { SerializedLayout, SessionTab } from "../types";
import { deepClone, randomLayoutId } from "../utils";

export function collectSessionTabs(layout: SerializedLayout | undefined): SessionTab[] {
  const out: SessionTab[] = [];
  const walk = (node: unknown, stacked = false): void => {
    if (!node || typeof node !== "object") return;
    const item = node as Record<string, unknown>;
    if (item.type === "leaf") {
      const viewState = (item.state ?? {}) as Record<string, unknown>;
      const inner = (viewState.state ?? {}) as Record<string, unknown>;
      const type = typeof viewState.type === "string" ? viewState.type : "unknown";
      let title = typeof viewState.title === "string" ? viewState.title : "";
      if (!title && typeof inner.file === "string") {
        const file = inner.file;
        title = file.split("/").pop()?.replace(/\.md$/i, "") ?? file;
      }
      if (!title) title = type;
      out.push(stacked ? { title, type, stacked: true } : { title, type });
      return;
    }
    if (Array.isArray(item.children)) {
      const childStacked = item.type === "tabs" ? item.stacked === true : stacked;
      for (const child of item.children) walk(child, childStacked);
    }
  };
  if (layout?.main) walk(layout.main);
  return out;
}

function firstLeafId(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  const item = node as Record<string, unknown>;
  if (item.type === "leaf" && typeof item.id === "string") return item.id;
  if (Array.isArray(item.children)) {
    for (const child of item.children) {
      const id = firstLeafId(child);
      if (id) return id;
    }
  }
  return null;
}

function findFirstTabs(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  const item = node as Record<string, unknown>;
  if (item.type === "tabs") return item;
  if (Array.isArray(item.children)) {
    for (const child of item.children) {
      const tabs = findFirstTabs(child);
      if (tabs) return tabs;
    }
  }
  return null;
}

function emptyMain(): Record<string, unknown> {
  return { id: randomLayoutId(), type: "split", direction: "vertical", children: [] };
}

function removeLeafFromMain(
  node: unknown,
  leafId: string,
): { node: Record<string, unknown> | null; removed: Record<string, unknown> | null } {
  if (!node || typeof node !== "object") return { node: null, removed: null };
  const item = node as Record<string, unknown>;
  if (item.type === "leaf") {
    return item.id === leafId ? { node: null, removed: item } : { node: item, removed: null };
  }
  if (!Array.isArray(item.children)) return { node: item, removed: null };
  let removed: Record<string, unknown> | null = null;
  const children: unknown[] = [];
  for (const child of item.children) {
    if (removed) {
      children.push(child);
      continue;
    }
    const result = removeLeafFromMain(child, leafId);
    if (result.removed) removed = result.removed;
    if (result.node) children.push(result.node);
  }
  item.children = children;
  if (children.length === 0) return { node: null, removed };
  return { node: item, removed };
}

export function moveLeafBetweenLayouts(
  sourceLayout: SerializedLayout,
  targetLayout: SerializedLayout,
  leafId: string,
): { source: SerializedLayout; target: SerializedLayout } | null {
  const source = deepClone(sourceLayout);
  const target = deepClone(targetLayout);
  const result = removeLeafFromMain(source.main, leafId);
  if (!result.removed) return null;
  source.main = result.node ?? emptyMain();
  if (source.active === leafId || !firstLeafId(source.main)) source.active = firstLeafId(source.main) ?? "";

  const moved = deepClone(result.removed);
  const newLeafId = randomLayoutId();
  moved.id = newLeafId;
  let main = target.main && typeof target.main === "object" ? (target.main as Record<string, unknown>) : null;
  if (!main) main = emptyMain();
  const tabs = findFirstTabs(main);
  if (tabs) {
    const children = Array.isArray(tabs.children) ? tabs.children : [];
    children.push(moved);
    tabs.children = children;
    tabs.currentTab = children.length - 1;
  } else {
    main = {
      id: randomLayoutId(),
      type: "split",
      direction: "vertical",
      children: [{ id: randomLayoutId(), type: "tabs", children: [moved], currentTab: 0 }],
    };
  }
  target.main = main;
  target.active = newLeafId;
  return { source, target };
}

export function mergeSidebars(target: SerializedLayout, current: SerializedLayout): SerializedLayout {
  const merged = deepClone(target);
  for (const key of ["left", "right", "left-ribbon"]) {
    if (current[key] !== undefined) merged[key] = deepClone(current[key]);
  }
  return merged;
}
