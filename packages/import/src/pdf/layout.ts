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

/** A page's runs in the order a person reads them, two columns one after the other, with its pictures where they stand between the lines. */
export function blocksByPosition(
  runs: readonly Run[],
  width: number,
  sizes: Sizes,
  pictures: readonly Box[] = [],
): PdfBlock[] {
  const middle = gutter(runs, width);
  if (middle === undefined) return withPictures(flow(runs, sizes), pictures, () => true);
  // What goes across the middle, a title for example, comes above the columns or below them.
  const sideOf = (from: number, to: number) =>
    from < middle - 3 ? (to > middle + 3 ? "across" : "left") : "right";
  const of = (side: string) => runs.filter(({ x, end }) => sideOf(x, end) === side);
  const top = runs.reduce(
    (most, { x, end, y }) => (sideOf(x, end) === "across" ? most : Math.max(most, y)),
    Number.NEGATIVE_INFINITY,
  );
  const across = of("across");
  const part = (group: readonly Run[], isHere: (box: Box) => boolean) =>
    withPictures(flow(group, sizes), pictures, isHere);
  const isOn = (side: string) => (box: Box) => sideOf(box[0], box[2]) === side;
  return [
    ...part(
      across.filter(({ y }) => y >= top),
      (box) => isOn("across")(box) && box[1] >= top,
    ),
    ...part(of("left"), isOn("left")),
    ...part(of("right"), isOn("right")),
    ...part(
      across.filter(({ y }) => y < top),
      (box) => isOn("across")(box) && box[1] < top,
    ),
  ];
}

/** Puts each picture in front of the first block that begins below its upper edge. */
function withPictures(
  blocks: readonly PdfBlock[],
  pictures: readonly Box[],
  isHere: (box: Box) => boolean,
): PdfBlock[] {
  const all = [...blocks];
  const here = pictures.flatMap((box, at) => (isHere(box) ? [{ box, at }] : []));
  for (const { box, at } of here.sort((a, b) => b.box[3] - a.box[3])) {
    const place = all.findIndex(({ kind, y = 0 }) => kind !== "picture" && y < box[3]);
    all.splice(place === -1 ? all.length : place, 0, { kind: "picture", at });
  }
  return all;
}

/** Where two columns of a page part, or `undefined`: a strip nearly every line leaves empty, with running text on one side at least. */
function gutter(runs: readonly Run[], width: number): number | undefined {
  let best: number | undefined;
  let fewest = 0.15 * runs.length;
  for (let x = width * 0.36; x < width * 0.64; x += 2) {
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
  const rows = (lines: readonly (readonly Run[])[]) => lines.filter((line) => line.length > 1);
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
    ([run, more]) =>
      run !== undefined &&
      more === undefined &&
      run.end - run.x > 0.72 * (to - from) &&
      run.text.length > 24,
  ).length;
}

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
  const steps = lines.slice(1).map((line, at) => (lines[at]?.[0]?.y ?? 0) - (line[0]?.y ?? 0));
  if (!isCertain(lines, columns, steps))
    return {
      kind: "printed",
      lines: uncut.map(printedLine),
    };
  const least = Math.min(...steps);
  const isMixed = steps.some((step) => step > ROW_GAP * least);
  const rows: string[][] = [];
  for (const [at, line] of lines.entries()) {
    const goesOn = at > 0 && isMixed && (steps[at - 1] as number) < ROW_GAP * least;
    if (!goesOn) rows.push(columns.map(() => ""));
    const row = rows.at(-1) as string[];
    for (const run of line) {
      const column = columnOf(columns, run);
      row[column] = joinLines(row[column] ?? "", run.text);
    }
  }
  return { kind: "table", rows };
}

const columnOf = (columns: readonly number[], { x }: Run): number =>
  Math.max(
    columns.findLastIndex((edge) => edge <= x + SAME_EDGE),
    0,
  );

/** Whether every cell of a table is certain. These rules were written before they ran on files they had not seen (#658). */
function isCertain(
  lines: readonly (readonly Run[])[],
  columns: readonly number[],
  steps: readonly number[],
): boolean {
  if (columns.length < 2) return false;
  const runs = lines.flat();
  const isAtEdge = ({ x }: Run) => columns.some((edge) => Math.abs(edge - x) < SAME_EDGE);
  // Every text begins where a column begins …
  if (runs.filter((run) => !isAtEdge(run)).length > 0.05 * runs.length) return false;
  // … no two texts of one line stand in the same column …
  if (lines.some((line) => new Set(line.map((run) => columnOf(columns, run))).size < line.length))
    return false;
  // … none reaches into the next column …
  if (runs.some((run) => run.end > (columns[columnOf(columns, run) + 1] ?? Infinity) + 2))
    return false;
  // … and it is clear whether a line goes on in the row before: either every line has its first cell, or the lines of one row
  // stand clearly closer than two rows.
  const least = Math.min(...steps);
  const wide = steps.filter((step) => step > ROW_GAP * least);
  if (wide.length > 0) return Math.min(...wide) > 1.35 * least;
  return lines.every((line) =>
    line.some(({ x }) => Math.abs(x - (columns[0] as number)) < SAME_EDGE),
  );
}
