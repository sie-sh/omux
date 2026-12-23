import type { OmuxData } from "../base/data";
import { deepClone, hasOwn, swapRecordKeys } from "../core/utils";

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
