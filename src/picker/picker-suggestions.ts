import type { FuzzyMatch } from "obsidian";
import { ACTION_GROUP_HEADINGS } from "../core/actions";
import type { PickItem } from "./types";

/** Base-mode heading; non-empty searches identify the owning space or sidebar preset. */
export function basePickerHeading(item: PickItem, searching: boolean): string | undefined {
  if (item.kind === "workspace" || item.kind === "tab") {
    return searching && item.workspaceName ? `Workspaces > ${item.workspaceName}` : "Workspaces";
  }
  if (item.kind === "preset" || item.kind === "pane") {
    return searching && item.presetName ? `Sidebar > ${item.presetName}` : "Sidebar";
  }
  if (item.kind === "action") {
    return item.group ? `Commands > ${ACTION_GROUP_HEADINGS[item.group]}` : "Commands";
  }
  return item.kind === "availablePane" ? "Panes" : undefined;
}

export function orderPickerMatches(
  matches: FuzzyMatch<PickItem>[],
  all: PickItem[],
  itemKey: (item: PickItem) => string,
  headingFor: (item: PickItem) => string | undefined,
): FuzzyMatch<PickItem>[] {
  const order = new Map(all.map((item, index) => [itemKey(item), index]));
  matches.sort((a, b) =>
    (order.get(itemKey(a.item)) ?? Number.MAX_SAFE_INTEGER) -
    (order.get(itemKey(b.item)) ?? Number.MAX_SAFE_INTEGER));
  let lastHeading: string | undefined;
  return matches.map((match) => {
    const heading = headingFor(match.item);
    if (!heading || heading === lastHeading) return match;
    lastHeading = heading;
    return { ...match, item: { ...match.item, groupHeading: heading } };
  });
}

export function suggestPickerItems(
  all: PickItem[],
  query: string,
  fuzzySuggestions: () => FuzzyMatch<PickItem>[],
  itemKey: (item: PickItem) => string,
  headingFor: (item: PickItem) => string | undefined,
): FuzzyMatch<PickItem>[] {
  const matches = query.trim().length === 0
    ? all.map((item) => ({ item, match: { score: 0, matches: [] } }))
    : fuzzySuggestions();
  return orderPickerMatches(matches, all, itemKey, headingFor);
}
