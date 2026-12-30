import { asPrinted, itemOf, joinLines, linesOf, type PdfBlock, type Run } from "./blocks";
import { type Atom, atomsOf, mayBeCells } from "./cells";
import type { Box } from "./drawing";
import { gridsOf } from "./grid";

// Text with positions turned into headings, paragraphs, lists and tables, for files whose tags do not say what is what. Positions prove
// little: which lines are a table is decided in `grid.ts` (by drawn lines) and `cells.ts` (without), or they stay as they are printed.

/** What the sizes of the letters mean in one file. */
export interface Sizes {
  /** The size of the running text. */
  readonly body: number;
  /** The larger ones, the largest first: the levels of headings. */
  readonly headings: readonly number[];
}

/** How much larger than the running text a heading is. */
const LARGER = 1.12;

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

/** Something that stands on the page beside the running text: a picture, a table whose lines are drawn. */
interface Placed {
  readonly box: Box;
  readonly block: PdfBlock;
}

/** Columns in columns: a page has hardly more than eight beside each other. */
const COLUMNS_DEPTH = 3;

/** A page's runs in the order a person reads them, columns one after the other, with its pictures and drawn tables where they stand between the lines. */
export function blocksByPosition(
  runs: readonly Run[],
  width: number,
  sizes: Sizes,
  pictures: readonly Box[] = [],
  rules: readonly Box[] = [],
): PdfBlock[] {
  const placed: Placed[] = pictures.map((box, at) => ({ box, block: { kind: "picture", at } }));
  let left = [...runs];
  // A table inside a cell belongs to the text of that cell, so the larger ones come first.
  const area = ([x0, y0, x1, y1]: Box) => (x1 - x0) * (y1 - y0);
  for (const grid of gridsOf(rules).sort((a, b) => area(b.box) - area(a.box))) {
    const [x0, y0, x1, y1] = grid.box;
    const isInside = ({ x, end, y, size }: Run) => {
      const [across, up] = [(x + end) / 2, y + 0.3 * size];
      return across > x0 && across < x1 && up > y0 && up < y1;
    };
    const own = left.filter(isInside);
    const block = grid.read(own);
    if (block === null) continue;
    placed.push({ box: grid.box, block: block ?? printedOf(linesOf(own)) });
    left = left.filter((run) => !isInside(run));
  }
  return region(left, placed, { from: 0, to: width, rules, sizes, depth: 0 });
}

/** The part of a page that is read, and what is known of the page. */
interface Place {
  readonly from: number;
  readonly to: number;
  readonly rules: readonly Box[];
  readonly sizes: Sizes;
  readonly depth: number;
}

const printedOf = (lines: readonly (readonly Run[])[]): PdfBlock => ({
  kind: "printed",
  lines: asPrinted(
    lines.map((line, at) => {
      return line.flatMap((run) => atomsOf(run, at, isAligned(lines, at), true));
    }),
  ),
});

function region(runs: readonly Run[], pictures: readonly Placed[], place: Place): PdfBlock[] {
  const { depth } = place;
  if (runs.length === 0) return withPictures([], pictures);
  const sections = depth < COLUMNS_DEPTH ? sectionsOf(runs, place) : [{ runs }];
  let left = [...pictures];
  return sections.flatMap((section, index) => {
    // A picture belongs to the first section that reaches below its upper edge.
    const floor =
      index === sections.length - 1
        ? Number.NEGATIVE_INFINITY
        : Math.min(...section.runs.map(({ y }) => y));
    const own = left.filter(({ box }) => box[3] > floor);
    left = left.filter(({ box }) => box[3] <= floor);
    if (section.middle !== undefined) return columns(section.runs, own, section.middle, place);
    if (!section.isDoubtful) return withPictures(flow(section.runs, place), own);
    // A title above them stays one.
    const lines = linesOf([...section.runs].sort((a, b) => b.y - a.y || a.x - b.x));
    const isTitle = (line: readonly Run[] = []) =>
      line.length === 1 && (line[0]?.size ?? 0) > place.sizes.body * LARGER;
    const from = lines.findIndex((line) => !isTitle(line));
    const rows = lines.slice(Math.max(0, from));
    const block: PdfBlock = {
      ...{ kind: "printed", y: heightOf(rows[0] ?? []), isDoubtful: true },
      lines: asPrinted(
        rows.map((line, at) =>
          line.flatMap((run) =>
            atomsOf(run, at, run.text.length <= 24 && isAligned(rows, at), run.text.length <= 24),
          ),
        ),
      ),
    };
    const titles = flow(lines.slice(0, Math.max(0, from)).flat(), place);
    return withPictures([...titles, block], own);
  });
}

