/**
 * Code-unit string order, independent of locale and runtime (never `localeCompare`): ids, keys
 * and labels sort the same in Node, browsers and workers.
 */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorted copy without duplicates. */
export function sortedUnique<T extends string>(values: Iterable<T>): T[] {
  return [...new Set(values)].sort(compareStrings);
}

/** Sorted copy in the order of `order` (values not in `order` are dropped). */
export function inOrder<T>(values: Iterable<T>, order: readonly T[]): T[] {
  const present = new Set(values);
  return order.filter((value) => present.has(value));
}
