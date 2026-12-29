import { getResolvedPDFJS } from "unpdf";
import { type Bar, type Blend, CONTRAST, type Coat, Covers } from "./covers";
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

/** A remark of a reader, a pen stroke, a form field, a link. */
interface Annotation {
  readonly id?: string;
  readonly subtype?: string;
  readonly rect?: ArrayLike<number>;
  readonly annotationFlags?: number;
  /** Whether the file says what it looks like. */
  readonly hasAppearance?: boolean;
}

/** They mark a place and cover nothing. */
const MARKS: ReadonlySet<string> = new Set(["Link", "Popup"]);
/** What pdf.js draws of these, when the file does not say how they look, is all there is to them. */
const TEXT_MARKS: ReadonlySet<string> = new Set([
  ...["Highlight", "Underline", "StrikeOut", "Squiggly"],
]);
/** Of the flags of an annotation: hidden, and not to be seen. */
const HIDDEN = 2 | 32;

/** The little of pdf.js this needs; its own types do not describe the arguments of the operations. */
export interface PdfPage {
  readonly view: readonly number[];
  readonly rotate: number;
  getOperatorList(): Promise<{
    readonly fnArray: readonly number[];
    readonly argsArray: readonly unknown[];
  }>;
  getAnnotations(): Promise<readonly Annotation[]>;
  readonly commonObjs: { get(id: string, done: (value: unknown) => void): unknown };
  readonly objs: { get(id: string, done: (value: unknown) => void): unknown };
}

export interface Layers {
  isVisible(group: unknown): boolean;
}

interface Font {
  readonly fontMatrix?: readonly number[];
  readonly vertical?: boolean;
  readonly isType3Font?: boolean;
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
  strokeAlpha: number;
  blend: Blend;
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
/** What lies there takes too long to work out. No text on it counts as seen. */
const TOO_MUCH = -2;
/** Corners times lines of cells that are worked out for the grounds of one page. */
const WORK_MAX = 200_000_000;
/** Cells along the longer side of the page in the two small maps below. */
const CELLS = 512;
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
/** Pieces of one path that are looked at one by one. */
const PIECES_MAX = 20_000;
/** A picture is that of a scanned page when it covers this part of it, or is a strip from edge to edge. */
const PAGE = 0.85;
const STRIP = 0.8;
/** Signs that are a box, a disc or a drawing, whatever font they are of. */
const SOLID = /[\u2580-\u25ff\u2700-\u27bf\u2b00-\u2bff\ue000-\uf8ff\ufffd\p{Cc}]/u;
/** A letter so many times as large as the one below it hides it with a single stroke. */
const HUGE = 6;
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

/** Whether a colour that covers this part of its ground stands out from it. */
function standsOut(colour: number, ground: number, alpha: number): boolean {
  if (ground === TOO_MUCH) return false;
  if (colour === UNKNOWN || ground === UNKNOWN) return alpha > 2 * LIGHTEST;
  const below = parts(ground);
  return parts(colour).some(
    (part, at) => Math.abs(part - (below[at] as number)) * alpha >= CONTRAST,
  );
}

/** What is seen where a colour lets a part of its ground through. */
function mixed(colour: number, ground: number, alpha: number): number {
  if (alpha > 1 - LIGHTEST) return colour;
  if (ground === TOO_MUCH) return TOO_MUCH;
  if (colour === UNKNOWN || ground === UNKNOWN) return UNKNOWN;
  const below = parts(ground);
  return parts(colour).reduce(
    (all, part, at) => (all << 8) + Math.round(part * alpha + (below[at] as number) * (1 - alpha)),
    0,
  );
}

/**
 * The colour of the ground, in cells of about a point and a half, as far as it is known when a letter is drawn: white letters on a dark box are read, the same
 * ones on paper are not.
 */
class Ground {
  readonly #columns: number;
  readonly #rows: number;
  readonly #cell: number;
  readonly #colours: Int32Array;
  /** 1: a picture lies there, 2: one with something to see on it. */
  readonly #pictures: Uint8Array;
  #work = 0;

