import type { OmuxData, WorkspaceItem } from "../base/data";
import {
  canonicalizeWorkspaceItem,
  collectWorkspaceTabs,
  emptyWorkspaceItem,
  insertTabInTree,
  moveLeafBetweenTrees,
  removeTabFromTree,
  resolveActiveLeafId,
} from "../core/workspaces";
import { deepClone, hasOwn, swapRecordKeys } from "../core/utils";

export interface WorkspacePlan {
  document: OmuxData;
  live: { activeName: string } | null;
  removedLeafId?: string;
  movedLeafId?: string;
  sourceEmpty?: boolean;
  closedSource?: boolean;
}

export function recentWorkspaceNames(doc: OmuxData): string[] {
  const ws = doc.workspaces;
  if (!ws) return [];
  const names = Object.keys(ws.items);
  const stored = Array.isArray(ws.recent) ? ws.recent : [];
  const out: string[] = [];
  for (const name of stored) if (hasOwn(ws.items, name) && !out.includes(name)) out.push(name);
  for (const name of names) if (!out.includes(name)) out.push(name);
  return out;
}

/** Returns a new document with one workspace renamed, or null when the rename is invalid. */
export function renameWorkspaceDocument(doc: OmuxData, current: string, name: string): OmuxData | null {
  const ws = doc.workspaces;
  if (!ws || !hasOwn(ws.items, current) || !name || name === current || hasOwn(ws.items, name)) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  const items: typeof target.items = {};
  for (const [key, value] of Object.entries(target.items)) items[key === current ? name : key] = value;
  target.items = items;
  if (target.active === current) target.active = name;
  target.recent = recentWorkspaceNames(doc).map((item) => (item === current ? name : item));
  return next;
}

