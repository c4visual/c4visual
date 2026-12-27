/**
 * Writes the tree of a text (`markdown-tree.ts`) as Markdown, in the one form the app writes (#568): `-` for lists,
 * `**` and `*`, `\` at a line that breaks, one line per paragraph, tables without padding, as the Word reader does.
 * Reading what was written gives a tree that says the same ({@link saysTheSame}), and writing that gives the same text.
 */
import type { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemToMarkdown } from "mdast-util-gfm-task-list-item";
import { type Options, toMarkdown } from "mdast-util-to-markdown";
import { type Align, type Block, type Inline, type ListItem, readMarkdown } from "./markdown-tree";

type Root = ReturnType<typeof fromMarkdown>;
type Content = Root["children"][number];
type Phrasing = Extract<Content, { type: "paragraph" }>["children"][number];
type TableNode = Extract<Content, { type: "table" }>;

// ------------------------------------------------------------------------------------------ runs

export interface LinkTarget {
  readonly href: string;
  readonly title?: string;
}

/** A piece of a line with everything that applies to it: the marks of a word processor have no order. */
export interface Run {
  readonly piece: Extract<Inline, { kind: "text" | "code" | "break" | "picture" }>;
  readonly strong: boolean;
  readonly emphasis: boolean;
  readonly link?: LinkTarget;
}

type Marks = Omit<Run, "piece">;

const PLAIN: Marks = { strong: false, emphasis: false };

/** The runs of a line. A page draws spaces in a row, and the end of a line in the file, as one space. */
export function runsOf(nodes: readonly Inline[], marks: Marks = PLAIN): Run[] {
  return nodes.flatMap((node): Run[] => {
    switch (node.kind) {
      case "strong":
        return runsOf(node.children, { ...marks, strong: true });
      case "emphasis":
        return runsOf(node.children, { ...marks, emphasis: true });
      case "link": {
        const { href, title } = node;
        // Without a label the address is the label, as on the page.
        const children: readonly Inline[] =
          node.children.length === 0 ? [{ kind: "text", text: href }] : node.children;
        return runsOf(children, {
          ...marks,
          link: { href, ...(title === undefined ? {} : { title }) },
        });
      }
      case "text":
        return [{ ...marks, piece: { kind: "text", text: oneSpace(node.text) } }];
      case "code":
        return [{ ...marks, piece: { ...node, text: node.text.replace(/\r?\n/g, " ") } }];
      default:
        return [{ ...marks, piece: node }];
    }
  });
}

const oneSpace = (text: string) => text.replace(/[ \t\r\n]+/g, " ");

const sameLink = (a: LinkTarget | undefined, b: LinkTarget | undefined) =>
  a?.href === b?.href && a?.title === b?.title;

const sameMarks = (a: Run, b: Run) =>
  a.strong === b.strong && a.emphasis === b.emphasis && sameLink(a.link, b.link);

/** Without spaces at the edges of the line and of bold and italic parts, and without what is empty. */
function tidy(all: readonly Run[], lineBreaks: boolean): Run[] {
  // One character of space, or a stretch without any: a mark can then leave a space alone.
  const pieces = all.flatMap((run): Run[] => {
    const { piece } = run;
    if (piece.kind === "break")
      return [lineBreaks ? run : { ...run, piece: { kind: "text", text: " " } }];
    if (piece.kind !== "text") return [run];
    return piece.text
      .split(/( )/)
      .filter((text) => text !== "")
      .map((text) => ({ ...run, piece: { kind: "text", text } }));
  });
  const isSpace = ({ piece }: Run) =>
    piece.kind === "break" || (piece.kind === "text" && piece.text === " ");
  for (const mark of ["strong", "emphasis"] as const) {
    let start = 0;
    while (start < pieces.length) {
      if (pieces[start]?.[mark] !== true) {
        start++;
        continue;
      }
      let end = start;
      while (pieces[end]?.[mark] === true) end++;
      const unmark = (at: number) => {
        pieces[at] = { ...(pieces[at] as Run), [mark]: false };
      };
      for (let at = start; at < end && isSpace(pieces[at] as Run); at++) unmark(at);
      for (let at = end - 1; at >= start && isSpace(pieces[at] as Run); at--) unmark(at);
      start = end;
    }
  }
  const kept: Run[] = [];
  for (const run of pieces) {
    const { piece } = run;
    const last = kept.at(-1);
    const edge = last === undefined || last.piece.kind === "break";
    const space = piece.kind === "text" && piece.text === " ";
    if (space && (edge || (last?.piece.kind === "text" && last.piece.text.endsWith(" ")))) continue;
    if (piece.kind === "break") dropSpace(kept);
    if (last !== undefined && kept.at(-1) === last && piece.kind === "text") {
      if (last.piece.kind === "text" && sameMarks(last, run)) {
        kept[kept.length - 1] = {
          ...last,
          piece: { kind: "text", text: last.piece.text + piece.text },
        };
        continue;
      }
    }
    kept.push(run);
  }
  while (kept.at(-1)?.piece.kind === "break") kept.pop();
  dropSpace(kept);
  while (kept[0]?.piece.kind === "break") kept.shift();
  return kept;
}

