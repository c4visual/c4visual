import { itemOf, type PdfBlock, textOf } from "./blocks";
import type { Box, TextPiece } from "./drawing";

// Headings, lists and tables as the file itself names them, where the program that made it did: Office, LibreOffice and browsers do.

/** A node of the tree of tags as pdf.js gives it. */
export interface TagNode {
  readonly role?: string;
  readonly type?: string;
  readonly id?: string;
  readonly children?: readonly TagNode[];
}

/** The part of the visible letters the tags have to know, or the page is read by its positions. */
const KNOWN = 0.9;
/** The tree is as deep as the file likes. */
const MAX_DEPTH = 60;

/**
 * The blocks of a page by its tags, and the pieces they leave out. `undefined`: the page has none, they know too little of its text, or they
 * name neither a heading nor a table; then its positions say more.
 */
export function blocksByTags(
  tree: TagNode | null | undefined,
  pieces: readonly TextPiece[],
  rules: readonly Box[],
  /** The marks of the page's pictures. */
  pictures: readonly TextPiece["mark"][] = [],
): { readonly blocks: readonly PdfBlock[]; readonly rest: readonly TextPiece[] } | undefined {
  if (tree === null || tree === undefined) return undefined;
  const byMark = new Map<number, TextPiece[]>();
  for (const piece of pieces) {
    if (typeof piece.mark !== "number") continue;
    const same = byMark.get(piece.mark);
    if (same === undefined) byMark.set(piece.mark, [piece]);
    else same.push(piece);
  }
  const used = new Set<TextPiece>();
  const shown = new Set<number>();
  /** The pieces of a node, each of them once: a file may name one twice. */
  const piecesOf = (node: TagNode, depth = 0): TextPiece[] => {
    if (depth > MAX_DEPTH) return [];
    if (node.type !== "content")
      return (node.children ?? []).flatMap((child) => piecesOf(child, depth + 1));
    const mark = Number(/_mc(\d+)$/.exec(node.id ?? "")?.[1]);
    for (const [at, one] of pictures.entries()) if (one === mark) shown.add(at);
    const found = (byMark.get(mark) ?? []).filter((piece) => !used.has(piece));
    for (const piece of found) used.add(piece);
    return found;
  };

  const blocks: PdfBlock[] = [];
  const add = (text: string, block: (text: string) => PdfBlock) => {
    if (text !== "") blocks.push(block(text));
  };
  /** The pictures met since the last block come behind it. */
  const placed = new Set<number>();
  const addPictures = () => {
    for (const at of shown) {
      if (placed.has(at)) continue;
      placed.add(at);
      blocks.push({ kind: "picture", at });
    }
  };
  const walk = (node: TagNode, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    addPictures();
    const role = node.role ?? "";
    const children = node.children ?? [];
    const heading = /^H([1-6])?$/.exec(role);
    if (heading !== null)
      add(textOf(piecesOf(node)), (text) => ({
        kind: "heading",
        level: Number(heading[1] ?? 2),
        text,
      }));
    else if (role === "Table") blocks.push(...table(node));
    else if (role === "LI") item(node, depth);
    else if (/^(?:P|Caption|BlockQuote|Title)$/.test(role) || hasContent(node))
      add(textOf(piecesOf(node)), (text) => itemOf(text) ?? { kind: "paragraph", text });
    else for (const child of children) walk(child, depth + 1);
  };

  /** An entry of a list, and behind it the lists inside it. */
  const item = (node: TagNode, depth: number): void => {
    const own: TextPiece[] = [];
    const lists: TagNode[] = [];
    const collect = (one: TagNode, below: number) => {
      if (below > MAX_DEPTH) return;
      if (one.role === "L" || one.role === "Table") lists.push(one);
      else if (one.type === "content") own.push(...piecesOf(one));
      else for (const child of one.children ?? []) collect(child, below + 1);
    };
    collect(node, depth);
    add(textOf(own), (text) => itemOf(text) ?? { kind: "item", text });
    for (const list of lists) walk(list, depth + 1);
  };

  const table = (node: TagNode): PdfBlock[] => {
    const rows = inside(node, "TR", 0).map((row) =>
      (row.children ?? [])
        .filter(({ role }) => role === "TH" || role === "TD")
        .map((cell) => piecesOf(cell)),
    );
    const captions = inside(node, "Caption", 0).flatMap((caption) => piecesOf(caption));
    const caption = textOf(captions);
    const block = tableOf(rows, rules);
    return [
      ...(caption === "" ? [] : [{ kind: "paragraph" as const, text: caption }]),
      ...(block === undefined ? [] : [block]),
    ];
  };

  for (const child of tree.children ?? []) walk(child, 0);
  addPictures();
  if (!blocks.some(({ kind }) => kind === "heading" || kind === "table")) return undefined;
  const content = pieces.filter(({ mark }) => mark !== "artifact");
  const letters = (all: Iterable<TextPiece>) => {
    let count = 0;
    for (const { text } of all) count += text.replace(/\s/g, "").length;
    return count;
  };
  if (letters(used) < KNOWN * letters(content)) return undefined;
  return { blocks, rest: content.filter((piece) => !used.has(piece)) };
}

