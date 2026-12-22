export type SwapDirection = "next" | "previous";

export function swapNeighbor(names: readonly string[], active: string, direction: SwapDirection): string | undefined {
  if (names.length < 2) return undefined;
  const index = names.indexOf(active);
  if (index < 0) return undefined;
  const step = direction === "next" ? 1 : -1;
  const neighbor = names[(index + step + names.length) % names.length];
  return neighbor === active ? undefined : neighbor;
}
