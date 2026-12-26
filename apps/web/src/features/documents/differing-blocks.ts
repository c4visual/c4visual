import type { Block } from "./markdown-tree";

/** Blocks compared at most on each side: more would take longer than somebody waits. */
const MAX_BLOCKS = 1500;

/**
 * The places of the blocks that only one of two texts has, by the longest run of blocks both have in the same order.
 * `undefined` for texts too long to compare; then they stand beside each other without marks.
 */
export function differingBlocks(
  before: readonly Block[],
  after: readonly Block[],
): { readonly before: ReadonlySet<number>; readonly after: ReadonlySet<number> } | undefined {
  if (before.length > MAX_BLOCKS || after.length > MAX_BLOCKS) return undefined;
  const [a, b] = [before, after].map((blocks) => blocks.map((block) => JSON.stringify(block))) as [
    string[],
    string[],
  ];
  const width = b.length + 1;
  // How many blocks both have in the same order from a place on, filled from the end.
  const common = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        a[i] === b[j]
          ? (common[(i + 1) * width + j + 1] as number) + 1
          : Math.max(common[(i + 1) * width + j] as number, common[i * width + j + 1] as number);
    }
  }
  const only = { before: new Set<number>(), after: new Set<number>() };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (
      j >= b.length ||
      (i < a.length &&
        (common[(i + 1) * width + j] as number) >= (common[i * width + j + 1] as number))
    ) {
      only.before.add(i++);
    } else only.after.add(j++);
  }
  return only;
}