  constructor(width: number, height: number) {
    this.#cell = Math.max(width, height, 1) / CELLS;
    this.#columns = Math.max(1, Math.ceil(width / this.#cell));
    this.#rows = Math.max(1, Math.ceil(height / this.#cell));
    const cells = this.#columns * this.#rows;
    this.#colours = new Int32Array(cells).fill(WHITE);
    this.#pictures = new Uint8Array(cells);
  }

  /** Paints a box, or a shape inside it, as far as `clips` let it. A thin line changes nothing: the middle of a cell counts. */
  paint(
    box: Box,
    given: Shape | undefined,
    clips: readonly Shape[],
    coat: { readonly colour: number; readonly alpha: number },
    picture = 0,
  ): void {
    const cell = this.#cell;
    const bottom = Math.max(0, Math.ceil(box[1] / cell - 0.5));
    const top = Math.min(this.#rows, Math.floor(box[3] / cell - 0.5) + 1);
    if (given?.isBox === false) this.#work += (given.edges.length / 4) * Math.max(0, top - bottom);
    const isTooMuch = given?.isBox === false && this.#work > WORK_MAX;
    const shape = isTooMuch ? undefined : given;
    const { colour, alpha } = isTooMuch ? { colour: TOO_MUCH, alpha: 1 } : coat;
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
        if (picture > 0) this.#pictures.fill(picture, start + first, start + last);
        // Nearly always it is one colour, and strong.
        if (alpha > 1 - LIGHTEST) this.#colours.fill(colour, start + first, start + last);
        else
          for (let place = start + first; place < start + last; place++)
            this.#colours[place] = mixed(colour, this.#colours[place] as number, alpha);
      }
    }
  }

