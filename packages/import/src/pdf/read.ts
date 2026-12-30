import { extractOutline, registerImageDecoders } from "unpdf";
import { countMargins } from "../document/margins";
import {
  countSpaces,
  hasSigns,
  inOwnOrder,
  isExact,
  linesOf,
  type PdfBlock,
  type Run,
  runsOf,
  withScripts,
} from "./blocks";
import {
  type Box,
  type DrawnPicture,
  objectOf,
  type PageDrawing,
  type PdfPage,
  type Pixels,
  readDrawing,
  type TextPiece,
} from "./drawing";
import { gridsOf } from "./grid";
import { type Lack, pagesLacking } from "./lacking";
import { blocksByPosition, countSizes, type Sizes, sizesOf } from "./layout";
import { annotationsOf, openWhole, type PdfDocument } from "./open";
import { pictureOf } from "./pictures";
import { splitSheets } from "./split";
import { blocksByTags, type TagNode } from "./tags";
import { blocksOfTurned } from "./turned";
import { writePage } from "./write";

/** What a page of the file has and its text does not, or has only in a simpler form. */
export type PdfLost =
  /** The file names the page, and it or its content is not in it. */
  | "page-missing"
  | "table-printed"
  | "table-simplified"
  /** The page can be read in another way, too: whoever reads it has to look at the original. */
  | "layout-doubtful"
  | "drawing"
  | "unseen-text"
  | "doubtful-text"
  | "header-footer"
  | "header-marked"
  | "scanned"
  | "recognised-text"
  | "unreadable-text"
  | "picture-unreadable"
  | "picture-too-large"
  | "picture-reduced";

/** One page of the file. */
export interface PdfPageText {
  /** From 1 on. */
  readonly number: number;
  /** The page its chapter begins on, by the file's outline; `null` on that page itself and without an outline. */
  readonly chapter: number | null;
  readonly title: string | null;
  /** Markdown of the closed subset. Each picture stands in it by the name `take` gave it. */
  readonly text: string;
  readonly tables: number;
  readonly pictures: number;
  readonly lost: Readonly<Partial<Record<PdfLost, number>>>;
}

export interface PdfOptions {
  /** The most pages. */
  readonly pages: number;
  readonly copyAllowed: boolean;
  /** Takes out of a text what no reader sees (`cleanForeignText`). */
  readonly clean: (text: string) => string;
  /** Gets a picture as PNG each time a page shows it, and names it; absent: the pictures do not come along. */
  readonly take?: (png: Uint8Array) => Promise<string>;
  readonly page: (page: PdfPageText) => Promise<void>;
}

/** Texts at the edges of one page that are looked at for a mark. */
const MARGINS_MAX = 200;
/** Pages on each side a line at the edge is compared with, to tell a running header. */
const NEIGHBOURS = 4;
/** The part of a page's height at its top and bottom where headers and footers stand. */
const EDGE = 0.08;
/** Pages whose letters say how large the running text of the file is. */
const SAMPLE = 40;
/** A page is a scan when pictures cover more than this part of it and fewer letters than these are to be seen. */
const SCAN = { covered: 0.5, whole: 0.85, letters: 20 } as const;
/** Dots per inch of a scanned page: letters of 7 points stay readable. */
const SCAN_DPI = 150;
/** Points of the longer side of any picture. */
const PICTURE_MOST = 2400;
/** Bytes of a picture as PNG: it leaves the process as a part of its own, which has a limit. */
const PICTURE_BYTES = 2_500_000;
/** A picture smaller than this on both sides, in points, is a sign and no picture. */
const SIGN = 20;
/** Curves of a page from which on it has a drawing. */
const DRAWING = 5;

/** A page that has been read and waits for its neighbours. */
interface Held {
  readonly number: number;
  /** The file names it, and it is not there, or its content is not. */
  readonly isMissing: boolean;
  /** A part of it is not in the file, or cannot be read. */
  readonly isPart: boolean;
  readonly drawing: PageDrawing;
  readonly tree: TagNode | null;
  readonly pictures: readonly HeldPicture[];
  readonly edges: readonly EdgeText[];
  readonly tooLarge: number;
}

