import type { OmuxData, WorkspaceItem } from "../base/data";
import {
  collectWorkspaceTabs,
  emptyWorkspaceItem,
  removeTabFromTree,
  resolveActiveLeafId,
} from "../core/workspaces";
import { deepClone, hasOwn, swapRecordKeys } from "../core/utils";

export interface WorkspacePlan {
  document: OmuxData;
  live: { activeName: string } | null;
  removedLeafId?: string;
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
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = capturedActive.item;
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
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = capturedActive.item;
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
  if (capturedActive && hasOwn(target.items, capturedActive.name)) target.items[capturedActive.name] = capturedActive.item;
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
