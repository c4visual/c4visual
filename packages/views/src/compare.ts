import { compareStrings } from "@c4visual/model";

// Code-unit string order (never `localeCompare`): ids, keys and labels sort the same in Node,
// browsers and workers.
export { compareStrings };

/** Sorted copy without duplicates. */
export function sortedUnique<T extends string>(values: Iterable<T>): T[] {
  return [...new Set(values)].sort(compareStrings);
}

/** Sorted copy in the order of `order` (values not in `order` are dropped). */
export function inOrder<T>(values: Iterable<T>, order: readonly T[]): T[] {
  const present = new Set(values);
  return order.filter((value) => present.has(value));
}
