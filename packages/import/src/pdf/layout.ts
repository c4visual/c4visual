import { asPrinted, itemOf, joinLines, linesOf, type PdfBlock, type Run } from "./blocks";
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
  const sections = depth < COLUMNS_DEPTH ? sectionsOf(runs, from, to) : [{ runs }];
  let left = [...pictures];
  return sections.flatMap((section, index) => {
    // A picture belongs to the first section that reaches below its upper edge.
    const floor =
      index === sections.length - 1
        ? Number.NEGATIVE_INFINITY
        : Math.min(...section.runs.map(({ y }) => y));
    const own = left.filter(({ box }) => box[3] > floor);
    left = left.filter(({ box }) => box[3] <= floor);
    return section.middle === undefined
      ? withPictures(flow(section.runs, sizes), own)
      : columns(section.runs, own, [from, section.middle, to], sizes, depth);
  });
}

/** Two columns, and what goes across them: a heading there ends the columns above it. */
function columns(
  runs: readonly Run[],
  pictures: readonly Placed[],
  [from, middle, to]: readonly [number, number, number],
  sizes: Sizes,
  depth: number,
): PdfBlock[] {
  const sideOf = (x: number, end: number) =>
    x < middle - 3 ? (end > middle + 3 ? "across" : "left") : "right";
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

/** A part of the page from edge to edge; `middle`: where its two columns part. */
interface Section {
  readonly runs: readonly Run[];
  readonly middle?: number;
}

/** The runs between two empty strips across the page. */
type Strip = readonly Run[];

/**
 * A page may begin with a table from edge to edge and go on in two columns. So columns are looked for from strip to strip: where some of them
 * together are columns, those below join as long as they fit.
 */
function sectionsOf(runs: readonly Run[], from: number, to: number): Section[] {
  const strips: Run[][] = [];
  let before: Run | undefined;
  for (const run of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (before === undefined || before.y - run.y > 1.6 * Math.max(before.size, run.size))
      strips.push([run]);
    else strips.at(-1)?.push(run);
    before = run;
  }
  const sections: { runs: Run[]; middle?: number }[] = [];
  const addSingle = (strip: Strip) => {
    const last = sections.at(-1);
    if (last !== undefined && last.middle === undefined) last.runs.push(...strip);
    else sections.push({ runs: [...strip] });
  };
  for (let at = 0; at < strips.length; ) {
    const found = columnsFrom(strips, at, from, to);
    if (found === undefined) {
      addSingle(strips[at] as Strip);
      at++;
      continue;
    }
    sections.push({ runs: strips.slice(at, found.end).flat(), middle: found.middle });
    at = found.end;
  }
  return sections;
}

/** Runs from which on columns are looked for: two short lists beside each other. */
const ENOUGH = 4;

function columnsFrom(
  strips: readonly Strip[],
  at: number,
  from: number,
  to: number,
): { readonly middle: number; readonly end: number } | undefined {
  // Many strips tell more than a few, but among them may be a table that ends the columns: so from all of them down to a few.
  for (let size = strips.length - at; size > 0; size = Math.floor(size / 2)) {
    const some = strips.slice(at, at + size);
    if (some.reduce((sum, { length }) => sum + length, 0) < ENOUGH) return undefined;
    const middle = gutter(some.flat(), from, to);
    if (middle === undefined) continue;
    // The columns begin further down, below a title for example: the next strip will find them.
    if (fitOf(strips, at, middle) === "not") return undefined;
    if (some.some((_, one) => fitOf(strips, at + one, middle) === "not")) continue;
    return { middle, end: endOfColumns(strips, at + size, middle) };
  }
  return undefined;
}

/** Behind the last strip that belongs to the columns above it. */
function endOfColumns(strips: readonly Strip[], from: number, middle: number): number {
  const leftOf = (strip: Strip) => strip.filter((run) => run.end <= middle + 3);
  const above = strips.slice(0, from).flatMap(leftOf);
  const wide = above.reduce((most, { end }) => Math.max(most, end), Number.NEGATIVE_INFINITY);
  let last = from;
  for (let at = from; at < strips.length; at++) {
    const strip = strips[at] ?? [];
    const fit = fitOf(strips, at, middle);
    if (fit === "not") break;
    // One side alone may be the text behind the columns. It belongs to them when both sides follow, or when it is running text
    // that ends where the left column does: the right one was shorter.
    const goesOn =
      strip.every((run) => run.end <= middle + 3) &&
      strip.some((run) => run.text.length > 24 && run.end > wide - 0.15 * (wide - run.x));
    if (fit === "both" || goesOn) last = at + 1;
  }
  return last;
}

/** How a strip fits two columns that part at `middle`. */
function fitOf(strips: readonly Strip[], at: number, middle: number): "both" | "one side" | "not" {
  const strip = strips[at] ?? [];
  const across = strip.filter((run) => run.x < middle - 3 && run.end > middle + 3).length;
  if (across > 0.15 * strip.length) return "not";
  const isLevel = (one: Strip) => {
    const [left, right] = [
      linesOf(one.filter((run) => run.x < middle - 3)),
      linesOf(one.filter((run) => run.x >= middle - 3)),
    ];
    return (
      left.length > 0 &&
      right.length > 0 &&
      level(left, right) >= 0.7 &&
      level(right, left) >= 0.7 &&
      ![...left, ...right].some(isProse) &&
      !(isList(left) && isList(right))
    );
  };
  // Two rows below each other whose cells stand level are a table; one alone may be two headings.
  if (
    isLevel(strip) &&
    (linesOf(strip).length > 1 || isLevel(strips[at + 1] ?? []) || isLevel(strips[at - 1] ?? []))
  )
    return "not";
  const hasLeft = strip.some((run) => run.x < middle - 3);
  const hasRight = strip.some((run) => run.x >= middle - 3);
  return hasLeft && hasRight ? "both" : "one side";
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
  if (runs.length < ENOUGH) return undefined;
  // In steps of the width, however wide the file says the page is.
  const STEPS = 300;
  const step = (to - from) / STEPS;
  if (!(step > 0)) return undefined;
  const placeOf = (x: number) => Math.min(STEPS, Math.max(0, (x - from) / step));
  /** How many more runs cross each place than the one before it. */
  const more = new Int32Array(STEPS + 2);
  for (const run of runs) {
    const [first, last] = [Math.ceil(placeOf(run.x + 3)), Math.floor(placeOf(run.end - 3))];
    if (first > last) continue;
    more[first] = (more[first] as number) + 1;
    more[last + 1] = (more[last + 1] as number) - 1;
  }
  let best: number | undefined;
  let fewest = 0.15 * runs.length;
  let crossing = 0;
  let before = "";
  for (let at = 0; at <= 0.8 * STEPS; at++) {
    crossing += more[at] as number;
    if (at < 0.2 * STEPS || crossing > fewest || (crossing === fewest && best !== undefined))
      continue;
    const x = from + at * step;
    const left = runs.filter((run) => run.end <= x + 3);
    const right = runs.filter((run) => run.x >= x - 3 && run.end > x + 3);
    // The same two sides as at the place before.
    const sides = `${left.length} ${right.length}`;
    if (sides === before || left.length < 2 || right.length < 2) continue;
    before = sides;
    const [leftLines, rightLines] = [linesOf(left), linesOf(right)];
    const isEnough = left.length > 5 && right.length > 5;
    if (isEnough ? areColumns(leftLines, rightLines) : isList(leftLines) && isList(rightLines)) {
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
  if ((isLeft && isRight) || (isList(left) && isList(right))) return true;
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

/** Whether some lines are entries of a list: a bullet stands at the beginning of a text, never in the last column of a table. */
const isList = (lines: readonly (readonly Run[])[]): boolean =>
  lines.filter((line) => itemOf(line.map(({ text }) => text).join(" ")) !== undefined).length > 1;

/** Whether every text of a line is as long as one of running text: several of them are lines of several columns. */
const isProse = (line: readonly Run[]): boolean => line.every(({ text }) => text.length > 24);

/** The usual step from one line of a paragraph to the next; none for a few lines. */
function usualStep(lines: readonly (readonly Run[])[]): number {
  const steps = lines.slice(1).flatMap((line, at) => {
    const step = heightOf(lines[at] ?? []) - heightOf(line);
    return step > 0 && step < 2 * (line[0]?.size ?? 0) ? [step] : [];
  });
  if (steps.length < 5) return Infinity;
  // Most lines of a text are followed by another one of their paragraph, so the lower part of all steps is theirs.
  return steps.sort((a, b) => a - b)[Math.floor(steps.length / 3)] as number;
}

function flow(runs: readonly Run[], sizes: Sizes): PdfBlock[] {
  const blocks: PdfBlock[] = [];
  const lines = linesOf(runs);
  const usual = usualStep(lines);
  const [left, right] = runs.reduce(
    ([from, to], { x, end }) => [Math.min(from, x), Math.max(to, end)],
    [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
  );
  let text = "";
  /** Where that text begins. */
  let begin = 0;
  let beginX = 0;
  let beginSize = 0;
  /** The lines of the printed block just written, to go on with it. */
  let loose: (readonly Run[])[] = [];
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
    const own = line.map((run) => itemOf(run.text));
    if (line.length > 1 && own.every((item) => item !== undefined)) {
      // Steps in boxes beside each other.
      flush();
      for (const item of own) blocks.push({ ...item, y });
      last = y;
      continue;
    }
    // The mark of an entry or the number of a heading may stand apart from its text.
    if (
      line.length > 1 &&
      !(line.length === 2 && isMark(line[0]?.text ?? "")) &&
      !isNumbered(line, sizes)
    ) {
      // Texts beside each other are no sentence.
      flush();
      const isMore =
        loose.length > 0 &&
        blocks.at(-1)?.kind === "printed" &&
        last !== undefined &&
        last - y < 3.4 * size;
      loose = isMore ? [...loose, line] : [line];
      const block: PdfBlock = {
        ...{ kind: "printed", lines: asPrinted(loose) },
        y: heightOf(loose[0] ?? line),
      };
      if (isMore) blocks[blocks.length - 1] = block;
      else blocks.push(block);
      last = y;
      continue;
    }
    // A sentence is no heading, however large it is written.
    const isSentence = /[.;,]$/.test(whole) && whole.split(" ").length > 4;
    // Nor is an entry of a list, or its next line.
    const isEntry =
      itemOf(whole)?.number === undefined && itemOf(whole) !== undefined
        ? true
        : itemOf(text) !== undefined &&
          Math.abs(size - beginSize) < 0.05 * size &&
          last !== undefined &&
          last - y < 1.6 * size &&
          (line[0]?.x ?? 0) > beginX - 3;
    const isLarge = size > sizes.body * LARGER && whole.length < 120 && !isSentence && !isEntry;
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
    loose = [];
    const isBeside = beside(before, line);
    // The line before ended early, and this one begins as a new one does: an address, a list of values, lines of a program.
    const isBroken =
      (before.at(-1)?.end ?? right) < left + 0.6 * (right - left) &&
      !/^\p{Ll}/u.test(whole) &&
      !/[-\u2010]$/.test(text);
    before = line;
    // Further left than the mark of the entry before: the text around the list goes on.
    const isBehindList = itemOf(text) !== undefined && (line[0]?.x ?? 0) < beginX - 3;
    if (
      itemOf(whole) !== undefined ||
      isBeside ||
      isBehindList ||
      isBroken ||
      last === undefined ||
      last - y > Math.min(1.75 * size, 1.3 * usual)
    )
      flush();
    if (text === "") [begin, beginX, beginSize] = [y, line[0]?.x ?? 0, size];
    text = joinLines(text, whole);
    last = y;
  }
  flush();
  return blocks;
}

/** Whether a line stands to the left or right of the one before, not below it. */
function beside(before: readonly Run[], line: readonly Run[]): boolean {
  const [from, to] = [before[0]?.x, before.at(-1)?.end];
  const [begin, end] = [line[0]?.x, line.at(-1)?.end];
  if (from === undefined || to === undefined || begin === undefined || end === undefined)
    return false;
  return begin > to || end < from;
}

const isMark = (text: string): boolean => /^(?:[•‣◦▪●○■\uf0b7–-]|\d{1,3}[.)])$/.test(text.trim());

/** Whether a line is the number of a heading and, further on, its words. */
const isNumbered = ([number, words, more]: readonly Run[], { body }: Sizes): boolean =>
  number !== undefined &&
  words !== undefined &&
  more === undefined &&
  /^\d{1,3}(?:\.\d{1,3})*\.?$/.test(number.text.trim()) &&
  (words.bold || words.size > body * LARGER);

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
    if (line.length > 1 && !(line.length === 2 && isMark(first.text))) many++;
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
  const cut = uncut.map((line, index) =>
    cutAt(
      line,
      uncut.flatMap((other, at) => (at === index ? [] : other.map(({ x }) => x))),
    ),
  );
  for (const [lines, columns] of [
    [uncut, columnsByStrips(uncut)],
    [cut, columnsByStrips(cut)],
    [cut, columnsByEdges(cut)],
  ] as const) {
    if (columns === undefined) continue;
    const starts = rowStarts(lines, columns);
    if (starts === undefined) continue;
    const rows: string[][] = [];
    for (const [at, line] of lines.entries()) {
      if (starts[at]) rows.push(Array.from({ length: columns.count }, () => ""));
      const row = rows.at(-1) as string[];
      for (const run of line) {
        const column = columns.of(run);
        row[column] = joinLines(row[column] ?? "", run.text);
      }
    }
    return { kind: "table", rows };
  }
  return { kind: "printed", lines: asPrinted(uncut) };
}

/** The columns of a table, when it is certain in which of them each text stands. */
interface Columns {
  readonly count: number;
  of(run: Run): number;
}

/** No two texts of one line may stand in the same column. */
const isClear = (lines: readonly (readonly Run[])[], { of }: Columns): boolean =>
  lines.every((line) => new Set(line.map(of)).size === line.length);

/**
 * Columns by the strips no text reaches into, from the first line to the last: right for numbers that end below each other and for texts in the middle as
 * well as for those that begin below each other.
 */
function columnsByStrips(lines: readonly (readonly Run[])[]): Columns | undefined {
  const found: Run[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const run of lines.flat().sort((a, b) => a.x - b.x)) {
    if (found.length === 0 || run.x > end + 1) found.push([run]);
    else found.at(-1)?.push(run);
    end = Math.max(end, run.end);
  }
  const head = new Set(lines[0]);
  const all: Run[][] = [];
  for (const column of found) {
    const before = all.at(-1);
    // "Gut" begins at the left edge of its column, and the numbers below end at its right one.
    if (
      before?.every((run) => head.has(run)) &&
      isEven(column) &&
      !column.some((run) => head.has(run))
    )
      before.push(...column);
    else all.push([...column]);
  }
  const place = new Map(all.flatMap((column, at) => column.map((run) => [run, at] as const)));
  const columns: Columns = { count: all.length, of: (run) => place.get(run) ?? 0 };
  return all.length > 1 && isClear(lines, columns) ? columns : undefined;
}

/** Whether some numbers end below each other. */
const isEven = (column: readonly Run[]): boolean =>
  column.length > 1 &&
  column.every(
    ({ text, end }) =>
      /^[-+]?[\d.,' ]+(?:\s?\S{1,3})?$/.test(text) && Math.abs(end - (column[0]?.end ?? 0)) < 1,
  );

/** Columns by where their texts begin, for tables in which a text of one line reaches below the next column of another. */
function columnsByEdges(lines: readonly (readonly Run[])[]): Columns | undefined {
  const edges: { readonly x: number; count: number }[] = [];
  for (const { x } of lines.flat()) {
    const near = edges.find((edge) => Math.abs(edge.x - x) < SAME_EDGE);
    if (near === undefined) edges.push({ x, count: 1 });
    else near.count++;
  }
  const isInHead = (x: number) => lines[0]?.some((run) => Math.abs(run.x - x) < SAME_EDGE);
  const starts = edges
    .filter(({ x, count }) => count > 1 || isInHead(x))
    .map(({ x }) => x)
    .sort((a, b) => a - b);
  const columns: Columns = {
    count: starts.length,
    of: ({ x }) =>
      Math.max(
        0,
        starts.findLastIndex((edge) => edge <= x + SAME_EDGE),
      ),
  };
  const runs = lines.flat();
  const isAtColumn = ({ x }: Run) => starts.some((edge) => Math.abs(edge - x) < SAME_EDGE);
  const isCertain =
    starts.length > 1 &&
    // Every text begins where a column begins, and none reaches into the next one.
    runs.filter((run) => !isAtColumn(run)).length <= 0.05 * runs.length &&
    isClear(lines, columns) &&
    !runs.some((run) => run.end > (starts[columns.of(run) + 1] ?? Infinity) + 2);
  return isCertain ? columns : undefined;
}

/**
 * Which lines of a table begin a row; `undefined` when that is not clear. A line that goes on in the row before lacks the first cell and
 * stands closer than two rows do. A line with a first cell that stands just as close may be the next row, or the second line of a name.
 */
function rowStarts(
  lines: readonly (readonly Run[])[],
  columns: Columns,
): readonly boolean[] | undefined {
  const hasFirst = lines.map((line) => line.some((run) => columns.of(run) === 0));
  if (!hasFirst[0]) return undefined;
  const steps = lines.slice(1).map((line, at) => heightOf(lines[at] ?? []) - heightOf(line));
  // Below the head the step is often another one.
  const isRegular = (some: readonly number[]) =>
    some.length === 0 || Math.max(...some) <= ROW_GAP * Math.min(...some);
  if (hasFirst.every(Boolean)) return isRegular(steps.slice(1)) ? hasFirst : undefined;
  const within = steps.filter((_, at) => !hasFirst[at + 1]);
  const between = steps.filter((_, at) => hasFirst[at + 1]);
  // All lines as close as the next row: whose text a line without a first cell is, nobody can say.
  if (between.length === 0) return undefined;
  return Math.min(...between) > 1.35 * Math.max(...within) ? hasFirst : undefined;
}
