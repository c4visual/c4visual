import { itemOf, joinLines, linesOf, type PdfBlock, type Run } from "./blocks";
import type { Box } from "./drawing";

// Text with positions turned into headings, paragraphs, lists and tables, for files whose tags do not say what is what. Positions
// prove little. So a table is one only when all its cells are certain; otherwise its lines stay as they are printed: a table that is not
// recognised costs little, a value beside a name it does not belong to misleads. Measured in #658: no wrong cell in 165 rows.

/** What the sizes of the letters mean in one file. */
export interface Sizes {
  /** The size of the running text. */
  readonly body: number;
  /** The larger ones, the largest first: the levels of headings. */
  readonly headings: readonly number[];
}

/** How much larger than the running text a heading is. */
const LARGER = 1.12;
/** Two texts begin in one column when their left edges are closer than this, in points. */
const SAME_EDGE = 6;
/** Lines of one cell stand closer than two rows by at least this. */
const ROW_GAP = 1.22;

export function sizesOf(letters: ReadonlyMap<number, number>): Sizes {
  const all = [...letters].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const body = all[0]?.[0] ?? 10;
  return {
    body,
    headings: all
      .map(([size]) => size)
      .filter((size) => size > body * LARGER)
      .sort((a, b) => b - a),
  };
}

/** Counts the letters of each size, for {@link sizesOf}. */
export function countSizes(runs: readonly Run[], letters: Map<number, number>): void {
  for (const { size, text } of runs) {
    const step = Math.round(size * 2) / 2;
    letters.set(step, (letters.get(step) ?? 0) + text.length);
  }
}

const levelOf = (size: number, { headings }: Sizes): number => {
  const at = headings.findIndex((one) => size > one - 0.4);
  return at === -1 ? 4 : Math.min(at + 1, 4);
};

/** A picture of the page, by its place in the list of them. */
interface Placed {
  readonly box: Box;
  readonly at: number;
}

/** Columns in columns: a page has hardly more than eight beside each other. */
const COLUMNS_DEPTH = 3;

/** A page's runs in the order a person reads them, columns one after the other, with its pictures where they stand between the lines. */
export function blocksByPosition(
  runs: readonly Run[],
  width: number,
  sizes: Sizes,
  pictures: readonly Box[] = [],
): PdfBlock[] {
  const placed = pictures.map((box, at) => ({ box, at }));
  return region(runs, placed, [0, width], sizes, 0);
}

function region(
  runs: readonly Run[],
  pictures: readonly Placed[],
  [from, to]: readonly [number, number],
  sizes: Sizes,
  depth: number,
): PdfBlock[] {
  const middle = depth < COLUMNS_DEPTH ? gutter(runs, from, to) : undefined;
  if (middle === undefined) return withPictures(flow(runs, sizes), pictures);
  const sideOf = (x: number, end: number) =>
    x < middle - 3 ? (end > middle + 3 ? "across" : "left") : "right";
  // From top to bottom: what goes across the middle, a heading for example, ends the columns above it.
  const things = [
    ...runs.map((run) => ({ y: run.y, side: sideOf(run.x, run.end), run, picture: undefined })),
    ...pictures.map((picture) => ({
      y: picture.box[3],
      side: sideOf(picture.box[0], picture.box[2]),
      run: undefined,
      picture,
    })),
  ].sort((a, b) => b.y - a.y);
  const bands: (typeof things)[] = [];
  for (const thing of things) {
    const band = bands.at(-1);
    if (band?.[0] !== undefined && (band[0].side === "across") === (thing.side === "across"))
      band.push(thing);
    else bands.push([thing]);
  }
  return bands.flatMap((band) => {
    const part = (side: string, reach: readonly [number, number]) => {
      const own = band.filter((thing) => thing.side === side);
      return region(
        own.flatMap(({ run }) => (run === undefined ? [] : [run])),
        own.flatMap(({ picture }) => (picture === undefined ? [] : [picture])),
        reach,
        sizes,
        side === "across" ? COLUMNS_DEPTH : depth + 1,
      );
    };
    return band[0]?.side === "across"
      ? part("across", [from, to])
      : [...part("left", [from, middle]), ...part("right", [middle, to])];
  });
}

