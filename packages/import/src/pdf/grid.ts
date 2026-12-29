import { areHalves, joinLines, linesOf, type PdfBlock, type Run } from "./blocks";
import type { Box } from "./drawing";

// Tables without tags, and only those whose every cell is closed by drawn lines on all four sides: there a text lies inside one cell or it does not. A cell
// over several rows or columns, a row that may hold two, a text across a line: any of it, and the table stays as it is printed. Whoever loosens this brings
// back a value beside a name it does not belong to; four reviews have found a new way each time.

/** Lines closer than this many points are one: borders of two cells beside each other, double lines. */
const SAME = 2.5;
/** A page with more lines is a drawing. */
const LINES_MAX = 4000;
const CELLS_MAX = 20_000;
/** Level lines that go on for so many points beyond the last upright one lead to another column, which nothing closes there. */
const BEYOND = 10;

/** A drawn table: where it stands, and how its texts become one. */
export interface Grid {
  readonly box: Box;
  /** `undefined`: not every cell is closed, or a text crosses a line. `null`: there is hardly any text in it. */
  read(runs: readonly Run[]): PdfBlock | undefined | null;
  /** The upright lines from left to right, and the level ones from top to bottom. */
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  /**
   * For each place of each row the number of its cell, when some cells span several places: a rectangle with lines on all sides and not a piece of a line in
   * it. `null`: no cell spans anything. `undefined`: that cannot be said.
   */
  readonly merged: readonly (readonly number[])[] | null | undefined;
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

/** Whether any piece of a line stands there. */
const isTouched = (lines: readonly Line[], at: number, from: number, to: number): boolean =>
  lines.some(
    (line) => Math.abs(line.at - at) <= SAME && line.from < to - SAME && line.to > from + SAME,
  );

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

/** A strip of a column with texts in it. */
export interface Part {
  readonly from: number;
  readonly to: number;
}

/**
 * The strips the texts of a column stand in: one, or several when an empty one lies between them, such as "yes" on the left and "no" on the right.
 * `undefined`: the short ones leave one, and a longer one closes it.
 */
export function partsOf(
  cells: { readonly edges: readonly [number, number]; readonly size: number }[],
): Part[] | undefined {
  let parts: Part[] = [];
  let most = 0;
  // The shortest first: what they say is said, whatever comes behind them.
  const byLength = cells.sort((a, b) => a.edges[1] - a.edges[0] - (b.edges[1] - b.edges[0]));
  for (const { edges, size } of byLength) {
    const near = parts.filter(
      ({ from, to }) => edges[0] <= to + 0.9 * size && edges[1] >= from - 0.9 * size,
    );
    parts = [
      ...parts.filter((part) => !near.includes(part)),
      {
        from: Math.min(edges[0], ...near.map(({ from }) => from)),
        to: Math.max(edges[1], ...near.map(({ to }) => to)),
      },
    ];
    most = Math.max(most, parts.length);
  }
  return parts.length < most ? undefined : parts.sort((a, b) => a.from - b.from);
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

  // Two neighbours without a line between them are one cell, or two of which nobody can say anything.
  let isClosed = true;
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++)
      if ((column > 0 && !isDrawn.left(row, column)) || (row > 0 && !isDrawn.above(row, column)))
        isClosed = false;
  // A table wider than the page, or without lines at its sides: its level lines say how far it goes.
  const levelsAt = ys.map((y) => drawn.filter((line) => Math.abs(line.at - y) <= SAME));
  const reach = (edge: number, side: "from" | "to") => {
    const far = levelsAt.flatMap((lines) => {
      const all = lines.map((line) => line[side]);
      if (all.length === 0) return [];
      const last = side === "from" ? Math.min(...all) : Math.max(...all);
      return Math.abs(last - edge) > BEYOND && last < edge === (side === "from") ? [last] : [];
    });
    if (far.length <= ys.length / 2) return edge;
    return side === "from" ? Math.min(...far) : Math.max(...far);
  };
  const [first, last] = [at(xs, 0), at(xs, columns)];
  const box: Box = [reach(first, "from"), at(ys, rows), reach(last, "to"), at(ys, 0)];
  const isInside = ({ x, end }: Run) => x > first - SAME && end < last + SAME;
  const isOpen = {
    left: (row: number, column: number) =>
      !isTouched(uprights, at(xs, column), at(ys, row + 1), at(ys, row)),
    above: (row: number, column: number) =>
      !isTouched(levels, at(ys, row), at(xs, column), at(xs, column + 1)),
  };
  return {
    ...{ box, xs, ys },
    merged: isClosed ? null : mergedOf(rows, columns, isDrawn, isOpen),
    read: (runs) =>
      runs.length < 2
        ? null
        : isClosed && runs.every(isInside)
          ? readGrid(runs, xs, ys)
          : undefined,
  };
}

interface Sides {
  left(row: number, column: number): boolean;
  above(row: number, column: number): boolean;
}

/** The number of its cell for each place, or `undefined` when one of them is no rectangle with lines around it and none in it. */
function mergedOf(
  rows: number,
  columns: number,
  isDrawn: Sides,
  isOpen: Sides,
): number[][] | undefined {
  const cells: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => -1),
  );
  let count = 0;
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      if (cells[row]?.[column] !== -1) continue;
      let [bottom, right] = [row + 1, column + 1];
      while (right < columns && isOpen.left(row, right)) right++;
      while (bottom < rows && isOpen.above(bottom, column)) bottom++;
      for (let y = row; y < bottom; y++)
        for (let x = column; x < right; x++) {
          const own = cells[y] as number[];
          if (own[x] !== -1) return undefined;
          own[x] = count;
          const isLeftRight = x === column ? isDrawn.left(y, x) : isOpen.left(y, x);
          const isAboveRight = y === row ? isDrawn.above(y, x) : isOpen.above(y, x);
          if (!isLeftRight || !isAboveRight) return undefined;
        }
      count++;
    }
  return cells;
}

