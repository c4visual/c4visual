import { asPrinted, itemOf, linesOf, type PdfBlock, runsOf, textOf } from "./blocks";
import type { Box, TextPiece } from "./drawing";
import { type Grid, gridsOf, isProven, type Part, partsOf } from "./grid";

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
  /** What the file calls decoration: the head of a table that goes on from the page before is among it. */
  decoration: readonly TextPiece[] = [],
):
  | {
      readonly blocks: readonly PdfBlock[];
      readonly rest: readonly TextPiece[];
      /** Tables inside a cell, which come as its text. */
      readonly simplified: number;
    }
  | undefined {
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
  let simplified = 0;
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
  /** Where each block stands. */
  const boxes = new Map<PdfBlock, Box>();
  const sources = new Map<PdfBlock, readonly TextPiece[]>();
  const put = (block: PdfBlock, pieces: readonly TextPiece[]) => {
    blocks.push(block);
    if (pieces.length > 0) boxes.set(block, boxOf(pieces));
    sources.set(block, pieces);
  };
  const add = (pieces: readonly TextPiece[], block: (text: string) => PdfBlock) => {
    const text = textOf(pieces);
    if (text === "") return;
    // A row of tabs, a table the file does not call one: as one sentence its values would stand beside the wrong names.
    if (hasGaps(pieces)) put({ kind: "printed", lines: linesAsPrinted(pieces) }, pieces);
    else put(block(text), pieces);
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
    const heading = /^H([1-6])?$/.exec(role);
    if (heading !== null)
      add(piecesOf(node), (text) => ({
        kind: "heading",
        level: Number(heading[1] ?? 2),
        text,
      }));
    else if (role === "Table") table(node, depth);
    else if (role === "LI") item(node, depth);
    else {
      // Text of its own, and between it whole blocks: a box with a line of text and a table. In a paragraph these come behind it.
      let own: TextPiece[] = [];
      const inner: TagNode[] = [];
      const flush = () => {
        add(own, (text) => itemOf(text) ?? { kind: "paragraph", text });
        own = [];
      };
      for (const child of node.children ?? []) {
        if (isInline(child)) own.push(...piecesOf(child));
        else if (role === "P") inner.push(child);
        else {
          flush();
          walk(child, depth + 1);
        }
      }
      flush();
      for (const child of inner) walk(child, depth + 1);
    }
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
    add(own, (text) => itemOf(text) ?? { kind: "item", text });
    for (const list of lists) walk(list, depth + 1);
  };

  /** A cell with what it says: a table inside it row by row. */
  const cellOf = (node: TagNode, depth: number): Cell => {
    const pieces: TextPiece[] = [];
    const texts: string[] = [];
    let own: TextPiece[] = [];
    const flush = () => {
      if (own.length > 0) texts.push(textOf(own));
      own = [];
    };
    const collect = (one: TagNode, below: number) => {
      if (below > MAX_DEPTH) return;
      if (one.role === "Table") {
        flush();
        const rows = rowsOf(one, below).filter((row) => row.some(({ text }) => text !== ""));
        texts.push(rows.map((row) => row.map(({ text }) => text).join(" – ")).join("; "));
        for (const cell of rows.flat()) pieces.push(...cell.pieces);
        simplified++;
      } else if (one.type === "content") {
        const found = piecesOf(one);
        own.push(...found);
        pieces.push(...found);
      } else for (const child of one.children ?? []) collect(child, below + 1);
    };
    for (const child of node.children ?? []) collect(child, depth);
    flush();
    return {
      pieces,
      text: texts.filter((text) => text !== "").join(" "),
      isHead: node.role === "TH",
    };
  };
  const rowsOf = (node: TagNode, depth: number): Cell[][] =>
    inside(node, "TR", 0).map((row) =>
      (row.children ?? [])
        .filter(({ role }) => role === "TH" || role === "TD")
        .map((cell) => cellOf(cell, depth + 1)),
    );

  let hasTable = false;
  const table = (node: TagNode, depth: number): void => {
    hasTable = true;
    const rows = rowsOf(node, depth);
    const captions = inside(node, "Caption", 0).flatMap((caption) => piecesOf(caption));
    const caption = textOf(captions);
    const block = tableOf(rows, rules, blocks.length === 0 ? decoration : []);
    if (caption !== "") put({ kind: "paragraph", text: caption }, captions);
    if (block !== undefined)
      put(
        block,
        rows.flat().flatMap(({ pieces: own }) => own),
      );
  };

  for (const child of tree.children ?? []) walk(child, 0);
  addPictures();
  // Also when its table is printed: without the tags it would look more certain than it is.
  if (!hasTable && !blocks.some(({ kind }) => kind === "heading")) return undefined;
  const content = pieces.filter(({ mark }) => mark !== "artifact");
  const letters = (all: Iterable<TextPiece>) => {
    let count = 0;
    for (const { text } of all) count += text.replace(/\s/g, "").length;
    return count;
  };
  if (letters(used) < KNOWN * letters(content)) return undefined;
  return {
    blocks: inReadingOrder(withRows(blocks, sources, boxes), boxes),
    rest: content.filter((piece) => !used.has(piece)),
    simplified,
  };
}