/** Puts each picture in front of the first block that begins below its upper edge. */
function withPictures(blocks: readonly PdfBlock[], pictures: readonly Placed[]): PdfBlock[] {
  const all = [...blocks];
  for (const { box, at } of [...pictures].sort((a, b) => b.box[3] - a.box[3])) {
    const place = all.findIndex(({ kind, y = 0 }) => kind !== "picture" && y < box[3]);
    all.splice(place === -1 ? all.length : place, 0, { kind: "picture", at });
  }
  return all;
}

/** Where two columns of a page part, or `undefined`: a strip nearly every line leaves empty, with running text on one side at least. */
function gutter(runs: readonly Run[], from: number, to: number): number | undefined {
  let best: number | undefined;
  let fewest = 0.15 * runs.length;
  if (runs.length < 12) return undefined;
  // In steps of the width, however wide the file says the page is.
  const step = (to - from) / 300;
  for (let at = 60; at <= 240; at++) {
    const x = from + at * step;
    const crossing = runs.filter((run) => run.x < x - 3 && run.end > x + 3).length;
    if (crossing > fewest || (crossing === fewest && best !== undefined)) continue;
    const left = runs.filter((run) => run.end <= x + 3);
    const right = runs.filter((run) => run.x >= x - 3 && run.end > x + 3);
    if (left.length <= 5 || right.length <= 5) continue;
    if (areColumns(linesOf(left), linesOf(right))) {
      best = x;
      fewest = crossing;
    }
  }
  return best;
}

const heightOf = (line: readonly Run[]) => line[0]?.y ?? 0;

/** The part of `lines` that stand level with one of `others`. */
function level(lines: readonly (readonly Run[])[], others: readonly (readonly Run[])[]): number {
  const heights = others.map(heightOf);
  const same = lines.filter((line) => heights.some((y) => Math.abs(y - heightOf(line)) < 2));
  return lines.length === 0 ? 0 : same.length / lines.length;
}

/** Whether two sides are columns to be read one after the other, and not the cells of one table. */
function areColumns(
  left: readonly (readonly Run[])[],
  right: readonly (readonly Run[])[],
): boolean {
  const rows = (lines: readonly (readonly Run[])[]) =>
    lines.filter((line) => line.length > 1 && !isProse(line));
  // Beside the last column of a table stand the other cells of its rows, not another text.
  const isText = (side: readonly (readonly Run[])[], other: readonly (readonly Run[])[]) =>
    wholeLines(side) > 2 && level(side, rows(other)) <= 0.4;
  const [isLeft, isRight] = [isText(left, right), isText(right, left)];
  if (isLeft && isRight) return true;
  // The first column of a table is hardly ever running text from edge to edge; its last one often is.
  if (isLeft && wholeLines(left) > 0.4 * left.length) return true;
  // One side only: the rows of a table begin level with a line of its text, a table in another column does so by chance.
  return (isLeft && level(right, left) < 0.7) || (isRight && level(left, right) < 0.7);
}

/** How many lines are running text from one edge to the other. */
function wholeLines(lines: readonly (readonly Run[])[]): number {
  const runs = lines.flat();
  const from = Math.min(...runs.map(({ x }) => x));
  const to = Math.max(...runs.map(({ end }) => end));
  return lines.filter(
    (line) => isProse(line) && (line.at(-1)?.end ?? 0) - (line[0]?.x ?? 0) > 0.72 * (to - from),
  ).length;
}

/** Whether every text of a line is as long as one of running text: several of them are lines of several columns. */
const isProse = (line: readonly Run[]): boolean => line.every(({ text }) => text.length > 24);