function readGrid(
  runs: readonly Run[],
  xs: readonly number[],
  ys: readonly number[],
): PdfBlock | undefined {
  const cells: Run[][][] = ys.slice(1).map(() => xs.slice(1).map(() => []));
  for (const run of runs) {
    const y = run.y + 0.3 * run.size;
    const row = ys.findIndex((from, at) => y <= from && y > (ys[at + 1] ?? Infinity));
    const columnAt = (x: number) =>
      xs.findIndex((from, at) => x >= from && x < (xs[at + 1] ?? -Infinity));
    const [first, last] = [columnAt(run.x + 0.5), columnAt(run.end - 0.5)];
    const cell = cells[row]?.[first];
    if (cell === undefined || first !== last) return undefined;
    cell.push(run);
  }
  if (cells.some((row) => mayBeSeveral(row, xs))) return undefined;
  // "Yes" on the left and "no" on the right below one head are two columns, and no line says so.
  const isOne = xs.slice(1).every((_, at) => {
    const texts = cells.slice(1).flatMap(({ [at]: own = [] }) => {
      if (own.length === 0) return [];
      const edges = [Math.min(...own.map(({ x }) => x)), Math.max(...own.map(({ end }) => end))];
      return [{ edges: edges as [number, number], size: own[0]?.size ?? 0 }];
    });
    return texts.length === 0 || partsOf(texts)?.length === 1;
  });
  if (!isOne) return undefined;
  const written = cells.map((row) =>
    row.map((own) =>
      linesOf(own)
        .map((line) => line.map(({ text }) => text.replace(/\s+/g, " ").trim()).join("  "))
        .reduce(joinLines, ""),
    ),
  );
  // A head is what the file writes as one. A page that goes on with a table begins with a row like any other.
  const [head = [], ...others] = cells;
  const isHead = isProven(head.flat(), others.flat(2));
  return { kind: "table", rows: isHead ? written : [head.map(() => ""), ...written] };
}

/**
 * Whether a drawn row may hold several: nobody can say then which value belongs to which name. Lines drawn around groups of rows look the same as those around
 * single ones, and a missing value leaves no trace. So a cell with several lines is one text only when that is proven, and the values of a row stand level.
 */
function mayBeSeveral(row: readonly (readonly Run[])[], xs: readonly number[]): boolean {
  const cells = row.map((own) => linesOf([...own].sort((a, b) => b.y - a.y)));
  const single = cells.flatMap((lines) => (lines.length === 1 ? [lines[0]?.[0] as Run] : []));
  if (single.some((run) => Math.abs(run.y - (single[0]?.y ?? 0)) > 0.5 * run.size)) return true;
  return cells.some((lines, at) => {
    if (lines.length < 2) return false;
    const steps = lines.slice(1).map((line, one) => (lines[one]?.[0]?.y ?? 0) - (line[0]?.y ?? 0));
    if (Math.max(...steps) > 1.6 * Math.min(...steps)) return true;
    const [left, right] = [xs[at] ?? 0, xs[at + 1] ?? 0];
    const runs = lines.flat();
    const space = Math.min(...runs.map(({ x }) => x - left), ...runs.map(({ end }) => right - end));
    return !isOneText(lines, right - left - 2 * Math.max(0, space));
  });
}

/**
 * Words no entry of a table ends with, German and English, in small letters only: "Pumpe A" and "Pumpe B" are two. "Ventil zu", "Motor aus", "Druck von" and
 * "Druck bis" are whole entries, too.
 */
const GOES_ON =
  /(?:^|\s)(?:und|oder|der|die|das|den|dem|des|eine|einen|einem|einer|eines|im|am|beim|bei|mit|vom|zum|zur|f\u00fcr|fuer|als|wie|sowie|dass|wenn|the|of|and|or|with|for)$/;

/**
 * Whether lines below each other are one text that goes on: no line has room for the first word of the next one, and its words say at every end that more
 * comes. A small first letter alone says nothing ("Lampe blinkt", and below it "aus"); it counts only beside an end that is certain.
 */
function isOneText(lines: readonly (readonly Run[])[], width: number): boolean {
  if (!areWrapped(lines, width)) return false;
  const texts = lines.map((line) => line.map(({ text }) => text.trim()).join(" "));
  const ends = texts.slice(1).map((next, at) => {
    const before = texts[at] ?? "";
    // "24V-" above "PE" are two entries, "Sicherheits-" above "ventil" is one.
    const isCut =
      /\p{Ll}[-\u2010]$/u.test(before) && /^\p{Ll}/u.test(next) && !areHalves(before, next);
    if (isCut || GOES_ON.test(before)) return "certain";
    return before.split(/\s+/).length > 2 && /^\p{Ll}+(?![\p{L}\d_-])/u.test(next)
      ? "likely"
      : "no";
  });
  return ends.includes("certain") && !ends.includes("no");
}

/** Whether each line ends where the first word of the next one has no room in `width`. */
function areWrapped(lines: readonly (readonly Run[])[], width: number): boolean {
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
    (others.length > 0 && head.every((run) => run.size > 1.05 * size))
  );
}