/** Lines of pieces as they stand on the page. */
const linesAsPrinted = (pieces: readonly TextPiece[]): string[] =>
  asPrinted(linesOf(runsOf(pieces)));

/** Whether a text goes on in the same line behind a gap as wide as between two columns; the mark of a list stands apart, too. */
function hasGaps(pieces: readonly TextPiece[]): boolean {
  const seen = pieces.filter(({ text }) => text.trim() !== "");
  return seen.some((piece, at) => {
    const before = seen[at - 1];
    return (
      before !== undefined &&
      Math.abs(before.y - piece.y) < 0.35 * piece.size &&
      piece.x - before.end > 0.95 * piece.size &&
      !(at === 1 && itemOf(`${before.text.trim()} x`) !== undefined)
    );
  });
}

/**
 * Texts of one line each that stand beside each other, one after the other, are the cells of a table the file does not call one. They and lines with
 * gaps become one block: only then do their columns stand below each other.
 */
function withRows(
  blocks: readonly PdfBlock[],
  sources: ReadonlyMap<PdfBlock, readonly TextPiece[]>,
  boxes: Map<PdfBlock, Box>,
): readonly PdfBlock[] {
  const isLevel = (one: TextPiece | undefined, other: TextPiece | undefined) =>
    one !== undefined && other !== undefined && Math.abs(one.y - other.y) < 0.35 * one.size;
  const firstOf = (block: PdfBlock | undefined) =>
    block === undefined ? undefined : sources.get(block)?.[0];
  const isLine = (block: PdfBlock | undefined): boolean => {
    if (block?.kind === "printed") return true;
    const own = block?.kind === "paragraph" ? (sources.get(block) ?? []) : [];
    return own.length > 0 && own.every((piece) => isLevel(piece, own[0]));
  };
  const all: PdfBlock[] = [];
  for (let at = 0; at < blocks.length; ) {
    let end = at;
    while (isLine(blocks[end])) end++;
    if (end === at) end++;
    const own = blocks.slice(at, end);
    // A sentence above or below them is none of the rows.
    const isCell = own.map(
      (block, one) =>
        block.kind === "printed" ||
        isLevel(firstOf(block), firstOf(own[one - 1])) ||
        isLevel(firstOf(block), firstOf(own[one + 1])),
    );
    const [first, last] = [isCell.indexOf(true), isCell.lastIndexOf(true)];
    const pieces = own.slice(first, last + 1).flatMap((block) => sources.get(block) ?? []);
    if (first < last && hasGaps(pieces)) {
      const block: PdfBlock = { kind: "printed", lines: linesAsPrinted(pieces) };
      boxes.set(block, boxOf(pieces));
      all.push(...own.slice(0, first), block, ...own.slice(last + 1));
    } else all.push(...own);
    at = end;
  }
  return all;
}

