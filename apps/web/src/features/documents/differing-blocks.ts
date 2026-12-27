import type { Block } from "./markdown-tree";

/** Parts compared at most on each side: more would take longer than somebody waits. */
const MAX_UNITS = 1500;

/** A part of a text that is marked for itself: a block, an entry of a list or a row of a table. */
interface Unit {
  /** Its place: `3` for the fourth block, `3.1` for that block's second entry or row. */
  readonly place: string;
  readonly content: string;
}

/** A part as it is compared: without what no page shows (`title`, `info`). */
const shown = (part: unknown): string =>
  JSON.stringify(part, (key, value) => (key === "title" || key === "info" ? undefined : value));

/** An instruction is often one long list: its steps are compared one by one, and a table's rows. */
function unitsOf(blocks: readonly Block[]): Unit[] {
  return blocks.flatMap((block, index): Unit[] => {
    const parts = block.kind === "list" ? block.items : block.kind === "table" ? block.rows : [];
    if (parts.length === 0) return [{ place: String(index), content: shown(block) }];
    const units = parts.map((part, at) => ({
      place: `${index}.${at}`,
      content: shown([block.kind, part]),
    }));
    return block.kind === "table"
      ? [{ place: `${index}.head`, content: shown(["head", block.head]) }, ...units]
      : units;
  });
}

/**
 * The places of the parts that only one of two texts has, by the longest run of parts both have in the same order.
 * `undefined` for texts too long to compare; then they stand beside each other without marks.
 */
export function differingBlocks(
  before: readonly Block[],
  after: readonly Block[],
): { readonly before: ReadonlySet<string>; readonly after: ReadonlySet<string> } | undefined {
  const [left, right] = [unitsOf(before), unitsOf(after)];
  if (left.length > MAX_UNITS || right.length > MAX_UNITS) return undefined;
  const a = left.map(({ content }) => content);
  const b = right.map(({ content }) => content);
  const width = b.length + 1;
  // How many parts both have in the same order from a place on, filled from the end.
  const common = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        a[i] === b[j]
          ? (common[(i + 1) * width + j + 1] as number) + 1
          : Math.max(common[(i + 1) * width + j] as number, common[i * width + j + 1] as number);
    }
  }
  const only = { before: new Set<string>(), after: new Set<string>() };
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
      only.before.add((left[i++] as Unit).place);
    } else only.after.add((right[j++] as Unit).place);
  }
  return only;
}
