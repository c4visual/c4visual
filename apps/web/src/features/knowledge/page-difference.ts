/**
 * What a page of a prepared state says other than the one in use (#936), before `text-difference.ts` compares the two word for word: the texts are brought into a form in which only
 * what a reader notices is a difference. Pure, on the trees of `@c4visual/markdown`.
 */
import type { Block, Inline } from "@c4visual/markdown";
import { blockKey } from "../documents/same-text";

/** From this length on a paragraph is compared sentence by sentence: a poor PDF gives a whole page as one, and one other word would make all of it new. */
const LONG = 1500;
/** With more sentences the comparison would take too long, and the texts stand beside each other. */
const MOST_SENTENCES = 2000;

const mapInline = (
  nodes: readonly Inline[],
  link: (node: Extract<Inline, { kind: "link" }>, children: Inline[]) => Inline[],
): Inline[] =>
  nodes.flatMap((node): Inline[] => {
    if (!("children" in node)) return [node];
    const children = mapInline(node.children, link);
    return node.kind === "link" ? link(node, children) : [{ ...node, children }];
  });

function mapBlocks(
  blocks: readonly Block[],
  line: (nodes: readonly Inline[]) => Inline[],
): Block[] {
  return blocks.map((block): Block => {
    switch (block.kind) {
      case "heading":
      case "paragraph":
        return { ...block, children: line(block.children) };
      case "quote":
        return { ...block, blocks: mapBlocks(block.blocks, line) };
      case "list":
        return {
          ...block,
          items: block.items.map((item) => ({ ...item, blocks: mapBlocks(item.blocks, line) })),
        };
      case "table":
        return {
          ...block,
          head: block.head.map(line),
          rows: block.rows.map((row) => row.map(line)),
        };
      default:
        return block;
    }
  });
}

const lengthOf = (nodes: readonly Inline[]): number =>
  nodes.reduce(
    (sum, node) =>
      sum + ("children" in node ? lengthOf(node.children) : "text" in node ? node.text.length : 0),
    0,
  );

/** The sentences of a long paragraph, each as one of its own; a sentence that ends inside bold text or a link goes on. */
function sentencesOf(block: Block): Block[] {
  if (block.kind !== "paragraph" || lengthOf(block.children) < LONG) return [block];
  const sentences: Inline[][] = [[]];
  for (const node of block.children) {
    const parts = node.kind === "text" ? node.text.split(/(?<=[.!?:;])\s+/) : [];
    if (parts.length < 2) {
      sentences.at(-1)?.push(node);
      continue;
    }
    for (const [at, text] of parts.entries()) {
      if (at > 0) sentences.push([]);
      if (text !== "") sentences.at(-1)?.push({ kind: "text", text });
    }
  }
  const all = sentences.filter((children) => children.length > 0);
  return all.length > MOST_SENTENCES
    ? [block]
    : all.map((children) => ({ kind: "paragraph", children }));
}

/**
 * A text for the comparison. A link to another page names a place in its own state, and that is another one for every page behind one that was put in: here it names the address the
 * page has over all states (`links`). One that leads nowhere is only text, as on the page.
 */
export function comparable(
  blocks: readonly Block[],
  links: readonly { readonly page: string; readonly key: string }[],
): Block[] {
  const addresses = new Map(links.map(({ page, key }) => [`page:${page}`, `page:${key}`]));
  const line = (nodes: readonly Inline[]) =>
    mapInline(nodes, (node, children) => {
      if (!node.href.startsWith("page:")) return [{ ...node, children }];
      const href = addresses.get(node.href);
      return href === undefined ? children : [{ ...node, href, children }];
    });
  return mapBlocks(blocks, line).flatMap(sentencesOf);
}

/** `links`: the texts read the same, and a link leads elsewhere. */
export type Differs = "nothing" | "links" | "text";

/** What differs between two texts that are {@link comparable}. */
export function whatDiffers(before: readonly Block[], after: readonly Block[]): Differs {
  const keyOf = (blocks: readonly Block[]) => JSON.stringify(blocks.map(blockKey).filter(Boolean));
  if (keyOf(before) === keyOf(after)) return "nothing";
  const bare = (blocks: readonly Block[]) =>
    mapBlocks(blocks, (nodes) => mapInline(nodes, (_, children) => children));
  return keyOf(bare(before)) === keyOf(bare(after)) ? "links" : "text";
}
