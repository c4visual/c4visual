import { getResolvedPDFJS } from "unpdf";
import { common, isInside, type Shape, shapeOf, stretches } from "./shape";

// What one page of a PDF draws, in one pass over its operations: every piece of text a person sees, with its place, and which pictures,
// lines and drawings there are. The text comes from the drawing itself, not from the reader's own list of texts, because
// only here colour, clipping and what lies above are known for every single character: white on white, text beside the
// page and a name below a black bar are in the file, and nobody who looks at the page sees them.

/** Left, bottom, right, top in points; y grows upwards. */
export type Box = readonly [number, number, number, number];

/** Where a point of something goes on the page, as PDF writes it. */
export type Matrix = readonly [number, number, number, number, number, number];

/** Characters that stand together, without a gap wider than between letters. */
export interface TextPiece {
  readonly text: string;
  readonly x: number;
  readonly end: number;
  /** The line the letters stand on. */
  readonly y: number;
  readonly size: number;
  readonly bold: boolean;
  /** Not from left to right: a note in the margin, a stamp across the page. */
  readonly turned: boolean;
  /**
   * What the file's tags call this text by; `"artifact"`: they say it is no part of the content (a running header, a page number);
   * `null`: they do not know it.
   */
  readonly mark: number | "artifact" | null;
  /** Its colour and that of its ground: the head of a table is often told by them. */
  readonly look: string;
}

export interface DrawnPicture {
  /** What of it is to be seen. */
  readonly box: Box;
  /** Where the square from 0 to 1 goes that a picture fills, its first line at the top. */
  readonly matrix: Matrix;
  /** Of a form that lets one colour through (a page scanned in black and white often is one) this colour; else `null`. */
  readonly ink: number | null;
  /** Its pixels: what names them in the file, or they themselves. */
  readonly source: string | Pixels;
  /** As of a text. */
  readonly mark: TextPiece["mark"];
  /** Where it stands among everything the page draws. */
  readonly at: number;
  /** What else cuts it, but for upright boxes. */
  readonly clips: readonly Shape[];
}

/** Something that lets nothing through and is drawn over a picture, such as a black bar over a name. */
export interface Bar {
  readonly box: Box;
  readonly shape: Shape | undefined;
  readonly clips: readonly Shape[];
  readonly colour: number;
  /** As of a picture. */
  readonly at: number;
}

/** Pixels as pdf.js hands them out. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data?: Uint8Array | Uint8ClampedArray | string | null;
  /** One of its `ImageKind`; a mask has none. */
  readonly kind?: number;
}

export interface PageDrawing {
  readonly width: number;
  readonly height: number;
  /** In the order they are drawn. */
  readonly texts: readonly TextPiece[];
  /** What nobody sees: covered, beside the page, cut away, or in the colour of its ground. */
  readonly unseen: readonly TextPiece[];
  /** What a scanner has recognised: drawn as invisible, or below its picture, and never anything a bar covers. */
  readonly recognised: readonly TextPiece[];
  readonly pictures: readonly DrawnPicture[];
  /** What comes over them; `null`: more than anybody can put onto a picture. */
  readonly bars: readonly Bar[] | null;
  /** The part of the page that pictures cover, 0 to 1. */
  readonly covered: number;
  /** Straight lines, also those drawn as thin boxes: the borders of tables. */
  readonly rules: readonly Box[];
  /** Curves and slanted lines: a drawing or a chart. */
  readonly shapes: readonly Box[];
}

/** The little of pdf.js this needs; its own types do not describe the arguments of the operations. */
export interface PdfPage {
  readonly view: readonly number[];
  readonly rotate: number;
  getOperatorList(): Promise<{
    readonly fnArray: readonly number[];
    readonly argsArray: readonly unknown[];
  }>;
  readonly commonObjs: { get(id: string, done: (value: unknown) => void): unknown };
  readonly objs: { get(id: string, done: (value: unknown) => void): unknown };
}

export interface Layers {
  isVisible(group: unknown): boolean;
}

interface Font {
  readonly fontMatrix?: readonly number[];
  readonly vertical?: boolean;
  readonly bold?: boolean;
  readonly black?: boolean;
  readonly name?: string;
  /** Drops the file of the font, which only drawing needs. */
  clearData?(): void;
}

interface Glyph {
  readonly unicode?: string;
  readonly width: number;
  readonly isSpace: boolean;
  readonly vmetric?: readonly number[] | null;
}