function flow(runs: readonly Run[], sizes: Sizes): PdfBlock[] {
  const blocks: PdfBlock[] = [];
  const lines = linesOf(runs);
  let text = "";
  /** Where that text begins. */
  let begin = 0;
  let before: readonly Run[] = [];
  /** Where the line before stands; `undefined` after a heading or a table. */
  let last: number | undefined;
  const flush = () => {
    if (text !== "") blocks.push({ ...(itemOf(text) ?? { kind: "paragraph", text }), y: begin });
    text = "";
  };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] as Run[];
    const end = endOfTable(lines, at, sizes);
    if (end > at) {
      flush();
      blocks.push({ ...tableOf(lines.slice(at, end)), y: line[0]?.y ?? 0 });
      at = end - 1;
      last = undefined;
      continue;
    }
    const whole = line.map((run) => run.text.replace(/\s+/g, " ").trim()).join(" ");
    const y = heightOf(line);
    const size = Math.max(...line.map((run) => run.size));
    const isLarge = size > sizes.body * LARGER && whole.length < 120;
    const isAlone = last === undefined || last - y > 1.3 * size;
    const isBold =
      isAlone && line.every(({ bold }) => bold) && whole.length < 80 && !/[.:,;]$/.test(whole);
    if ((isLarge || isBold) && /[\p{L}\d]/u.test(whole)) {
      flush();
      const level = isLarge ? levelOf(size, sizes) : 4;
      const above = blocks.at(-1);
      // A long heading goes on in the next line.
      if (
        isLarge &&
        above?.kind === "heading" &&
        above.level === level &&
        last !== undefined &&
        last - y < 1.6 * size
      )
        blocks[blocks.length - 1] = { ...above, text: joinLines(above.text, whole) };
      else blocks.push({ kind: "heading", level, text: whole, y });
      last = y;
      continue;
    }
    if (line.length > 1 && itemOf(whole) === undefined) {
      // Texts beside each other are no sentence.
      flush();
      const above = blocks.at(-1);
      if (above?.kind === "printed" && last !== undefined && last - y < 3.4 * size)
        blocks[blocks.length - 1] = { ...above, lines: [...above.lines, printedLine(line)] };
      else blocks.push({ kind: "printed", lines: [printedLine(line)], y });
      last = y;
      continue;
    }
    const isBeside = beside(before, line);
    before = line;
    if (itemOf(whole) !== undefined || isBeside || last === undefined || last - y > 1.75 * size)
      flush();
    if (text === "") begin = y;
    text = joinLines(text, whole);
    last = y;
  }
  flush();
  return blocks;
}

const printedLine = (line: readonly Run[]): string =>
  line.map(({ text }) => text.replace(/\s+/g, " ").trim()).join("   ");

/** Whether a line stands to the left or right of the one before, not below it. */
function beside(before: readonly Run[], line: readonly Run[]): boolean {
  const [from, to] = [before[0]?.x, before.at(-1)?.end];
  const [begin, end] = [line[0]?.x, line.at(-1)?.end];
  if (from === undefined || to === undefined || begin === undefined || end === undefined)
    return false;
  return begin > to || end < from;
}

/** Behind the last line of the table that begins at `at`; `at` when none does. */
function endOfTable(lines: readonly Run[][], at: number, { body }: Sizes): number {
  let end = at;
  let many = 0;
  for (; end < lines.length; end++) {
    const line = lines[end] as Run[];
    const [first] = line;
    if (first === undefined) break;
    const gap = end > at ? (lines[end - 1]?.[0]?.y ?? 0) - first.y : 0;
    if (gap > 3.4 * body) break;
    // An entry of a list whose mark stands apart is no row.
    if (line.length > 1 && !(line.length === 2 && /^(?:[•‣◦▪●–-]|\d{1,3}[.)])$/.test(first.text)))
      many++;
    // A line with one text may go on in a cell of the row before.
    else if (many === 0 || gap > 1.6 * first.size || first.size > body * 1.1) break;
    else if (!(lines[at] as Run[]).some((run) => Math.abs(run.x - first.x) < SAME_EDGE)) break;
  }
  return many > 1 ? end : at;
}

/** Cuts a run where a gap inside it ends exactly where a column of other lines begins. */
function cutAt(line: readonly Run[], edges: readonly number[]): Run[] {
  return line.flatMap((run) => {
    const parts: Run[] = [];
    let from = 0;
    let x = run.x;
    let before = run.x;
    for (const gap of run.gaps) {
      if (!edges.some((edge) => Math.abs(edge - gap.x) < 2)) continue;
      const text = run.text.slice(from, gap.at).trim();
      if (text !== "") parts.push({ ...run, x, end: Math.max(before, x), text, gaps: [] });
      from = gap.at;
      x = gap.x;
      before = gap.x;
    }
    const text = run.text.slice(from).replace(/\s+/g, " ").trim();
    return [...parts, { ...run, x, text, gaps: [] }];
  });
}

