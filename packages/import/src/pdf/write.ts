import type { Block, TextInline } from "../word/blocks";
import { writeMarkdown } from "../word/markdown";
import type { PdfBlock } from "./blocks";

const plain = (text: string): readonly TextInline[] => [
  { kind: "text", text, bold: false, italic: false },
];
const paragraph = (text: string) =>
  ({ kind: "paragraph", inlines: plain(text), heading: 0, quote: false }) as const;

/** Lines as they stand on the page, in a block of code: nothing in it means anything. */
function fenced(lines: readonly string[]): string {
  const text = lines.join("\n");
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/**
 * The blocks of a page as Markdown of the closed subset, by the writer of the Word files: what stands in the text comes out as text. `address` names
 * a picture of the page, or says that it does not come along.
 */
export function writePage(
  blocks: readonly PdfBlock[],
  address: (at: number) => string | undefined,
): string {
  const parts: string[] = [];
  let open: Block[] = [];
  let lists = 0;
  const flush = () => {
    const text = writeMarkdown(open).trimEnd();
    if (text !== "") parts.push(text);
    open = [];
  };
  for (const [index, block] of blocks.entries()) {
    switch (block.kind) {
      case "heading":
        open.push({
          kind: "paragraph",
          inlines: plain(block.text),
          heading: block.level,
          quote: false,
        });
        break;
      case "paragraph":
        open.push(paragraph(block.text));
        break;
      case "item": {
        const before = blocks[index - 1];
        // A bullet behind a number, or a number that does not follow, begins another list.
        const goesOn =
          before?.kind === "item" &&
          (block.number === undefined
            ? before.number === undefined
            : before.number !== undefined && before.number + 1 === block.number);
        if (!goesOn) lists++;
        open.push({
          ...paragraph(block.text),
          list: { list: String(lists), level: 0, number: block.number, plain: true },
        });
        break;
      }
      case "table":
        open.push({
          kind: "table",
          rows: block.rows.map((row) => row.map((text) => (text === "" ? [] : [paragraph(text)]))),
        });
        break;
      case "printed":
        flush();
        parts.push(fenced(block.lines));
        break;
      case "picture": {
        const to = address(block.at);
        if (to === undefined) break;
        open.push({
          kind: "paragraph",
          inlines: [{ kind: "picture", address: to, alt: "" }],
          heading: 0,
          quote: false,
        });
      }
    }
  }
  flush();
  return parts.join("\n\n");
}
