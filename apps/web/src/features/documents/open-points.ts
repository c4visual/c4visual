/**
 * The open points of a text (#577, #578): a paragraph, an entry of a list, a line of a quote or a cell of a table that begins with
 * „Offen:“ or „Open:“. The drafts of the AI mark so what no source says; a person may do the same. Counted from the text
 * as it is now, so a point that was settled counts no more.
 */
import type { Block, Inline } from "@c4visual/markdown";

const OPEN = /^(?:offen|open)\s*:/i;

const plain = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) => {
      if ("children" in node) return plain(node.children);
      return node.kind === "text" || node.kind === "code" ? node.text : " ";
    })
    .join("");

const isOpen = (nodes: readonly Inline[]) => OPEN.test(plain(nodes).trimStart());

export function openPoints(blocks: readonly Block[]): number {
  let count = 0;
  for (const block of blocks) {
    if (block.kind === "paragraph" || block.kind === "heading")
      count += isOpen(block.children) ? 1 : 0;
    else if (block.kind === "quote") count += openPoints(block.blocks);
    else if (block.kind === "list")
      for (const item of block.items) count += openPoints(item.blocks);
    else if (block.kind === "table")
      for (const row of [block.head, ...block.rows]) count += row.filter(isOpen).length;
  }
  return count;
}