const boxOf = (pieces: readonly TextPiece[]): Box => [
  Math.min(...pieces.map(({ x }) => x)),
  Math.min(...pieces.map(({ y }) => y)),
  Math.max(...pieces.map(({ end }) => end)),
  Math.max(...pieces.map(({ y, size }) => y + 0.8 * size)),
];

/**
 * The tags name the boxes of a slide in the order somebody drew them. Where one stands level with the one before and to its left, or above it in the same
 * column, nobody reads them like that; then all are read by where they stand. The end of a column and the beginning of the next one is neither.
 */
function inReadingOrder(
  blocks: readonly PdfBlock[],
  boxes: ReadonlyMap<PdfBlock, Box>,
): readonly PdfBlock[] {
  const placed = blocks.flatMap((block) => {
    const box = boxes.get(block);
    return box === undefined ? [] : [{ block, box }];
  });
  const isBackwards = placed.some(({ box: next }, at) => {
    const before = placed[at - 1]?.box;
    if (before === undefined) return false;
    const isLevel = Math.min(next[3], before[3]) - Math.max(next[1], before[1]) > 1;
    const isInColumn = Math.min(next[2], before[2]) - Math.max(next[0], before[0]) > 1;
    return (isLevel && next[2] <= before[0]) || (isInColumn && next[1] >= before[3]);
  });
  // A picture has no place among them here, so such a page keeps its order.
  if (!isBackwards || placed.length < blocks.length) return blocks;
  return byPlace(placed, 0).map(({ block }) => block);
}

interface PlacedBlock {
  readonly block: PdfBlock;
  readonly box: Box;
}

/** From top to bottom where a strip across parts them, else from left to right where an upright one does. */
function byPlace(blocks: readonly PlacedBlock[], depth: number): readonly PlacedBlock[] {
  if (blocks.length < 2 || depth > 20) return blocks;
  for (const [from, to, sign] of [
    [3, 1, -1],
    [0, 2, 1],
  ] as const) {
    const sorted = [...blocks].sort((a, b) => sign * (a.box[from] - b.box[from]));
    const parts: PlacedBlock[][] = [];
    let end = Number.NEGATIVE_INFINITY;
    for (const one of sorted) {
      if (parts.length === 0 || sign * one.box[from] >= end) parts.push([one]);
      else parts.at(-1)?.push(one);
      end = Math.max(end, sign * one.box[to]);
    }
    if (parts.length > 1) return parts.flatMap((part) => byPlace(part, depth + 1));
  }
  return blocks;
}

const BLOCK =
  /^(?:Document|Part|Art|Sect|Div|Aside|NonStruct|P|H[1-6]?|Title|L|LI|Table|TR|Caption|BlockQuote|TOC|TOCI|Index|Figure|Form|Note|FENote)$/;

/** Whether a node is a part of a line of text: it holds no block and is none. A `NonStruct` says nothing itself. */
function isInline(node: TagNode, depth = 0): boolean {
  if (node.type === "content") return true;
  if (depth > MAX_DEPTH) return true;
  const { role = "", children = [] } = node;
  return (
    (role === "NonStruct" || !BLOCK.test(role)) &&
    children.every((child) => isInline(child, depth + 1))
  );
}

/** The nodes of one role below a node, but for those of a table inside it. */
function inside(node: TagNode, role: string, depth: number): TagNode[] {
  if (depth > MAX_DEPTH) return [];
  return (node.children ?? []).flatMap((child) =>
    child.role === role ? [child] : child.role === "Table" ? [] : inside(child, role, depth + 1),
  );
}

interface Cell {
  readonly pieces: readonly TextPiece[];
  readonly text: string;
  /** The file calls it the head of a column or row. */
  readonly isHead: boolean;
}

/**
 * A table with cells over several rows or columns, when what the file names and the lines that are drawn say the same about every one of them: as many rows,
 * each text in one cell and alone there, each cell in the row where it begins, none of the wide ones empty. `undefined`: they differ somewhere.
 */
