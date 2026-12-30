import { linesOf, type PdfBlock, type Run } from "./blocks";
import type { Box, PageDrawing, TextPiece } from "./drawing";
import { gridsOf } from "./grid";

// Text that does not run from left to right: a note in the margin, a stamp, and whole tables that somebody has turned because they are wide. What is turned by a
// quarter or a half is read like any page, turned back.

/** A page as it looks when it is turned back. */
interface Turned {
  readonly pieces: readonly TextPiece[];
  readonly width: number;
  readonly rules: readonly Box[];
}

/** From the lower to the upper edge, upside down, from the upper to the lower one. */
const WAYS = ["up", "back", "down"] as const;
type Way = (typeof WAYS)[number];

/** Turned lines from which on they may be the heads of columns, or labels: a note or a stamp has fewer. */
const MANY = 3;
/** So many points around them other text is near. */
const NEAR = 30;

const wayOf = ({ along }: TextPiece): Way | undefined => {
  if (along === undefined) return undefined;
  const [[x0, y0], [x1, y1]] = along;
  const [across, up] = [x1 - x0, y1 - y0];
  const least = 0.02 * Math.hypot(across, up);
  if (Math.abs(across) <= least) return up > 0 ? "up" : up < 0 ? "down" : undefined;
  return Math.abs(up) <= least && across < 0 ? "back" : undefined;
};

/** The page turned so that text that goes `way` runs from left to right. */
function turnedBack(
  pieces: readonly TextPiece[],
  { width, height, rules }: PageDrawing,
  way: Way,
): Turned {
  const place = ([x, y]: readonly [number, number]): readonly [number, number] =>
    way === "up" ? [y, width - x] : way === "down" ? [height - y, x] : [width - x, height - y];
  return {
    width: way === "back" ? width : height,
    pieces: pieces.flatMap(({ along, ...piece }) => {
      if (along === undefined) return [];
      const [[x, y], [end]] = [place(along[0]), place(along[1])];
      return [{ ...piece, x, end, y, turned: false }];
    }),
    rules: rules.map(([x0, y0, x1, y1]) => {
      const [[a, b], [c, d]] = [place([x0, y0]), place([x1, y1])];
      return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
    }),
  };
}

const boxOf = (pieces: readonly TextPiece[]): Box => [
  Math.min(...pieces.map(({ along, x }) => Math.min(x, along?.[0][0] ?? x, along?.[1][0] ?? x))),
  Math.min(...pieces.map(({ along, y }) => Math.min(y, along?.[0][1] ?? y, along?.[1][1] ?? y))),
  Math.max(
    ...pieces.map(({ along, end }) => Math.max(end, along?.[0][0] ?? end, along?.[1][0] ?? end)),
  ),
  Math.max(...pieces.map(({ along, y }) => Math.max(y, along?.[0][1] ?? y, along?.[1][1] ?? y))),
];

/**
 * The blocks of what is turned. `read` reads a page by its positions, `runsOf` makes its runs. Turned texts beside straight ones in one table are the heads of its
 * columns: which one stands above which value is lost, so they are doubtful, and so are many turned texts among others that are no table themselves.
 */
export function blocksOfTurned(
  drawing: PageDrawing,
  pieces: readonly TextPiece[],
  straight: readonly TextPiece[],
  runsOf: (pieces: readonly TextPiece[]) => readonly Run[],
  read: (runs: readonly Run[], width: number, rules: readonly Box[]) => readonly PdfBlock[],
): PdfBlock[] {
  if (pieces.length === 0) return [];
  const isIn = ([x0, y0, x1, y1]: Box, [a, b, c, d]: Box) => {
    const [x, y] = [(a + c) / 2, (b + d) / 2];
    return x > x0 && x < x1 && y > y0 && y < y1;
  };
  const shared = gridsOf(drawing.rules).flatMap(({ box }) =>
    straight.some((piece) => isIn(box, boxOf([piece]))) ? [box] : [],
  );
  const blocks: PdfBlock[] = [];
  const loose: PdfBlock[] = [];
  const own = new Map<Way, TextPiece[]>();
  for (const piece of pieces) {
    const way = wayOf(piece);
    const isHead = shared.some((box) => isIn(box, boxOf([piece])));
    if (way !== undefined && !isHead) own.set(way, [...(own.get(way) ?? []), piece]);
    else {
      const text = piece.text.replace(/\s+/g, " ").trim();
      loose.push({ kind: "paragraph", text, ...(isHead ? { isDoubtful: true } : {}) });
    }
  }
  for (const way of WAYS) {
    const some = own.get(way);
    if (some === undefined) continue;
    const page = turnedBack(some, drawing, way);
    const runs = runsOf(page.pieces);
    const found = read(runs, page.width, page.rules);
    const [x0, y0, x1, y1] = boxOf(some);
    const around: Box = [x0 - NEAR, y0 - NEAR, x1 + NEAR, y1 + NEAR];
    const isAmong = straight.some((piece) => isIn(around, boxOf([piece])));
    const isTable = found.some(({ kind }) => kind === "table" || kind === "printed");
    const isDoubtful = !isTable && isAmong && linesOf(runs).length >= MANY;
    blocks.push(...found.map((block) => (isDoubtful ? { ...block, isDoubtful } : block)));
  }
  return [...blocks, ...loose];
}
