/**
 * Writes the tree of a text (`@c4visual/markdown`) as Markdown, in the one form the app writes (#568): `-` for lists,
 * `**` and `*`, `\` at a line that breaks, one line per paragraph, tables without padding, as the Word reader does.
 * Reading what was written gives a tree that says the same (`saysTheSame`), and writing that gives the same text.
 */

import type { Align, Block, Inline } from "@c4visual/markdown";
import { readMarkdown } from "@c4visual/markdown/parse";
import type { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemToMarkdown } from "mdast-util-gfm-task-list-item";
import { type Options, toMarkdown } from "mdast-util-to-markdown";
import { oneSpace, saysTheSame, settled } from "./same-text";

export { nested, type Run, runsOf } from "./same-text";

type Root = ReturnType<typeof fromMarkdown>;
type Content = Root["children"][number];
type Phrasing = Extract<Content, { type: "paragraph" }>["children"][number];
type TableNode = Extract<Content, { type: "table" }>;

function phrasing(nodes: readonly Inline[]): Phrasing[] {
  return nodes.map((node): Phrasing => {
    switch (node.kind) {
      case "text":
        return { type: "text", value: node.text };
      case "code":
        return { type: "inlineCode", value: node.text };
      case "break":
        return { type: "break" };
      case "link":
        return {
          type: "link",
          url: node.href,
          title: node.title ?? null,
          children: phrasing(node.children),
        };
      case "picture":
        return {
          type: "image",
          url: `picture:${node.hash}`,
          alt: oneSpace(node.alt),
          title: node.title ?? null,
        };
      default:
        return { type: node.kind, children: phrasing(node.children) };
    }
  });
}

function contents(blocks: readonly Block[]): Content[] {
  const content = (block: Block): Content => {
    switch (block.kind) {
      case "heading":
        return {
          type: "heading",
          depth: block.level as 1,
          children: phrasing(block.children),
        };
      case "paragraph":
        return { type: "paragraph", children: phrasing(block.children) };
      case "quote":
        return { type: "blockquote", children: contents(block.blocks) as never };
      case "list":
        return {
          type: "list",
          ordered: block.ordered,
          start: block.ordered ? block.start : null,
          spread: !block.tight,
          children: block.items.map((item) => ({
            type: "listItem",
            spread: !block.tight,
            checked: item.checked ?? null,
            children: contents(item.blocks) as never,
          })),
        };
      case "table":
        return {
          type: "table",
          align: [...block.align],
          children: [block.head, ...block.rows].map((row) => ({
            type: "tableRow",
            children: row.map((cell) => ({ type: "tableCell", children: phrasing(cell) })),
          })),
        };
      case "code":
        return { type: "code", value: block.text, ...block.info };
      case "rule":
        return { type: "thematicBreak" };
    }
  };
  return blocks.map(content);
}

const DELIMITER: Record<NonNullable<Align> | "none", string> = {
  none: "---",
  left: ":--",
  center: ":-:",
  right: "--:",
};

const OPTIONS: Options = {
  bullet: "-",
  emphasis: "*",
  strong: "*",
  fences: true,
  listItemIndent: "one",
  // Never a line of "-": under a paragraph that is a heading.
  rule: "*",
  extensions: [
    gfmTableToMarkdown(),
    gfmTaskListItemToMarkdown(),
    {
      handlers: {
        // Without padding, so that one longer word changes one line of the file.
        table(node: TableNode, _parent, state, info) {
          const exit = state.enter("table" as never);
          const rows = node.children.map(
            ({ children }) =>
              `| ${children.map((cell) => state.handle(cell, undefined, state, info)).join(" | ")} |`,
          );
          exit();
          const marks = node.align?.map((align) => DELIMITER[align ?? "none"]) ?? [];
          return [rows[0], `| ${marks.join(" | ")} |`, ...rows.slice(1)].join("\n");
        },
      },
    },
  ],
};

/** The text of a tree; empty for one that shows nothing. */
export function writeMarkdown(blocks: readonly Block[]): string {
  return toMarkdown({ type: "root", children: contents(settled(blocks)) }, OPTIONS);
}

export interface SettledText {
  readonly tree: Block[];
  /** The text in the one form the app writes. */
  readonly written: string;
}

/** A text as the visual editor takes it; `null` for one a page cannot draw or that would lose something. */
export function settledText(text: string): SettledText | null {
  const tree = readMarkdown(text);
  if (tree === null) return null;
  const written = writeMarkdown(tree);
  const again = readMarkdown(written);
  return again !== null && saysTheSame(tree, again) ? { tree, written } : null;
}
