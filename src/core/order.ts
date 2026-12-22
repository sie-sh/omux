export type MovePosition = "next" | "last";

export function moveNeighbor(names: readonly string[], active: string, position: MovePosition): string | undefined {
  const index = names.indexOf(active);
  if (index < 0) return undefined;
  return position === "next" ? names[index + 1] : names[names.length - 1];
}
