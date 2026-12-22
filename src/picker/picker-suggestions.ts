import type { FuzzyMatch } from "obsidian";
import type { PickItem } from "./types";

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
    return {
      ...match,
      item: { ...match.item, groupHeading: heading },
    };
  });
}
