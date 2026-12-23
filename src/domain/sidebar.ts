import type { OmuxData, SidebarPreset } from "../base/data";
import { deepClone, hasOwn, swapRecordKeys } from "../core/utils";

export function presetNames(doc: OmuxData): string[] {
  return Object.keys(doc.sidebars?.presets ?? {});
}

export function recentPresetNames(doc: OmuxData): string[] {
  const names = presetNames(doc);
  const stored = Array.isArray(doc.sidebars?.recent) ? doc.sidebars.recent : [];
  const out: string[] = [];
  for (const name of stored) if (names.includes(name) && !out.includes(name)) out.push(name);
  for (const name of names) if (!out.includes(name)) out.push(name);
  return out;
}

/** Returns a new document with preset metadata renamed, or null when the rename is invalid. */
export function renamePresetDocument(doc: OmuxData, oldName: string, name: string): OmuxData | null {
  const sidebars = doc.sidebars;
  if (!sidebars || !hasOwn(sidebars.presets, oldName) || !name || name === oldName || hasOwn(sidebars.presets, name)) return null;
  const next = deepClone(doc);
  const target = next.sidebars!;
  const presets: Record<string, SidebarPreset> = {};
  for (const [key, value] of Object.entries(target.presets)) presets[key === oldName ? name : key] = value;
  target.presets = presets;
  if (target.active === oldName) target.active = name;
  target.recent = recentPresetNames(doc).map((item) => (item === oldName ? name : item));
  return next;
}

/** Returns a new document with adjacent preset records and recency swapped, or null if invalid. */
export function reorderPresetDocument(doc: OmuxData, name: string, neighborName: string): OmuxData | null {
  const sidebars = doc.sidebars;
  if (!sidebars || name === neighborName || !sidebars.presets[name] || !sidebars.presets[neighborName]) return null;
  const next = deepClone(doc);
  const target = next.sidebars!;
  const recent = recentPresetNames(doc);
  const first = recent.indexOf(name), second = recent.indexOf(neighborName);
  if (first >= 0 && second >= 0) {
    [recent[first], recent[second]] = [recent[second] as string, recent[first] as string];
    target.recent = recent;
  }
  target.presets = swapRecordKeys(target.presets, name, neighborName);
  return next;
}

/** Returns a new document with one non-active preset removed, or null if invalid/active. */
export function removeInactivePresetDocument(doc: OmuxData, name: string): OmuxData | null {
  const sidebars = doc.sidebars;
  if (!sidebars || !hasOwn(sidebars.presets, name) || sidebars.active === name) return null;
  const next = deepClone(doc);
  const target = next.sidebars!;
  delete target.presets[name];
  target.recent = recentPresetNames(doc).filter((item) => item !== name);
  return next;
}

/** Returns a new document with pane recency swapped between two known pane types. */
export function reorderPaneDocument(
  doc: OmuxData,
  ordered: string[],
  type: string,
  neighborType: string,
): OmuxData | null {
  const first = ordered.indexOf(type), second = ordered.indexOf(neighborType);
  if (first < 0 || second < 0) return null;
  const next = deepClone(doc);
  const recency = [...ordered];
  [recency[first], recency[second]] = [recency[second] as string, recency[first] as string];
  next.paneRecency = recency;
  return next;
}