/** Takes the space at the end of the runs away. */
function dropSpace(runs: Run[]): void {
  const last = runs.at(-1);
  if (last?.piece.kind !== "text" || !last.piece.text.endsWith(" ")) return;
  const text = last.piece.text.slice(0, -1);
  if (text === "") runs.pop();
  else runs[runs.length - 1] = { ...last, piece: { kind: "text", text } };
}

/** The runs as nested marks: the one that goes on the longest is outside. */
export function nested(runs: readonly Run[]): Inline[] {
  const found: Inline[] = [];
  for (let at = 0; at < runs.length; ) {
    const run = runs[at] as Run;
    const reach = (goesOn: (other: Run) => boolean) => {
      let end = at;
      while (end < runs.length && goesOn(runs[end] as Run)) end++;
      return end;
    };
    const link =
      run.link === undefined
        ? at
        : reach((other) => other.link !== undefined && sameLink(other.link, run.link));
    const strong = reach((other) => other.strong);
    const emphasis = reach((other) => other.emphasis);
    const end = Math.max(link, strong, emphasis);
    if (end === at) {
      found.push(run.piece);
      at++;
      continue;
    }
    const part = runs.slice(at, end);
    if (end === link && run.link !== undefined) {
      const children = nested(part.map(({ link: _, ...rest }) => rest));
      found.push({ kind: "link", ...run.link, children });
    } else {
      const kind = end === strong ? "strong" : "emphasis";
      found.push({ kind, children: nested(part.map((other) => ({ ...other, [kind]: false }))) });
    }
    at = end;
  }
  return found;
}

// ---------------------------------------------------------------------------------------- blocks

/** A tree in the form that is written: no empty parts, each table with as many cells in every row. */
function settled(blocks: readonly Block[]): Block[] {
  const line = (nodes: readonly Inline[], lineBreaks: boolean) =>
    nested(tidy(runsOf(nodes), lineBreaks));
  const settle = (block: Block): Block[] => {
    switch (block.kind) {
      case "paragraph": {
        const children = line(block.children, true);
        return children.length === 0 ? [] : [{ kind: "paragraph", children }];
      }
      case "heading": {
        // Only the headings of the first two levels have a form with more than one line.
        const children = line(block.children, block.level <= 2);
        return children.length === 0 ? [] : [{ ...block, children }];
      }
      case "quote": {
        const inside = settled(block.blocks);
        return inside.length === 0 ? [] : [{ kind: "quote", blocks: inside }];
      }
      case "list": {
        const items = block.items.map(({ checked, blocks: content }): ListItem => {
          const inside = settled(content);
          // A box needs a line of text beside it.
          return checked === undefined || inside[0]?.kind !== "paragraph"
            ? { blocks: inside }
            : { checked, blocks: inside };
        });
        if (items.length === 0) return [];
        return [{ ...block, tight: block.tight && items.every(isTight), items }];
      }
      case "table": {
        const rows = [block.head, ...block.rows];
        const columns = Math.max(1, ...rows.map((row) => row.length));
        const [head = [], ...rest] = rows.map((row) =>
          Array.from({ length: columns }, (_, column) => line(row[column] ?? [], false)),
        );
        const align = Array.from({ length: columns }, (_, column) => block.align[column] ?? null);
        return [{ kind: "table", align, head, rows: rest }];
      }
      case "code":
      case "rule":
        return [block];
    }
  };
  return blocks.flatMap(settle);
}

/** Whether an entry of a list can be written without a blank line in it. */
function isTight({ blocks }: ListItem): boolean {
  return blocks.every((block, index) => {
    if (index === 0) return true;
    if (blocks[index - 1]?.kind !== "paragraph" || block.kind !== "list") return false;
    return (
      block.tight &&
      (!block.ordered || block.start === 1) &&
      block.items[0]?.blocks[0] !== undefined
    );
  });
}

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

// ----------------------------------------------------------------------------------- comparison

/** What a reader gets of a tree, for a comparison: the marks without their nesting, no distances. */
function said(blocks: readonly Block[]): unknown[] {
  const line = (nodes: readonly Inline[]) =>
    tidy(runsOf(nodes), true).map(({ piece, strong, emphasis, link }) => [
      piece,
      strong,
      emphasis,
      link?.href,
      link?.title,
    ]);
  return settled(blocks).map((block) => {
    switch (block.kind) {
      case "heading":
      case "paragraph":
        return { ...block, children: line(block.children) };
      case "quote":
        return { ...block, blocks: said(block.blocks) };
      case "list":
        return {
          ...block,
          tight: undefined,
          items: block.items.map((item) => ({ ...item, blocks: said(item.blocks) })),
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

export function saysTheSame(a: readonly Block[], b: readonly Block[]): boolean {
  return JSON.stringify(said(a)) === JSON.stringify(said(b));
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