const showsNothing = (drawing: PageDrawing): boolean =>
  [
    ...[drawing.texts, drawing.unseen, drawing.recognised],
    ...[drawing.pictures, drawing.rules, drawing.shapes],
  ].every(({ length }) => length === 0);

/** A page that is not in the file. */
const NOTHING = {
  ...{ isMissing: true, isPart: false },
  drawing: {
    ...{ width: 0, height: 0, covered: 0, bars: [], rules: [], shapes: [], pictures: [] },
    ...{ texts: [], doubtful: [], unseen: [], recognised: [] },
  },
  ...{ tree: null, pictures: [], edges: [], tooLarge: 0 },
} as const satisfies Omit<Held, "number">;

interface HeldPicture {
  readonly box: Box;
  readonly mark: TextPiece["mark"];
  readonly made: Made;
  readonly key: string;
}

/** A picture as it comes along; `undefined`: its pixels cannot be read. */
type Made = Awaited<ReturnType<typeof pictureOf>>;

const lettersIn = (pieces: readonly { readonly text: string }[]) =>
  pieces.reduce((sum, { text }) => sum + text.replace(/\s/g, "").length, 0);

/**
 * Reads a PDF file from outside, one page after the other, so that memory does not grow with their number. **The file is hostile: call this only
 * in a process that can be ended.** It follows nothing, runs nothing and asks nobody. `file` belongs to the reader afterwards.
 *
 * @returns the number of pages
 * @throws PdfRefused
 */
export async function readPdf(file: Uint8Array, options: PdfOptions): Promise<number> {
  // pdf.js names what it leaves out in a warning only. Nothing else of it goes on: it may quote the file.
  const { warn } = console;
  let leftOut: LeftOut = { tooLarge: 0, unreadable: 0 };
  console.warn = (text: unknown) => {
    const { tooLarge, unreadable } = leftOut;
    if (String(text).includes("exceeded maximum allowed size"))
      leftOut = { tooLarge: tooLarge + 1, unreadable };
    else if (UNREADABLE.test(String(text))) leftOut = { tooLarge, unreadable: unreadable + 1 };
  };
  try {
    return await readPages(file, options, () => {
      const last = leftOut;
      leftOut = { tooLarge: 0, unreadable: 0 };
      return last;
    });
  } finally {
    console.warn = warn;
  }
}

/** What pdf.js has left out of what it was to draw. */
interface LeftOut {
  /** Pictures, for their size. */
  readonly tooLarge: number;
  /** Parts that are not in the file, and what stands behind a mistake in the content. */
  readonly unreadable: number;
}

/** How pdf.js names these. */
const UNREADABLE = /getOperatorList - ignoring (?:XObject|errors during)|ignoring sub-stream/;

