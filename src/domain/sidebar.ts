import type { OmuxData, SidebarPreset } from "../base/data";
import { appendSidebarPane, emptySidebarPreset } from "../core/sidebars";
import { deepClone, hasOwn, swapRecordKeys } from "../core/utils";

export interface SidebarLivePlan {
  activeName: string;
  preset: SidebarPreset;
  revealPane?: string;
  revealSides?: Array<"left" | "right">;
}

export interface SidebarPlan {
  document: OmuxData;
  live: SidebarLivePlan | null;
}

export function isPresetEmpty(preset: SidebarPreset): boolean {
  return preset.surfaces.left.root.children.length === 0 && preset.surfaces.right.root.children.length === 0;
}

export function withPresetRecentDocument(doc: OmuxData, name: string): OmuxData {
  const next = deepClone(doc);
  if (next.sidebars) next.sidebars.recent = [name, ...recentPresetNames(doc).filter((item) => item !== name)];
  return next;
}

export interface SidebarInitializePlan {
  document: OmuxData;
  livePreset: string | null;
  apply: { name: string; preset: SidebarPreset } | null;
}

/** Plans first-load seeding or the existing active/mobile preset restore target. */
export function planInitializeSidebar(
  doc: OmuxData,
  mobile: boolean,
  capturedPreset: SidebarPreset,
): SidebarInitializePlan {
  if (mobile) {
    const existing = doc.sidebars?.mobile;
    if (!existing || isPresetEmpty(existing)) {
      const next = deepClone(doc);
      next.sidebars = {
        active: doc.sidebars?.active ?? "",
        presets: doc.sidebars?.presets ?? {},
        recent: doc.sidebars?.recent,
        mobile: capturedPreset,
      };
      return { document: next, livePreset: "mobile", apply: null };
    }
    return { document: doc, livePreset: null, apply: { name: "mobile", preset: existing } };
  }
  if (!doc.sidebars || !doc.sidebars.active || presetNames(doc).length === 0) {
    const name = "default";
    const next = deepClone(doc);
    next.sidebars = {
      active: name,
      presets: { ...(doc.sidebars?.presets ?? {}), [name]: capturedPreset },
      recent: [name],
      ...(doc.sidebars?.mobile ? { mobile: doc.sidebars.mobile } : {}),
    };
    return { document: next, livePreset: name, apply: null };
  }
  const active = doc.sidebars.active;
  const target = doc.sidebars.presets[active];
  return target
    ? { document: doc, livePreset: null, apply: { name: active, preset: target } }
    : { document: doc, livePreset: null, apply: null };
}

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
export function withPaneRecentDocument(doc: OmuxData, ordered: string[], type: string): OmuxData {
  const next = deepClone(doc);
  const recency = ordered.includes(type) ? ordered : [type, ...ordered];
  next.paneRecency = [type, ...recency.filter((item) => item !== type)];
  return next;
}

/** Stores a freshly captured live preset back into the active desktop/mobile slot. */
export function setCapturedPresetDocument(
  doc: OmuxData,
  preset: SidebarPreset,
  mobile: boolean,
  activeName: string,
): OmuxData | null {
  if (!doc.sidebars) return null;
  const next = deepClone(doc);
  if (mobile) {
    next.sidebars!.mobile = preset;
    return next;
  }
  if (!activeName || !next.sidebars!.presets[activeName]) return null;
  next.sidebars!.presets[activeName] = preset;
  return next;
}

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

/** Plans a preset switch, recording the captured previous preset only on the successful next document. */
export function planSelectPreset(
  doc: OmuxData,
  name: string,
  previousLivePreset?: SidebarPreset,
  capturePrevious = true,
): SidebarPlan | null {
  const sidebars = doc.sidebars;
  const target = sidebars?.presets[name];
  if (!sidebars || !target) return null;
  const next = deepClone(doc);
  const nextSidebars = next.sidebars!;
  const previousActive = sidebars.active;
  if (capturePrevious && previousLivePreset && previousActive !== name) {
    nextSidebars.presets[previousActive] = previousLivePreset;
  }
  nextSidebars.active = name;
  nextSidebars.recent = [name, ...recentPresetNames(doc).filter((item) => item !== name)];
  return { document: next, live: { activeName: name, preset: nextSidebars.presets[name]! } };
}

/** Plans creation and activation of an empty preset. */
export function planCreatePreset(
  doc: OmuxData,
  name: string,
  previousLivePreset?: SidebarPreset,
  capturePrevious = true,
): SidebarPlan | null {
  const sidebars = doc.sidebars;
  if (!sidebars || hasOwn(sidebars.presets, name)) return null;
  const preset = emptySidebarPreset();
  const next = deepClone(doc);
  const nextSidebars = next.sidebars!;
  if (capturePrevious && previousLivePreset) nextSidebars.presets[sidebars.active] = previousLivePreset;
  nextSidebars.presets[name] = preset;
  nextSidebars.active = name;
  nextSidebars.recent = [name, ...recentPresetNames(doc).filter((item) => item !== name)];
  return { document: next, live: { activeName: name, preset } };
}

/** Plans removal of a preset and the live successor when the removed preset is active. */
export function planDeletePreset(doc: OmuxData, name: string): SidebarPlan | null {
  const sidebars = doc.sidebars;
  if (!sidebars || !hasOwn(sidebars.presets, name)) return null;
  const next = deepClone(doc);
  const target = next.sidebars!;
  if (sidebars.active !== name) {
    delete target.presets[name];
    target.recent = recentPresetNames(doc).filter((item) => item !== name);
    return { document: next, live: null };
  }
  const names = presetNames(doc);
  const index = names.indexOf(name);
  delete target.presets[name];
  let successor: string;
  if (Object.keys(target.presets).length === 0) {
    successor = "default";
    target.presets[successor] = emptySidebarPreset();
  } else {
    successor = names[(index + 1) % names.length] ?? Object.keys(target.presets)[0]!;
    if (!successor || successor === name || !target.presets[successor]) successor = Object.keys(target.presets)[0]!;
  }
  target.active = successor;
  target.recent = [successor, ...recentPresetNames(doc).filter((item) => item !== successor && item !== name)];
  return { document: next, live: { activeName: successor, preset: target.presets[successor]! } };
}

/** Plans adding a pane to the active preset and selecting its side. */
export function planAddPane(
  doc: OmuxData,
  side: "left" | "right",
  type: string,
  orderedSides: Array<"left" | "right">,
  orderedPanes: string[],
): SidebarPlan | null {
  const sidebars = doc.sidebars;
  const active = sidebars?.active;
  const preset = active ? sidebars?.presets[active] : undefined;
  if (!sidebars || !active || !preset) return null;
  const next = deepClone(doc);
  const nextPreset = next.sidebars!.presets[active]!;
  nextPreset.surfaces[side] = appendSidebarPane(nextPreset.surfaces[side], type);
  next.sidebarSideRecency = [side, ...orderedSides.filter((item) => item !== side)];
  next.paneRecency = [type, ...orderedPanes.filter((item) => item !== type)];
  return {
    document: next,
    live: { activeName: active, preset: nextPreset, revealPane: type, revealSides: orderedSides },
  };
}