function mergedTable(
  rows: readonly (readonly Cell[])[],
  { xs, ys, merged }: Grid,
): (Cell | undefined)[][] | undefined {
  if (!merged || rows.length !== merged.length) return undefined;
  const owners = new Map<number, Cell>();
  for (const [row, cells] of rows.entries()) {
    for (const cell of cells) {
      if (cell.pieces.length === 0) continue;
      const places = cell.pieces.map(({ x, y, end, size }) => {
        const middle = y + 0.3 * size;
        const line = ys.findIndex((top, at) => middle <= top && middle > (ys[at + 1] ?? Infinity));
        const columnAt = (edge: number) =>
          xs.findIndex((from, at) => edge >= from && edge < (xs[at + 1] ?? -Infinity));
        const [first, last] = [columnAt(x + 0.5), columnAt(end - 0.5)].map(
          (column) => merged[line]?.[column],
        );
        return first === last ? first : undefined;
      });
      const [number] = places;
      if (number === undefined || owners.has(number)) return undefined;
      if (places.some((place) => place !== number)) return undefined;
      // It begins in this row and not above it.
      if (merged.findIndex((own) => own.includes(number)) !== row) return undefined;
      owners.set(number, cell);
    }
  }
  const sizes = new Map<number, number>();
  for (const number of merged.flat()) sizes.set(number, (sizes.get(number) ?? 0) + 1);
  for (const [number, size] of sizes) if (size > 1 && !owners.has(number)) return undefined;
  const table = merged.map((own) => own.map((number) => owners.get(number)));
  // Two columns below one head without a line between them, "yes" and "no": the lines do not say so.
  const isAlone = (own: readonly (Cell | undefined)[], at: number) =>
    own[at - 1] !== own[at] && own[at + 1] !== own[at];
  const alone = table.map((own) => own.map((cell, at) => (isAlone(own, at) ? cell : undefined)));
  const isPlain = xs.slice(1).every((_, at) => {
    const parts = partsBelowHead(alone, at);
    return parts !== undefined && parts.length < 2;
  });
  return isPlain ? table : undefined;
}

/** The drawn table without the head it repeats on each page: the file calls that decoration, and the rows it names begin below it. */
function withoutHead(
  grid: Grid,
  own: readonly TextPiece[],
  decoration: readonly TextPiece[],
): Grid {
  const [x0, , x1] = grid.box;
  let { ys, merged } = grid;
  const isIn = ({ x, y, end, size }: TextPiece) => {
    const middle = y + 0.3 * size;
    return x >= x0 && end <= x1 && middle <= (ys[0] ?? 0) && middle > (ys[1] ?? 0);
  };
  while (ys.length > 2 && decoration.some(isIn) && !own.some(isIn)) {
    // A cell that begins in the head and goes on below it.
    if (merged?.[0]?.some((number) => merged?.[1]?.includes(number))) return grid;
    ys = ys.slice(1);
    merged = merged?.slice(1);
  }
  return { ...grid, ys, merged: grid.merged === null ? null : merged };
}

/** The rows of such a table. A head over several columns stands above each, with a number from the second one on. */
function writtenOf(
  table: readonly (readonly (Cell | undefined)[])[],
  xs: readonly number[],
  decoration: readonly TextPiece[],
): string[][] {
  const [top = [], ...others] = table;
  const rows = table.map((own) => own.map((cell) => cell?.text ?? ""));
  const runs = (row: readonly (Cell | undefined)[]) => row.flatMap((cell) => cell?.pieces ?? []);
  if (
    top.some((cell) => cell?.isHead) ||
    isProven(runsOf(runs(top)), runsOf(others.flatMap(runs)))
  ) {
    const head = top.map((cell, at) => {
      const before = top.slice(0, at).filter((other) => other === cell).length;
      return cell === undefined || before === 0
        ? (cell?.text ?? "")
        : `${cell.text} (${before + 1})`;
    });
    return [head, ...rows.slice(1)];
  }
  const spans = xs.slice(1).map((to, at) => {
    const from = xs[at] as number;
    return { from, to, from2: from, to2: to };
  });
  const cells = top.flatMap((cell) => (cell === undefined ? [] : [cell]));
  const above = headAbove(cells, spans, decoration) ?? [];
  const isClear = above.length > 0 && new Set(above).size === above.length;
  return [isClear ? above : top.map(() => ""), ...rows];
}

