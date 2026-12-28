import type { Block } from "@c4visual/markdown";
import { blockKey, itemKey, rowKey } from "./same-text";
import { align } from "./text-difference";

/** Parts compared at most on each side: more would take longer than somebody waits. */
const MAX_UNITS = 1500;

/** A part of a text that is marked for itself: a block, an entry of a list or a row of a table. */
interface Unit {
  /** Its place: `3` for the fourth block, `3.1` for that block's second entry or row. */
  readonly place: string;
  readonly content: string;
}

/**
 * An instruction is often one long list: its steps are compared one by one, and a table's rows. With each step goes the kind of
 * its list and the number the list starts with, since every step has another number then. A step that was put in
 * between does not mark the ones after it.
 */
function unitsOf(blocks: readonly Block[]): Unit[] {
  return blocks.flatMap((block, index): Unit[] => {
    if (block.kind === "list") {
      const list = block.ordered ? `${block.start}.` : "-";
      return block.items.map((item, at) => ({
        place: `${index}.${at}`,
        content: `${list}${itemKey(item)}`,
      }));
    }
    if (block.kind === "table") {
      return [
        { place: `${index}.head`, content: `head${rowKey(block.head)}` },
        ...block.rows.map((row, at) => ({
          place: `${index}.${at}`,
          content: `row${rowKey(row)}`,
        })),
      ];
    }
    const content = blockKey(block);
    return content === "" ? [] : [{ place: String(index), content }];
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
  const only = { before: new Set<string>(), after: new Set<string>() };
  const budget = { left: Number.POSITIVE_INFINITY };
  for (const { state, part } of align(left, right, ({ content }) => content, budget) ?? []) {
    if (state === "removed") only.before.add(part.place);
    else if (state === "added") only.after.add(part.place);
  }
  return only;
}