function tableOf(uncut: readonly Run[][]): PdfBlock {
  const lines = uncut.map((line, index) =>
    cutAt(
      line,
      uncut.flatMap((other, at) => (at === index ? [] : other.map(({ x }) => x))),
    ),
  );
  const edges: { readonly x: number; count: number }[] = [];
  for (const { x } of lines.flat()) {
    const near = edges.find((edge) => Math.abs(edge.x - x) < SAME_EDGE);
    if (near === undefined) edges.push({ x, count: 1 });
    else near.count++;
  }
  const isInHead = (x: number) => lines[0]?.some((run) => Math.abs(run.x - x) < SAME_EDGE);
  const columns = edges
    .filter(({ x, count }) => count > 1 || isInHead(x))
    .map(({ x }) => x)
    .sort((a, b) => a - b);
  const starts = lines.length > 0 ? rowStarts(lines, columns) : undefined;
  if (starts === undefined || !isCertain(lines, columns))
    return {
      kind: "printed",
      lines: uncut.map(printedLine),
    };
  const rows: string[][] = [];
  for (const [at, line] of lines.entries()) {
    if (starts[at]) rows.push(columns.map(() => ""));
    const row = rows.at(-1) as string[];
    for (const run of line) {
      const column = columnOf(columns, run);
      row[column] = joinLines(row[column] ?? "", run.text);
    }
  }
  return { kind: "table", rows };
}

/**
 * Which lines of a table begin a row; `undefined` when that is not clear. A line that goes on in the row before lacks the first cell and
 * stands closer than two rows do. A line with a first cell that stands just as close may be the next row, or the second line of a name.
 */
function rowStarts(
  lines: readonly (readonly Run[])[],
  columns: readonly number[],
): readonly boolean[] | undefined {
  const hasFirst = lines.map((line) =>
    line.some(({ x }) => Math.abs(x - (columns[0] as number)) < SAME_EDGE),
  );
  if (!hasFirst[0]) return undefined;
  const steps = lines.slice(1).map((line, at) => heightOf(lines[at] ?? []) - heightOf(line));
  // Below the head the step is often another one.
  const isEven = (some: readonly number[]) =>
    some.length === 0 || Math.max(...some) <= ROW_GAP * Math.min(...some);
  if (hasFirst.every(Boolean)) return isEven(steps.slice(1)) ? hasFirst : undefined;
  const within = steps.filter((_, at) => !hasFirst[at + 1]);
  const between = steps.filter((_, at) => hasFirst[at + 1]);
  // All lines as close as the next row: whose text a line without a first cell is, nobody can say.
  if (between.length === 0) return undefined;
  return Math.min(...between) > 1.35 * Math.max(...within) ? hasFirst : undefined;
}

const columnOf = (columns: readonly number[], { x }: Run): number =>
  Math.max(
    columns.findLastIndex((edge) => edge <= x + SAME_EDGE),
    0,
  );

/** Whether it is certain in which column each text of a table stands. Written before it ran on files it had not seen (#658). */
function isCertain(lines: readonly (readonly Run[])[], columns: readonly number[]): boolean {
  if (columns.length < 2) return false;
  const runs = lines.flat();
  const isAtColumn = ({ x }: Run) => columns.some((edge) => Math.abs(edge - x) < SAME_EDGE);
  // Every text begins where a column begins …
  if (runs.filter((run) => !isAtColumn(run)).length > 0.05 * runs.length) return false;
  // … no two texts of one line stand in the same column …
  if (lines.some((line) => new Set(line.map((run) => columnOf(columns, run))).size < line.length))
    return false;
  // … and none reaches into the next column.
  return !runs.some((run) => run.end > (columns[columnOf(columns, run) + 1] ?? Infinity) + 2);
}