/**
 * The tags say which cells a row has, but not when one spans several rows or columns. A row with fewer cells than the others gets them by
 * where they stand; when that is not clear for every one of them, the table stays as it is printed.
 */
function tableOf(
  rows: readonly (readonly Cell[])[],
  rules: readonly Box[],
  decoration: readonly TextPiece[],
): PdfBlock | undefined {
  const filled = rows.filter((row) => row.some(({ text }) => text !== ""));
  const [top] = filled;
  if (top === undefined) return undefined;
  const all = filled.flatMap((row) => row.flatMap(({ pieces }) => pieces));
  const grids = gridsOf(rules)
    .filter(({ box: [x0, y0, x1, y1] }) =>
      all.some(({ x, y, end }) => x >= x0 && end <= x1 && y >= y0 && y <= y1),
    )
    .map((grid) => withoutHead(grid, all, decoration));
  const open = grids.find(({ merged }) => merged !== null);
  // Lines that leave a side of a cell open: they and the tags have to agree about every cell.
  if (open !== undefined) {
    const drawn = mergedTable(filled, open);
    if (drawn === undefined) return { kind: "printed", lines: printed(filled) };
    return { kind: "table", rows: writtenOf(drawn, open.xs, decoration) };
  }
  // Lines around groups of rows: a name may belong to all of its group, and nothing says so.
  const heights = grids.map(({ ys }) => ys.length - 1);
  if (heights.length === 1 && !heights.includes(filled.length) && !heights.includes(rows.length))
    return { kind: "printed", lines: printed(filled) };
  const width = Math.max(...filled.map((row) => row.length));
  const whole = filled.filter((row) => row.length === width);
  const spans = Array.from({ length: width }, (_, at) =>
    extentOf(whole.map((row) => row[at]?.pieces ?? [])),
  );
  const table: string[][] = [];
  /** The cells each text of a row comes from. */
  const sources: (readonly (Cell | undefined)[])[] = [];
  let above: readonly (Cell | undefined)[] = [];
  const inPlace: (readonly (Cell | undefined)[])[] = [];
  for (const row of filled) {
    const placed = row.length === width ? row : placedIn(spans, row);
    if (placed === undefined || !isInPlace(placed, spans, filled.length))
      return { kind: "printed", lines: printed(filled) };
    inPlace.push(placed);
    const texts: string[] = [];
    for (const [at, cell] of placed.entries()) {
      if (cell !== undefined) {
        texts.push(cell.text);
        continue;
      }
      // Empty, or part of the cell above or on the left: only the missing line between the two says so.
      const from = above[at];
      const isBelow = from !== undefined && isOpen(from.pieces, placed, spans[at] as Span, rules);
      if (isBelow || (at > 0 && isOpenBehind(placed, at, spans, rules)))
        return { kind: "printed", lines: printed(filled) };
      texts.push("");
    }
    table.push(texts);
    above = placed.map((cell, at) => cell ?? above[at]);
    sources.push(above);
  }
  if (!top.some(({ isHead }) => isHead)) {
    // A page that goes on with a table begins with a row like any other.
    const own = runsOf(top.flatMap(({ pieces }) => pieces));
    const others = runsOf(filled.slice(1).flatMap((row) => row.flatMap(({ pieces }) => pieces)));
    // Above empty rows it is one; alone on a page it is the last of a table that began before.
    const isHead = isProven(own, others) || (others.length === 0 && rows.length > 1);
    const head =
      headAbove(top, spans, decoration) ??
      (isHead ? undefined : Array.from({ length: width }, () => ""));
    if (head !== undefined) {
      table.unshift(head);
      sources.unshift([]);
    }
  }
  const parts = spans.map((_, at) => partsBelowHead(inPlace, at));
  // A cell over several columns, "entfällt" below yes and no: the tags do not say so. Between the two it looks like a third one.
  if (parts.some((own) => own === undefined || own.length > 2))
    return { kind: "printed", lines: printed(filled) };
  if (!parts.some((own) => (own?.length ?? 0) > 1)) return { kind: "table", rows: table };
  const split = table.map((texts, row) =>
    texts.flatMap((text, at) => {
      const own = parts[at] ?? [];
      if (own.length < 2) return [text];
      // The head stands above all of its columns.
      if (row === 0)
        return own.map((_, one) => (one === 0 || text === "" ? text : `${text} (${one + 1})`));
      const [x, end] = edgesOf(sources[row]?.[at]?.pieces ?? []);
      return own.map(({ from, to }) => (x < to && end > from ? text : ""));
    }),
  );
  return { kind: "table", rows: split, isDoubtful: true };
}

