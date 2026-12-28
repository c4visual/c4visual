import { joinLines, linesOf, type PdfBlock, type Run } from "./blocks";
import type { Box } from "./drawing";

// Tables whose lines are drawn. Nothing has to be guessed here: the lines say where each cell begins and ends, also one that spans several, and a text
// lies inside one cell or it does not.

/** Lines closer than this many points are one: borders of two cells beside each other, double lines. */
const SAME = 2.5;
/** A page with more lines is a drawing. */
const LINES_MAX = 4000;
const CELLS_MAX = 20_000;

/** A drawn table: where it stands, and how its texts become one. */
export interface Grid {
  readonly box: Box;
  /** `undefined`: a text crosses a line. `null`: there is hardly any text in it. */
  read(runs: readonly Run[]): PdfBlock | undefined | null;
}

/** A line, level or upright: where it stands, and from where to where it goes. */
interface Line {
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

const isUpright = ([x0, y0, x1, y1]: Box) => x1 - x0 < 2 && y1 - y0 > 2;
const isLevel = ([x0, y0, x1, y1]: Box) => y1 - y0 < 2 && x1 - x0 > 2;

/** The places where lines stand, each once, rising. */
function placesOf(lines: readonly Line[]): number[] {
  const places: number[] = [];
  for (const at of lines.map((line) => line.at).sort((a, b) => a - b))
    if (places.length === 0 || at - (places.at(-1) as number) > SAME) places.push(at);
  return places;
}

/** Whether lines at one place cover all of a stretch. */
function covers(lines: readonly Line[], at: number, from: number, to: number): boolean {
  let done = from;
  for (const line of lines) {
    if (Math.abs(line.at - at) > SAME || line.to <= done) continue;
    if (line.from > done + SAME) break;
    done = line.to;
  }
  return done >= to - SAME;
}

/** The drawn tables of a page. */
export function gridsOf(rules: readonly Box[]): Grid[] {
  if (rules.length > LINES_MAX) return [];
  const boxes = rules.filter((rule) => isUpright(rule) || isLevel(rule));
  return groupsOf(boxes).flatMap((group) => {
    const byStart = (a: Line, b: Line) => a.from - b.from;
    const uprights = group
      .filter(isUpright)
      .map(([x0, y0, x1, y1]) => ({ at: (x0 + x1) / 2, from: y0, to: y1 }))
      .sort(byStart);
    const levels = group
      .filter(isLevel)
      .map(([x0, y0, x1, y1]) => ({ at: (y0 + y1) / 2, from: x0, to: x1 }))
      .sort(byStart);
    const grid = gridOf(uprights, levels);
    return grid === undefined ? [] : [grid];
  });
}

/** Lines that touch each other. */
function groupsOf(boxes: readonly Box[]): Box[][] {
  const group = boxes.map((_, at) => at);
  const rootOf = (at: number): number => {
    let root = at;
    while (group[root] !== root) root = group[root] as number;
    group[at] = root;
    return root;
  };
  // From left to right, each compared with those that still reach it.
  const order = boxes.map((box, at) => ({ box, at })).sort((a, b) => a.box[0] - b.box[0]);
  let open: typeof order = [];
  for (const one of order) {
    open = open.filter(({ box }) => box[2] + SAME >= one.box[0]);
    for (const { box, at } of open)
      if (box[1] <= one.box[3] + SAME && one.box[1] <= box[3] + SAME)
        group[rootOf(one.at)] = rootOf(at);
    open.push(one);
  }
  const all = new Map<number, Box[]>();
  for (const [at, box] of boxes.entries()) {
    const root = rootOf(at);
    all.set(root, [...(all.get(root) ?? []), box]);
  }
  return [...all.values()];
}

function gridOf(uprights: readonly Line[], drawn: readonly Line[]): Grid | undefined {
  const xs = placesOf(uprights);
  const [left, right] = [xs[0] ?? 0, xs.at(-1) ?? 0];
  // Where the page ends in the middle of a row, the upright lines end together without a level one.
  const ends = (side: "from" | "to") => {
    const own = xs.map((x) => {
      const all = uprights
        .filter((line) => Math.abs(line.at - x) <= SAME)
        .map((line) => line[side]);
      return side === "from" ? Math.min(...all) : Math.max(...all);
    });
    const [least, most] = [Math.min(...own), Math.max(...own)];
    return most - least < SAME ? [{ at: least, from: left, to: right }] : [];
  };
  const levels = [...drawn, ...ends("from"), ...ends("to")].sort((a, b) => a.from - b.from);
  // From top to bottom, as the rows are read.
  const ys = placesOf(levels).reverse();
  const [columns, rows] = [xs.length - 1, ys.length - 1];
  if (columns < 2 || rows < 2 || columns * rows > CELLS_MAX) return undefined;
  const at = (all: readonly number[], index: number) => all[index] as number;
  const isDrawn = {
    /** On the left of a column, along a row. */
    left: (row: number, column: number) =>
      covers(uprights, at(xs, column), at(ys, row + 1), at(ys, row)),
    /** Above a row, along a column. */
    above: (row: number, column: number) =>
      covers(levels, at(ys, row), at(xs, column), at(xs, column + 1)),
  };
  // Open at one side it is a drawing, or a table that only looks like this one.
  for (let row = 0; row < rows; row++)
    if (!isDrawn.left(row, 0) || !isDrawn.left(row, columns)) return undefined;
  for (let column = 0; column < columns; column++)
    if (!isDrawn.above(0, column) || !isDrawn.above(rows, column)) return undefined;

  // Two neighbours without a line between them are one cell.
  const cells: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => -1),
  );
  const spans: { readonly row: number; readonly column: number; down: number; across: number }[] =
    [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (at(cells[row] as number[], column) !== -1) continue;
      let across = 1;
      while (column + across < columns && !isDrawn.left(row, column + across)) across++;
      let down = 1;
      while (row + down < rows && !isDrawn.above(row + down, column)) down++;
      for (let a = 0; a < down; a++)
        for (let b = 0; b < across; b++) {
          // Not an upright box: whose text it holds, nobody can say.
          if (at(cells[row + a] as number[], column + b) !== -1) return undefined;
          if (b > 0 && isDrawn.left(row + a, column + b)) return undefined;
          if (a > 0 && isDrawn.above(row + a, column + b)) return undefined;
          (cells[row + a] as number[])[column + b] = spans.length;
        }
      spans.push({ row, column, down, across });
    }
  }
  const box: Box = [at(xs, 0), at(ys, rows), at(xs, columns), at(ys, 0)];
  return { box, read: (runs) => readGrid(runs, xs, ys, cells, spans.length) };
}

