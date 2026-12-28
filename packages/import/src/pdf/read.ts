import { createHash } from "node:crypto";
import { extractOutline, registerImageDecoders } from "unpdf";
import { inOwnOrder, linesOf, type PdfBlock, type Run, runsOf, withScripts } from "./blocks";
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
import { blocksByPosition, countSizes, type Sizes, sizesOf } from "./layout";
import { openPdf } from "./open";
import { pictureOf } from "./pictures";
import { blocksByTags, type TagNode } from "./tags";
import { writePage } from "./write";

/** What a page of the file has and its text does not, or has only in a simpler form. */
export type PdfLost =
  | "table-printed"
  | "table-simplified"
  | "drawing"
  | "unseen-text"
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

/** Pages on each side a line at the edge is compared with, to tell a running header. */
const NEIGHBOURS = 4;
/** The part of a page's height at its top and bottom where headers and footers stand. */
const EDGE = 0.08;
/** Pages whose letters say how large the running text of the file is. */
const SAMPLE = 40;
/** A page is a scan when pictures cover more than this part of it and fewer letters than these are to be seen. */
const SCAN = { covered: 0.5, letters: 20 } as const;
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
  readonly drawing: PageDrawing;
  readonly tree: TagNode | null;
  readonly pictures: readonly HeldPicture[];
  readonly edges: readonly EdgeText[];
  readonly tooLarge: number;
}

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
  // pdf.js names a picture it leaves out for its size in a warning only. Nothing else of it goes on: it may quote the file.
  const { warn } = console;
  let tooLarge = 0;
  console.warn = (text: unknown) => {
    if (String(text).includes("exceeded maximum allowed size")) tooLarge++;
  };
  try {
    return await readPages(file, options, () => {
      const count = tooLarge;
      tooLarge = 0;
      return count;
    });
  } finally {
    console.warn = warn;
  }
}

