/**
 * When two texts say the same (#568, #629): the one answer for the editor, which must lose nothing, and for both comparisons
 * (`text-difference.ts`, `differing-blocks.ts`), which mark what a reader sees. A page draws spaces in a row and the end of
 * a line in the file as one space, and marks have no order. Pure, on the trees of `@c4visual/markdown`, never its
 * `/parse`: the page does not load the parser.
 */
import { type Block, hasContent, type Inline, type ListItem } from "@c4visual/markdown";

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
        // Only the space is left of a label that was deleted in the editor: a link of it would show its address.
        if (node.children.length > 0 && !hasContent(node.children))
          return runsOf(node.children, marks);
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
      case "picture":
        return [{ ...marks, piece: { ...node, alt: oneSpace(node.alt) } }];
      default:
        return [{ ...marks, piece: node }];
    }
  });
}

export const oneSpace = (text: string) => text.replace(/[ \t\r\n]+/g, " ");

const sameLink = (a: LinkTarget | undefined, b: LinkTarget | undefined) =>
  a?.href === b?.href && a?.title === b?.title;

const sameMarks = (a: Run, b: Run) =>
  a.strong === b.strong && a.emphasis === b.emphasis && sameLink(a.link, b.link);

/** Without spaces at the edges of the line and of bold and italic parts, and without what is empty. */
function tidy(all: readonly Run[], lineBreaks: boolean): Run[] {
  // A space at an edge is a piece of its own: a mark can then leave it alone.
  const pieces = all.flatMap((run): Run[] => {
    const { piece } = run;
    if (piece.kind === "break")
      return [lineBreaks ? run : { ...run, piece: { kind: "text", text: " " } }];
    if (piece.kind !== "text") return [run];
    return piece.text
      .split(/^( )|( )$/)
      .filter((text) => text !== undefined && text !== "")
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
    const last = kept.at(-1);
    const edge = last === undefined || isSpace(last);
    if (run.piece.kind === "break") {
      if (last?.piece.kind === "text" && edge) kept.pop();
    } else if (isSpace(run) && edge) continue;
    kept.push(run);
  }
  const isEdge = (run: Run | undefined) => run !== undefined && isSpace(run);
  while (isEdge(kept.at(-1))) kept.pop();
  return merged(kept.slice(kept.findIndex((run) => !isSpace(run))));
}

/** Neighbours with the same marks as one piece of text. */
export function merged(runs: readonly Run[]): Run[] {
  const found: Run[] = [];
  for (const run of runs) {
    const last = found.at(-1);
    if (last?.piece.kind === "text" && run.piece.kind === "text" && sameMarks(last, run)) {
      const text = last.piece.text + run.piece.text;
      found[found.length - 1] = { ...last, piece: { kind: "text", text } };
    } else found.push(run);
  }
  return found;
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

/** Each block once: a comparison asks on every level of a list in a list. */
const SETTLED = new WeakMap<Block, readonly Block[]>();

/** A tree in the form that is written: no empty parts, each table with as many cells in every row. */
export function settled(blocks: readonly Block[]): readonly Block[] {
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
  return blocks.flatMap((block) => {
    let found = SETTLED.get(block);
    if (found === undefined) {
      found = settle(block);
      SETTLED.set(block, found);
    }
    return found;
  });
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

// ----------------------------------------------------------------------------------- comparison

/** What a tree says, for a comparison: the marks without their nesting, no distances. */
function said(blocks: readonly Block[]): unknown[] {
  const line = (nodes: readonly Inline[]) => tidy(runsOf(nodes), true);
  const say = (block: Block): unknown => {
    switch (block.kind) {
      case "heading":
      case "paragraph":
        return { ...block, children: line(block.children) };
      case "quote":
        return { ...block, blocks: block.blocks.map(say) };
      case "list":
        return {
          ...block,
          tight: undefined,
          items: block.items.map((item) => ({ ...item, blocks: item.blocks.map(say) })),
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
  };
  return settled(blocks).map(say);
}

export function saysTheSame(a: readonly Block[], b: readonly Block[]): boolean {
  return JSON.stringify(said(a)) === JSON.stringify(said(b));
}

// ----------------------------------------------------------------------------- what a reader sees

/** A word, a sign, a space, a code, a break or a picture of a line, with its marks. */
export interface Word extends Run {
  /** Two words with the same key read the same: the title of a link or a picture and the kind of a space are not seen. */
  readonly key: string;
}

/** What stands around a number and is none of it: brackets, quotation marks and the end of a sentence. */
const AROUND = /[()[\]{}„“”"»«‚‘’'.,;:!?…]/;

/**
 * The words, signs and spaces of a text. What has no space in it and holds a digit is one word: with „5“ struck beside a new „6“ in front of „.000“ somebody who reads quickly sees
 * 56.000. So are dates, times and codes, 24.12, 14:30 and LA-01, and 50 000 with its space.
 */
function piecesOf(text: string): string[] {
  const runs = text.match(/\s+|[^\s\p{L}\p{N}]*\d{1,3}(?:[ \u00a0\u202f]\d{3}(?!\d))+\S*|\S+/gu);
  return (runs ?? []).flatMap((run) => {
    if (!/\p{N}/u.test(run)) return run.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
    let [start, end] = [0, run.length];
    while (start < end && AROUND.test(run[start] as string)) start++;
    while (end > start && AROUND.test(run[end - 1] as string)) end--;
    return [...run.slice(0, start), run.slice(start, end), ...run.slice(end)];
  });
}

const WORDS = new WeakMap<readonly Inline[], readonly Word[]>();

/** The words of a line, worked out once: a removed line is held against many new ones. */
export function wordsOf(line: readonly Inline[]): readonly Word[] {
  let words = WORDS.get(line);
  if (words === undefined) {
    words = tidy(runsOf(line), true).flatMap((run): Word[] => {
      const { piece } = run;
      if (piece.kind !== "text") return [{ ...run, key: wordKey(run) }];
      return piecesOf(piece.text).map((text) => {
        const word: Run = { ...run, piece: { kind: "text", text } };
        // The kind of the space inside 50 000 is not seen either.
        const seen: Run = { ...run, piece: { kind: "text", text: text.replace(/\s+/g, " ") } };
        return { ...word, key: wordKey(seen) };
      });
    });
    WORDS.set(line, words);
  }
  return words;
}

export const isBlank = ({ piece }: Run) => piece.kind === "text" && piece.text.trim() === "";

const ADDRESSES = new Map<string, number>();

/** A number for each address: every word of a long label has it in its key. */
function addressOf(href: string): number {
  const known = ADDRESSES.get(href) ?? ADDRESSES.size;
  ADDRESSES.set(href, known);
  return known;
}

function wordKey(run: Run): string {
  const { piece, strong, emphasis } = run;
  const link = run.link && addressOf(run.link.href);
  if (isBlank(run)) return link === undefined ? " " : JSON.stringify([" ", link]);
  // Neither a break nor a picture looks different in bold.
  if (piece.kind === "break") return JSON.stringify(["break", link]);
  if (piece.kind === "picture") return JSON.stringify(["picture", piece.hash, piece.alt, link]);
  if (piece.kind === "text" && !strong && !emphasis && link === undefined) return piece.text;
  return JSON.stringify([piece, strong, emphasis, link]);
}

// Two parts with the same key read the same. A key is made of the keys of its parts, each worked out once: a comparison
// asks on every level of a list in a list. What is not in it is not seen: the space between the entries of a list, the
// language of a code, and the side a column is aligned to, which says nothing.

const LINE_KEYS = new WeakMap<readonly Inline[], string>();
const BLOCK_KEYS = new WeakMap<Block, string>();

export function lineKey(line: readonly Inline[]): string {
  let key = LINE_KEYS.get(line);
  if (key === undefined) {
    key = wordsOf(line)
      .map((word) => word.key)
      .join("\n");
    LINE_KEYS.set(line, key);
  }
  return key;
}

/** Empty for a block that shows nothing. */
export const blockKey = (block: Block): string => settled([block]).map(settledKey).join("");

export const itemKey = ({ checked, blocks }: ListItem): string =>
  settledItemKey({ checked, blocks: settled(blocks) });

const settledItemKey = (item: { checked: boolean | undefined; blocks: readonly Block[] }) =>
  `${item.checked ?? ""}/${together(item.blocks.map(settledKey))}`;

/** A page fills a short row up: empty cells at its end are none. */
export function rowKey(row: readonly (readonly Inline[])[]): string {
  const cells = row.map(lineKey);
  return together(cells.slice(0, cells.findLastIndex((cell) => cell !== "") + 1));
}

/** Keys as one, each with its length, so that none reads as two. */
const together = (keys: readonly string[]) => keys.map((key) => `${key.length}:${key}`).join("");

function settledKey(block: Block): string {
  let key = BLOCK_KEYS.get(block);
  if (key === undefined) {
    key = keyOf(block);
    BLOCK_KEYS.set(block, key);
  }
  return key;
}

function keyOf(block: Block): string {
  switch (block.kind) {
    case "heading":
      return `heading ${block.level} ${lineKey(block.children)}`;
    case "paragraph":
      return `paragraph ${lineKey(block.children)}`;
    case "quote":
      return `quote ${together(block.blocks.map(settledKey))}`;
    case "list":
      return `list ${block.ordered ? block.start : "-"} ${together(block.items.map(({ checked, blocks }) => settledItemKey({ checked, blocks })))}`;
    case "table":
      return `table ${together([block.head, ...block.rows].map(rowKey))}`;
    case "code":
      return `code ${block.text}`;
    case "rule":
      return "rule";
  }
}