/** Returns a new document with adjacent workspace records and recency swapped, or null if invalid. */
export function reorderWorkspaceDocument(doc: OmuxData, name: string, neighborName: string): OmuxData | null {
  const ws = doc.workspaces;
  if (!ws || name === neighborName || !ws.items[name] || !ws.items[neighborName]) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  const recent = recentWorkspaceNames(doc);
  const first = recent.indexOf(name), second = recent.indexOf(neighborName);
  if (first >= 0 && second >= 0) {
    [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
    target.recent = recent;
  }
  target.items = swapRecordKeys(target.items, name, neighborName);
  return next;
}

/** Converts native workspace records into canonical workspace items. */
export function nativeWorkspaceItems(raw: Record<string, unknown> | undefined): Record<string, WorkspaceItem> {
  const items: Record<string, WorkspaceItem> = {};
  if (!raw) return items;
  for (const [name, value] of Object.entries(raw)) {
    if (!name || !value || typeof value !== "object") continue;
    const full = value as Record<string, unknown>;
    if (!full.main) continue;
    const item = canonicalizeWorkspaceItem({ main: full.main, activeLeafId: typeof full.active === "string" ? full.active : undefined });
    item.surfaces.main.activeLeafId = resolveActiveLeafId(item.surfaces.main.root, item.surfaces.main.activeLeafId);
    items[name] = item;
  }
  return items;
}

/** Returns a new document with one non-active workspace removed, or null if invalid/active. */
export function removeInactiveWorkspaceDocument(doc: OmuxData, name: string): OmuxData | null {
  const ws = doc.workspaces;
  if (!ws || !hasOwn(ws.items, name) || ws.active === name) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  delete target.items[name];
  target.recent = recentWorkspaceNames(doc).filter((item) => item !== name);
  return next;
}

/** Plans startup workspace seeding from native items or a captured live fallback, then active selection. */
export function planInitializeWorkspace(
  doc: OmuxData,
  nativeItems: Record<string, WorkspaceItem>,
  nativeActive: string | undefined,
  fallbackLive?: WorkspaceItem,
): WorkspacePlan | null {
  const hasExisting = !!doc.workspaces && Object.keys(doc.workspaces.items).length > 0;
  if (!hasExisting) {
    const items = nativeItems;
    let usedFallback = false;
    if (Object.keys(items).length === 0) {
      if (!fallbackLive) return null;
      items.default = fallbackLive;
      usedFallback = true;
    }
    const names = Object.keys(items);
    const active = nativeActive && hasOwn(items, nativeActive) ? nativeActive : names[0] ?? "default";
    const next = deepClone(doc);
    next.workspaces = {
      active,
      items,
      recent: [active, ...names.filter((name) => name !== active)],
    };
    return { document: next, live: { activeName: active }, closedSource: usedFallback };
  }
  const next = deepClone(doc);
  next.workspaces!.recent = recentWorkspaceNames(doc);
  const active = next.workspaces!.active;
  return { document: next, live: active && next.workspaces!.items[active] ? { activeName: active } : null };
}

/** Updates the stored snapshot of one workspace in a new document. */
export function setWorkspaceItemDocument(doc: OmuxData, name: string, item: WorkspaceItem): OmuxData | null {
  if (!doc.workspaces || !hasOwn(doc.workspaces.items, name)) return null;
  const next = deepClone(doc);
  next.workspaces!.items[name] = item;
  return next;
}

/** Plans switching to an existing workspace, folding any captured active workspace into the next document. */
export function planLoadWorkspace(
  doc: OmuxData,
  name: string,
  capturedActive?: { name: string; item: WorkspaceItem },
): WorkspacePlan | null {
  const ws = doc.workspaces;
  if (!ws || !hasOwn(ws.items, name) || !ws.items[name]) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = deepClone(capturedActive.item);
  target.active = name;
  target.recent = [name, ...recentWorkspaceNames(doc).filter((item) => item !== name)];
  return { document: next, live: { activeName: name } };
}

/** Plans creating and activating an empty workspace. */
export function planCreateWorkspace(
  doc: OmuxData,
  name: string,
  capturedActive?: { name: string; item: WorkspaceItem },
): WorkspacePlan | null {
  const ws = doc.workspaces;
  if (!ws || !name || hasOwn(ws.items, name)) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = deepClone(capturedActive.item);
  target.items[name] = emptyWorkspaceItem();
  target.active = name;
  target.recent = [name, ...recentWorkspaceNames(doc).filter((item) => item !== name)];
  return { document: next, live: { activeName: name } };
}

/** Plans closing a workspace and selecting its successor when the closed workspace is active. */
export function planDeleteWorkspace(
  doc: OmuxData,
  name: string,
  capturedActive?: { name: string; item: WorkspaceItem },
): WorkspacePlan | null {
  const ws = doc.workspaces;
  if (!ws || !hasOwn(ws.items, name) || !ws.items[name]) return null;
  const next = deepClone(doc);
  const target = next.workspaces!;
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = deepClone(capturedActive.item);
  if (ws.active !== name) {
    delete target.items[name];
    target.recent = recentWorkspaceNames(doc).filter((item) => item !== name);
    return { document: next, live: null };
  }
  const names = Object.keys(ws.items);
  const index = names.indexOf(name);
  delete target.items[name];
  if (Object.keys(target.items).length === 0) {
    const fresh = "default";
    target.items[fresh] = emptyWorkspaceItem();
    target.active = fresh;
    target.recent = [fresh];
    return { document: next, live: { activeName: fresh } };
  }
  let successor = names[(index + 1) % names.length];
  if (!successor || successor === name || !target.items[successor]) successor = Object.keys(target.items)[0]!;
  target.active = successor;
  target.recent = [successor, ...recentWorkspaceNames(doc).filter((item) => item !== name && item !== successor)];
  return { document: next, live: { activeName: successor } };
}

/**
 * Plans closing one main tab. When closing empties an active workspace and close-empty is enabled,
 * the plan delegates to workspace deletion and applies the successor.
 */
export function planCloseTabWorkspace(
  doc: OmuxData,
  workspaceName: string,
  tabId: string,
  closeEmpty: boolean,
  capturedActive?: { name: string; item: WorkspaceItem },
): WorkspacePlan | null {
  const ws = doc.workspaces;
  if (!ws || !ws.items[workspaceName] || !tabId) return null;
  if (ws.active === workspaceName) {
    const captured = capturedActive?.name === workspaceName ? capturedActive : undefined;
    const base = captured ? setWorkspaceItemDocument(doc, workspaceName, captured.item) : doc;
    const item = base?.workspaces?.items[workspaceName];
    if (!base || !item) return null;
    const removed = removeTabFromTree(item.surfaces.main.root, tabId);
    if (!removed.removed) return null;
    if (collectWorkspaceTabs(removed.tree).length === 0 && closeEmpty) {
      return planDeleteWorkspace(base, workspaceName, capturedActive);
    }
    const next = deepClone(base);
    const nextItem = next.workspaces!.items[workspaceName]!;
    nextItem.surfaces.main.root = removed.tree;
    nextItem.surfaces.main.activeLeafId = resolveActiveLeafId(removed.tree, nextItem.surfaces.main.activeLeafId);
    return { document: next, live: { activeName: workspaceName }, removedLeafId: removed.removed.id };
  }
  const next = deepClone(doc);
  const item = next.workspaces!.items[workspaceName]!;
  const removed = removeTabFromTree(item.surfaces.main.root, tabId);
  if (!removed.removed) return null;
  if (collectWorkspaceTabs(removed.tree).length === 0 && closeEmpty) {
    return planDeleteWorkspace(doc, workspaceName, capturedActive);
  }
  item.surfaces.main.root = removed.tree;
  item.surfaces.main.activeLeafId = resolveActiveLeafId(removed.tree, item.surfaces.main.activeLeafId);
  return { document: next, live: null, removedLeafId: removed.removed.id };
}

/** Plans moving one tab to another workspace, including close-empty source handling. */
export function planMoveTabWorkspace(
  doc: OmuxData,
  sourceName: string,
  tabId: string,
  targetName: string,
  targetTabId: string | null,
  position: "before" | "after",
  closeEmpty: boolean,
  capturedActive?: { name: string; item: WorkspaceItem },
): WorkspacePlan | null {
  const ws = doc.workspaces;
  if (!ws || !tabId || !ws.items[sourceName] || !ws.items[targetName]) return null;
  const next = deepClone(doc);
  const targetWs = next.workspaces!;
  if (capturedActive && hasOwn(targetWs.items, capturedActive.name)) targetWs.items[capturedActive.name] = deepClone(capturedActive.item);
  const sourceItem = targetWs.items[sourceName];
  const targetItem = targetWs.items[targetName];
  if (!sourceItem || !targetItem) return null;
  const removed = removeTabFromTree(sourceItem.surfaces.main.root, tabId);
  if (!removed.removed) return null;
  if (sourceName === targetName) {
    sourceItem.surfaces.main.root = insertTabInTree(removed.tree, removed.removed, targetTabId, position);
    sourceItem.surfaces.main.activeLeafId = resolveActiveLeafId(sourceItem.surfaces.main.root, sourceItem.surfaces.main.activeLeafId);
    return {
      document: next,
      live: targetWs.active === sourceName ? { activeName: sourceName } : null,
      movedLeafId: removed.removed.id,
    };
  }
  sourceItem.surfaces.main.root = removed.tree;
  sourceItem.surfaces.main.activeLeafId = resolveActiveLeafId(removed.tree, sourceItem.surfaces.main.activeLeafId);
  const inserted = insertTabInTree(targetItem.surfaces.main.root, removed.removed, targetTabId, position);
  targetItem.surfaces.main.root = inserted;
  targetItem.surfaces.main.activeLeafId = resolveActiveLeafId(inserted, targetItem.surfaces.main.activeLeafId);
  const sourceEmpty = collectWorkspaceTabs(removed.tree).length === 0;
  let closedSource = false;
  if (sourceEmpty && closeEmpty) {
    delete targetWs.items[sourceName];
    targetWs.recent = recentWorkspaceNames(doc).filter((item) => item !== sourceName);
    if (targetWs.active === sourceName) targetWs.active = targetName;
    closedSource = true;
  }
  const activeAfter = targetWs.active;
  const live = activeAfter === sourceName || activeAfter === targetName ? { activeName: activeAfter } : null;
  return { document: next, live, movedLeafId: removed.removed.id, sourceEmpty, closedSource };
}

/** Plans moving the active workspace's focused main tab into another workspace. */
export function planMoveCurrentTabWorkspace(
  doc: OmuxData,
  targetName: string,
  sourceLeafId: string,
  closeEmpty: boolean,
  capturedActive?: { name: string; item: WorkspaceItem },
  background = false,
): WorkspacePlan | null {
  const ws = doc.workspaces;
  const active = ws?.active;
  if (!ws || !active || active === targetName || !ws.items[targetName] || !sourceLeafId) return null;
  const next = deepClone(doc);
  const targetWs = next.workspaces!;
  if (capturedActive && capturedActive.name === active) targetWs.items[active] = deepClone(capturedActive.item);
  const sourceItem = targetWs.items[active];
  const targetItem = targetWs.items[targetName];
  if (!sourceItem || !targetItem) return null;
  const moved = moveLeafBetweenTrees(sourceItem.surfaces.main.root, targetItem.surfaces.main.root, sourceLeafId);
  if (!moved) return null;
  sourceItem.surfaces.main.root = moved.source;
  sourceItem.surfaces.main.activeLeafId = resolveActiveLeafId(
    moved.source,
    sourceItem.surfaces.main.activeLeafId === sourceLeafId ? undefined : sourceItem.surfaces.main.activeLeafId,
  );
  targetItem.surfaces.main.root = moved.target;
  targetItem.surfaces.main.activeLeafId = moved.movedLeafId;
  const sourceEmpty = collectWorkspaceTabs(moved.source).length === 0;
  const closeSource = sourceEmpty && closeEmpty;
  const backgroundStays = background && !closeSource;
  if (closeSource) delete targetWs.items[active];
  if (backgroundStays) {
    return {
      document: next,
      live: { activeName: active },
      movedLeafId: moved.movedLeafId,
      sourceEmpty,
      closedSource: false,
    };
  }
  targetWs.active = targetName;
  targetWs.recent = [
    targetName,
    ...recentWorkspaceNames(doc).filter((item) => item !== targetName && !(closeSource && item === active)),
  ];
  return {
    document: next,
    live: { activeName: targetName },
    movedLeafId: moved.movedLeafId,
    sourceEmpty,
    closedSource: closeSource,
  };
}