/** `leftOut`: what was left out since it was asked last. */
async function readPages(
  file: Uint8Array,
  options: PdfOptions,
  leftOut: () => LeftOut,
): Promise<number> {
  const { pdf, missing } = await openWhole(file, options);
  try {
    registerImageDecoders();
    const layers = await pdf.getOptionalContentConfig();
    const outline = await outlineOf(pdf, options.clean);
    const total = pdf.numPages;
    const annotations = annotationsOf(pdf);
    const lacking = await lackingIn(pdf);
    const draw = async (number: number) => {
      const page = await pdf.getPage(number);
      leftOut();
      const drawn = await readDrawing(page as unknown as PdfPage, layers, () =>
        annotations(number),
      );
      const clean = (pieces: readonly TextPiece[]) =>
        pieces.map((piece) => ({ ...piece, text: options.clean(piece.text) }));
      const left = leftOut();
      // Nobody knows where a picture lies that was left out for its size, so nobody knows what it covers.
      const isUnknown = left.tooLarge > 0;
      const drawing = {
        ...drawn,
        texts: isUnknown ? [] : withScripts(clean(drawn.texts)),
        unseen: clean(
          isUnknown ? [...drawn.unseen, ...drawn.texts, ...drawn.recognised] : drawn.unseen,
        ),
        recognised: isUnknown ? [] : clean(drawn.recognised),
      };
      return { page, drawing, left };
    };

    const letters = new Map<number, number>();
    let signed = false;
    const spaces = { signs: 0, gaps: 0 };
    const step = Math.max(1, Math.floor(total / SAMPLE));
    for (let number = 1; number <= total; number += step) {
      if (missing.has(number)) continue;
      const { page, drawing } = await draw(number);
      const runs = runsOf(drawing.texts);
      signed ||= hasSigns(runs);
      countSpaces(runs, spaces);
      countSizes(runs, letters);
      page.cleanup();
    }
    const sizes = { ...sizesOf(letters), signed, exact: signed && isExact(spaces) };

    const held: Held[] = [];
    let done = 0;
    const pictures = new Map<string, Made>();
    const isSplit = splitSheets();
    for (let number = 1; number <= total; number++) {
      if (missing.has(number)) held.push({ ...NOTHING, number });
      else {
        const { page, drawing, left } = await draw(number);
        const tree = (await page.getStructTree().catch(() => null)) as TagNode | null;
        const lack = page.ref ? lacking.get(page.ref.num) : undefined;
        const isMissing = lack?.isAll === true && left.tooLarge === 0 && showsNothing(drawing);
        held.push({
          ...{ number, drawing, tree, tooLarge: left.tooLarge },
          ...{ isMissing, isPart: !isMissing && (lack?.isPart === true || left.unreadable > 0) },
          pictures: await picturesOf(page as unknown as PdfPage, drawing, options, pictures),
          edges: edgeTexts(drawing, number, tree !== null),
        });
        page.cleanup();
      }
      while (done < number && (number === total || done + 1 + NEIGHBOURS <= number)) {
        done++;
        const near = held.filter((one) => Math.abs(one.number - done) <= NEIGHBOURS);
        const own = near.find((one) => one.number === done);
        if (own !== undefined)
          await options.page(await textOfPage(own, near, sizes, outline, options, isSplit));
        while ((held[0]?.number ?? done) < done - NEIGHBOURS + 1) held.shift();
      }
    }
    return total;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** The pages of which something is not in the file, or is damaged, by their objects: pdf.js says nothing of it. */
async function lackingIn(pdf: PdfDocument): Promise<ReadonlyMap<number, Lack>> {
  const objects = new Set<number>();
  for (let number = 1; number <= pdf.numPages; number++) {
    const { ref } = await pdf.getPage(number);
    if (ref) objects.add(ref.num);
  }
  return pagesLacking(await pdf.getData(), objects);
}

interface Outline {
  /** The first entry that begins on a page. */
  readonly titles: ReadonlyMap<number, string>;
  /** The pages on which the entries of the highest level begin, rising. */
  readonly chapters: readonly number[];
}

async function outlineOf(
  pdf: Parameters<typeof extractOutline>[0],
  clean: (text: string) => string,
): Promise<Outline> {
  const titles = new Map<number, string>();
  const chapters = new Set<number>();
  type Entry = Awaited<ReturnType<typeof extractOutline>>[number];
  const walk = (entries: readonly Entry[], depth: number) => {
    for (const { title, targetPageNumber: page, items } of entries) {
      const text = clean(title).replace(/\s+/g, " ").trim();
      if (page !== null && page !== undefined && text !== "") {
        if (!titles.has(page)) titles.set(page, text);
        if (depth === 0) chapters.add(page);
      }
      if (depth < 20) walk(items, depth + 1);
    }
  };
  // A broken outline costs its titles, not the file.
  walk(await extractOutline(pdf).catch(() => []), 0);
  return { titles, chapters: [...chapters].sort((a, b) => a - b) };
}

/** Pictures that belong together: strips of one, or a mask over its background. */
function groupsOf(pictures: readonly DrawnPicture[]): DrawnPicture[][] {
  const groups: { box: Box; readonly pictures: DrawnPicture[] }[] = [];
  const touches = (a: Box, b: Box) =>
    a[0] <= b[2] + 1 && b[0] <= a[2] + 1 && a[1] <= b[3] + 1 && b[1] <= a[3] + 1;
  // Hundreds of small parts are a drawing made of pictures, each compared with a few groups only.
  for (const picture of pictures.slice(0, 2000)) {
    const own = groups.filter(({ box }) => touches(box, picture.box));
    const [first, ...others] = own;
    if (first === undefined) {
      groups.push({ box: picture.box, pictures: [picture] });
      continue;
    }
    first.pictures.push(picture);
    first.box = around([first.box, picture.box]);
    for (const other of others) {
      first.pictures.push(...other.pictures);
      first.box = around([first.box, other.box]);
      groups.splice(groups.indexOf(other), 1);
    }
  }
  const order = new Map(pictures.map((picture, at) => [picture, at]));
  return groups.map((group) =>
    group.pictures.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
  );
}

const around = (boxes: readonly Box[]): Box => [
  Math.min(...boxes.map((box) => box[0])),
  Math.min(...boxes.map((box) => box[1])),
  Math.max(...boxes.map((box) => box[2])),
  Math.max(...boxes.map((box) => box[3])),
];

/**
 * Whether a page is a picture: it covers most of the page, and hardly any letters are to be seen, or fewer than a scanner has laid invisibly below it, or no
 * more than a stamp of a line or two on a picture of the whole page.
 */
function isScan(
  { covered }: PageDrawing,
  texts: readonly TextPiece[],
  recognised: readonly TextPiece[],
): boolean {
  if (covered <= SCAN.covered) return false;
  const letters = lettersIn(texts);
  return (
    letters < SCAN.letters ||
    lettersIn(recognised) > Math.max(letters, SCAN.letters) ||
    (covered > SCAN.whole && linesOf(runsOf(texts)).length < 3)
  );
}

async function picturesOf(
  page: PdfPage,
  drawing: PageDrawing,
  options: PdfOptions,
  known: Map<string, Made>,
): Promise<HeldPicture[]> {
  const load = (id: string) => objectOf<Pixels>(page, id);
  // A scanned page comes as one picture, whatever it is made of.
  const isWhole = isScan(drawing, drawing.texts, drawing.recognised);
  const groups = isWhole ? [[...drawing.pictures]] : groupsOf(drawing.pictures);
  const all: HeldPicture[] = [];
  for (const group of groups) {
    const [first] = group;
    if (first === undefined) continue;
    const box = around(group.map((picture) => picture.box));
    if (Math.max(box[2] - box[0], box[3] - box[1]) < SIGN) continue;
    // What several pages use has the same name on all of them.
    const names = group.map(({ source }) => (typeof source === "string" ? source : ""));
    const isShared = names.every((name) => name.startsWith("g_"));
    const over = (drawing.bars ?? []).filter(
      ({ box: [x0, y0, x1, y1], at }) =>
        at > first.at && x0 < box[2] && x1 > box[0] && y0 < box[3] && y1 > box[1],
    );
    const key = `${names.join()} ${[box, ...over.map((bar) => bar.box)].flat().map(Math.round).join()}`;
    let made: Made;
    if (options.take !== undefined) {
      made =
        isShared && known.has(key)
          ? known.get(key)
          : drawing.bars === null
            ? undefined
            : await pictureOf(group, over, box, load, {
                dpi: isWhole ? SCAN_DPI : Number.POSITIVE_INFINITY,
                ...{ most: PICTURE_MOST, bytes: PICTURE_BYTES },
              });
      if (isShared && known.size < 100) known.set(key, made);
    }
    all.push({ box, mark: first.mark, made, key });
  }
  return all;
}

/** A text at the edge of a page. */
interface EdgeText {
  readonly run: Run;
  /** What names it on another page: its place and words, with one number of it as far from the number of the page as it is. */
  readonly keys: readonly string[];
  /** As many texts beside each other as the lines below have: it may be the head of a table that goes on. */
  readonly isHead: boolean;
  /** One of the rows of a table, so it stays, however many pages show the same value there. */
  readonly isRow: boolean;
}

const isAtEdge = ({ y }: { readonly y: number }, height: number, edge = EDGE) =>
  y > height * (1 - edge) || y < height * edge;

function edgeTexts(
  { texts, height, rules }: PageDrawing,
  page: number,
  hasTags: boolean,
): EdgeText[] {
  const lines = linesOf(runsOf(texts.filter((piece) => !piece.turned)));
  const isContent = (run: Run) =>
    hasTags &&
    texts.some(({ mark, x, y }) => typeof mark === "number" && y === run.y && x === run.x);
  // The rows of a drawn table are none either, however far its head stands from them.
  const grids = gridsOf(rules);
  const isInGrid = ({ x, y }: Run) =>
    grids.some(({ box: [x0, y0, x1, y1] }) => x > x0 && x < x1 && y > y0 && y < y1);
  const above = apartFromText(lines);
  const rows = new Set([...rowsAtEdge(lines), ...rowsAtEdge([...lines].reverse())]);
  const heads = new Set(above.filter((line) => isLikeHead(line, lines.slice(above.length))).flat());
  return [...above, ...apartFromText([...lines].reverse())]
    .flat()
    .filter((run) => isAtEdge(run, height) && !isContent(run) && !isInGrid(run))
    .map((run) => {
      const place = `${Math.round(run.y / 3)}`;
      const text = run.text.trim();
      const numbers = [...text.matchAll(/(?<![\p{L}\d.,-])\d{1,6}(?![\p{L}\d.,-])/gu)].slice(0, 5);
      return {
        run,
        ...{ isHead: heads.has(run), isRow: rows.has(run) },
        keys: [
          `${place} ${text}`,
          ...numbers.map(
            ({ 0: number, index }) =>
              `${place} ${text.slice(0, index)}<${Number(number) - page}>${text.slice(index + number.length)}`,
          ),
        ],
      };
    });
}

/** Whether a line has as many texts beside each other as the next lines have columns of short ones. */
function isLikeHead(line: readonly Run[], below: readonly (readonly Run[])[]): boolean {
  const rows = below.slice(0, 6);
  if (
    line.length < 2 ||
    !rows.some((row) => row.length > 1 && row.some(({ text }) => text.length <= 24))
  )
    return false;
  let [end, columns] = [Number.NEGATIVE_INFINITY, 0];
  for (const run of rows.flat().sort((a, b) => a.x - b.x)) {
    if (run.x >= end) columns++;
    end = Math.max(end, run.end);
  }
  return columns === line.length;
}

/**
 * The texts at the edge that are values of a table: "1" and "Stk" stand in the last row of every page and are no footer. A row stands as far from the next line
 * as rows do, with two texts at least above or below others; and a single value stands elsewhere in its column, too.
 */
function rowsAtEdge(lines: readonly (readonly Run[])[]): Run[] {
  const yOf = (at: number) => lines[at]?.[0]?.y ?? 0;
  const isBelow = (one: Run, other: Run) =>
    [one.x - other.x, one.end - other.end, (one.x + one.end - other.x - other.end) / 2].some(
      (by) => Math.abs(by) < 1.5,
    );
  return lines.slice(0, 6).flatMap((line, at) => {
    const others = lines.slice(at + 1);
    const steps = others
      .slice(1, 8)
      .map((_, one) => Math.abs(yOf(at + 1 + one) - yOf(at + 2 + one)));
    const isNear = Math.abs(yOf(at) - yOf(at + 1)) <= 1.15 * Math.max(0, ...steps);
    // One line like it may be the other edge of the page.
    const rows = others
      .slice(0, 12)
      .filter((row) => line.filter((run) => row.some((other) => isBelow(run, other))).length > 1);
    if (isNear && rows.length > 1) return [...line];
    return line.filter(({ text, x }) =>
      others.some((row) => row.some((run) => run.text === text && Math.abs(run.x - x) < 1.5)),
    );
  });
}

/**
 * The first lines of a page, up to the first gap that is clearly wider than the usual step: a header stands apart from the text, while the first row of a
 * table stands as far from the second one as all others do.
 */
function apartFromText(lines: readonly (readonly Run[])[]): readonly (readonly Run[])[] {
  const steps = lines
    .slice(1)
    .map((line, at) => Math.abs((lines[at]?.[0]?.y ?? 0) - (line[0]?.y ?? 0)));
  const usual = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0;
  const gap = steps.findIndex((step, at) => {
    const size = Math.max(lines[at]?.[0]?.size ?? 0, lines[at + 1]?.[0]?.size ?? 0);
    return step > Math.max(1.8 * size, 1.35 * usual);
  });
  // A page with a header and a line or two has no usual step.
  if (gap === -1) return steps.length < 3 ? lines.slice(0, 1) : [];
  return lines.slice(0, gap + 1);
}

/** What stands at the same place on more than half of the pages around, and on two at least. */
function runningOf<T>(near: readonly Held[], keysOf: (page: Held) => Iterable<T>): Set<T> {
  const counts = new Map<T, number>();
  for (const page of near)
    for (const key of new Set(keysOf(page))) counts.set(key, (counts.get(key) ?? 0) + 1);
  return new Set(
    [...counts].flatMap(([key, count]) => (count > 1 && count > near.length / 2 ? [key] : [])),
  );
}

async function textOfPage(
  own: Held,
  near: readonly Held[],
  sizes: Sizes & { readonly signed: boolean; readonly exact: boolean },
  outline: Outline,
  options: PdfOptions,
  isSplit: ReturnType<typeof splitSheets>,
): Promise<PdfPageText> {
  const { number, drawing } = own;
  const runningKeys = runningOf(near, ({ edges }) => edges.flatMap(({ keys }) => keys));
  // The head of a table that goes on from page to page stands like a header, too. A header stands above other texts as well.
  const others = new Set(
    near.flatMap(({ edges }) => edges.flatMap(({ keys, isHead }) => (isHead ? [] : keys))),
  );
  for (const key of [...runningKeys]) if (!others.has(key)) runningKeys.delete(key);
  const repeated = own.edges.filter(({ keys }) => keys.some((key) => runningKeys.has(key)));
  const running = repeated.filter(({ isRow }) => !isRow);
  // A whole line that repeats and stands like a row may be either.
  const isEdgeDoubtful = [
    ...Map.groupBy(
      own.edges.filter(({ isRow }) => isRow),
      ({ run }) => run.y,
    ).values(),
  ].some((line) => line.length > 1 && line.every((edge) => repeated.includes(edge)));
  // Only the text that repeats itself: beside it, on the same line, may stand something that does not.
  const isRunning = ({ y, x, end, turned }: TextPiece) =>
    !turned &&
    running.some(
      ({ run }) => Math.abs(run.y - y) < 0.5 * run.size && x > run.x - 1 && end < run.end + 1,
    );
  const margins: TextPiece[] = [];
  const texts = drawing.texts.flatMap((piece) => {
    if (isRunning(piece)) {
      margins.push(piece);
      return [];
    }
    if (piece.mark !== "artifact") return [piece];
    // The file calls it decoration. At the edge that is a header; elsewhere people read it all the same.
    if (!isAtEdge(piece, drawing.height, 1.25 * EDGE)) return [{ ...piece, mark: null }];
    margins.push(piece);
    return [];
  });
  const runningPictures = runningOf(near, (page) => page.pictures.map(({ key }) => key));

  const lost: Partial<Record<PdfLost, number>> = {};
  const lose = (code: PdfLost, count: number) => {
    if (count > 0) lost[code] = (lost[code] ?? 0) + count;
  };
  if (own.isMissing) lose("page-missing", 1);
  if (own.isPart) lose("unreadable-text", 1);
  const isScanned = isScan(drawing, texts, drawing.recognised);
  let read = texts;
  let recognised: PdfBlock[] = [];
  if (isScanned) {
    lose("scanned", 1);
    // A scanner has read the letters itself and laid them below the picture. Anything else below it somebody has covered.
    if (lettersIn(drawing.recognised) >= SCAN.letters) {
      lose("recognised-text", 1);
      // Neither headings nor tables: the picture shows them, and the letters are not certain.
      recognised = isGarbled(drawing.recognised)
        ? []
        : inOwnOrder(drawing.recognised, true).map((text) => ({ kind: "paragraph", text }));
    }
  }
  const hidden = isScanned ? drawing.unseen : [...drawing.unseen, ...drawing.recognised];
  lose("unseen-text", linesOf(runsOf(hidden)).length);
  lose("doubtful-text", linesOf(runsOf(drawing.doubtful)).length);
  if (isGarbled(read)) {
    lose("unreadable-text", 1);
    read = [];
  }

  const shown = own.pictures.filter(
    ({ key, mark }) => isScanned || (mark !== "artifact" && !runningPictures.has(key)),
  );
  const straight = read.filter(({ turned }) => !turned);
  const tagged = isScanned
    ? undefined
    : blocksByTags(
        own.tree,
        straight,
        drawing.rules,
        shown.map(({ mark }) => mark),
        drawing.texts.filter(({ mark, turned }) => mark === "artifact" && !turned),
      );
  const byPosition = (pieces: readonly TextPiece[], pictures: readonly Box[]) =>
    blocksByPosition(
      runsOf(pieces, sizes.signed, sizes.exact),
      ...([drawing.width, sizes, pictures, drawing.rules] as const),
    );
  const blocks: PdfBlock[] =
    tagged === undefined
      ? byPosition(
          straight,
          shown.map(({ box }) => box),
        )
      : [...tagged.blocks, ...byPosition(tagged.rest, [])];
  const placed = new Set(blocks.flatMap((block) => (block.kind === "picture" ? [block.at] : [])));
  for (const at of shown.keys()) if (!placed.has(at)) blocks.push({ kind: "picture", at });
  blocks.push(...recognised);
  // In no order with the rest.
  const turned = blocksOfTurned(
    ...([drawing, read.filter((piece) => piece.turned), straight] as const),
    (pieces) => runsOf(pieces, sizes.signed, sizes.exact),
    (runs, width, rules) => blocksByPosition(runs, width, sizes, [], rules),
  );
  for (const block of turned) blocks.push(block);

  const names: (string | undefined)[] = [];
  for (const { made } of shown)
    names.push(made === undefined ? undefined : await options.take?.(made.png));
  if (options.take !== undefined)
    lose("picture-unreadable", names.filter((name) => name === undefined).length);
  lose("picture-reduced", shown.filter(({ made }) => made?.reduced).length);
  lose("picture-too-large", own.tooLarge);
  lose("table-simplified", tagged?.simplified ?? 0);
  const isBeside =
    !isScanned && isSplit(runsOf(straight, sizes.signed, sizes.exact), drawing.width);
  const isUncertain =
    isEdgeDoubtful || isBeside || blocks.some(({ isDoubtful }) => isDoubtful === true);
  lose("layout-doubtful", isUncertain ? 1 : 0);
  lose("table-printed", blocks.filter(({ kind }) => kind === "printed").length);
  const { height } = drawing;
  const curves = drawing.shapes.filter(
    ([, y0, , y1]) => y1 > height * EDGE && y0 < height * (1 - EDGE),
  );
  lose("drawing", curves.length >= DRAWING && !isScanned ? 1 : 0);

  const chapter = outline.chapters.findLast((page) => page <= number);
  const heading = blocks.find(({ kind }) => kind === "heading") as
    | { readonly text: string }
    | undefined;
  const text = writePage(blocks, (at) => {
    const name = names[at];
    return name === undefined ? undefined : `picture:${name}`;
  });
  // The head of a table that goes on stands at the edge as well, and it came along with its table.
  countMargins(
    lost,
    runsOf(margins)
      .slice(0, MARGINS_MAX)
      .flatMap((run) => (text.includes(run.text) ? [] : [run.text])),
  );
  return {
    number,
    chapter: chapter === undefined || chapter === number ? null : chapter,
    title: outline.titles.get(number) ?? heading?.text ?? null,
    text,
    tables: blocks.filter(({ kind }) => kind === "table" || kind === "printed").length,
    pictures: names.filter((name) => name !== undefined).length,
    lost,
  };
}

/** Whether most letters are signs nobody knows: the file's font does not say which letter is which. */
function isGarbled(pieces: readonly TextPiece[]): boolean {
  const text = pieces
    .map((piece) => piece.text)
    .join("")
    .replace(/\s/g, "");
  const unknown = text.match(/[\p{Co}\p{Cc}\p{Cn}\ufffd]/gu)?.length ?? 0;
  return text.length > 0 && unknown > 0.3 * text.length;
}