const hasContent = (node: TagNode): boolean =>
  node.type === "content" ||
  (node.children ?? []).some(
    (child) =>
      child.type === "content" ||
      ((child.role === "Span" || child.role === "NonStruct" || child.role === "Link") &&
        hasContent(child)),
  );

/** The nodes of one role below a node, but for those of a table inside it. */
function inside(node: TagNode, role: string, depth: number): TagNode[] {
  if (depth > MAX_DEPTH) return [];
  return (node.children ?? []).flatMap((child) =>
    child.role === role ? [child] : child.role === "Table" ? [] : inside(child, role, depth + 1),
  );
}

type Cell = readonly TextPiece[];

/**
 * The tags say which cells a row has, but not when one spans several rows or columns. A row with fewer cells than the others gets them by
 * where they stand; when that is not clear for every one of them, the table stays as it is printed.
 */
function tableOf(rows: readonly (readonly Cell[])[], rules: readonly Box[]): PdfBlock | undefined {
  const filled = rows.filter((row) => row.some((cell) => cell.length > 0));
  if (filled.length === 0) return undefined;
  const width = Math.max(...filled.map((row) => row.length));
  const spans: Span[] = Array.from({ length: width }, () => ({
    from: Number.POSITIVE_INFINITY,
    to: Number.NEGATIVE_INFINITY,
  }));
  for (const row of filled)
    if (row.length === width)
      for (const [at, cell] of row.entries()) {
        const span = spans[at] as Span;
        for (const { x, end } of cell) {
          span.from = Math.min(span.from, x);
          span.to = Math.max(span.to, end);
        }
      }
  const table: string[][] = [];
  let above: readonly (Cell | undefined)[] = [];
  for (const row of filled) {
    const placed = row.length === width ? row : placedIn(spans, row);
    if (placed === undefined) return { kind: "printed", lines: printed(filled) };
    table.push(
      placed.map((cell, at) => {
        if (cell !== undefined) return textOf(cell);
        // Empty, or part of the cell above: only the missing line between the two says so.
        const from = above[at];
        return from !== undefined && isOpen(from, placed, spans[at] as Span, rules)
          ? (table.at(-1)?.[at] ?? "")
          : "";
      }),
    );
    above = placed.map((cell, at) => cell ?? above[at]);
  }
  return { kind: "table", rows: table };
}

interface Span {
  from: number;
  to: number;
}

/** Each cell of a short row in the one column whose texts stand above or below it. */
function placedIn(
  spans: readonly Span[],
  row: readonly Cell[],
): readonly (Cell | undefined)[] | undefined {
  const placed: (Cell | undefined)[] = spans.map(() => undefined);
  let next = 0;
  for (const cell of row) {
    if (cell.length === 0) continue;
    const from = Math.min(...cell.map(({ x }) => x));
    const to = Math.max(...cell.map(({ end }) => end));
    const under = spans.flatMap((span, at) => (span.from < to && span.to > from ? [at] : []));
    const [column] = under;
    if (under.length !== 1 || column === undefined || column < next) return undefined;
    placed[column] = cell;
    next = column + 1;
  }
  return placed;
}

/** Whether no line is drawn between the cell above and this row, while there is one in another column. */
function isOpen(
  above: Cell,
  row: readonly (Cell | undefined)[],
  column: Span,
  rules: readonly Box[],
): boolean {
  const own = row.flatMap((cell) => cell ?? []);
  if (above.length === 0 || own.length === 0) return false;
  const lower = Math.max(...own.map(({ y, size }) => y + size));
  const [bottom, top] = [lower - 2, lower + 14];
  const levels = rules.filter(
    ([x0, y0, x1, y1]) => y1 - y0 < 2 && x1 - x0 > 4 && y0 > bottom && y1 < top,
  );
  const isAt = ({ from, to }: Span) => levels.some(([x0, , x1]) => x0 < to && x1 > from);
  const others = row.flatMap((cell) =>
    cell === undefined || cell.length === 0
      ? []
      : [{ from: Math.min(...cell.map(({ x }) => x)), to: Math.max(...cell.map((c) => c.end)) }],
  );
  return others.some(isAt) && !isAt(column);
}

const printed = (rows: readonly (readonly Cell[])[]): string[] =>
  rows
    .map((row) =>
      row
        .map(textOf)
        .filter((text) => text !== "")
        .join("   "),
    )
    .filter((line) => line !== "");