function readGrid(
  runs: readonly Run[],
  xs: readonly number[],
  ys: readonly number[],
  cells: readonly (readonly number[])[],
  count: number,
): PdfBlock | undefined | null {
  if (runs.length < 2) return null;
  const texts: Run[][] = Array.from({ length: count }, () => []);
  for (const run of runs) {
    const y = run.y + 0.3 * run.size;
    const row = ys.findIndex((_, at) => y <= (ys[at] as number) && y > (ys[at + 1] ?? Infinity));
    const columnAt = (x: number) =>
      xs.findIndex((from, at) => x >= from && x < (xs[at + 1] ?? -Infinity));
    const [first, last] = [columnAt(run.x + 0.5), columnAt(run.end - 0.5)];
    const cell = cells[row]?.[first];
    if (cell === undefined || cell !== cells[row]?.[last]) return undefined;
    texts[cell]?.push(run);
  }
  if (hasHiddenRows(cells, texts, xs)) return undefined;
  const written = texts.map((own) =>
    linesOf(own)
      .map((line) => line.map(({ text }) => text.replace(/\s+/g, " ").trim()).join("  "))
      .reduce(joinLines, ""),
  );
  const rows = cells.map((row) => row.map((cell) => written[cell] ?? ""));
  // A head is what the file writes as one. A page that goes on with a table begins with a row like any other.
  const head = new Set((cells[0] ?? []).flatMap((cell) => texts[cell] ?? []));
  const isHead = isProven(
    [...head],
    runs.filter((run) => !head.has(run)),
  );
  return { kind: "table", rows: isHead ? rows : [rows[0]?.map(() => "") ?? [], ...rows] };
}

/**
 * Whether a drawn row may hold several: nobody can say then which value belongs to which name. Lines drawn around groups of rows look the same as those around
 * single ones, and a missing value leaves no trace. So a cell with several lines is one text only when that is proven.
 */