/**
 * Where the texts below a head leave an empty strip between them: browsers do not tag an empty cell, so "yes" on the left and "no" on the right have the same
 * place in their rows. `undefined`: the short ones leave one, and a longer one closes it.
 */
function partsBelowHead(
  rows: readonly (readonly (Cell | undefined)[])[],
  column: number,
): readonly Part[] | undefined {
  const [first, ...others] = rows;
  const isHead = first?.[column]?.isHead === true;
  const cells = (isHead ? others : rows).flatMap((row) => {
    const pieces = row[column]?.pieces ?? [];
    return pieces.length === 0 ? [] : [{ edges: edgesOf(pieces), size: pieces[0]?.size ?? 0 }];
  });
  return partsOf(cells);
}

/** The head of a table that goes on from the page before: decoration in the line right above it, with a text in more than one column. */
function headAbove(
  top: readonly Cell[],
  spans: readonly Span[],
  decoration: readonly TextPiece[],
): string[] | undefined {
  const own = top.flatMap(({ pieces }) => pieces);
  const upper = Math.max(...own.map(({ y }) => y));
  const size = Math.max(...own.map((piece) => piece.size));
  const line = decoration.filter(({ y }) => y > upper + 0.5 * size && y < upper + 4 * size);
  const cells = spans.map((span) =>
    line.filter(({ x, end }) => x < span.to + 1 && end > span.from - 1),
  );
  // Each text above one column only, or it is a title.
  const isClear =
    cells.filter((cell) => cell.length > 0).length > 1 &&
    cells.reduce((sum, cell) => sum + cell.length, 0) === line.length;
  return isClear ? cells.map(textOf) : undefined;
}

/** From where to where the texts of a column reach. The two outermost of each side tell what remains without one of them. */
interface Span {
  readonly from: number;
  readonly to: number;
  readonly from2: number;
  readonly to2: number;
}

const edgesOf = (pieces: readonly TextPiece[]): readonly [number, number] => [
  Math.min(...pieces.map(({ x }) => x)),
  Math.max(...pieces.map(({ end }) => end)),
];

function extentOf(cells: readonly (readonly TextPiece[])[]): Span {
  let [from, to, from2, to2] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const cell of cells) {
    if (cell.length === 0) continue;
    const [x, end] = edgesOf(cell);
    if (x < from) [from, from2] = [x, from];
    else from2 = Math.min(from2, x);
    if (end > to) [to, to2] = [end, to];
    else to2 = Math.max(to2, end);
  }
  return { from, to, from2, to2 };
}

/**
 * Whether each text of a row stands above or below the other texts of its column. The tags of a merged cell are only missing, so two rows
 * with the same number of cells may mean different columns.
 */
function isInPlace(
  row: readonly (Cell | undefined)[],
  spans: readonly Span[],
  rows: number,
): boolean {
  if (rows < 2) return true;
  return row.every((cell, at) => {
    const span = spans[at];
    if (cell === undefined || cell.pieces.length === 0 || span === undefined) return true;
    const [x, end] = edgesOf(cell.pieces);
    const from = x === span.from ? span.from2 : span.from;
    const to = end === span.to ? span.to2 : span.to;
    // Alone in its column it contradicts nothing.
    return from > to || (x < to + 1 && end > from - 1);
  });
}