interface State {
  matrix: Matrix;
  clip: Box;
  /** What else cuts away, but for upright boxes. */
  clips: readonly Shape[];
  line: number;
  /** 0xRRGGBB, or {@link UNKNOWN} for a pattern. */
  fill: number;
  stroke: number;
  alpha: number;
  normal: boolean;
  font: Font | undefined;
  size: number;
  letterGap: number;
  wordGap: number;
  stretch: number;
  leading: number;
  rise: number;
  mode: number;
  text: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** A colour nobody can say: a picture, a pattern. Text on it counts as seen. */
const UNKNOWN = -1;
/** Cells along the longer side of the page in the two small maps below. */
const CELLS = 512;
/** The difference in red, green or blue, of 255, below which text is not told from its ground; for text that lets light through a part of it counts. */
const CONTRAST = 32;
/** Letters smaller than this many points, or squeezed to less than this part of their width, are not meant to be read. */
const SMALLEST = 2.5;
const NARROWEST = 0.2;
/** One sign of a font stands for a few letters at most ("ffi"); more is a text hidden in it. */
const SIGN_LETTERS = 4;
const LIGHTEST = 0.05;
/** The same letter drawn again closer than this part of its size makes it look bold. */
const AGAIN = 0.12;
const CLIPS_MAX = 20;
/** A gap that parts words, in parts of the letters' size. */
const GAP = 0.12;
const RULES_MAX = 20_000;
const SHAPES_MAX = 2000;

const times = (a: Matrix, b: ArrayLike<number>): Matrix => {
  const [p = 1, q = 0, r = 0, s = 1, t = 0, u = 0] = Array.from(b);
  return [
    a[0] * p + a[2] * q,
    a[1] * p + a[3] * q,
    a[0] * r + a[2] * s,
    a[1] * r + a[3] * s,
    a[0] * t + a[2] * u + a[4],
    a[1] * t + a[3] * u + a[5],
  ];
};

const point = (m: Matrix, x: number, y: number): readonly [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** The box around `box` after `m`. */
function boxAfter(m: Matrix, [x0, y0, x1, y1]: Box): Box {
  const corners = [point(m, x0, y0), point(m, x1, y0), point(m, x0, y1), point(m, x1, y1)];
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const both = (a: Box, b: Box): Box => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
];

const colourOf = (text: unknown): number =>
  typeof text === "string" && /^#[0-9a-f]{6}$/i.test(text)
    ? Number.parseInt(text.slice(1), 16)
    : UNKNOWN;

const parts = (colour: number): readonly number[] => [
  colour >> 16,
  (colour >> 8) & 255,
  colour & 255,
];

const WHITE = 0xffffff;
/** Things over a picture; a page with more of them is a map. */
const BARS_MAX = 20_000;

/** Whether a colour that covers this part of its ground stands out from it. */
function standsOut(colour: number, ground: number, alpha: number): boolean {
  if (colour === UNKNOWN || ground === UNKNOWN) return alpha > 2 * LIGHTEST;
  const below = parts(ground);
  return parts(colour).some(
    (part, at) => Math.abs(part - (below[at] as number)) * alpha >= CONTRAST,
  );
}

/** What is seen where a colour lets a part of its ground through. */
function mixed(colour: number, ground: number, alpha: number): number {
  if (alpha > 1 - LIGHTEST) return colour;
  if (colour === UNKNOWN || ground === UNKNOWN) return UNKNOWN;
  const below = parts(ground);
  return parts(colour).reduce(
    (all, part, at) => (all << 8) + Math.round(part * alpha + (below[at] as number) * (1 - alpha)),
    0,
  );
}

/** Something that comes over the page. */
interface Paint {
  readonly colour: number;
  readonly alpha: number;
  /** Where its operation stands, when it hides what was there before. */
  readonly hides: number | null;
  readonly isPicture?: boolean;
  /** Only where this says so. */
  readonly only?: (x: number, y: number) => boolean;
}

/**
 * What lies on the page, in cells of about a point and a half: the colour of the ground, and which operation last put something over
 * it that hides what was there. Two small maps instead of a comparison of every text with every shape, which a page with many of both
 * would turn into hours.
 */
class Ground {
  readonly #columns: number;
  readonly #rows: number;
  readonly #cell: number;
  readonly #colours: Int32Array;
  readonly #hidden: Int32Array;
  readonly #pictures: Uint8Array;
  /** Where something other than the picture of a page came last, in whatever order the text was drawn. */
  readonly #barred: Uint8Array;

  constructor(width: number, height: number) {
    this.#cell = Math.max(width, height, 1) / CELLS;
    this.#columns = Math.max(1, Math.ceil(width / this.#cell));
    this.#rows = Math.max(1, Math.ceil(height / this.#cell));
    const cells = this.#columns * this.#rows;
    this.#colours = new Int32Array(cells).fill(WHITE);
    this.#hidden = new Int32Array(cells).fill(-1);
    this.#pictures = new Uint8Array(cells);
    this.#barred = new Uint8Array(cells);
  }

  /** Paints a box, or a shape inside it, as far as `clips` let it. A thin line changes nothing: the middle of a cell counts. */
  paint(box: Box, shape: Shape | undefined, clips: readonly Shape[], paint: Paint): void {
    const cell = this.#cell;
    const bottom = Math.max(0, Math.ceil(box[1] / cell - 0.5));
    const top = Math.min(this.#rows, Math.floor(box[3] / cell - 0.5) + 1);
    const { colour, alpha, hides, isPicture, only } = paint;
    const barred = isPicture && !this.#isPatch(box) ? 0 : 1;
    for (let row = bottom; row < top; row++) {
      const y = (row + 0.5) * cell;
      let inside: readonly number[] = [box[0], box[2]];
      if (shape !== undefined && !shape.isBox) inside = common(inside, stretches(shape, y));
      for (const clip of clips) inside = common(inside, stretches(clip, y));
      const start = row * this.#columns;
      for (let at = 0; at + 1 < inside.length; at += 2) {
        const first = Math.max(0, Math.ceil((inside[at] as number) / cell - 0.5));
        const last = Math.min(
          this.#columns,
          Math.floor((inside[at + 1] as number) / cell - 0.5) + 1,
        );
        if (first >= last) continue;
        // Nearly always it is one colour, and strong.
        if (only === undefined && alpha > 1 - LIGHTEST) {
          this.#colours.fill(colour, start + first, start + last);
          if (hides !== null) {
            this.#hidden.fill(hides, start + first, start + last);
            this.#bar(barred, colour, start + first, start + last);
          }
          if (isPicture) this.#pictures.fill(1, start + first, start + last);
          continue;
        }
        for (let column = first; column < last; column++) {
          if (only !== undefined && !only((column + 0.5) * cell, y)) continue;
          const place = start + column;
          this.#colours[place] = mixed(colour, this.#colours[place] as number, alpha);
          if (hides !== null) {
            this.#hidden[place] = hides;
            this.#bar(barred, colour, place, place + 1);
          }
          if (isPicture) this.#pictures[place] = 1;
        }
      }
    }
  }

  /** Whether a picture lies on another one and is much smaller than the page: it may be there to cover something. */
  #isPatch([x0, y0, x1, y1]: Box): boolean {
    const cell = this.#cell;
    const cells = this.#columns * this.#rows;
    if (((x1 - x0) * (y1 - y0)) / (cell * cell) > 0.5 * cells) return false;
    let [all, below] = [0, 0];
    for (let y = y0 + cell / 2; y < y1; y += cell)
      for (let x = x0 + cell / 2; x < x1; x += cell) {
        all++;
        below += this.#pictures[this.#at(x, y)] as number;
      }
    return below > 0.9 * all;
  }

  #bar(barred: number, colour: number, from: number, to: number): void {
    if (barred === 0 || colour !== WHITE) {
      this.#barred.fill(barred, from, to);
      return;
    }
    // White below everything else is the paper and covers nothing.
    for (let place = from; place < to; place++)
      if (this.#pictures[place] === 1) this.#barred[place] = 1;
  }

  isBarred(x: number, y: number): boolean {
    return this.#barred[this.#at(x, y)] === 1;
  }

  #at(x: number, y: number): number {
    const column = Math.min(this.#columns - 1, Math.max(0, Math.floor(x / this.#cell)));
    const row = Math.min(this.#rows - 1, Math.max(0, Math.floor(y / this.#cell)));
    return row * this.#columns + column;
  }

  colour(x: number, y: number): number {
    return this.#colours[this.#at(x, y)] as number;
  }

  /** Whether something came over this place after the operation `at`. */
  isHidden(x: number, y: number, at: number): boolean {
    return (this.#hidden[this.#at(x, y)] as number) > at;
  }

  get covered(): number {
    let count = 0;
    for (const cell of this.#pictures) count += cell;
    return count / this.#pictures.length;
  }
}

/** One character on the page; `seen` as far as it was known when it was drawn. */
interface Letter {
  readonly text: string;
  readonly x: number;
  readonly end: number;
  readonly y: number;
  readonly size: number;
  readonly bold: boolean;
  readonly turned: boolean;
  readonly mark: TextPiece["mark"];
  readonly look: string;
  readonly seen: boolean;
  /** Where it would be seen: on the page, not cut away and on a layer that is switched on. */
  readonly isOnPage: boolean;
  /** Drawn as invisible, as a scanner writes what it has recognised. */
  readonly isInvisible: boolean;
  readonly middle: readonly [number, number];
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly at: number;
}

/** The page as it is looked at: its corner at 0, turned as the file says. */
function upright(page: PdfPage): { matrix: Matrix; width: number; height: number } {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
  const [width, height] = [x1 - x0, y1 - y0];
  switch (((page.rotate % 360) + 360) % 360) {
    case 90:
      return { matrix: [0, -1, 1, 0, -y0, x1], width: height, height: width };
    case 180:
      return { matrix: [-1, 0, 0, -1, x1, y1], width, height };
    case 270:
      return { matrix: [0, 1, -1, 0, y1, -x0], width: height, height: width };
    default:
      return { matrix: [1, 0, 0, 1, -x0, -y0], width, height };
  }
}

/** Whether a path consists of upright and level lines only. */
function isStraight(data: ArrayLike<number> | null | undefined): boolean {
  if (data === null || data === undefined) return true;
  let [x, y] = [0, 0];
  for (let at = 0; at < data.length; ) {
    const kind = data[at];
    if (kind === 4) at += 1;
    else if (kind === 0 || kind === 1) {
      const [a, b] = [data[at + 1] as number, data[at + 2] as number];
      if (kind === 1 && Math.abs(a - x) > 0.5 && Math.abs(b - y) > 0.5) return false;
      [x, y] = [a, b];
      at += 3;
    } else return false;
  }
  return true;
}

/** The level and upright lines of a path, each from its left or lower end. */
function straightLines(data: ArrayLike<number> | null | undefined, matrix: Matrix): Box[] {
  const lines: Box[] = [];
  let [before, start]: (readonly [number, number] | undefined)[] = [];
  const add = (here: readonly [number, number]) => {
    if (
      before !== undefined &&
      (Math.abs(before[0] - here[0]) < 0.1 || Math.abs(before[1] - here[1]) < 0.1)
    )
      lines.push([
        Math.min(before[0], here[0]),
        Math.min(before[1], here[1]),
        Math.max(before[0], here[0]),
        Math.max(before[1], here[1]),
      ]);
  };
  for (let at = 0; data && at < data.length && lines.length < 2000; ) {
    const kind = data[at];
    if (kind === 4) {
      if (start !== undefined) add(start);
      before = start;
      at += 1;
      continue;
    }
    if (kind !== 0 && kind !== 1) break;
    const here = point(matrix, data[at + 1] as number, data[at + 2] as number);
    if (kind === 1) add(here);
    else start = here;
    before = here;
    at += 3;
  }
  return lines;
}

/** The boxes of a path that are so thin that they are lines. */
function thinBoxes(data: ArrayLike<number> | null | undefined, matrix: Matrix): Box[] {
  const boxes: Box[] = [];
  let box: [number, number, number, number] | undefined;
  const close = () => {
    if (box !== undefined && Math.min(box[2] - box[0], box[3] - box[1]) < 2) boxes.push(box);
    box = undefined;
  };
  for (let at = 0; data && at < data.length && boxes.length < 2000; ) {
    const kind = data[at];
    if (kind === 4) {
      at += 1;
      continue;
    }
    if (kind !== 0 && kind !== 1) break;
    if (kind === 0) close();
    const [x, y] = point(matrix, data[at + 1] as number, data[at + 2] as number);
    box =
      box === undefined
        ? [x, y, x, y]
        : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    at += 3;
  }
  close();
  return boxes;
}

/** Where a picture whose pixels say how much they cover lets nothing through. */
function coverOf(
  { width, height, data }: Pixels,
  matrix: Matrix,
): ((x: number, y: number) => boolean) | undefined {
  const [a, b, c, d, e, f] = matrix;
  const by = a * d - b * c;
  if (!data || typeof data === "string" || Math.abs(by) < 1e-9) return undefined;
  return (x, y) => {
    const across = Math.floor((((x - e) * d - (y - f) * c) / by) * width);
    const down = Math.floor((1 - ((y - f) * a - (x - e) * b) / by) * height);
    if (across < 0 || down < 0 || across >= width || down >= height) return false;
    return (data[(down * width + across) * 4 + 3] ?? 0) > 240;
  };
}

/** The name of a tag comes as a text, or as pdf.js holds it. */
const isArtifact = (tag: unknown): boolean =>
  tag === "Artifact" ||
  (tag as { readonly name?: unknown } | null | undefined)?.name === "Artifact";

const loaded = <T>(
  from: { get(id: string, done: (value: unknown) => void): unknown },
  id: string,
): Promise<T | undefined> =>
  new Promise((resolve) => {
    from.get(id, (value) => resolve((value ?? undefined) as T | undefined));
  });

/** pdf.js keeps what several pages use apart from what one page uses. */
export const objectOf = <T>(page: PdfPage, id: string): Promise<T | undefined> =>
  loaded<T>(id.startsWith("g_") ? page.commonObjs : page.objs, id);

/** Reads what `page` draws. `layers` says which optional content is switched on. */
export async function readDrawing(page: PdfPage, layers: Layers): Promise<PageDrawing> {
  const { OPS, ImageKind } = await getResolvedPDFJS();
  const { matrix, width, height } = upright(page);
  const list = await page.getOperatorList();
  const ground = new Ground(width, height);
  const letters: Letter[] = [];
  const pictures: DrawnPicture[] = [];
  /** Around all pictures so far. */
  let ofPictures: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const bars: Bar[] = [];
  const rules: Box[] = [];
  const fonts = new Map<string, Font | undefined>();
  const shapes: Box[] = [];

  let now: State = {
    matrix,
    ...{ clip: [0, 0, width, height], clips: [], line: 1 },
    ...{ fill: 0, stroke: 0, alpha: 1, normal: true, font: undefined, size: 0 },
    ...{ letterGap: 0, wordGap: 0, stretch: 1, leading: 0, rise: 0, mode: 0 },
    ...{ text: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 },
  };
  const kept: State[] = [];
  const back = () => {
    now = kept.pop() ?? now;
  };
  let clipNext: "winding" | "evenOdd" | undefined;
  const { closeFillStroke, closeEOFillStroke, eoFill, eoFillStroke, fill, fillStroke } = OPS;
  const EVEN_ODD = new Set([eoFill, eoFillStroke, closeEOFillStroke]);
  const FILLS = new Set([fill, fillStroke, closeFillStroke, ...EVEN_ODD]);
  const STROKES = new Set([
    ...[OPS.stroke, OPS.closeStroke],
    ...[fillStroke, closeFillStroke, eoFillStroke, closeEOFillStroke],
  ]);
  /** Content of a layer that is switched off, and of masks, which only say how strong something is drawn. */
  const layersOpen: boolean[] = [];
  let off = 0;
  /** The tags around what is drawn next, the innermost last. */
  const marks: (TextPiece["mark"] | "form")[] = [];
  const markNow = (): TextPiece["mark"] => {
    if (marks.includes("artifact")) return "artifact";
    const form = marks.indexOf("form");
    const own = marks.slice(0, form === -1 ? marks.length : form);
    return (own.findLast((one) => one !== null) as number | undefined) ?? null;
  };
  /** Groups are drawn as a whole: how strong each is, and whether in the usual way. */
  const groups: { readonly mask: boolean; readonly alpha: number; readonly normal: boolean }[] = [];
  /** How strong everything around makes what is drawn now, and whether it is drawn in the usual way. */
  let around = { alpha: 1, normal: true };
  const strength = () => now.alpha * around.alpha;
  const isNormal = () => now.normal && around.normal;
  const isOpaque = () => isNormal() && strength() > 1 - LIGHTEST;
  const paintOf = (colour: number, at: number, more: Partial<Paint> = {}): Paint => ({
    colour: isNormal() ? colour : UNKNOWN,
    alpha: isNormal() ? strength() : 1,
    hides: isOpaque() ? at : null,
    ...more,
  });

  /** Paints something that is no picture, and keeps it when a picture may lie below. */
  const paintOver = (box: Box, shape: Shape | undefined, paint: Paint) => {
    ground.paint(box, shape, now.clips, paint);
    const [x0, y0, x1, y1] = ofPictures;
    const isOverPicture = box[0] < x1 && box[2] > x0 && box[1] < y1 && box[3] > y0;
    if (paint.hides !== null && isOverPicture && bars.length <= BARS_MAX)
      bars.push({ box, shape, clips: now.clips, colour: paint.colour, at: paint.hides });
  };

  const move = (x: number, y: number) => {
    now.lineX += x;
    now.lineY += y;
    now.x = now.lineX;
    now.y = now.lineY;
  };

  const setFont = async (id: string, size: number) => {
    if (!fonts.has(id)) {
      const font = await loaded<Font>(page.commonObjs, id);
      font?.clearData?.();
      fonts.set(id, font);
    }
    now.font = fonts.get(id);
    now.size = size;
  };

  const setState = async (settings: readonly (readonly [string, unknown])[]) => {
    for (const [name, value] of settings) {
      if (name === "ca") now.alpha = Number(value);
      else if (name === "BM") now.normal = value === "source-over";
      else if (name === "Font" && Array.isArray(value))
        await setFont(String(value[0]), Number(value[1]));
      else if (name === "LW") now.line = Number(value);
    }
  };

  const showText = (glyphs: readonly (Glyph | number)[], at: number) => {
    const { font, size } = now;
    if (size === 0) return;
    const scale = size * (font?.fontMatrix?.[0] ?? 0.001);
    const isVertical = font?.vertical === true;
    const bold =
      font?.bold === true || font?.black === true || /bold|black|heavy/i.test(font?.name ?? "");
    // Where the letters stand, with the text's own size: 1 along the line is one point of the font.
    const place = times(now.matrix, now.text);
    const along = Math.hypot(place[0], place[1]);
    const tall = Math.abs(size) * Math.hypot(place[2], place[3]);
    const turned = Math.abs(place[1]) > 0.02 * along || place[0] * Math.sign(size) < 0;
    // 0 fill, 1 stroke, 2 both; 3 nothing; 4 to 7 the same and used to cut out what comes next.
    const drawn = now.mode % 4;
    const colour = drawn === 1 ? now.stroke : now.fill;
    const mark = markNow();
    const alpha = strength();
    const isDrawn =
      drawn !== 3 &&
      off === 0 &&
      tall >= SMALLEST &&
      along * Math.abs(now.stretch) > NARROWEST * Math.hypot(place[2], place[3]);
    for (const glyph of glyphs) {
      if (typeof glyph === "number") {
        const step = (-glyph * size) / 1000;
        if (isVertical) now.y -= step;
        else now.x += step * now.stretch;
        continue;
      }
      const gap = (glyph.isSpace ? now.wordGap : 0) + now.letterGap;
      const from = point(place, now.x, now.y + now.rise);
      const [startX, startY] = from;
      if (isVertical) now.y += (glyph.vmetric?.[0] ?? -1000) * scale - gap;
      else {
        now.x += (glyph.width * scale + gap) * now.stretch;
      }
      const wide = isVertical ? 0 : glyph.width * scale * now.stretch;
      const to = point(place, now.x - (isVertical ? 0 : gap * now.stretch), now.y + now.rise);
      const [endX] = to;
      const middle = point(
        place,
        isVertical ? now.x : now.x - gap * now.stretch - wide / 2,
        now.y + now.rise + 0.3 * size,
      );
      const [x, y] = middle;
      const isShown =
        x >= now.clip[0] &&
        x <= now.clip[2] &&
        y >= now.clip[1] &&
        y <= now.clip[3] &&
        now.clips.every((clip) => isInside(clip, x, y));
      const text = (glyph.unicode ?? "").replace(/[\ufb00-\ufb4f]/g, (one) =>
        one.normalize("NFKC"),
      );
      letters.push({
        ...{ text, x: Math.min(startX, endX), end: Math.max(startX, endX), y: startY },
        ...{ size: tall, bold, turned: turned || isVertical, mark, middle, from, to, at },
        seen:
          isDrawn &&
          isShown &&
          text.length <= SIGN_LETTERS &&
          standsOut(colour, ground.colour(x, y), alpha),
        isOnPage: isShown && off === 0 && tall >= SMALLEST,
        isInvisible: drawn === 3,
        look: `${colour} ${ground.colour(x, y)}`,
      });
    }
  };

  const addPicture = async (
    source: DrawnPicture["source"],
    put: Matrix,
    at: number,
    ink: number | null = null,
  ) => {
    if (off > 0 || strength() < LIGHTEST) return;
    const box = both(boxAfter(put, [0, 0, 1, 1]), now.clip);
    if (!(box[0] < box[2] && box[1] < box[3])) return;
    pictures.push({ box, matrix: put, ink, source, mark: markNow(), at, clips: now.clips });
    ofPictures = [
      Math.min(ofPictures[0], box[0]),
      Math.min(ofPictures[1], box[1]),
      Math.max(ofPictures[2], box[2]),
      Math.max(ofPictures[3], box[3]),
    ];
    const pixels =
      ink !== null || !isOpaque()
        ? undefined
        : typeof source === "string"
          ? await objectOf<Pixels>(page, source)
          : source;
    const isSolid =
      pixels?.kind === ImageKind.RGB_24BPP || pixels?.kind === ImageKind.GRAYSCALE_1BPP;
    const add = (more: Partial<Paint>) =>
      ground.paint(box, undefined, now.clips, paintOf(UNKNOWN, at, { alpha: 1, ...more }));
    add({ hides: isSolid ? at : null, isPicture: true });
    // One that lets light through in places hides only where it does not.
    const covers = pixels?.kind === ImageKind.RGBA_32BPP ? coverOf(pixels, put) : undefined;
    if (covers !== undefined) add({ only: covers });
  };
  /** The colour a form is filled with; black for a pattern. */
  const ink = () => (now.fill === UNKNOWN ? 0 : now.fill);

  for (const [at, fn] of list.fnArray.entries()) {
    const args = (list.argsArray[at] ?? []) as readonly unknown[];
    switch (fn) {
      case OPS.save:
        kept.push({ ...now });
        break;
      case OPS.paintFormXObjectEnd:
        if (marks.at(-1) === "form") marks.pop();
        back();
        break;
      case OPS.restore:
      case OPS.endAnnotation:
        back();
        break;
      case OPS.transform:
        now.matrix = times(now.matrix, args as readonly number[]);
        break;
      case OPS.paintFormXObjectBegin: {
        kept.push({ ...now });
        // Its tags count from 0 again: the same numbers mean something else on the page.
        marks.push("form");
        const [form, box] = args as readonly (ArrayLike<number> | null | undefined)[];
        if (form) now.matrix = times(now.matrix, form);
        if (box) now.clip = both(now.clip, boxAfter(now.matrix, Array.from(box) as unknown as Box));
        break;
      }
      case OPS.beginAnnotation: {
        kept.push({ ...now });
        const [, , place, form] = args as readonly ArrayLike<number>[];
        now = {
          ...now,
          ...{ clip: [0, 0, width, height], clips: [], alpha: 1, normal: true, mode: 0 },
        };
        now.matrix = times(times(matrix, place ?? IDENTITY), form ?? IDENTITY);
        break;
      }
      case OPS.beginGroup: {
        const group = args[0] as { readonly smask?: unknown } | undefined;
        const mask = Boolean(group?.smask);
        groups.push({ mask, ...around });
        around = { alpha: strength(), normal: isNormal() };
        if (mask) off++;
        kept.push({ ...now });
        now.alpha = 1;
        now.normal = true;
        break;
      }
      case OPS.endGroup:
        {
          const group = groups.pop();
          if (group?.mask) off--;
          if (group !== undefined) around = { alpha: group.alpha, normal: group.normal };
        }
        back();
        break;
      case OPS.beginMarkedContent:
        layersOpen.push(true);
        marks.push(isArtifact(args[0]) ? "artifact" : null);
        break;
      case OPS.beginMarkedContentProps: {
        const [tag, group] = args as readonly unknown[];
        const isOn = tag !== "OC" || layers.isVisible(group);
        layersOpen.push(isOn);
        marks.push(isArtifact(tag) ? "artifact" : typeof group === "number" ? group : null);
        if (!isOn) off++;
        break;
      }
      case OPS.endMarkedContent:
        if (layersOpen.pop() === false) off--;
        marks.pop();
        break;

      case OPS.setGState:
        await setState(args[0] as never);
        break;
      case OPS.setFillRGBColor:
        now.fill = colourOf(args[0]);
        break;
      case OPS.setStrokeRGBColor:
        now.stroke = colourOf(args[0]);
        break;
      case OPS.setFillColorN:
      case OPS.setFillTransparent:
        now.fill = UNKNOWN;
        break;
      case OPS.setStrokeColorN:
      case OPS.setStrokeTransparent:
        now.stroke = UNKNOWN;
        break;

      case OPS.clip:
        clipNext = "winding";
        break;
      case OPS.eoClip:
        clipNext = "evenOdd";
        break;
      case OPS.shadingFill:
        if (off === 0)
          ground.paint(now.clip, undefined, now.clips, paintOf(UNKNOWN, at, { hides: null }));
        break;
      case OPS.setLineWidth:
        now.line = args[0] as number;
        break;
      case OPS.constructPath: {
        const [how, [data] = [], box] = args as unknown as readonly [
          number,
          readonly (ArrayLike<number> | null)[] | undefined,
          ArrayLike<number> | null,
        ];
        const outline = box
          ? boxAfter(now.matrix, Array.from(box) as unknown as Box)
          : ([0, 0, 0, 0] as const);
        const isFilled = FILLS.has(how);
        const isEvenOdd = EVEN_ODD.has(how);
        if (off === 0 && box && how !== OPS.endPath && strength() >= LIGHTEST) {
          if (isFilled) {
            const shape = shapeOf(data, now.matrix, isEvenOdd);
            const paint =
              shape === undefined
                ? paintOf(UNKNOWN, at, { hides: null })
                : paintOf(now.fill, at, now.fill === UNKNOWN ? { hides: null } : {});
            paintOver(both(outline, now.clip), shape, paint);
          }
          const isLevel = now.matrix[1] === 0 || now.matrix[0] === 0;
          const wide = now.line * Math.hypot(now.matrix[0], now.matrix[1]);
          // A thick line hides as much as a bar.
          if (STROKES.has(how) && wide > 3 && isLevel)
            for (const [x0, y0, x1, y1] of straightLines(data, now.matrix)) {
              const [across, up] = x1 - x0 < y1 - y0 ? [wide / 2, 0] : [0, wide / 2];
              const bar: Box = [x0 - across, y0 - up, x1 + across, y1 + up];
              paintOver(both(bar, now.clip), undefined, paintOf(now.stroke, at));
            }
          if (!isLevel || !isStraight(data)) {
            if (shapes.length < SHAPES_MAX) shapes.push(both(outline, now.clip));
          } else if (rules.length < RULES_MAX) {
            if (STROKES.has(how)) rules.push(...straightLines(data, now.matrix));
            else if (isFilled) rules.push(...thinBoxes(data, now.matrix));
          }
        }
        if (clipNext !== undefined) {
          now.clip = both(now.clip, outline);
          const shape = shapeOf(data, now.matrix, clipNext === "evenOdd");
          if (shape !== undefined && !shape.isBox)
            now.clips = [...now.clips, shape].slice(-CLIPS_MAX);
        }
        clipNext = undefined;
        break;
      }

      case OPS.beginText:
        Object.assign(now, { text: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 });
        break;
      case OPS.setFont:
        await setFont(args[0] as string, args[1] as number);
        break;
      case OPS.setCharSpacing:
        now.letterGap = args[0] as number;
        break;
      case OPS.setWordSpacing:
        now.wordGap = args[0] as number;
        break;
      case OPS.setHScale:
        now.stretch = (args[0] as number) / 100;
        break;
      case OPS.setLeading:
        now.leading = -(args[0] as number);
        break;
      case OPS.setTextRise:
        now.rise = args[0] as number;
        break;
      case OPS.setTextRenderingMode:
        now.mode = args[0] as number;
        break;
      case OPS.setTextMatrix: {
        const text = (
          ArrayBuffer.isView(args[0]) || Array.isArray(args[0]) ? args[0] : args
        ) as ArrayLike<number>;
        now.text = times(IDENTITY, text);
        Object.assign(now, { x: 0, y: 0, lineX: 0, lineY: 0 });
        break;
      }
      case OPS.moveText:
        move(args[0] as number, args[1] as number);
        break;
      case OPS.setLeadingMoveText:
        now.leading = args[1] as number;
        move(args[0] as number, args[1] as number);
        break;
      case OPS.nextLine:
        move(0, now.leading);
        break;
      case OPS.showText:
        showText(args[0] as never, at);
        break;

      case OPS.paintImageXObject:
        await addPicture(args[0] as string, now.matrix, at);
        break;
      case OPS.paintInlineImageXObject:
        await addPicture(args[0] as Pixels, now.matrix, at);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [key, wide, high, places] = args as readonly unknown[] as readonly [
          string,
          number,
          number,
          ArrayLike<number>,
        ];
        for (let one = 0; one + 1 < places.length; one += 2) {
          const [x = 0, y = 0] = [places[one], places[one + 1]];
          await addPicture(key, times(now.matrix, [wide, 0, 0, high, x, y]), at);
        }
        break;
      }
      case OPS.paintInlineImageXObjectGroup: {
        // Several small ones that stood next to each other, on one sheet.
        const [sheet, parts] = args as readonly unknown[] as readonly [
          Pixels,
          readonly { readonly transform: ArrayLike<number> }[],
        ];
        for (const { transform } of parts)
          await addPicture({ ...sheet, data: null }, times(now.matrix, transform), at);
        break;
      }
      case OPS.paintImageMaskXObject: {
        const mask = args[0] as Pixels;
        await addPicture(typeof mask.data === "string" ? mask.data : mask, now.matrix, at, ink());
        break;
      }
      case OPS.paintSolidColorImageMask:
        if (off === 0)
          paintOver(
            both(boxAfter(now.matrix, [0, 0, 1, 1]), now.clip),
            undefined,
            paintOf(ink(), at),
          );
        break;
      default:
    }
  }

  const texts: Letter[] = [];
  const unseen: Letter[] = [];
  const recognised: Letter[] = [];
  const isSeen = ({ seen, middle: [x, y], at }: Letter) => seen && !ground.isHidden(x, y, at);
  for (const word of wordsOf(letters)) {
    const below = word.filter((letter) => !isSeen(letter));
    // A bar rarely ends where a word does, and one letter of a name is already too much.
    const isScanners = below.every(
      (letter) =>
        letter.isOnPage &&
        (letter.isInvisible || ground.isHidden(...letter.middle, letter.at)) &&
        !isBarred(ground, letter),
    );
    for (const letter of word) if (isSeen(letter)) texts.push(letter);
    (isScanners ? recognised : unseen).push(...below);
  }
  return {
    ...{ width, height, pictures, covered: ground.covered, rules, shapes },
    bars: bars.length > BARS_MAX ? null : bars,
    texts: joined(once(texts)),
    ...{ unseen: joined(unseen), recognised: joined(recognised) },
  };
}

/** Letters in their order, cut at spaces and where the line changes. */
function wordsOf(letters: readonly Letter[]): Letter[][] {
  const words: Letter[][] = [];
  let before: Letter | undefined;
  for (const letter of letters) {
    const goesOn =
      before !== undefined &&
      before.text.trim() !== "" &&
      letter.text.trim() !== "" &&
      Math.abs(before.y - letter.y) < 0.5 * letter.size &&
      Math.abs(letter.x - before.end) < 0.5 * letter.size;
    if (goesOn) words.at(-1)?.push(letter);
    else words.push([letter]);
    before = letter;
  }
  return words;
}

/** Whether a bar covers any part of a letter: what a scanner recognised stands only roughly where the picture shows it. */
function isBarred(ground: Ground, { x, end, y, size }: Letter): boolean {
  return [0, 0.3, 0.7].some((up) =>
    [x, (x + end) / 2, end].some((across) => ground.isBarred(across, y + up * size)),
  );
}

/** Leaves out a letter that is drawn once more at nearly the same place, as programs do that have no bold font. */
function once(letters: readonly Letter[]): Letter[] {
  // By letter and by squares of the page, so that each one is compared with a few only.
  const SQUARE = 16;
  const places = new Map<string, Map<number, Letter[]>>();
  return letters.filter((letter) => {
    const { text, size, from } = letter;
    const near = AGAIN * size;
    let own = places.get(text);
    if (own === undefined) {
      own = new Map();
      places.set(text, own);
    }
    const squareOf = (value: number) => Math.floor(value / SQUARE);
    for (let x = squareOf(from[0] - near); x <= squareOf(from[0] + near); x++)
      for (let y = squareOf(from[1] - near); y <= squareOf(from[1] + near); y++)
        for (const other of own.get(x * 65_536 + y) ?? [])
          if (Math.hypot(other.from[0] - from[0], other.from[1] - from[1]) < near) return false;
    const key = squareOf(from[0]) * 65_536 + squareOf(from[1]);
    const same = own.get(key);
    if (same === undefined) own.set(key, [letter]);
    else same.push(letter);
    return true;
  });
}

/**
 * How far apart the letters of a word are set around each letter, in parts of their size: E-401 written w i d e is still one code. Told by most gaps of a
 * line being the same; the gap of a word is wider than these.
 */
function spacingOf(letters: readonly Letter[]): number[] {
  const apart = letters.map(() => 0);
  for (let from = 0; from < letters.length; ) {
    let to = from + 1;
    const first = letters[from] as Letter;
    const gaps: number[] = [];
    for (; to < letters.length; to++) {
      const [last, next] = [letters[to - 1] as Letter, letters[to] as Letter];
      if (next.turned || next.y !== first.y || next.size !== first.size || next.x < last.x) break;
      if (last.text.trim() !== "" && next.text.trim() !== "")
        gaps.push((next.x - last.end) / next.size);
    }
    if (gaps.length > 4) {
      const middle = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] as number;
      const same = gaps.filter((gap) => Math.abs(gap - middle) < 0.03);
      if (middle > 0.05 && middle < 0.5 && same.length > 0.6 * gaps.length)
        apart.fill(middle, from, to);
    }
    from = to;
  }
  return apart;
}

/** Several spaces in a row are a gap, as between the columns of a list a program printed; two behind the end of a sentence are none. */
function withoutWideSpaces(letters: readonly Letter[]): Letter[] {
  const kept: Letter[] = [];
  let spaces: Letter[] = [];
  const isSpace = ({ text }: Letter) => text !== "" && text.trim() === "";
  const flush = () => {
    const isGap = spaces.length > (/[.:!?]$/.test(kept.at(-1)?.text ?? "") ? 2 : 1);
    if (!isGap) for (const space of spaces) kept.push(space);
    spaces = [];
  };
  for (const letter of letters) {
    const last = spaces.at(-1);
    if (
      last !== undefined &&
      (!isSpace(letter) || Math.abs(last.y - letter.y) > 0.05 * letter.size)
    )
      flush();
    (isSpace(letter) ? spaces : kept).push(letter);
  }
  flush();
  return kept;
}

/** Letters that follow each other on one line without a gap become one piece. */
function joined(letters: readonly Letter[]): TextPiece[] {
  const pieces: { -readonly [Key in keyof TextPiece]: TextPiece[Key] }[] = [];
  let before: Letter | undefined;
  const all = withoutWideSpaces(letters);
  const apart = spacingOf(all);
  for (const [at, letter] of all.entries()) {
    const wide = (GAP + (apart[at] ?? 0)) * letter.size;
    const { text, x, end, y, size, bold, turned, mark, look } = letter;
    const last = pieces.at(-1);
    const goesOn =
      last !== undefined &&
      before !== undefined &&
      last.bold === bold &&
      last.turned === turned &&
      last.mark === mark &&
      Math.abs(last.size - size) < 0.05 * size &&
      (turned
        ? Math.hypot(letter.from[0] - before.to[0], letter.from[1] - before.to[1]) < wide
        : Math.abs(last.y - y) < 0.05 * size && x - last.end < wide && x - last.end > -0.5 * size);
    if (goesOn) {
      last.text += text;
      last.x = Math.min(last.x, x);
      last.end = Math.max(last.end, end);
    } else pieces.push({ text, x, end, y, size, bold, turned, mark, look });
    before = letter;
  }
  return pieces.filter((piece) => piece.text.trim() !== "");
}