  colour(x: number, y: number): number {
    const column = Math.min(this.#columns - 1, Math.max(0, Math.floor(x / this.#cell)));
    const row = Math.min(this.#rows - 1, Math.max(0, Math.floor(y / this.#cell)));
    return this.#colours[row * this.#columns + column] as number;
  }

  /** The part of a box where a picture lies already. */
  pictured([x0, y0, x1, y1]: Box): number {
    const cell = this.#cell;
    let [all, there] = [0, 0];
    for (let row = Math.max(0, Math.floor(y0 / cell)); row < Math.min(this.#rows, y1 / cell); row++)
      for (
        let column = Math.max(0, Math.floor(x0 / cell));
        column < Math.min(this.#columns, x1 / cell);
        column++
      ) {
        all++;
        if ((this.#pictures[row * this.#columns + column] as number) > 0) there++;
      }
    return there / Math.max(1, all);
  }

  get covered(): number {
    let count = 0;
    for (const cell of this.#pictures) if (cell === 2) count++;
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
  /** Where its body stands: from the line it stands on to the height of a capital. */
  readonly box: Box;
  /** What it lays over others: a sign of a drawing font, a letter pulled wide, one of a font whose signs are drawings of their own. */
  readonly isSolid: boolean;
  readonly coat: Coat;
  /** That of the ground where it is drawn. */
  readonly ground: number;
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
  const covers = new Covers(width, height);
  const letters: Letter[] = [];
  const pictures: DrawnPicture[] = [];
  const rules: Box[] = [];
  const fonts = new Map<string, Font | undefined>();
  const shapes: Box[] = [];

  let now: State = {
    matrix,
    ...{ clip: [0, 0, width, height], clips: [], line: 1 },
    ...{
      fill: 0,
      stroke: 0,
      alpha: 1,
      strokeAlpha: 1,
      blend: "over" as const,
      font: undefined,
      size: 0,
    },
    ...{ letterGap: 0, wordGap: 0, stretch: 1, leading: 0, rise: 0, mode: 0 },
    ...{ text: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 },
  };
  const kept: State[] = [];
  const back = () => {
    now = kept.pop() ?? now;
  };
  let clipNext: "winding" | "evenOdd" | undefined;
  const { closeFillStroke, closeEOFillStroke, eoFill, eoFillStroke, fillStroke } = OPS;
  const { endPath, stroke, closeStroke } = OPS;
  const EVEN_ODD = new Set([eoFill, eoFillStroke, closeEOFillStroke]);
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
  /** Groups are drawn as a whole: how strong each is, and in which way. */
  const groups: { readonly mask: boolean; readonly alpha: number; readonly blend: Blend }[] = [];
  /** How strong everything around makes what is drawn now, and in which way. */
  let around: { readonly alpha: number; readonly blend: Blend } = { alpha: 1, blend: "over" };
  const strength = () => now.alpha * around.alpha;
  const blendNow = (): Blend =>
    now.blend === "over" ? around.blend : around.blend === "over" ? now.blend : "other";
  const coatOf = (colour: number, alpha = strength()): Coat => ({
    ...{ colour: colour === UNKNOWN ? undefined : colour, alpha, blend: blendNow() },
  });

  /** Lays something over the page that is no picture. */
  const layOver = (box: Box, shape: Shape | undefined, coat: Coat, at: number, fills = 1) => {
    const colour = coat.blend === "over" ? (coat.colour ?? UNKNOWN) : UNKNOWN;
    ground.paint(box, shape, now.clips, { colour, alpha: coat.blend === "over" ? coat.alpha : 1 });
    covers.add(box, shape, now.clips, coat, at, fills);
  };

  /** Lays a line over the page, of whatever form: cut into pieces, each with its width. */
  const layLine = (data: ArrayLike<number> | null | undefined, outline: Box, at: number) => {
    const coat = coatOf(now.stroke, now.strokeAlpha * around.alpha);
    if (coat.alpha < LIGHTEST) return;
    const { matrix: m } = now;
    const wide = Math.max(0.2, now.line * Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])));
    const pieces = piecesOf(data, m, wide, Math.max(width, height) / 1000);
    if (pieces === undefined || covers.isFull) {
      const [x0, y0, x1, y1] = outline;
      const whole: Box = [x0 - wide / 2, y0 - wide / 2, x1 + wide / 2, y1 + wide / 2];
      covers.add(both(whole, now.clip), undefined, now.clips, coat, at);
      return;
    }
    for (const { box, fills } of pieces)
      covers.add(both(box, now.clip), undefined, now.clips, coat, at, fills);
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
      else if (name === "CA") now.strokeAlpha = Number(value);
      else if (name === "BM")
        now.blend =
          value === "source-over"
            ? "over"
            : value === "multiply" || value === "darken"
              ? "marker"
              : "other";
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
    // From the line a letter stands on to the height of a capital; of upright writing as wide as that.
    const height = (isVertical ? 0.5 : 0.7) * size;
    const [liftX, liftY] = [place[2] * height, place[3] * height];
    const coat = coatOf(colour, isDrawn ? alpha : 0);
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
      const below = ground.colour(x, y);
      letters.push({
        ...{ text, x: Math.min(startX, endX), end: Math.max(startX, endX), y: startY },
        ...{ size: tall, bold, turned: turned || isVertical, mark, middle, from, to, at },
        seen: isDrawn && isShown && text.length <= SIGN_LETTERS && standsOut(colour, below, alpha),
        isOnPage: isShown && off === 0 && tall >= SMALLEST,
        isInvisible: drawn === 3,
        look: `${colour} ${below}`,
        box: [
          Math.min(startX, to[0]) + Math.min(0, liftX),
          Math.min(startY, to[1]) + Math.min(0, liftY),
          Math.max(startX, to[0]) + Math.max(0, liftX),
          Math.max(startY, to[1]) + Math.max(0, liftY),
        ],
        isSolid:
          isDrawn &&
          (font?.isType3Font === true ||
            text === "" ||
            SOLID.test(text) ||
            along * Math.abs(now.stretch) > 2 * Math.hypot(place[2], place[3])),
        coat,
        ground: below,
      });
    }
  };

  /** What the pictures of the page show, in their order. */
  const sights: Sight[] = [];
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
    const pixels = typeof source === "string" ? await objectOf<Pixels>(page, source) : source;
    const look = pixels === undefined ? undefined : lookAt(pixels, ink, ImageKind);
    const isEmpty = look === undefined || look.isPlain;
    const part = ((box[2] - box[0]) * (box[3] - box[1])) / (width * height);
    const isStrip = box[2] - box[0] > STRIP * width || box[3] - box[1] > STRIP * height;
    // The picture of a page is all of it, or parts beside each other. What lies on another picture is there to cover something.
    const isScan =
      !isEmpty &&
      (part > PAGE || ((isStrip || part > 0.5) && ground.pictured(box) < 0.1)) &&
      (look.solid > 0.5 || ink !== null || covers.scanned > 0.5);
    ground.paint(box, undefined, now.clips, { colour: UNKNOWN, alpha: 1 }, isEmpty ? 1 : 2);
    const coat = { ...coatOf(look?.colour ?? UNKNOWN), alpha: strength() };
    if (isScan && coat.blend === "over" && coat.alpha > 0.5) covers.addScan(box, now.clips, at);
    else if (look === undefined || look.solid === 1 || coat.blend !== "over" || coat.alpha < 0.5)
      covers.add(box, undefined, now.clips, coat, at);
    else {
      const colourAt = look.colourIn(put);
      if (colourAt === undefined) covers.add(box, undefined, now.clips, coat, at);
      else covers.addSampled(box, (x, y) => colourAt(x, y) !== undefined, at);
    }
    covers.addPicture(box);
    const colourAt = look?.colourIn(put);
    if (colourAt !== undefined && coat.alpha >= 0.5) sights.push({ box, colourAt });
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
          ...{ clip: [0, 0, width, height], clips: [], alpha: 1, strokeAlpha: 1, mode: 0 },
          blend: "over",
        };
        now.matrix = times(times(matrix, place ?? IDENTITY), form ?? IDENTITY);
        break;
      }
      case OPS.beginGroup: {
        const group = args[0] as { readonly smask?: unknown } | undefined;
        const mask = Boolean(group?.smask);
        groups.push({ mask, ...around });
        around = { alpha: strength(), blend: blendNow() };
        if (mask) off++;
        kept.push({ ...now });
        now.alpha = 1;
        now.strokeAlpha = 1;
        now.blend = "over";
        break;
      }
      case OPS.endGroup:
        {
          const group = groups.pop();
          if (group?.mask) off--;
          if (group !== undefined) around = { alpha: group.alpha, blend: group.blend };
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
        if (off === 0) layOver(now.clip, undefined, coatOf(UNKNOWN), at);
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
        // Whatever is no mere line is taken for something that fills.
        const isFilled = how !== stroke && how !== closeStroke && how !== endPath;
        const isEvenOdd = EVEN_ODD.has(how);
        if (off === 0 && box && how !== endPath) {
          if (isFilled && strength() >= LIGHTEST) {
            const shape = shapeOf(data, now.matrix, isEvenOdd);
            const thin = isStraight(data) ? thinBoxes(data, now.matrix) : [];
            const whole = both(outline, now.clip);
            // A path of many lines drawn as boxes covers what they cover, not all between them.
            if (thin.length > 1)
              for (const one of thin)
                covers.add(both(one, now.clip), undefined, now.clips, coatOf(now.fill), at);
            layOver(whole, shape, coatOf(now.fill), at);
          }
          if (STROKES.has(how)) layLine(data, outline, at);
          const isLevel = now.matrix[1] === 0 || now.matrix[0] === 0;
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
      case OPS.paintImageMaskXObjectRepeat: {
        const [mask, a, b, c, d, places] = args as readonly unknown[] as readonly [
          Pixels,
          ...(readonly [number, number, number, number]),
          ArrayLike<number>,
        ];
        for (let one = 0; one + 1 < places.length; one += 2) {
          const put = times(now.matrix, [a, b, c, d, places[one] ?? 0, places[one + 1] ?? 0]);
          await addPicture(typeof mask.data === "string" ? mask.data : mask, put, at, ink());
        }
        break;
      }
      case OPS.paintImageMaskXObjectGroup: {
        const [masks] = args as readonly unknown[] as readonly [
          readonly (Pixels & { readonly transform: ArrayLike<number> })[],
        ];
        for (const { transform, ...mask } of masks)
          await addPicture(
            typeof mask.data === "string" ? mask.data : mask,
            times(now.matrix, transform),
            at,
            ink(),
          );
        break;
      }
      case OPS.paintSolidColorImageMask:
        if (off === 0)
          layOver(
            both(boxAfter(now.matrix, [0, 0, 1, 1]), now.clip),
            undefined,
            coatOf(now.fill),
            at,
          );
        break;
      default:
    }
  }

  const texts: Letter[] = [];
  const unseen: Letter[] = [];
  const recognised: Letter[] = [];
  // How an annotation looks that the file does not say it of, each viewer decides: a pen stroke or a line may lie anywhere in its box.
  const drawn = new Set(
    list.fnArray.flatMap((fn, at) =>
      fn === OPS.beginAnnotation ? [(list.argsArray[at] as readonly unknown[])[0]] : [],
    ),
  );
  for (const annotation of await page.getAnnotations()) {
    const { id, subtype = "", rect, annotationFlags = 0, hasAppearance } = annotation;
    if (rect === undefined || MARKS.has(subtype) || annotationFlags & HIDDEN) continue;
    if (drawn.has(id) && (hasAppearance === true || TEXT_MARKS.has(subtype))) continue;
    const box = both(boxAfter(matrix, Array.from(rect) as unknown as Box), [0, 0, width, height]);
    covers.add(box, undefined, [], { colour: 0, alpha: 1, blend: "over" }, list.fnArray.length);
  }
  layLetters(letters, covers);
  covers.settle();
  const huge = letters.filter(({ size, coat }) => size > 4 * HUGE && coat.alpha >= 0.5);
  const isCovered = ({ box, at, size, coat, ground: below }: Letter) =>
    covers.isHidden(box, at, coat.colour, below < 0 ? undefined : below) ||
    huge.some((other) => other.at > at && other.size > HUGE * size && touches(other.box, box));
  /** Whether a scanner has recognised it: with room around it, because it stands only roughly where the picture shows it. */
  const isScanners = ({ box: [x0, y0, x1, y1], size, isOnPage, isInvisible }: Letter) => {
    // What is drawn as usual and lies below a picture is what somebody has covered.
    if (!isOnPage || !isInvisible) return false;
    const room = 0.3 * size;
    return covers.scanAt([x0 - 1, y0 - room, x1 + 1, y1 + room]) !== undefined;
  };
  for (const word of wordsOf(letters)) {
    const [seen, below] = [word.filter((one) => one.seen), word.filter((one) => !one.seen)];
    // One letter less makes another name or another code of it.
    if (seen.length > 0 && !seen.some(isCovered)) {
      texts.push(...seen);
      unseen.push(...below);
    } else if (word.every(isScanners))
      for (const part of partedAt(word, SPACE))
        (isBlank(part, sights) ? unseen : recognised).push(...part);
    else unseen.push(...word);
  }
  return {
    ...{ width, height, pictures, covered: ground.covered, rules, shapes },
    bars: covers.bars,
    texts: joined(once(texts)),
    ...{ unseen: joined(unseen), recognised: joined(recognised) },
  };
}

/** A gap as wide as a space, in parts of the size: some scanners write none between their words. */
const SPACE = 0.2;

/** A line of letters cut where a gap is wider than this part of their size. */
function partedAt(letters: readonly Letter[], gap: number): Letter[][] {
  const parted: Letter[][] = [];
  for (const [at, letter] of letters.entries()) {
    const before = letters[at - 1];
    if (before !== undefined && letter.x - before.end <= gap * letter.size)
      parted.at(-1)?.push(letter);
    else parted.push([letter]);
  }
  return parted;
}

/** A picture as one looks at it. */
interface Sight {
  readonly box: Box;
  colourAt(x: number, y: number): number | undefined;
}

/** So many places along a word are looked at, and so many across it. */
const ALONG = 400;
const ACROSS = 12;

/**
 * Whether the picture shows nothing where a scanner has recognised a word, or not all of it: somebody has blackened or wiped it out in the picture itself and
 * left the text. It shows one colour there, below most of the word (a bar may end a little before it) or for longer than any letter is wide.
 */
function isBlank(word: readonly Letter[], sights: readonly Sight[]): boolean {
  if (!word.some(({ text }) => /[\p{L}\p{N}]/u.test(text))) return false;
  const box: Box = [
    Math.min(...word.map((one) => one.box[0])),
    Math.min(...word.map((one) => one.box[1])),
    Math.max(...word.map((one) => one.box[2])),
    Math.max(...word.map((one) => one.box[3])),
  ];
  const own = sights.filter((sight) => touches(sight.box, box)).reverse();
  const [wide, high] = [box[2] - box[0], box[3] - box[1]];
  const isUpright = high > wide;
  const long = Math.max(wide, high);
  const size = Math.max(...word.map((one) => one.size));
  const steps = Math.min(ALONG, Math.max(ACROSS, Math.ceil(6 * long)));
  let run = 0;
  let [least, most] = [
    [255, 255, 255],
    [0, 0, 0],
  ];
  for (let step = 0; step < steps; step++) {
    const along = 0.05 + (0.9 * (step + 0.5)) / steps;
    // Only the middle of its height: above and below may be other lines, or the end of the bar.
    const colours = Array.from({ length: ACROSS }, (_, at) => {
      const across = 0.25 + (0.5 * (at + 0.5)) / ACROSS;
      const [x, y] = isUpright
        ? [box[0] + across * wide, box[1] + along * high]
        : [box[0] + along * wide, box[1] + across * high];
      for (const { colourAt } of own) {
        const colour = colourAt(x, y);
        if (colour !== undefined) return parts(colour);
      }
      return parts(WHITE);
    });
    const [low, up] = [0, 1, 2].reduce<[number[], number[]]>(
      ([lows, ups], channel) => {
        const all = colours.map((colour) => colour[channel] as number);
        return [
          [...lows, Math.min(...all)],
          [...ups, Math.max(...all)],
        ];
      },
      [[], []],
    );
    const isPlain = (from: readonly number[], to: readonly number[]) =>
      to.every((part, channel) => part - (from[channel] as number) < CONTRAST);
    const [nextLeast, nextMost] = [
      least.map((part, channel) => Math.min(part, low[channel] as number)),
      most.map((part, channel) => Math.max(part, up[channel] as number)),
    ];
    if (isPlain(nextLeast, nextMost)) {
      [least, most] = [nextLeast, nextMost];
      run++;
    } else [least, most, run] = isPlain(low, up) ? [low, up, 1] : [[255, 255, 255], [0, 0, 0], 0];
    // A dark place is a bar sooner than a bright one: no letter is dark all over, but paper shows between two of them.
    const widest = Math.max(...most) < 0.4 * 255 ? 0.9 : 1.5;
    if (run > 0.65 * steps || (run / steps) * 0.9 * long > widest * size) return true;
  }
  return false;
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

const touches = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Lays the letters over each other: signs that are no letters, and letters drawn onto letters until nothing is left to read. */
function layLetters(letters: readonly Letter[], covers: Covers): void {
  const lay = ({ box: [x0, y0, x1, y1], coat, at, size }: Letter) =>
    covers.add([x0, y0 - 0.15 * size, x1, y1 + 0.1 * size], undefined, [], coat, at);
  const SQUARE = 24;
  const places = new Map<number, Letter[]>();
  const over = new Set<Letter>();
  for (const [at, letter] of letters.entries()) {
    // Some fonts say that a letter is wider than the step to the next one.
    const before = letters[at - 1];
    const isNext = before !== undefined && before.y === letter.y && before.x < letter.x;
    if (letter.coat.alpha < LIGHTEST || letter.text === " ") continue;
    if (letter.isSolid) {
      lay(letter);
      continue;
    }
    // An accent belongs onto its letter.
    if (!/[\p{L}\p{N}]/u.test(letter.text)) continue;
    const [x0, y0, x1, y1] = letter.box;
    const area = (x1 - x0) * (y1 - y0);
    for (let x = Math.floor(x0 / SQUARE); x <= Math.floor(x1 / SQUARE); x++)
      for (let y = Math.floor(y0 / SQUARE); y <= Math.floor(y1 / SQUARE); y++) {
        const key = x * 65_536 + y;
        const own = places.get(key) ?? [];
        places.set(key, own);
        // More letters than fit there once.
        if (own.length > 400) over.add(letter);
        else
          for (const other of own) {
            if (
              other === letter ||
              (isNext && other === before) ||
              other.size > 2 * letter.size ||
              letter.size > 2 * other.size
            )
              continue;
            const isAgain =
              other.text === letter.text &&
              Math.hypot(other.from[0] - letter.from[0], other.from[1] - letter.from[1]) <
                AGAIN * letter.size;
            const [a0, b0, a1, b1] = other.box;
            const common =
              Math.max(0, Math.min(x1, a1) - Math.max(x0, a0)) *
              Math.max(0, Math.min(y1, b1) - Math.max(y0, b0));
            if (!isAgain && common > 0.6 * Math.min(area, (a1 - a0) * (b1 - b0)))
              over.add(letter).add(other);
          }
        own.push(letter);
      }
  }
  for (const letter of over) lay(letter);
}

/**
 * A line as boxes, each with the part of it that the line fills: a level or upright one is a box, any other is cut into short pieces. `undefined`: too many, or a
 * path nobody can read.
 */
function piecesOf(
  data: ArrayLike<number> | null | undefined,
  matrix: Matrix,
  wide: number,
  least: number,
): { readonly box: Box; readonly fills: number }[] | undefined {
  if (data === null || data === undefined) return undefined;
  const pieces: { box: Box; fills: number }[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const half = wide / 2;
  const to = (toX: number, toY: number) => {
    const [across, up] = [toX - x, toY - y];
    const isStraight = Math.abs(across) < 0.01 || Math.abs(up) < 0.01;
    const long = Math.hypot(across, up);
    const steps = isStraight ? 1 : Math.min(PIECES_MAX, Math.ceil(long / Math.max(wide, least)));
    for (let step = 0; step < steps && pieces.length <= PIECES_MAX; step++) {
      const [a, b] = [x + (across * step) / steps, y + (up * step) / steps];
      const [c, d] = [x + (across * (step + 1)) / steps, y + (up * (step + 1)) / steps];
      const box: Box = [
        Math.min(a, c) - half,
        Math.min(b, d) - half,
        Math.max(a, c) + half,
        Math.max(b, d) + half,
      ];
      const area = (box[2] - box[0]) * (box[3] - box[1]);
      pieces.push({ box, fills: isStraight ? 1 : Math.min(1, ((long / steps) * wide) / area) });
    }
    [x, y] = [toX, toY];
  };
  for (let at = 0; at < data.length; ) {
    if (pieces.length > PIECES_MAX) return undefined;
    const kind = data[at];
    if (kind === 4) {
      to(startX, startY);
      at += 1;
      continue;
    }
    const points = kind === 0 || kind === 1 ? 1 : kind === 3 ? 2 : kind === 2 ? 3 : 0;
    if (points === 0) return undefined;
    const p = Array.from({ length: points }, (_, one) =>
      point(matrix, data[at + 1 + 2 * one] as number, data[at + 2 + 2 * one] as number),
    ) as (readonly [number, number])[];
    const [endX, endY] = p.at(-1) as readonly [number, number];
    if (kind === 0) [x, y, startX, startY] = [endX, endY, endX, endY];
    else if (kind === 1) to(endX, endY);
    else {
      const [fromX, fromY] = [x, y];
      const [ax, ay] = p[0] as readonly [number, number];
      const [bx, by] = (kind === 2 ? p[1] : p[0]) as readonly [number, number];
      const STEPS = 12;
      for (let step = 1; step <= STEPS; step++) {
        const t = step / STEPS;
        const [m, n, o, q] =
          kind === 2
            ? [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
            : [(1 - t) ** 2, 2 * t * (1 - t), 0, t * t];
        to(m * fromX + n * ax + o * bx + q * endX, m * fromY + n * ay + o * by + q * endY);
      }
    }
    at += 1 + 2 * points;
  }
  return pieces.length > PIECES_MAX ? undefined : pieces;
}

/** What a picture's own pixels say of it. */
interface PictureLook {
  /** One colour everywhere, or nothing that is seen: no scan of anything. */
  readonly isPlain: boolean;
  readonly colour: number;
  /** The part of its pixels that let nothing through. */
  readonly solid: number;
  /** Its colour at a point of the page, `undefined` where it lets through what is below. `undefined` itself: its place cannot be worked out. */
  colourIn(matrix: Matrix): Sight["colourAt"] | undefined;
}

/** Looks at some of the pixels of a picture. `undefined`: they are of a kind nobody knows, or missing. */
function lookAt(
  { data, width, height, kind }: Pixels,
  ink: number | null,
  kinds: { GRAYSCALE_1BPP: number; RGB_24BPP: number; RGBA_32BPP: number },
): PictureLook | undefined {
  if (!data || typeof data === "string") return undefined;
  const line = Math.ceil(width / 8);
  const bytes = kind === kinds.RGB_24BPP ? 3 : kind === kinds.RGBA_32BPP ? 4 : 0;
  const isBits = ink !== null || kind === kinds.GRAYSCALE_1BPP;
  if (!isBits && bytes === 0) return undefined;
  if (data.length < (isBits ? line * height : width * height * bytes)) return undefined;
  const bit = (x: number, y: number) =>
    ((data[y * line + (x >> 3)] as number) >> (7 - (x & 7))) & 1;
  const colourAt = (x: number, y: number): number => {
    if (ink !== null) return ink;
    if (isBits) return bit(x, y) === 0 ? 0 : WHITE;
    const at = (y * width + x) * bytes;
    return (
      ((data[at] as number) << 16) | ((data[at + 1] as number) << 8) | (data[at + 2] as number)
    );
  };
  /** A mask paints where its bit is 0. */
  const isSolidAt = (x: number, y: number): boolean =>
    ink !== null
      ? bit(x, y) === 0
      : bytes !== 4 || (data[(y * width + x) * 4 + 3] as number) >= 128;
  const SOME = 96;
  const [least, most] = [
    [255, 255, 255],
    [0, 0, 0],
  ];
  let [solid, all, colour] = [0, 0, 0];
  const steps = (size: number) =>
    Array.from({ length: Math.min(SOME, size) }, (_, at) =>
      Math.floor(((at + 0.5) / Math.min(SOME, size)) * size),
    );
  const columns = steps(width);
  for (const y of steps(height))
    for (const x of columns) {
      all++;
      if (!isSolidAt(x, y)) continue;
      solid++;
      colour = colourAt(x, y);
      for (const [channel, part] of parts(colour).entries()) {
        least[channel] = Math.min(least[channel] as number, part);
        most[channel] = Math.max(most[channel] as number, part);
      }
    }
  const isOneColour = most.every((part, channel) => part - (least[channel] as number) < CONTRAST);
  return {
    isPlain: solid === 0 || (isOneColour && (ink === null || solid === all)),
    ...{ colour, solid: solid / Math.max(1, all) },
    colourIn([a, b, c, d, e, f]) {
      const by = a * d - b * c;
      if (Math.abs(by) < 1e-9) return undefined;
      return (x, y) => {
        const across = Math.floor((((x - e) * d - (y - f) * c) / by) * width);
        const down = Math.floor((1 - ((y - f) * a - (x - e) * b) / by) * height);
        const isIn = across >= 0 && down >= 0 && across < width && down < height;
        return isIn && isSolidAt(across, down) ? colourAt(across, down) : undefined;
      };
    },
  };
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