/** Each cell of a short row in the one column whose texts stand above or below it. */
function placedIn(
  spans: readonly Span[],
  row: readonly Cell[],
): readonly (Cell | undefined)[] | undefined {
  const placed: (Cell | undefined)[] = spans.map(() => undefined);
  let next = 0;
  for (const cell of row) {
    if (cell.pieces.length === 0) continue;
    const [from, to] = edgesOf(cell.pieces);
    const under = spans.flatMap((span, at) => (span.from < to && span.to > from ? [at] : []));
    const [column] = under;
    if (under.length !== 1 || column === undefined || column < next) return undefined;
    placed[column] = cell;
    next = column + 1;
  }
  return placed;
}

const filledOf = (row: readonly (Cell | undefined)[]): readonly (readonly TextPiece[])[] =>
  row.flatMap((cell) => (cell === undefined || cell.pieces.length === 0 ? [] : [cell.pieces]));

/** Whether no line is drawn between the cell above and this row, while there is one in another column. */
function isOpen(
  above: readonly TextPiece[],
  row: readonly (Cell | undefined)[],
  column: Span,
  rules: readonly Box[],
): boolean {
  const own = filledOf(row).flat();
  if (above.length === 0 || own.length === 0) return false;
  const lower = Math.max(...own.map(({ y, size }) => y + size));
  const [bottom, top] = [lower - 2, lower + 14];
  const levels = rules.filter(
    ([x0, y0, x1, y1]) => y1 - y0 < 2 && x1 - x0 > 4 && y0 > bottom && y1 < top,
  );
  const isAt = (from: number, to: number) => levels.some(([x0, , x1]) => x0 < to && x1 > from);
  return filledOf(row).some((cell) => isAt(...edgesOf(cell))) && !isAt(column.from, column.to);
}

/** Whether no line is drawn between the empty place `at` and the cell on its left, while one is drawn between other cells of the row. */
function isOpenBehind(
  row: readonly (Cell | undefined)[],
  at: number,
  spans: readonly Span[],
  rules: readonly Box[],
): boolean {
  const own = filledOf(row).flat();
  if (own.length === 0) return false;
  const middle = Math.max(...own.map(({ y, size }) => y + 0.3 * size));
  const uprights = rules.filter(
    ([x0, y0, x1, y1]) => x1 - x0 < 2 && y1 - y0 > 4 && y0 < middle && y1 > middle,
  );
  const isParted = (left: number) => {
    const [before, behind] = [spans[left], spans[left + 1]];
    return (
      before !== undefined &&
      behind !== undefined &&
      uprights.some(
        ([x]) => x > before.from && x < behind.to && x > before.to - 1 && x < behind.from + 1,
      )
    );
  };
  return !isParted(at - 1) && spans.some((_, left) => left !== at - 1 && isParted(left));
}

/**
 * The lines of a table as they stand on the page. Not each cell in one line: a long one would push what stands behind it below another head. And cell by cell,
 * however close they stand: the tags say where one ends.
 */
function printed(rows: readonly (readonly Cell[])[]): string[] {
  const texts = rows.flatMap((row) =>
    row.flatMap(({ pieces }) =>
      linesOf(runsOf(pieces)).flatMap((line) => {
        const [first, last] = [line[0], line.at(-1)];
        if (first === undefined || last === undefined) return [];
        const text = line.map((run) => run.text.trim()).join("  ");
        return [{ text, x: first.x, end: last.end, y: first.y, size: first.size }];
      }),
    ),
  );
  const lines: (typeof texts)[] = [];
  for (const text of texts.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.at(-1);
    const [first] = line ?? [];
    if (first !== undefined && first.y - text.y < 0.5 * Math.min(first.size, text.size))
      line?.push(text);
    else lines.push([text]);
  }
  return asPrinted(lines.map((line) => line.sort((a, b) => a.x - b.x))).filter(
    (line) => line !== "",
  );
}
