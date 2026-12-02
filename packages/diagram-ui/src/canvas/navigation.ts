/**
 * Keyboard navigation between canvas items: arrow keys move to the nearest item in that
 * direction, Home and End to the first and last item in reading order.
 */
import type { NavigationItem } from "./to-flow";

export type Direction = "up" | "down" | "left" | "right";

export const ARROW_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/**
 * The nearest item in a direction from `fromId`: among the items whose anchor lies in that
 * direction, the one with the smallest distance along it plus twice the offset across it, so
 * items in the same row or column win over closer diagonal ones. Ties go to reading order.
 */
export function nextInDirection(
  items: readonly NavigationItem[],
  fromId: string,
  direction: Direction,
): string | undefined {
  const from = items.find((item) => item.id === fromId);
  if (!from) return items[0]?.id;
  let best: { readonly id: string; readonly score: number } | undefined;
  for (const item of items) {
    if (item.id === fromId) continue;
    const dx = item.anchor.x - from.anchor.x;
    const dy = item.anchor.y - from.anchor.y;
    const along =
      direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
    const across = Math.abs(direction === "left" || direction === "right" ? dy : dx);
    if (along <= 0) continue;
    const score = along + 2 * across;
    if (!best || score < best.score) best = { id: item.id, score };
  }
  return best?.id;
}
