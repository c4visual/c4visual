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

/** Turned lines from which on they may be a table, or the heads of columns: a note, a stamp or the names of two axes are fewer. */
const MANY = 3;
/** More turned pieces than this on one page are a drawing, and each stands for itself. */
const PIECES_MAX = 2500;
/** A text wider than so many sizes of its letters is no value of a column with a turned head. */
const SHORT = 8;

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

const boxOf = ({ along, x, end, y }: TextPiece): Box => {
  const [[x0, y0], [x1, y1]] = along ?? [
    [x, y],
    [end, y],
  ];
  return [Math.min(x, x0, x1), Math.min(y, y0, y1), Math.max(end, x0, x1), Math.max(y, y0, y1)];
};

const asParagraph = ({ text }: Pick<TextPiece, "text">): PdfBlock => ({
  kind: "paragraph",
  text: text.replace(/\s+/g, " ").trim(),
});

/**
 * The blocks of what is turned. `read` reads a page by its positions, `runsOf` makes its runs. Turned texts in a drawn table with straight ones, or above and below
 * such, are the heads of its columns: which one belongs to which value is lost, so they are doubtful.
 */
export function blocksOfTurned(
  drawing: PageDrawing,
  pieces: readonly TextPiece[],
  straight: readonly TextPiece[],
  runsOf: (pieces: readonly TextPiece[]) => readonly Run[],
  read: (runs: readonly Run[], width: number, rules: readonly Box[]) => readonly PdfBlock[],
): PdfBlock[] {
  if (pieces.length === 0) return [];
  if (pieces.length > PIECES_MAX) return pieces.map(asParagraph);
  const isIn = ([x0, y0, x1, y1]: Box, [a, b, c, d]: Box) => {
    const [x, y] = [(a + c) / 2, (b + d) / 2];
    return x > x0 && x < x1 && y > y0 && y < y1;
  };
  const shared = gridsOf(drawing.rules).flatMap(({ box }) =>
    straight.some((piece) => isIn(box, boxOf(piece))) ? [box] : [],
  );
  const blocks: PdfBlock[] = [];
  const loose: PdfBlock[] = [];
  const own = new Map<Way, TextPiece[]>();
  for (const piece of pieces) {
    const way = wayOf(piece);
    const isHead = shared.some((box) => isIn(box, boxOf(piece)));
    if (way === undefined || isHead)
      loose.push({ ...asParagraph(piece), ...(isHead ? { isDoubtful: true } : {}) });
    else if (own.has(way)) own.get(way)?.push(piece);
    else own.set(way, [piece]);
  }
  /** Short straight texts, as the values of a table are. */
  const values = straight.filter(({ x, end, size }) => end - x < SHORT * size);
  const isAboveValue = (piece: TextPiece) => {
    const [x0, , x1] = boxOf(piece);
    return values.some(({ x, end }) => x < x1 + 0.5 * piece.size && end > x0 - 0.5 * piece.size);
  };
  for (const way of WAYS) {
    const some = own.get(way);
    if (some === undefined) continue;
    const page = turnedBack(some, drawing, way);
    const lines = linesOf(runsOf(page.pieces));
    if (lines.length < MANY && lines.every((line) => line.length < MANY)) {
      for (const run of lines.flat()) loose.push(asParagraph(run));
      continue;
    }
    const found = read(lines.flat(), page.width, page.rules).map((block) =>
      // How large a stamp is written says nothing about the text beside it.
      block.kind === "heading" && straight.length > 0 ? asParagraph(block) : block,
    );
    const isTable = found.some(({ kind }) => kind === "table" || kind === "printed");
    const isDoubtful = !isTable && way !== "back" && some.filter(isAboveValue).length >= MANY;
    for (const block of found) blocks.push(isDoubtful ? { ...block, isDoubtful } : block);
  }
  return [...blocks, ...loose];
}