/** Two columns, and what goes across them: a heading there ends the columns above it. */
function columns(
  runs: readonly Run[],
  pictures: readonly Placed[],
  middle: number,
  place: Place,
): PdfBlock[] {
  const { from, to, depth } = place;
  const placeOf = (x: number, end: number) =>
    x < middle - 3 ? (end > middle + 3 ? "across" : "left") : "right";
  const things = [
    ...runs.map((run) => ({ y: run.y, side: placeOf(run.x, run.end), run, picture: undefined })),
    ...pictures.map((picture) => ({
      y: picture.box[3],
      side: placeOf(picture.box[0], picture.box[2]),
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
        {
          ...{ ...place, from: reach[0], to: reach[1] },
          depth: side === "across" ? COLUMNS_DEPTH : depth + 1,
        },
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
  /** Without a middle: they are rows, so all of it stays as it is printed. */
  readonly isDoubtful?: boolean;
}

/** The runs between two empty strips across the page. */
type Strip = readonly Run[];

/**
 * A page may begin with a table from edge to edge and go on in two columns. So columns are looked for from strip to strip: where some of them
 * together are columns, those below join as long as they fit.
 */
function sectionsOf(runs: readonly Run[], { from, to, rules }: Place): Section[] {
  const strips: Run[][] = [];
  let before: Run | undefined;
  for (const run of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (before === undefined || before.y - run.y > 1.6 * Math.max(before.size, run.size))
      strips.push([run]);
    else strips.at(-1)?.push(run);
    before = run;
  }
  const sections: { runs: Run[]; middle?: number; isDoubtful?: boolean }[] = [];
  const addSingle = (strip: Strip) => {
    const last = sections.at(-1);
    if (last !== undefined && last.middle === undefined && !last.isDoubtful)
      last.runs.push(...strip);
    else sections.push({ runs: [...strip] });
  };
  for (let at = 0; at < strips.length; ) {
    const found = columnsFrom(strips, at, from, to, rules);
    if (found === undefined) {
      addSingle(strips[at] as Strip);
      at++;
      continue;
    }
    sections.push({
      runs: strips.slice(at, found.end).flat(),
      ...(found.areRows ? {} : { middle: found.middle }),
      isDoubtful: found.areRows,
    });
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
  rules: readonly Box[],
):
  | {
      readonly middle: number;
      readonly end: number;
      readonly areRows: boolean;
    }
  | undefined {
  // Many strips tell more than a few, but among them may be a table that ends the columns: so from all of them down to a few.
  for (let size = strips.length - at; size > 0; size = Math.floor(size / 2)) {
    const some = strips.slice(at, at + size);
    if (some.reduce((sum, { length }) => sum + length, 0) < ENOUGH) return undefined;
    const middle = gutter(some.flat(), from, to);
    if (middle === undefined) continue;
    // The columns begin further down, below a title for example: the next strip will find them.
    if (fitOf(strips, at, middle, rules) === "not") return undefined;
    if (some.some((_, one) => fitOf(strips, at + one, middle, rules) === "not")) continue;
    const end = endOfColumns(strips, at + size, middle, rules);
    return { middle, end, areRows: !areRunningText(strips.slice(at, end).flat(), middle) };
  }
  return undefined;
}

/** Behind the last strip that belongs to the columns above it. */
function endOfColumns(
  strips: readonly Strip[],
  from: number,
  middle: number,
  rules: readonly Box[],
): number {
  const leftOf = (strip: Strip) => strip.filter((run) => run.end <= middle + 3);
  const above = strips.slice(0, from).flatMap(leftOf);
  const wide = above.reduce((most, { end }) => Math.max(most, end), Number.NEGATIVE_INFINITY);
  let last = from;
  for (let at = from; at < strips.length; at++) {
    const strip = strips[at] ?? [];
    const fit = fitOf(strips, at, middle, rules);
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
function fitOf(
  strips: readonly Strip[],
  at: number,
  middle: number,
  rules: readonly Box[],
): "both" | "one side" | "not" {
  const strip = strips[at] ?? [];
  const across = strip.filter((run) => run.x < middle - 3 && run.end > middle + 3).length;
  if (across > 0.15 * strip.length) return "not";
  // A line drawn between its lines from one side to the other parts the rows of a table.
  const [top, bottom] = [strip[0]?.y ?? 0, strip.at(-1)?.y ?? 0];
  if (
    rules.some(
      ([x0, y0, x1, y1]) =>
        y1 - y0 < 2 && y0 < top && y1 > bottom && x0 < middle - 20 && x1 > middle + 20,
    )
  )
    return "not";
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
  for (const { box, block } of [...pictures].sort((a, b) => b.box[3] - a.box[3])) {
    const own = { ...block, y: box[3] };
    const place = all.findIndex(({ y = 0 }) => y < box[3]);
    all.splice(place === -1 ? all.length : place, 0, own);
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
    // Texts on the right or in the middle of their column are cells.
    if (isSetApart(left) || isSetApart(runs.filter((run) => run.end > x + 3))) continue;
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

/** One side of two that stand beside each other. */
interface Side {
  readonly heights: readonly number[];
  readonly steps: readonly number[];
  /** The usual step from line to line. */
  readonly usual: number;
  /** Where something new begins: behind a wider step, or behind a line that ended early or with its sentence. */
  readonly begins: readonly number[];
}

function sideOf(runs: readonly Run[]): Side {
  const lines = linesOf(runs);
  const heights = lines.map(heightOf);
  const steps = heights.slice(1).map((y, at) => (heights[at] as number) - y);
  const size = Math.max(...runs.map((run) => run.size));
  const close = steps.filter((step) => step < 1.8 * size).sort((a, b) => a - b);
  const usual = close[Math.floor(close.length / 3)] ?? 1.2 * size;
  const from = Math.min(...runs.map(({ x }) => x));
  const width = Math.max(...runs.map(({ end }) => end)) - from;
  const begins = heights.slice(1).filter((_, at) => {
    const last = lines[at]?.at(-1);
    const isDone = (last?.end ?? 0) < from + 0.75 * width || /[.!?:]$/.test(last?.text ?? "");
    return isDone || (steps[at] as number) > 1.12 * usual;
  });
  return { heights, steps, usual, begins };
}

/** How wide a side is, or the first column on it: a page may have three or four. */
function widthOfColumn(runs: readonly Run[], depth = 0): number {
  const from = Math.min(...runs.map(({ x }) => x));
  const to = Math.max(...runs.map(({ end }) => end));
  const middle = depth < COLUMNS_DEPTH ? gutter(runs, from, to) : undefined;
  if (middle === undefined) return to - from;
  const first = runs.filter((run) => run.end <= middle + 3);
  return widthOfColumn(first, depth + 1);
}

/** How many times a side stops and goes on further down, while the other one has text there. */
const holesIn = ({ steps, heights, usual }: Side, other: Side): number =>
  steps.filter((step, at) => {
    const top = heights[at] as number;
    const isBetween = (y: number) => y < top - 0.8 * usual && y > top - step + 0.8 * usual;
    return step > 2.4 * usual && other.heights.some(isBetween);
  }).length;

/** Rows from which on cells beside each other are told from paragraphs: a few may stand so by chance, short ones sooner. */
const ROWS = 3;
const SHORT_ROWS = 5;
/** Lines of a cell on average, from which on it is a long one. */
const LONG_CELL = 2;
/** The most places where something begins on both sides at once: more are lines and no cells. */
const CUTS_MAX = 60;

/** So many lines of the left side, and of the right one, stand above a cut. */
type Cut = readonly [number, number];

/**
 * Whether two sides hold the cells of rows whose texts stand in the middle or at the bottom: both can be cut at the same heights, so that for all the parts
 * beside each other the middles are level, or the last lines. Above the first row and below the last one other text may stand.
 */
function areCells(left: Side, right: Side): boolean {
  const cutsOf = ({ heights, begins }: Side) =>
    heights.flatMap((y, at) => (at > 0 && begins.includes(y) ? [at] : []));
  const [lefts, rights] = [cutsOf(left), cutsOf(right)];
  if (Math.max(lefts.length, rights.length) > CUTS_MAX) return false;
  const [own, beside] = [left.heights, right.heights];
  const y = (heights: readonly number[], at: number) => heights[at] as number;
  // Where a line can be drawn from edge to edge, with something new below it on both sides.
  const cuts = lefts.flatMap((a) =>
    rights.flatMap((b): Cut[] => {
      const lower = Math.max(y(own, a), y(beside, b));
      return Math.min(y(own, a - 1), y(beside, b - 1)) > lower ? [[a, b]] : [];
    }),
  );
  const isLong =
    2 * Math.min(own.length, beside.length) >= LONG_CELL * (lefts.length + rights.length + 2);
  const least = isLong ? ROWS : SHORT_ROWS;
  if (cuts.length < least - 1) return false;
  // The first row begins at the top of one side at least, and the last one ends with one.
  const tops = [...lefts.map((a): Cut => [a, 0]), ...[0, ...rights].map((b): Cut => [0, b])];
  const ends = [
    ...lefts.map((a): Cut => [a, beside.length]),
    ...[...rights, beside.length].map((b): Cut => [own.length, b]),
  ];
  return [
    (first: number, last: number) => (first + last) / 2,
    (_: number, last: number) => last,
  ].some((placeOf) => {
    const isRow = ([a, b]: Cut, [c, d]: Cut) =>
      c > a &&
      d > b &&
      Math.abs(placeOf(y(own, a), y(own, c - 1)) - placeOf(y(beside, b), y(beside, d - 1))) < 1.5;
    /** How many rows end at each cut, one below the other. */
    const rows: number[] = [];
    for (const [at, cut] of cuts.entries()) {
      const above = cuts
        .slice(0, at)
        .map((other, one) => (isRow(other, cut) ? (rows[one] ?? 0) : 0));
      const most = Math.max(0, ...above);
      rows.push(most > 0 ? most + 1 : tops.some((top) => isRow(top, cut)) ? 1 : 0);
    }
    return cuts.some(
      (cut, at) => (rows[at] ?? 0) >= least - 1 && ends.some((end) => isRow(cut, end)),
    );
  });
}

/**
 * Whether two sides that look like columns are read one after the other. Only running text is: most lines fill their column, none begins with a bullet or a
 * number, both sides are equally wide, and nothing speaks for rows. A list of faults and what to do about them looks nearly the same, and there a remedy
 * would end up beside the wrong fault. Everything else stays in its lines, from edge to edge, and the page says that it is not certain.
 */
function areRunningText(runs: readonly Run[], middle: number): boolean {
  const parts = [
    runs.filter((run) => run.end <= middle + 3),
    runs.filter((run) => run.x >= middle - 3),
  ] as const;
  const isText = parts.every((side) => {
    const lines = linesOf(side);
    const from = Math.min(...side.map(({ x }) => x));
    const wide = Math.max(...side.map(({ end }) => end)) - from;
    const full = lines.filter(
      (line) => (line.at(-1)?.end ?? 0) - (line[0]?.x ?? 0) > 0.72 * wide,
    ).length;
    return full > 0.5 * lines.length && !lines.some(beginsAnEntry);
  });
  const [narrow = 0, wide = 0] = parts.map((side) => widthOfColumn(side)).sort((a, b) => a - b);
  if (!isText || narrow < 0.9 * wide) return false;
  const [left, right] = [sideOf(parts[0]), sideOf(parts[1])];
  const [some, others] = [left.begins, right.begins].sort((a, b) => a.length - b.length) as [
    readonly number[],
    readonly number[],
  ];
  const common = some.filter((y) => others.some((other) => Math.abs(other - y) < 2)).length;
  const areEntries = 3.5 * (some.length + 1) >= Math.max(left.heights.length, right.heights.length);
  return (
    holesIn(left, right) + holesIn(right, left) === 0 &&
    !areCells(left, right) &&
    !(common >= 2 && common >= 0.4 * some.length) &&
    !(areEntries && some.length + 1 >= 0.6 * (others.length + 1))
  );
}

/** Whether a line begins with a bullet or a number, as an entry of a list or a numbered heading does. */
const beginsAnEntry = ([run]: readonly Run[]): boolean =>
  /^(?:[\u2022\u2023\u25e6\u25aa\u25cf\u25cb\u25a0\uf0b7*\u2013\u2014-]\s*|\(?\d{1,3}(?:\.\d{1,3})*[.):]?(?:\s|$)|[a-z][.)]\s)/i.test(
    run?.text ?? "",
  );

/** Whether two sides are columns to be read one after the other, and not the cells of one table. */
function areColumns(
  left: readonly (readonly Run[])[],
  right: readonly (readonly Run[])[],
): boolean {
  const rows = (lines: readonly (readonly Run[])[]) =>
    lines.filter((line, at) => !isProse(line) && (line.length > 1 || isAligned(lines, at)));
  // Beside the last column of a table stand the other cells of its rows, not another text.
  const isText = (side: readonly (readonly Run[])[], other: readonly (readonly Run[])[]) =>
    wholeLines(side) > 2 &&
    level(side, rows(other)) <= 0.4 &&
    rows(side).length <= 0.4 * side.length;

  const [isLeft, isRight] = [isText(left, right), isText(right, left)];
  if (isList(left) && isList(right)) return true;
  /** The part of its lines that are running text: a few long cells are none. */
  const share = (side: readonly (readonly Run[])[]) => wholeLines(side) / side.length;
  const levelled = Math.max(level(left, right), level(right, left));
  if (isLeft && isRight) return Math.max(share(left), share(right)) >= 0.25;
  // The first column of a table is seldom running text from edge to edge; its last one often is.
  if (isLeft && share(left) > 0.4 && (levelled < 0.85 || share(right) > 0.35)) return true;
  // One side only: the rows of a table begin level with a line of its text, a table in another column does so by chance.
  return ((isLeft && share(left) >= 0.25) || (isRight && share(right) >= 0.25)) && levelled < 0.75;
}

/** Whether more lines end below each other, or have their middle there, than begin so. */
function isSetApart(runs: readonly Run[]): boolean {
  const lines = linesOf(runs);
  if (lines.length < 4) return false;
  /** The part of the lines at the place most of them share. */
  const shared = (placeOf: (from: number, to: number) => number) => {
    const all = lines.map((line) => placeOf(line[0]?.x ?? 0, line.at(-1)?.end ?? 0));
    const same = all.map((one) => all.filter((x) => Math.abs(x - one) < 1.5).length);
    return Math.max(...same) / lines.length;
  };
  const apart = Math.max(
    shared((_, to) => to),
    shared((from, to) => (from + to) / 2),
  );
  return apart >= 0.7 && apart > shared((from) => from) + 0.15;
}

/** How many lines are running text from one edge to the other; none when most of them stand alone: then they are the long cells of a table. */
function wholeLines(lines: readonly (readonly Run[])[]): number {
  const runs = lines.flat();
  const from = Math.min(...runs.map(({ x }) => x));
  const to = Math.max(...runs.map(({ end }) => end));
  const isWhole = (line: readonly Run[] = []) =>
    isProse(line) && (line.at(-1)?.end ?? 0) - (line[0]?.x ?? 0) > 0.72 * (to - from);
  const isPair = (at: number) =>
    isWhole(lines[at]) &&
    isWhole(lines[at + 1]) &&
    heightOf(lines[at] ?? []) - heightOf(lines[at + 1] ?? []) <
      NEXT_LINE * (lines[at]?.[0]?.size ?? 0);
  const whole = lines.filter((line) => isWhole(line)).length;
  const close = lines.filter((_, at) => isPair(at) || isPair(at - 1)).length;
  return close >= 0.5 * whole ? whole : 0;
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

function flow(runs: readonly Run[], { sizes }: Place): PdfBlock[] {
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
  /** Whether one of its lines may be a row. */
  let doubt: Pick<PdfBlock, "isDoubtful"> = {};
  /** The lines of the printed block just written, to go on with it. */
  let loose: (readonly Run[])[] = [];
  let before: readonly Run[] = [];
  /** Where the line before stands; `undefined` after a heading or a table. */
  let last: number | undefined;
  const flush = () => {
    if (text !== "")
      blocks.push({ ...(itemOf(text) ?? { kind: "paragraph", text }), y: begin, ...doubt });
    [text, doubt] = ["", {}];
  };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] as Run[];
    const end = endOfCells(lines, at, sizes);
    if (end > at) {
      flush();
      const own = lines.slice(at, end);
      blocks.push({ ...printedOf(own), y: line[0]?.y ?? 0 });
      at = end - 1;
      last = undefined;
      continue;
    }
    const whole = line.map((run) => run.text.replace(/\s+/g, " ").trim()).join(" ");
    const y = heightOf(line);
    const size = Math.max(...line.map((run) => run.size));
    const own = line.map((run) => itemOf(run.text));
    const isCounted = own.every(
      (item, one) => item?.number !== undefined && item.number === (own[0]?.number ?? 0) + one,
    );
    if (line.length > 1 && isCounted) {
      // Steps in boxes beside each other, whose numbers say in which order they are read.
      flush();
      for (const item of own) if (item !== undefined) blocks.push({ ...item, y });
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
        ...printedOf(loose),
        y: heightOf(loose[0] ?? line),
      };
      if (isMore) blocks[blocks.length - 1] = block;
      else blocks.push(block);
      last = y;
      continue;
    }
    const ofRow = mayBeRow(lines, at) ? ({ isDoubtful: true } as const) : {};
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
      const isMore = !beside(before, line);
      before = line;
      const level = isLarge ? levelOf(size, sizes) : 4;
      const above = blocks.at(-1);
      // A long heading goes on in the next line.
      if (
        isLarge &&
        isMore &&
        above?.kind === "heading" &&
        above.level === level &&
        last !== undefined &&
        last - y < 1.6 * size
      )
        blocks[blocks.length - 1] = { ...above, text: joinLines(above.text, whole), ...ofRow };
      else blocks.push({ kind: "heading", level, text: whole, y, ...ofRow });
      last = y;
      continue;
    }
    loose = [];
    // Nor does a text go on far to the left or right of where its line before begins.
    const isBeside =
      beside(before, line) ||
      (text !== "" && Math.abs((before[0]?.x ?? 0) - (line[0]?.x ?? 0)) > 4 * size);
    // The line before ended early or is short, and this one begins as a new one does: an address, a list of values, lines of a program.
    const isBroken =
      ((before.at(-1)?.end ?? right) < left + 0.6 * (right - left) ||
        (before.at(-1)?.end ?? right) - (before[0]?.x ?? left) < 0.4 * (right - left)) &&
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
      // A note in small letters below the text.
      Math.abs(size - beginSize) > 0.15 * size ||
      last === undefined ||
      last - y > Math.min(1.75 * size, 1.3 * usual)
    )
      flush();
    if (text === "") [begin, beginX, beginSize] = [y, line[0]?.x ?? 0, size];
    text = joinLines(text, whole);
    doubt = { ...doubt, ...ofRow };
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

/** Lines of one text stand closer than this many sizes of their letters. */
const NEXT_LINE = 1.65;

/** Whether a line holds texts beside each other, as the row of a table does. */
function isCells(lines: readonly (readonly Run[])[], at: number): boolean {
  const line = lines[at] ?? [];
  if (line.length > 1) return !(line.length === 2 && isMark(line[0]?.text ?? ""));
  const [run] = line;
  if (run === undefined || itemOf(run.text) !== undefined) return false;
  if (isAligned(lines, at)) return true;
  if (atomsOf(run).length < 2) return false;
  // A line stretched to the edge has the same gap between all of its words.
  const gaps = run.gaps.map(({ x, end }) => x - end);
  const isStretched =
    gaps.length > 1 &&
    gaps.length === run.text.split(" ").length - 1 &&
    Math.max(...gaps) < 0.6 * run.size &&
    Math.max(...gaps) - Math.min(...gaps) < 0.1 * run.size;
  return !isStretched && run.text.length <= 60;
}

/** Whether a line that is read as a text may be the row of a table: a gap in it is no space, and the line above or below looks like a row as well. */
const mayBeRow = (lines: readonly (readonly Run[])[], at: number): boolean =>
  mayBeCells(lines[at] ?? []) &&
  [at - 1, at + 1].some((one) => {
    const other = lines[one] ?? [];
    const isNear =
      Math.abs(heightOf(lines[at] ?? []) - heightOf(other)) < 3 * (other[0]?.size ?? 0);
    return isNear && (mayBeCells(other) || isCells(lines, one));
  });

/** Whether a file that writes signs for its spaces has none in a whole line, only gaps. */
const hasOnlyCells = (line: readonly Run[]): boolean =>
  line.some(
    ({ signed, gaps, text }) =>
      signed && gaps.length > 0 && gaps.length === text.split(" ").length - 1,
  );

/** Whether even narrow gaps of a line are those between cells. */
function isAligned(lines: readonly (readonly Run[])[], at: number): boolean {
  const line = lines[at] ?? [];
  if (hasOnlyCells(line)) return true;
  const isPair = (one: number) => isLikeNext(lines, one) || shareGap(lines, one);
  if (line.every(({ signed }) => signed)) return isPair(at - 1) || isPair(at);
  // Each gap may be a space. The words of three lines hardly ever stand below each other.
  return [at - 2, at - 1, at].some((one) => isPair(one) && isPair(one + 1));
}

interface Gap {
  readonly left: Atom;
  readonly right: Atom;
}

function gapsOf(line: readonly Run[] = []): Gap[] {
  const atoms = line.flatMap((run) => atomsOf(run, 0, true));
  return atoms.slice(1).map((right, before) => ({ left: atoms[before] as Atom, right }));
}

/** Whether two gaps leave a strip empty together. */
const isStrip = (one: Gap, other: Gap): boolean =>
  Math.min(one.right.x, other.right.x) - Math.max(one.left.end, other.left.end) > 1;

/** Whether a gap of a line and one of the next stand at the same place, with a text beside them that begins or ends there too, or has its middle there. */
function shareGap(lines: readonly (readonly Run[])[], at: number): boolean {
  const next = gapsOf(lines[at + 1]);
  const isSame = (one: number, other: number) => Math.abs(one - other) < 1.5;
  const middle = ({ x, end }: Atom) => (x + end) / 2;
  return gapsOf(lines[at]).some((gap) =>
    next.some(
      (below) =>
        isStrip(gap, below) &&
        (isSame(gap.left.end, below.left.end) ||
          isSame(gap.right.x, below.right.x) ||
          isSame(middle(gap.left), middle(below.left)) ||
          isSame(middle(gap.right), middle(below.right))),
    ),
  );
}

/** Whether the texts of a line and the next one stand below each other, one by one: no two lines of running text do. */
function isLikeNext(lines: readonly (readonly Run[])[], at: number): boolean {
  const [own, next] = [gapsOf(lines[at]), gapsOf(lines[at + 1])];
  if (own.length === 0 || own.length !== next.length) return false;
  const isBelow = (one: Atom, other: Atom) => {
    const [left, right] = [one.x - other.x, one.end - other.end];
    return Math.min(Math.abs(left), Math.abs(right), Math.abs(left + right) / 2) < 1.5;
  };
  return own.every((gap, one) => {
    const below = next[one] as Gap;
    return isStrip(gap, below) && isBelow(gap.left, below.left) && isBelow(gap.right, below.right);
  });
}

/** Behind the last of the lines from `at` on that may be a table; `at` when none does. */
function endOfCells(lines: readonly Run[][], at: number, { body }: Sizes): number {
  const step = (one: number) => heightOf(lines[one - 1] ?? []) - heightOf(lines[one] ?? []);
  const isClose = (one: number) => step(one) < NEXT_LINE * (lines[one]?.[0]?.size ?? 0);
  let from = at;
  if (!isCells(lines, at)) {
    // The first line of a head may stand above one column only.
    const [own, next] = [lines[at]?.[0], lines[at + 1]?.[0]];
    const count = (line: readonly Run[] = []) =>
      line.flatMap((run) => atomsOf(run, 0, true)).length;
    // A line of its own above one column, written like the line below: the first line of a head that goes on there.
    const isPart =
      own !== undefined &&
      next !== undefined &&
      lines[at]?.length === 1 &&
      own.text.length <= 24 &&
      own.bold === next.bold &&
      Math.abs(own.size - next.size) < 0.05 * own.size &&
      (lines[at + 1] ?? []).filter((run) => run.x < own.end && run.end > own.x).length < 2;
    const isHead =
      own !== undefined &&
      next !== undefined &&
      (((own.x > next.x + 3 || isPart) && isClose(at + 1)) ||
        // Or its texts are as many as those of a row below, though none stands above another.
        (count(lines[at]) > 1 &&
          lines.slice(at + 1, at + 7).some((line) => count(line) === count(lines[at])))) &&
      step(at + 1) < 3.4 * body;
    if (!isHead || !isCells(lines, at + 1)) return at;
    from = at + 1;
  }
  let [end, many] = [from + 1, hasOnlyCells(lines[from] ?? []) ? 2 : 1];
  // Rows with one text only may stand between the others, a few in the first column, any number further right.
  const left = Math.min(...(lines[from] ?? []).map(({ x }) => x));
  let single = 0;
  for (let one = end; one < lines.length && single < 6; one++) {
    if (step(one) > 3.4 * body) break;
    if ((lines[one]?.[0]?.x ?? 0) < left + 2 * body) single++;
    const isRow =
      (lines[one] as Run[]).some((run) => atomsOf(run).length > 1) || isCells(lines, one);
    if (!isRow || (lines[one] as Run[]).some((run) => itemOf(run.text) !== undefined)) continue;
    many++;
    single = 0;
    end = one + 1;
  }
  // The first ones tell whether they are rows, however many a page holds.
  const rows = lines.slice(from, Math.min(end, from + 60));
  // What stands close below the last row may go on in one of its cells.
  while (end < lines.length && isClose(end)) end++;
  if (many < 2) {
    // Rows that have their first text only: below one line of cells, short texts are no paragraph.
    const { length, 0: first } = lines[from] ?? [];
    let last = from + 1;
    const isShort = ([run, more]: readonly Run[] = []) =>
      run !== undefined &&
      more === undefined &&
      run.text.length <= 24 &&
      Math.abs(run.size - (first?.size ?? 0)) < 0.05 * run.size &&
      !run.bold &&
      itemOf(run.text) === undefined;
    while (length !== undefined && length > 1 && isShort(lines[last]) && step(last) < 3.4 * body)
      last++;
    return last > from + 1 ? last : at;
  }
  // Only narrow gaps: a table when they stand below each other, else a text whose gaps do so by chance.
  if (rows.some(({ length }) => length > 1) || haveStrips(rows)) return end;
  const aligned = rows.filter((_, one) => isAligned(rows, one)).length;
  const isChance = rows.length < 3 && !isLikeNext(rows, 0) && !rows.some(hasOnlyCells);
  return aligned >= (2 * rows.length) / 3 && !isChance ? end : at;
}

/** Whether gaps wider than a space stand below each other in two lines at least, and no line crosses them. */
function haveStrips(lines: readonly (readonly Run[])[]): boolean {
  const all = lines.map((line) => line.flatMap((run) => atomsOf(run)));
  const gaps = all.flatMap((atoms, line) =>
    atoms.slice(1).map((right, before) => ({ line, left: atoms[before] as Atom, right })),
  );
  const isCrossed = (from: number, to: number) =>
    all.some((atoms) => atoms.some(({ x, end }) => x < to && end > from));
  return gaps.some((one) =>
    gaps.some((other) => {
      const [from, to] = [
        Math.max(one.left.end, other.left.end),
        Math.min(one.right.x, other.right.x),
      ];
      return other.line > one.line && to - from > 1 && !isCrossed(from, to);
    }),
  );
}