/** `tooLarge`: how many pictures were left out for their size since it was asked last. */
async function readPages(
  file: Uint8Array,
  options: PdfOptions,
  tooLarge: () => number,
): Promise<number> {
  const pdf = await openPdf(file, options);
  try {
    registerImageDecoders();
    const layers = await pdf.getOptionalContentConfig();
    const outline = await outlineOf(pdf, options.clean);
    const total = pdf.numPages;
    const draw = async (number: number) => {
      const page = await pdf.getPage(number);
      tooLarge();
      const drawn = await readDrawing(page as unknown as PdfPage, layers);
      const clean = (pieces: readonly TextPiece[]) =>
        pieces.map((piece) => ({ ...piece, text: options.clean(piece.text) }));
      const drawing = {
        ...drawn,
        texts: withScripts(clean(drawn.texts)),
        unseen: clean(drawn.unseen),
      };
      return { page, drawing, left: tooLarge() };
    };

    const letters = new Map<number, number>();
    const step = Math.max(1, Math.floor(total / SAMPLE));
    for (let number = 1; number <= total; number += step) {
      const { page, drawing } = await draw(number);
      countSizes(runsOf(drawing.texts), letters);
      page.cleanup();
    }
    const sizes = sizesOf(letters);

    const held: Held[] = [];
    let done = 0;
    const pictures = new Map<string, Made>();
    for (let number = 1; number <= total; number++) {
      const { page, drawing, left } = await draw(number);
      held.push({
        ...{ number, drawing, tooLarge: left },
        tree: (await page.getStructTree().catch(() => null)) as TagNode | null,
        pictures: await picturesOf(page as unknown as PdfPage, drawing, options, pictures),
        edges: edgeTexts(drawing, number),
      });
      page.cleanup();
      while (done < number && (number === total || done + 1 + NEIGHBOURS <= number)) {
        done++;
        const near = held.filter((one) => Math.abs(one.number - done) <= NEIGHBOURS);
        const own = near.find((one) => one.number === done);
        if (own !== undefined)
          await options.page(await textOfPage(own, near, sizes, outline, options));
        while ((held[0]?.number ?? done) < done - NEIGHBOURS + 1) held.shift();
      }
    }
    return total;
  } finally {
    await pdf.loadingTask.destroy();
  }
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

const isScan = ({ covered, texts }: PageDrawing) =>
  covered > SCAN.covered && lettersIn(texts) < 4 * SCAN.letters;

async function picturesOf(
  page: PdfPage,
  drawing: PageDrawing,
  options: PdfOptions,
  known: Map<string, Made>,
): Promise<HeldPicture[]> {
  const load = (id: string) => objectOf<Pixels>(page, id);
  // A scanned page comes as one picture, whatever it is made of.
  const isWhole = isScan(drawing);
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
    const key = `${names.join()} ${box.map(Math.round).join()}`;
    let made: Made;
    if (options.take !== undefined) {
      made =
        isShared && known.has(key)
          ? known.get(key)
          : await pictureOf(group, box, load, {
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
}

const isAtEdge = ({ y }: { readonly y: number }, height: number, edge = EDGE) =>
  y > height * (1 - edge) || y < height * edge;

function edgeTexts({ texts, height }: PageDrawing, page: number): EdgeText[] {
  return runsOf(texts.filter((piece) => !piece.turned && isAtEdge(piece, height))).map((run) => {
    const place = `${Math.round(run.y / 3)}`;
    const text = run.text.trim();
    const numbers = [...text.matchAll(/\d{1,6}/g)].slice(0, 5);
    return {
      run,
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
  sizes: Sizes,
  outline: Outline,
  options: PdfOptions,
): Promise<PdfPageText> {
  const { number, drawing } = own;
  const runningKeys = runningOf(near, ({ edges }) => edges.flatMap(({ keys }) => keys));
  const running = own.edges.filter(({ keys }) => keys.some((key) => runningKeys.has(key)));
  // Only the text that repeats itself: beside it, on the same line, may stand something that does not.
  const isRunning = ({ y, x, end, turned }: TextPiece) =>
    !turned &&
    running.some(
      ({ run }) => Math.abs(run.y - y) < 0.5 * run.size && x > run.x - 1 && end < run.end + 1,
    );
  const texts = drawing.texts.flatMap((piece) => {
    if (isRunning(piece)) return [];
    if (piece.mark !== "artifact") return [piece];
    // The file calls it decoration. At the edge that is a header; elsewhere people read it all the same.
    return isAtEdge(piece, drawing.height, 1.25 * EDGE) ? [] : [{ ...piece, mark: null }];
  });
  const runningPictures = runningOf(near, (page) => page.pictures.map(({ key }) => key));

  const lost: Partial<Record<PdfLost, number>> = {};
  const lose = (code: PdfLost, count: number) => {
    if (count > 0) lost[code] = (lost[code] ?? 0) + count;
  };
  const isScanned = drawing.covered > SCAN.covered && lettersIn(texts) < SCAN.letters;
  const hidden = drawing.unseen.filter((piece) => piece.text.trim() !== "");
  let read = texts;
  let recognised: PdfBlock[] = [];
  if (isScanned) {
    lose("scanned", 1);
    // A scanner has read the letters itself and laid them below the picture.
    if (lettersIn(hidden) >= SCAN.letters) {
      lose("recognised-text", 1);
      // Neither headings nor tables: the picture shows them, and the letters are not certain.
      recognised = isGarbled(hidden)
        ? []
        : inOwnOrder(hidden, true).map((text) => ({ kind: "paragraph", text }));
    }
  } else lose("unseen-text", linesOf(runsOf(hidden)).length);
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
    blocksByPosition(runsOf(pieces) as Run[], drawing.width, sizes, pictures);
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
  // A note in the margin or a stamp: seen, but in no order with the rest.
  for (const { text } of read.filter(({ turned }) => turned))
    blocks.push({ kind: "paragraph", text: text.replace(/\s+/g, " ").trim() });

  const names: (string | undefined)[] = [];
  for (const { made } of shown)
    names.push(made === undefined ? undefined : await options.take?.(made.png));
  if (options.take !== undefined)
    lose("picture-unreadable", names.filter((name) => name === undefined).length);
  lose("picture-reduced", shown.filter(({ made }) => made?.reduced).length);
  lose("picture-too-large", own.tooLarge);
  lose("table-simplified", tagged?.simplified ?? 0);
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
  return {
    number,
    chapter: chapter === undefined || chapter === number ? null : chapter,
    title: outline.titles.get(number) ?? heading?.text ?? null,
    text: writePage(blocks, (at) => {
      const name = names[at];
      return name === undefined ? undefined : `picture:${name}`;
    }),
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

/** A provisional name for a picture. */
export const pictureName = (png: Uint8Array): string =>
  createHash("sha256").update(png).digest("hex");