function hasHiddenRows(
  cells: readonly (readonly number[])[],
  texts: readonly (readonly Run[])[],
  xs: readonly number[],
): boolean {
  return cells.some((row, at) => {
    // Values of one row stand level, whether at its top, middle or bottom. A cell that reaches over several rows stands where it likes.
    const heights = [...new Set(row)].flatMap((cell) => {
      const isTall = [cells[at - 1], cells[at + 1]].some((other) => other?.includes(cell));
      const own = texts[cell] ?? [];
      const [first] = own;
      return isTall || first === undefined || linesOf(own).length > 1 ? [] : [first];
    });
    if (heights.some((run) => Math.abs(run.y - (heights[0]?.y ?? 0)) > 0.5 * run.size)) return true;
    return [...new Set(row)].some((cell) => {
      const lines = linesOf([...(texts[cell] ?? [])].sort((a, b) => b.y - a.y));
      if (lines.length < 2) return false;
      const steps = lines.slice(1).map((line, at) => (lines[at]?.[0]?.y ?? 0) - (line[0]?.y ?? 0));
      if (Math.max(...steps) > 1.6 * Math.min(...steps)) return true;
      const [left, right] = [xs[row.indexOf(cell)] ?? 0, xs[row.lastIndexOf(cell) + 1] ?? 0];
      const runs = lines.flat();
      const space = Math.min(
        ...runs.map(({ x }) => x - left),
        ...runs.map(({ end }) => right - end),
      );
      return !isOneText(lines, right - left - 2 * Math.max(0, space));
    });
  });
}

/** Words no entry of a table ends with, German and English. "Ventil zu" and "Motor aus" are whole entries. */
const GOES_ON =
  /(?:^|\s)(?:und|oder|der|die|das|den|dem|des|eine|einen|einem|einer|eines|im|am|beim|bei|mit|von|vom|zum|zur|f\u00fcr|fuer|als|wie|bis|sowie|dass|wenn|the|a|of|and|or|with|for|from|by|to)$/i;

/**
 * Whether lines below each other are one text that goes on, by its words and by its room: no line has room for the first word of the next one, and at half of
 * the ends at least the words themselves say that more comes.
 */
export function isOneText(lines: readonly (readonly Run[])[], width: number): boolean {
  if (!areWrapped(lines, width)) return false;
  const texts = lines.map((line) => line.map(({ text }) => text.trim()).join(" "));
  // Where names are written small, a small letter says nothing.
  const startsLarge = !/^\p{Ll}/u.test(texts[0] ?? "");
  const proven = texts.slice(1).filter((next, at) => {
    const before = texts[at] ?? "";
    return (
      /[\p{L}\d][-\u2010]$|[,(/&+]$/u.test(before) ||
      GOES_ON.test(before) ||
      (startsLarge && /\s/.test(before) && /^\p{Ll}+(?![\p{L}\d_-])/u.test(next))
    );
  });
  return 2 * proven.length >= lines.length - 1;
}

/** Whether each line ends where the first word of the next one has no room in `width`. */
export function areWrapped(lines: readonly (readonly Run[])[], width: number): boolean {
  return lines.slice(1).every((line, at) => {
    const before = lines[at] ?? [];
    const [first] = line;
    if (first === undefined) return true;
    const word = first.text.trim().split(/\s+/)[0] ?? "";
    const wide = ((first.end - first.x) * word.length) / Math.max(1, first.text.length);
    const done = (before.at(-1)?.end ?? 0) - (before[0]?.x ?? 0);
    return done + 0.25 * first.size + wide > width - 1;
  });
}

/** Whether a line is written as a head: bold where the rows below are not, larger, or in another colour or on another ground. */
export function isProven(head: readonly Run[], others: readonly Run[]): boolean {
  if (head.length === 0) return false;
  const bold = others.filter((run) => run.bold).length;
  const size = Math.max(0, ...others.map((run) => run.size));
  const looks = new Set(head.map((run) => run.look));
  return (
    (looks.size === 1 && others.length > 0 && !others.some((run) => looks.has(run.look))) ||
    (head.every((run) => run.bold) && bold <= 0.5 * others.length) ||
    head.every((run) => run.size > 1.05 * size)
  );
}
