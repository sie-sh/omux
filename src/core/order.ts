export type SwapDirection = "next" | "previous";

export function swapNeighbor(names: readonly string[], active: string, direction: SwapDirection): string | undefined {
  const index = names.indexOf(active);
  if (index < 0) return undefined;
  return direction === "next" ? names[index + 1] : names[index - 1];
}
