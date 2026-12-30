import { getResolvedPDFJS } from "unpdf";
import { linkTarget, withoutSignIn } from "../link-target";
import { type Bar, type Blend, CONTRAST, type Coat, Covers } from "./covers";
import {
  type Coating,
  colourOf,
  darkened,
  difference,
  type GradientAt,
  Ground,
  gradientOf,
  LIGHTEST,
  type Paint,
  parts,
  standsOut,
  UNKNOWN,
  WHITE,
} from "./ground";
import { isInside, type Shape, shapeOf } from "./shape";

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
  /** Of a turned one that is not mirrored: where its line begins and ends. */
  readonly along?: readonly [from: readonly [number, number], to: readonly [number, number]];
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
  /** Of these, what perhaps nobody sees: on a ground whose colour nobody can say, or drawn through a mask. */
  readonly doubtful: readonly TextPiece[];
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
export interface Annotation {
  readonly id?: string;
  readonly subtype?: string;
  readonly rect?: ArrayLike<number>;
  /** The places of a text mark; `null`: none that can be used, and nobody draws it. */
  readonly quadPoints?: ArrayLike<number> | null;
  readonly annotationFlags?: number;
  /** Whether the file says what it looks like. */
  readonly hasAppearance?: boolean;
  /** Where a link leads, as the file writes it. */
  readonly unsafeUrl?: string;
}

/** They mark a place and cover nothing. */
const MARKS: ReadonlySet<string> = new Set(["Link", "Popup"]);
/** What pdf.js draws of these, when the file does not say how they look, is all there is to them. */
const TEXT_MARKS: ReadonlySet<string> = new Set([
  ...["Highlight", "Underline", "StrikeOut", "Squiggly"],
]);
/** Of the flags of an annotation: hidden, and not to be seen; and one that hides all but form fields. */
const HIDDEN = 2 | 32;
const INVISIBLE = 1;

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
  /** That of the page, or of the form around: gradients that fill something are placed by it. */
  base: Matrix;
  clip: Box;
  /** What else cuts away, but for upright boxes. */
  clips: readonly Shape[];
  line: number;
  /** 0xRRGGBB, or {@link UNKNOWN} for a pattern. */
  fill: number;
  stroke: number;
  /** What `fill` and `stroke` stand for when they are a gradient. */
  fillPaint: Paint | undefined;
  strokePaint: Paint | undefined;
  /** What lets through only a part of all that is drawn. */
  masks: readonly Mask[];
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

/** A soft mask: where it is light, or strong, what is drawn with it is seen. It is worked out like a page of its own. */
interface Mask {
  /** `undefined`: a page has more masks than are worked out. */
  readonly ground: Ground | undefined;
  /** Not how bright something is counts in it, but how strong. */
  readonly isAlpha: boolean;
  /** What becomes of each strength, 0 to 255. */
  readonly map: ArrayLike<number> | undefined;
}

/** How much of what is drawn at a point a mask lets through, 0 to 1; `undefined`: nobody can say. */
function strengthAt({ ground, map }: Mask, x: number, y: number): number | undefined {
  const colour = ground?.sight(x, y) ?? UNKNOWN;
  if (colour < 0) return undefined;
  const light = Math.round(brightness(colour));
  return (map === undefined ? light : (map[light] ?? 0)) / 255;
}

/** The same for all masks together. */
function throughAll(masks: readonly Mask[], x: number, y: number): number | undefined {
  let left: number | undefined = 1;
  for (const mask of masks) {
    const own = strengthAt(mask, x, y);
    // One that is closed there is enough.
    if (own !== undefined && own < LIGHTEST) return 0;
    left = own === undefined || left === undefined ? undefined : left * own;
  }
  return left;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** Letters smaller than this many points, or squeezed to less than this part of their width, are not meant to be read. */
const SMALLEST = 2.5;
const NARROWEST = 0.2;
/** One sign of a font stands for a few letters at most ("ffi"); more is a text hidden in it. */
const SIGN_LETTERS = 4;
/** The same letter drawn again closer than this part of its size makes it look bold. */
const AGAIN = 0.12;
/** A letter is looked at in so many places across and up when it stands on a picture. */
const LOOKS = 4;
/** The part of them that may differ although nobody reads anything there: dust, and what JPEG makes of an edge. */
const SPECKS = 0.05;
/** The part of them that has to differ for a word to be read. */
const ENOUGH = 1 / 3;
/** A colour that differs by less than this, of 255, is that of its ground. Between this and {@link CONTRAST} a large heading can still be read. */
const FAINT = 20;
/** A shadow lies closer to its letter than this part of its size. */
const SHADOW = 0.3;
const FAR = 0.9;
/** Masks of one page that are worked out. */
const MASKS_MAX = 60;
/** A pen as thick as this part of a letter fills it, so that it hides what lies below; programs that have no bold font use a tenth of that. */
const FILLED = 0.25;
/** With one as thick as this nobody can read the letter itself. */
const BLOT = 0.4;
/** An outline thinner than this part of a letter is hardly seen. */
const THINNEST = 0.01;
/** Links of one page whose text is looked through for a password. */
const LINKS_MAX = 500;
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

/** One character on the page; `seen` as far as it was known when it was drawn. */
interface Letter {
  readonly text: string;
  readonly x: number;
  readonly end: number;
  readonly y: number;
  readonly size: number;
  readonly bold: boolean;
  readonly turned: boolean;
  readonly isMirrored: boolean;
  readonly mark: TextPiece["mark"];
  readonly look: string;
  readonly seen: boolean;
  /** Only its colour hides it: that of one ground. */
  readonly isFaint: boolean;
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
  /** How it stands out from a picture or a gradient below it, or through a mask, at some places of its box. */
  readonly sight: Standing | undefined;
}

/** So many places where a letter hardly differs from its ground, where it does, and where nobody can say. */
interface Standing {
  readonly same: number;
  readonly other: number;
  readonly unknown: number;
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

/**
 * Reads what `page` draws. `layers` says which optional content is switched on; `annotations` gets those of the page (`annotationsOf`), all of them: one that is
 * left out would uncover what lies below it.
 */
export async function readDrawing(
  page: PdfPage,
  layers: Layers,
  annotations: () => Promise<readonly Annotation[]>,
): Promise<PageDrawing> {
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
    ...{ matrix, base: matrix, fillPaint: undefined, strokePaint: undefined, masks: [] },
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
  interface Around {
    readonly alpha: number;
    readonly blend: Blend;
    readonly masks: readonly Mask[];
    /** Of a group that is multiplied onto the page: what lay on the page before it. */
    readonly before?: number | undefined;
  }
  const groups: (Around & { readonly mask: Mask | undefined })[] = [];
  /** How strong everything around makes what is drawn now, and in which way. */
  let around: Around = { alpha: 1, blend: "over", masks: [] };
  /** The mask that was drawn last, for whoever says that it holds from now on. */
  let lastMask: Mask | undefined;
  let maskCount = 0;
  const strength = () => now.alpha * around.alpha;
  const blendNow = (): Blend =>
    now.blend === "over" ? around.blend : around.blend === "over" ? now.blend : "other";
  const coatOf = (colour: number, alpha = strength()): Coat => ({
    ...{ colour: colour === UNKNOWN ? undefined : colour, alpha, blend: blendNow() },
  });

  const maskOf = ({ subtype, backdrop, transferMap }: MaskOptions): Mask => {
    const isAlpha = subtype === "Alpha";
    const base = isAlpha || !backdrop ? 0 : colourOf(backdrop);
    return {
      isAlpha,
      ground: ++maskCount > MASKS_MAX ? undefined : new Ground(width, height, base),
      map: transferMap ?? undefined,
    };
  };
  /** Where what is drawn now goes: onto the page, into the mask that is open, or nowhere, on a layer that is switched off. */
  const floorNow = (): { readonly on: Ground; readonly isAlpha: boolean } | undefined => {
    if (off === 0) return { on: ground, isAlpha: false };
    const masks = groups.filter(({ mask }) => mask !== undefined);
    const own = masks.at(-1)?.mask;
    if (own?.ground === undefined || off > masks.length) return undefined;
    return { on: own.ground, isAlpha: own.isAlpha };
  };
  /** Lays a coat onto the ground. `paint`: its colours where it has several; `picture`: 1, or 2 for one that shows something. */
  const layDown = (
    box: Box,
    shape: Shape | undefined,
    { colour, alpha, blend }: Coat,
    { paint, picture = 0, isSolid = false }: Covering = {},
  ) => {
    const floor = floorNow();
    if (floor === undefined) return;
    const { on, isAlpha } = floor;
    const masks = [...now.masks, ...around.masks];
    // Into a mask of the other kind goes how strong something is, whatever its colour.
    const flat = isAlpha && colour !== undefined ? WHITE : colour;
    if (flat !== undefined && paint === undefined && blend === "over" && masks.length === 0) {
      on.paint(box, shape, now.clips, { colour: flat, alpha }, picture);
      return;
    }
    // A mask begins as nothing: what is mixed there is mixed with nobody knows what.
    const isMixed = blend === "other" || (blend === "marker" && on !== ground);
    const plain = isMixed ? undefined : (paint ?? flat);
    const own: Paint | number =
      typeof plain !== "function"
        ? (plain ?? UNKNOWN)
        : isAlpha
          ? (x, y) => {
              const found = plain(x, y);
              return found && { ...found, colour: WHITE };
            }
          : plain;
    const real: Coating = {
      paint:
        masks.length === 0
          ? own
          : (x, y, within) => {
              // What is drawn through the same mask is mixed before the mask is laid on.
              const through = throughAll(
                within === undefined ? masks : masks.filter((one) => !within.includes(one)),
                x,
                y,
              );
              if (through === 0) return { colour: WHITE, alpha: 0 };
              const found = typeof own === "number" ? { colour: own, alpha: 1 } : own(x, y, within);
              if (through === undefined || found === undefined || found.colour < 0)
                return undefined;
              return { ...found, alpha: found.alpha * through };
            },
      alpha: blend === "other" ? 1 : alpha,
      isMarker: blend === "marker",
      isSolid: isSolid && masks.length === 0 && blend === "over" && alpha > 1 - LIGHTEST,
    };
    const isWeak = picture === 0 && blend === "over" && masks.length === 0;
    on.paint(box, shape, now.clips, { colour: UNKNOWN, alpha: isWeak ? alpha : 1 }, picture, real);
  };
  /** Lays something over the page, or into a mask, that is no picture. */
  const layOver = (
    box: Box,
    shape: Shape | undefined,
    coat: Coat,
    at: number,
    paint?: Paint | undefined,
  ) => {
    layDown(box, shape, coat, { paint });
    if (off === 0) covers.add(box, shape, now.clips, coat, at);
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
      if (off > 0) layDown(both(whole, now.clip), undefined, { ...coat, colour: undefined });
      else covers.add(both(whole, now.clip), undefined, now.clips, coat, at);
      return;
    }
    for (const { box, fills } of pieces) {
      const own = both(box, now.clip);
      // Where exactly a line ends, and whether it is dashed, is not worked out: it may open a mask or carry a text, and hides none for its colour.
      if (off > 0) layDown(own, undefined, { ...coat, colour: undefined });
      else {
        covers.add(own, undefined, now.clips, coat, at, fills);
        covers.addLine(own, at, fills);
      }
    }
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
      else if (name === "SMask") now.masks = value === true && lastMask ? [lastMask] : [];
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
    const isMirrored = place[0] * place[3] < place[1] * place[2];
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
    const isOutlined = drawn === 1 || drawn === 2;
    const pen =
      now.line * Math.max(Math.hypot(...sideOf(now.matrix)), Math.hypot(...upOf(now.matrix)));
    // Drawn with so thick a pen, no letter is left of it, and whatever lies there is below a blot.
    const penAlpha = now.strokeAlpha * around.alpha;
    const isFilled = isDrawn && isOutlined && pen > FILLED * tall && penAlpha >= 0.5;
    const coat = isFilled ? coatOf(now.stroke, penAlpha) : coatOf(colour, isDrawn ? alpha : 0);
    // Letters are drawn onto their own halo one by one: it reaches the ones before by little. Only a pen as thick as this makes blots of dots.
    const spread = isFilled && pen > BLOT * tall ? pen / 2 : 0;
    const inks = [
      ...(drawn === 1 ? [] : [{ colour: now.fill, paint: now.fillPaint, alpha }]),
      // An outline of another colour makes a letter visible that has the colour of its ground.
      ...(isOutlined && (drawn === 1 || pen > THINNEST * tall)
        ? [{ colour: now.stroke, paint: now.strokePaint, alpha: penAlpha }]
        : []),
    ];
    const masks = [...now.masks, ...around.masks];
    // Its own way of mixing: a group is mixed with the page when it is finished, with its letters on its ground.
    const mixing = now.blend;
    const { before } = around;
    const standingOf = ([x0, y0, x1, y1]: Box): Standing => {
      let [same, other, unknown] = [0, 0, 0];
      for (let i = 0; i < LOOKS; i++)
        for (let j = 0; j < LOOKS; j++) {
          const x = x0 + ((i + 0.5) / LOOKS) * (x1 - x0);
          const y = y0 + ((j + 0.5) / LOOKS) * (y1 - y0);
          const below = ground.sight(x, y, masks);
          const through = throughAll(masks, x, y);
          let [most, isKnown] = [0, below >= 0 && through !== undefined];
          // Multiplied with all of its group white becomes what lies below the group. Nobody can say more than that such a letter may be gone.
          const page = before === undefined ? undefined : ground.sight(x, y, masks, before);
          for (const ink of inks) {
            const colour =
              ink.colour === UNKNOWN ? (ink.paint?.(x, y)?.colour ?? UNKNOWN) : ink.colour;
            // White multiplied onto anything leaves it as it is.
            const own =
              mixing === "over" || colour < 0
                ? colour
                : mixing === "marker"
                  ? darkened(colour, below)
                  : UNKNOWN;
            if (own < 0 || below < 0) isKnown = false;
            else {
              if (page !== undefined && mayBecome(own, page, below)) isKnown = false;
              most = Math.max(most, difference(own, below) * ink.alpha * (through ?? 1));
            }
          }
          if (most < FAINT && (isKnown || through === 0)) same++;
          else if (isKnown && most >= CONTRAST) other++;
          else unknown++;
        }
      return { same, other, unknown };
    };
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
      const box: Box = [
        Math.min(startX, to[0]) + Math.min(0, liftX),
        Math.min(startY, to[1]) + Math.min(0, liftY),
        Math.max(startX, to[0]) + Math.max(0, liftX),
        Math.max(startY, to[1]) + Math.max(0, liftY),
      ];
      const isThere =
        isDrawn && !(isFilled && pen > BLOT * tall) && isShown && text.length <= SIGN_LETTERS;
      const isSeen = isThere && inks.some((ink) => standsOut(ink.colour, below, ink.alpha));
      const isOnMany =
        mixing !== "over" ||
        before !== undefined ||
        masks.length > 0 ||
        below === UNKNOWN ||
        inks.some((ink) => ink.colour === UNKNOWN);
      letters.push({
        ...{ text, x: Math.min(startX, endX), end: Math.max(startX, endX), y: startY },
        ...{ size: tall, bold, turned: turned || isVertical, mark, middle, from, to, at },
        isMirrored,
        seen: isSeen,
        isFaint: isThere && !isSeen && below >= 0,
        sight: isSeen && isOnMany && text.trim() !== "" ? standingOf(box) : undefined,
        isOnPage: isShown && off === 0 && tall >= SMALLEST,
        isInvisible: drawn === 3,
        look: `${colour} ${below}`,
        box: isFilled ? [box[0] - spread, box[1] - spread, box[2] + spread, box[3] + spread] : box,
        isSolid:
          isDrawn &&
          (isFilled ||
            font?.isType3Font === true ||
            text === "" ||
            SOLID.test(text) ||
            along * Math.abs(now.stretch) > 2 * Math.hypot(place[2], place[3])),
        coat,
        ground: below,
      });
      // A disc, a box or a huge letter is the ground of a text on it, and where it is filled only its font knows.
      // In a mask every letter opens a place of its own form.
      const isForm = off > 0 ? drawn !== 3 : isDrawn && (SOLID.test(text) || tall > 4 * HUGE);
      if (isShown && isForm) layDown(box, undefined, { ...coatOf(UNKNOWN), alpha });
    }
  };

  const gradients = new Map<string, GradientAt | undefined>();
  const gradientNamed = async (id: string): Promise<GradientAt | undefined> => {
    if (!gradients.has(id)) gradients.set(id, gradientOf(await objectOf(page, id)));
    return gradients.get(id);
  };
  /** The colours of a gradient that something is filled with; `undefined`: a pattern, or one that nobody can work out. */
  const paintOf = async ([kind, id, own]: readonly unknown[]): Promise<Paint | undefined> =>
    kind === "Shading" && typeof id === "string"
      ? (await gradientNamed(id))?.(own ? times(now.base, own as ArrayLike<number>) : now.base)
      : undefined;

  /** What the pictures of the page show, in their order. */
  const sights: Sight[] = [];
  const addPicture = async (
    source: DrawnPicture["source"],
    put: Matrix,
    at: number,
    ink: number | null = null,
  ) => {
    if (floorNow() === undefined || strength() < LIGHTEST) return;
    const box = both(boxAfter(put, [0, 0, 1, 1]), now.clip);
    if (!(box[0] < box[2] && box[1] < box[3])) return;
    if (off === 0)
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
    const coat = { ...coatOf(look?.colour ?? UNKNOWN), alpha: strength() };
    // A pattern that is painted through a stencil has no colour of its own.
    const paint = ink !== null && now.fill === UNKNOWN ? undefined : look?.paintIn(put);
    layDown(
      box,
      undefined,
      { ...coat, colour: undefined },
      {
        ...{ paint, picture: isEmpty ? 1 : 2, isSolid: look?.solid === 1 },
      },
    );
    if (off > 0) return;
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
    if (colourAt !== undefined && coat.alpha >= 0.5)
      sights.push({ box, colourAt, dots: look?.dotsIn(put) ?? 0 });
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
        now.base = now.matrix;
        if (box) now.clip = both(now.clip, boxAfter(now.matrix, Array.from(box) as unknown as Box));
        break;
      }
      case OPS.beginAnnotation: {
        kept.push({ ...now });
        const [, , place, form] = args as readonly ArrayLike<number>[];
        now = {
          ...now,
          ...{ clip: [0, 0, width, height], clips: [], alpha: 1, strokeAlpha: 1, mode: 0 },
          ...{ blend: "over", masks: [] },
        };
        now.matrix = times(times(matrix, place ?? IDENTITY), form ?? IDENTITY);
        now.base = now.matrix;
        break;
      }
      case OPS.beginGroup: {
        const { smask, matrix: own, bbox } = (args[0] ?? {}) as GroupOptions;
        const box = bbox ? (Array.from(bbox) as unknown as Box) : undefined;
        const mask = smask ? maskOf(smask) : undefined;
        groups.push({ ...around, mask });
        kept.push({ ...now });
        // A mask is drawn for itself, whatever holds around the place where it is named.
        if (mask) {
          off++;
          around = { alpha: 1, blend: "over", masks: [] };
          now.clip = [0, 0, width, height];
          now.clips = [];
        } else
          around = {
            ...{ alpha: strength(), blend: blendNow() },
            masks: [...around.masks, ...now.masks],
            before: blendNow() === "marker" ? (around.before ?? ground.mark) : undefined,
          };
        now.masks = [];
        if (box) now.clip = both(now.clip, boxAfter(times(now.matrix, own ?? IDENTITY), box));
        now.alpha = 1;
        now.strokeAlpha = 1;
        now.blend = "over";
        break;
      }
      case OPS.endGroup:
        {
          const group = groups.pop();
          if (group?.mask) {
            off--;
            lastMask = group.mask;
          }
          if (group !== undefined)
            around = {
              ...{ alpha: group.alpha, blend: group.blend, masks: group.masks },
              before: group.before,
            };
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
        now.fillPaint = undefined;
        break;
      case OPS.setStrokeRGBColor:
        now.stroke = colourOf(args[0]);
        now.strokePaint = undefined;
        break;
      case OPS.setFillColorN:
      case OPS.setFillTransparent:
        now.fill = UNKNOWN;
        now.fillPaint = await paintOf(args);
        break;
      case OPS.setStrokeColorN:
      case OPS.setStrokeTransparent:
        now.stroke = UNKNOWN;
        now.strokePaint = await paintOf(args);
        break;

      case OPS.clip:
        clipNext = "winding";
        break;
      case OPS.eoClip:
        clipNext = "evenOdd";
        break;
      case OPS.shadingFill:
        if (floorNow() !== undefined) {
          const paint = (await gradientNamed(args[0] as string))?.(now.matrix);
          layOver(now.clip, undefined, coatOf(UNKNOWN), at, paint);
        }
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
        if (off > 0 && box && how !== endPath && floorNow() !== undefined) {
          const whole = both(outline, now.clip);
          if (isFilled && strength() >= LIGHTEST)
            layDown(whole, shapeOf(data, now.matrix, isEvenOdd), coatOf(now.fill), {
              paint: now.fillPaint,
            });
          if (STROKES.has(how)) layLine(data, outline, at);
        }
        if (off === 0 && box && how !== endPath) {
          if (isFilled && strength() >= LIGHTEST) {
            const shape = shapeOf(data, now.matrix, isEvenOdd);
            const thin = isStraight(data) ? thinBoxes(data, now.matrix) : [];
            const whole = both(outline, now.clip);
            // A path of many lines drawn as boxes covers what they cover, not all between them.
            if (thin.length > 1)
              for (const one of thin)
                covers.add(both(one, now.clip), undefined, now.clips, coatOf(now.fill), at);
            layOver(whole, shape, coatOf(now.fill), at, now.fillPaint);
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
        if (floorNow() !== undefined)
          layOver(
            both(boxAfter(now.matrix, [0, 0, 1, 1]), now.clip),
            undefined,
            coatOf(now.fill),
            at,
            now.fillPaint,
          );
        break;
      default:
    }
  }

  const texts: Letter[] = [];
  const unseen: Letter[] = [];
  const doubtful: Letter[] = [];
  const recognised: Letter[] = [];
  /** The words a scanner has recognised. */
  const scanned: Letter[][] = [];
  // How an annotation looks that the file does not say it of, each viewer decides: a pen stroke or a line may lie anywhere in its box.
  const drawn = new Set(
    list.fnArray.flatMap((fn, at) =>
      fn === OPS.beginAnnotation ? [(list.argsArray[at] as readonly unknown[])[0]] : [],
    ),
  );
  /** The places of the links with a password, by their addresses: one that goes on in the next line has two. */
  const links = new Map<string, Box[]>();
  for (const annotation of await annotations()) {
    const { id, subtype = "", rect, annotationFlags = 0, hasAppearance, unsafeUrl } = annotation;
    const isShown = subtype === "Widget" || (annotationFlags & INVISIBLE) === 0;
    if (!isShown || annotation.quadPoints === null) continue;
    if (
      subtype === "Link" &&
      rect !== undefined &&
      unsafeUrl?.includes("@") &&
      links.size < LINKS_MAX
    ) {
      const place = boxAfter(matrix, Array.from(rect) as unknown as Box);
      const places = links.get(unsafeUrl);
      if (places === undefined) links.set(unsafeUrl, [place]);
      else places.push(place);
    }
    if (rect === undefined || MARKS.has(subtype) || annotationFlags & HIDDEN) continue;
    if (drawn.has(id) && (hasAppearance === true || TEXT_MARKS.has(subtype))) continue;
    const box = both(boxAfter(matrix, Array.from(rect) as unknown as Box), [0, 0, width, height]);
    covers.add(box, undefined, [], { colour: 0, alpha: 1, blend: "over" }, list.fnArray.length);
  }
  layLetters(letters, covers);
  covers.settle();
  const shadowOf = shadowsOf(letters);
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
  /** How the word around a letter stands out from what is below it, also of a text that is turned. */
  const standings = new Map<Letter, { standing: "yes" | "no" | "perhaps"; isMixed: boolean }>();
  for (const word of wordsOf(letters, true)) {
    const found = standingOut(word);
    const isOnLines = found === "no" && word.some((one) => covers.isOnLines(one.box, one.at));
    // Its shadow makes a white heading visible on a bright sky; one further away may be another line.
    const shadow = found === "yes" ? Infinity : shadowOf(word);
    const standing = shadow < SHADOW ? "yes" : shadow < FAR || isOnLines ? "perhaps" : found;
    // A word that goes from a picture onto one colour stays whole, or another name would be left.
    const isMixed = standing !== "no" && word.some((one) => one.seen && one.sight !== undefined);
    for (const letter of word) standings.set(letter, { standing, isMixed });
  }
  for (const word of wordsOf(letters)) {
    const { standing, isMixed } = standings.get(word[0] as Letter) ?? {
      ...{ standing: "yes", isMixed: false },
    };
    if (standing === "no") {
      unseen.push(...word);
      continue;
    }
    // One that is added this way never takes away the others.
    const isRead = (one: Letter) => one.seen || (isMixed && one.isFaint && !isCovered(one));
    const [seen, below] = [word.filter(isRead), word.filter((one) => !isRead(one))];
    // One letter less makes another name or another code of it.
    if (seen.length > 0 && !seen.some(isCovered)) {
      texts.push(...seen);
      unseen.push(...below);
      if (standing === "perhaps" || seen.some((one) => one.isFaint)) doubtful.push(...seen);
    } else if (word.every(isScanners)) scanned.push(...partedAt(word, SPACE));
    else unseen.push(...word);
  }
  const shown = scanned.map((part) => shownIn(part, sights));
  /** How bright the letters of a word and its paper differ, for the ones beside a word that nobody can tell. */
  const contrasts = new Map<number, number>();
  const contrastAt = (at: number) => {
    const known = contrasts.get(at) ?? contrastIn(scanned[at] as Letter[], sights);
    contrasts.set(at, known);
    return known;
  };
  /** The words that show what print looks like on this page, by their places. */
  const told = shown.flatMap((own, at) => (own === "yes" || own === "perhaps" ? [at] : []));
  let next = 0;
  for (const [at, part] of scanned.entries()) {
    let own = shown[at];
    if (own === "print?") {
      // Print as bright as its paper stands among more of it, a name somebody has made unreadable among other print.
      while ((told[next] ?? Infinity) < at) next++;
      const near = told.slice(Math.max(0, next - BESIDE), next + BESIDE).map(contrastAt);
      const faint = near.filter((contrast) => contrast < 1.5 * CONTRAST).length;
      own = faint > 0 && faint >= 0.5 * near.length ? "perhaps" : "no";
    }
    // One by one: a page may have more letters than fit into one call.
    for (const letter of part) (own === "no" ? unseen : recognised).push(letter);
    if (own === "perhaps") doubtful.push(...part);
  }
  return {
    ...{ width, height, pictures, covered: ground.covered, rules, shapes },
    bars: covers.bars,
    texts: joined(withoutSignIns(once(texts), links)),
    doubtful: joined(once(doubtful)),
    ...{ unseen: joined(unseen), recognised: joined(recognised) },
  };
}

/**
 * Whether a word on a picture or a gradient stands out from it. Only as a whole: a caption that goes over a bright cloud stays, and so does whatever stands out
 * anywhere.
 */
function standingOut(word: readonly Letter[]): "yes" | "no" | "perhaps" {
  let [same, other, unknown] = [0, 0, 0];
  const isOnMany = word.some((one) => one.seen && one.sight !== undefined);
  for (const { seen, isFaint, text, sight } of word) {
    if (text.trim() === "") continue;
    if (isOnMany && isFaint) same += LOOKS * LOOKS;
    if (!seen) continue;
    same += sight?.same ?? 0;
    other += sight?.other ?? LOOKS * LOOKS;
    unknown += sight?.unknown ?? 0;
  }
  const all = same + other + unknown;
  // One letter that can be seen does not vouch for the others.
  if (all === 0 || other > ENOUGH * all) return "yes";
  return same >= (1 - SPECKS) * all ? "no" : "perhaps";
}

/** Answers how far beside a word, in sizes of its letters, the same ones were drawn before it in a colour that stands out from it; `Infinity`: nowhere near. */
function shadowsOf(letters: readonly Letter[]): (word: readonly Letter[]) => number {
  const SQUARE = 16;
  let places: Map<string, Letter[]> | undefined;
  const keyOf = (text: string, x: number, y: number) => `${x} ${y} ${text}`;
  const squareOf = (value: number) => Math.floor(value / SQUARE);
  return (word) => {
    if (places === undefined) {
      places = new Map();
      for (const letter of letters) {
        if (!letter.seen) continue;
        const key = keyOf(letter.text, squareOf(letter.from[0]), squareOf(letter.from[1]));
        const own = places.get(key);
        if (own === undefined) places.set(key, [letter]);
        // So many of one letter at one place are no shadow.
        else if (own.length < 20) own.push(letter);
      }
    }
    const own = places;
    const beside = word.map((letter) => {
      const { text, from, at, size, coat } = letter;
      if (text.trim() === "") return 0;
      const near = FAR * size;
      let least = Infinity;
      for (let x = squareOf(from[0] - near); x <= squareOf(from[0] + near); x++)
        for (let y = squareOf(from[1] - near); y <= squareOf(from[1] + near); y++)
          for (const other of own.get(keyOf(text, x, y)) ?? [])
            if (
              other.at < at &&
              Math.abs(other.size - size) < 0.1 * size &&
              other.coat.colour !== undefined &&
              coat.colour !== undefined &&
              difference(other.coat.colour, coat.colour) * other.coat.alpha >= CONTRAST &&
              (other.sight === undefined || other.sight.other > other.sight.same)
            )
              least = Math.min(
                least,
                Math.hypot(other.from[0] - from[0], other.from[1] - from[1]) / size,
              );
      return least;
    });
    return Math.max(0, ...beside);
  };
}

/** Takes the password out of the links that show their own address. */
function withoutSignIns(
  letters: readonly Letter[],
  links: ReadonlyMap<string, readonly Box[]>,
): readonly Letter[] {
  let left = letters;
  for (const [address, places] of links) {
    const target = linkTarget(address);
    if (target === undefined || target.signIns.length === 0) continue;
    const own = left.flatMap((letter, at) => {
      const [x, y] = letter.middle;
      const isIn = places.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      return isIn && letter.text.trim() !== "" ? [{ text: letter.text, at }] : [];
    });
    const kept = new Map(withoutSignIn(own, target).map(({ at, text }) => [at, text]));
    if (kept.size === own.length) continue;
    const isOwn = new Set(own.map(({ at }) => at));
    const next: Letter[] = [];
    let isGap = false;
    for (const [at, letter] of left.entries()) {
      const text = isOwn.has(at) ? kept.get(at) : letter.text;
      if (text === undefined) {
        isGap = true;
        continue;
      }
      const before = next.at(-1);
      // What stood between the two is gone, and no space belongs there.
      if (isGap && before !== undefined && before.y === letter.y && before.x < letter.x)
        next[next.length - 1] = { ...before, end: letter.x, to: letter.from };
      isGap = false;
      next.push({ ...letter, text });
    }
    left = next;
  }
  return left;
}

interface MaskOptions {
  readonly subtype?: string;
  /** `#rrggbb`: its colour where nothing is drawn. */
  readonly backdrop?: unknown;
  readonly transferMap?: ArrayLike<number> | null;
}

interface GroupOptions {
  readonly smask?: MaskOptions | null;
  readonly matrix?: ArrayLike<number> | null;
  readonly bbox?: ArrayLike<number> | null;
}

/** How something is laid down beside its colour. */
interface Covering {
  readonly paint?: Paint | undefined;
  readonly picture?: number;
  readonly isSolid?: boolean;
}

const sideOf = ([a, b]: Matrix) => [a, b] as const;
const upOf = ([, , c, d]: Matrix) => [c, d] as const;

/** A gap as wide as a space, in parts of the size: some scanners write none between their words. */
const SPACE = 0.16;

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
  /** How many dots it has for a point of the page. */
  readonly dots: number;
}

/** So many places along a word are looked at, and so many across it. */
const ALONG = 400;
const ACROSS = 12;
/** So many times {@link CONTRAST} two colours may differ that are equally bright: JPEG blurs colours, and brightness hardly. */
const HUE = 3;
/** Strokes: looked for with so many of these places taken together, as wide as these parts of the letters' size, and stronger than the noise of a scan. */
const TOGETHER = 4;
const NARROW_STROKE = 0.1;
const STROKE = 0.14;
/** Of the thick letters of headings, which are larger than this. */
const WIDE_STROKE = 0.22;
const HEADING = 13;
const NOISE = 8;
/** The mean strength of the strokes of a word, as a part of its contrast, and that of the strongest few. One of both is enough: see the note for what was measured. */
const STROKES = 0.06;
const FEW = 0.98;
const STRONG = 0.4;
/** With fewer dots than this for the size of a letter its strokes run into each other. */
const DOTS = 9;

const brightness = (colour: number): number =>
  0.299 * (colour >> 16) + 0.587 * ((colour >> 8) & 255) + 0.114 * (colour & 255);

/**
 * Whether the picture shows nothing where a scanner has recognised a word, or not all of it: somebody has blackened, wiped out, blurred or pixelated it in the
 * picture itself and left the text. It shows one colour there, below most of the word (a bar may end a little before it) or for longer than any letter is wide,
 * or it shows no strokes of letters. "print?": it would be "no", and its colours may be those of print as bright as its paper.
 */
function shownIn(
  word: readonly Letter[],
  sights: readonly Sight[],
): "yes" | "no" | "perhaps" | "print?" {
  if (!word.some(({ text }) => /[\p{L}\p{N}]/u.test(text))) return "yes";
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
  const seen = new Int32Array(steps * ACROSS);
  let isSharp = true;
  /** At so much of the way along the word and across it. */
  const colourAt = (along: number, across: number): number => {
    const x = box[0] + (isUpright ? across : along) * wide;
    const y = box[1] + (isUpright ? along : across) * high;
    for (const sight of own) {
      const found = sight.colourAt(x, y);
      if (found === undefined) continue;
      isSharp &&= sight.dots * size >= DOTS;
      return found;
    }
    return WHITE;
  };
  for (let step = 0; step < steps; step++) {
    const along = 0.05 + (0.9 * (step + 0.5)) / steps;
    for (let at = 0; at < ACROSS; at++) {
      // Only the middle of its height: above and below may be other lines, or the end of the bar.
      const across = 0.25 + (0.5 * (at + 0.5)) / ACROSS;
      seen[step * ACROSS + at] = colourAt(along, across);
    }
  }
  const step = (0.9 * long) / steps;
  let middle: number | undefined;
  /** Whether the paper goes on so many sizes of the letters away: before (-1) or behind (1) the word, or below and above its line. */
  const goesOn = (side: number, away: number, isBeside: boolean): boolean => {
    const there = Int32Array.from({ length: 8 * ACROSS }, (_, at) => {
      const [some, other] = [(at % 8) / 8, (Math.floor(at / 8) + 0.5) / ACROSS];
      const room = isBeside ? long : Math.min(wide, high);
      const by = ((away + 0.3 * some) * size) / room;
      const far = side < 0 ? -by : 1 + by;
      return isBeside ? colourAt(far, 0.25 + 0.5 * other) : colourAt(other, far);
    });
    middle ??= middleOf(seen);
    return difference(middleOf(there), middle) < 2 * CONTRAST;
  };
  /** Print as bright as its paper: its colours differ, and those of the paper go on around it. Around a bar the paper has another colour. */
  const mayBePrint = () =>
    colourSpread(seen) >= PRINT &&
    [-1, 1].some((side) => [0.2, 1, 2].every((away) => goesOn(side, away, true))) &&
    [-1, 1].some((side) => goesOn(side, 0.9, false));
  if (showsOneColour(seen, long / size, 1)) return mayBePrint() ? "print?" : "no";
  // JPEG blurs the colours of a bar, and leaves its brightness. Print on a paper as bright as itself looks nearly the same.
  if (showsOneColour(seen, long / size, HUE))
    return showsStrokes(seen, step, size, CONTRAST) ? "perhaps" : mayBePrint() ? "print?" : "no";
  const text = word.map((one) => one.text).join("");
  // "in" and "1." have next to no strokes that could be missing, and stand in every scan.
  const isTiny = text.length < 3 && text.replace(NARROW, "").length < 2;
  if (isTiny || showsStrokes(seen, step, size)) return "yes";
  if (!isSharp) return "perhaps";
  // Few strokes are what "F-7" and "iii" have, too. Only a word of other letters is sure to have more.
  return /^[("\u201e\u201a\u00bb]*\p{L}{4,}[.,;:!?)"\u201c\u2018\u00ab]*$/u.test(text) &&
    text.replace(/[^\p{L}]|[IJLTfijlrt]/gu, "").length > 3
    ? mayBePrint()
      ? "print?"
      : "no"
    : "perhaps";
}

/** Signs of few strokes, and those that are neither letters nor digits. */
const NARROW = /[^\p{L}\d]|[IJLTfijlrt1]/gu;

/** From which difference on, of 255, the colours of a word are more than what JPEG makes of one. */
const PRINT = 20;
/** The part of a word that may be another colour without a letter there: dust, the end of a bar. */
const RARE = 0.07;

/** So many words before and behind one are asked how print looks there, the nearest that can be read. */
const BESIDE = 12;

/** How much brighter the brightest places of a word are than the darkest, but for a few. */
function contrastIn(word: readonly Letter[], sights: readonly Sight[]): number {
  const values: number[] = [];
  for (const { box } of word) {
    const own = sights.findLast((sight) => touches(sight.box, box));
    for (let at = 0; at < 48; at++) {
      const [x, y] = [((at % 8) + 0.5) / 8, (Math.floor(at / 8) + 0.5) / 6];
      const colour = own?.colourAt(box[0] + x * (box[2] - box[0]), box[1] + y * (box[3] - box[1]));
      if (colour !== undefined) values.push(brightness(colour));
    }
  }
  values.sort((a, b) => a - b);
  const valueAt = (part: number) => values[Math.floor(part * (values.length - 1))] ?? 0;
  return valueAt(1 - RARE) - valueAt(RARE);
}

/** Whether a colour that is laid on `page` with a marker, multiplied or as the darker one of both, may look like `ground` then. */
function mayBecome(colour: number, page: number, ground: number): boolean {
  if (page < 0) return true;
  const [own, below, seen] = [parts(colour), parts(page), parts(ground)];
  return seen.every((part, at) => {
    const [a, b] = [own[at] as number, below[at] as number];
    return part > (a * b) / 255 - FAINT && part < Math.min(a, b) + FAINT;
  });
}

/** How far most of the colours differ in what is red, green and blue in them, whatever their brightness. */
function colourSpread(seen: Int32Array): number {
  const views = [
    (colour: number) => (colour >> 16) - ((colour >> 8) & 255),
    (colour: number) => (colour & 255) - ((colour >> 8) & 255),
    (colour: number) => (colour >> 16) - (colour & 255),
  ];
  const some = someOf(seen);
  return Math.max(
    ...views.map((view) => {
      const sorted = some.map(view).sort();
      const valueAt = (part: number) => sorted[Math.floor(part * (sorted.length - 1))] as number;
      return valueAt(1 - RARE) - valueAt(RARE);
    }),
  );
}

/** Enough of many colours to say how most of them are. */
function someOf(seen: Int32Array): Int32Array {
  // No divisor of the places across, so that all of these are among them.
  const by = Math.floor(seen.length / 700 / ACROSS) * ACROSS + 1;
  return by === 1
    ? seen
    : Int32Array.from({ length: Math.floor(seen.length / by) }, (_, at) => seen[at * by] as number);
}

/** The middle one of the reds, greens and blues. */
const middleOf = (seen: Int32Array): number =>
  [16, 8, 0].reduce((all, by) => {
    const sorted = someOf(seen)
      .map((colour) => (colour >> by) & 255)
      .sort();
    return (all << 8) + (sorted[sorted.length >> 1] as number);
  }, 0);

/** Whether most of a word lies on one colour, or more of it than a letter is wide. `long`: its length, in sizes of its letters; `hue`: so many times {@link CONTRAST} its red, green and blue may differ. */
function showsOneColour(seen: Int32Array, long: number, hue: number): boolean {
  const steps = seen.length / ACROSS;
  // The least and the most of red, green, blue and brightness, in this place and in all since it was one colour.
  const [here, all] = [new Float64Array(8), new Float64Array(8)];
  const start = [255, 255, 255, 255, 0, 0, 0, 0];
  all.set(start);
  const isPlain = (of: Float64Array): boolean => {
    for (let part = 0; part < 4; part++) {
      const between = (of[part + 4] as number) - (of[part] as number);
      if (between >= (part === 3 ? 1 : hue) * CONTRAST) return false;
    }
    return true;
  };
  const widen = (of: Float64Array, part: number, least: number, most: number) => {
    if (least < (of[part] as number)) of[part] = least;
    if (most > (of[part + 4] as number)) of[part + 4] = most;
  };
  let run = 0;
  for (let step = 0; step < steps; step++) {
    here.set(start);
    for (let at = step * ACROSS; at < (step + 1) * ACROSS; at++) {
      const colour = seen[at] as number;
      const [red, green, blue] = [colour >> 16, (colour >> 8) & 255, colour & 255];
      widen(here, 0, red, red);
      widen(here, 1, green, green);
      widen(here, 2, blue, blue);
      const bright = brightness(colour);
      widen(here, 3, bright, bright);
    }
    for (let part = 0; part < 4; part++)
      widen(all, part, here[part] as number, here[part + 4] as number);
    if (isPlain(all)) run++;
    else if (isPlain(here)) {
      all.set(here);
      run = 1;
    } else {
      all.set(start);
      run = 0;
    }
    // A dark place is a bar sooner than a bright one: no letter is dark all over, but paper shows between two of them.
    const widest = (all[7] as number) < 0.4 * 255 ? 0.9 : 1.5;
    if (run > 0.65 * steps || (run / steps) * 0.9 * long > widest) return true;
  }
  return false;
}

/** What is looked at in a colour: how bright it is, and its red, green and blue, because red print on green is no brighter than its ground. */
const VIEWS: readonly ((colour: number) => number)[] = [
  brightness,
  (colour) => colour >> 16,
  (colour) => (colour >> 8) & 255,
  (colour) => colour & 255,
];

/** Whether there are places darker, or brighter, than those a little before and a little behind them, as the strokes of letters are. `step`: from one place to the next. */
const showsStrokes = (
  seen: Int32Array,
  step: number,
  size: number,
  least = HUE * CONTRAST,
): boolean =>
  VIEWS.some((view, at) =>
    // A single colour is noisy where JPEG has blurred it: only strong strokes count there.
    hasPeaks(Float64Array.from(seen, view), step, size, at === 0 ? CONTRAST : least),
  );

function hasPeaks(values: Float64Array, step: number, size: number, least: number): boolean {
  const steps = values.length / ACROSS;
  const lines = ACROSS - TOGETHER + 1;
  // Line after line, each place the mean of a few above each other.
  const rows = new Float64Array(lines * steps);
  for (let at = 0; at < steps; at++)
    for (let line = 0; line < lines; line++) {
      let sum = 0;
      for (let one = line; one < line + TOGETHER; one++) sum += values[at * ACROSS + one] as number;
      rows[line * steps + at] = sum / TOGETHER;
    }
  const sorted = Float64Array.from(rows).sort();
  const valueAt = (part: number) => sorted[Math.floor(part * (sorted.length - 1))] as number;
  const contrast = Math.max(least, valueAt(0.97) - valueAt(0.03));
  const widths = [STROKE, NARROW_STROKE, ...(size > HEADING ? [WIDE_STROKE] : [])];
  return widths.some((part) => {
    const away = Math.max(1, Math.round((part * size) / step));
    // Too short to be told.
    if (steps <= 2 * away) return true;
    const peaks = new Float64Array(lines * (steps - 2 * away));
    let [sum, count] = [0, 0];
    for (let line = 0; line < lines; line++)
      for (let at = line * steps + away; at < (line + 1) * steps - away; at++) {
        const here = rows[at] as number;
        const [before, behind] = [rows[at - away] as number, rows[at + away] as number];
        const peak =
          here > before
            ? Math.min(here - before, here - behind)
            : Math.min(before - here, behind - here);
        const own = Math.max(0, peak - NOISE);
        sum += own;
        peaks[count++] = own;
      }
    if (sum / count / contrast >= STROKES) return true;
    // "L-1" has few strokes, and they are as strong as any.
    peaks.sort();
    return (peaks[Math.floor(FEW * (count - 1))] as number) / contrast >= STRONG;
  });
}

/** Letters in their order, cut at spaces and where the line changes. */
function wordsOf(letters: readonly Letter[], withTurned = false): Letter[][] {
  const words: Letter[][] = [];
  let before: Letter | undefined;
  for (const letter of letters) {
    const near = 0.5 * letter.size;
    const goesOn =
      before !== undefined &&
      before.text.trim() !== "" &&
      letter.text.trim() !== "" &&
      (withTurned && letter.turned && before.turned
        ? Math.hypot(letter.from[0] - before.to[0], letter.from[1] - before.to[1]) < near
        : Math.abs(before.y - letter.y) < near && Math.abs(letter.x - before.end) < near);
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
    if (!/[\p{L}\p{N}#@%&]/u.test(letter.text)) continue;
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
  /** The same with its strength, 0 where it lets everything through. */
  paintIn(matrix: Matrix): Paint | undefined;
  /** How many of its dots there are for a point of the page. */
  dotsIn(matrix: Matrix): number;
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
  /** Which dot of it lies at a point of the page, across and down. */
  const placeIn = ([a, b, c, d, e, f]: Matrix) => {
    const by = a * d - b * c;
    if (Math.abs(by) < 1e-9) return undefined;
    return (x: number, y: number): readonly [number, number] | undefined => {
      const across = Math.floor((((x - e) * d - (y - f) * c) / by) * width);
      const down = Math.floor((1 - ((y - f) * a - (x - e) * b) / by) * height);
      const isIn = across >= 0 && down >= 0 && across < width && down < height;
      return isIn ? [across, down] : undefined;
    };
  };
  const isOneColour = most.every((part, channel) => part - (least[channel] as number) < CONTRAST);
  return {
    isPlain: solid === 0 || (isOneColour && (ink === null || solid === all)),
    ...{ colour, solid: solid / Math.max(1, all) },
    dotsIn: ([a, b, c, d]) =>
      Math.min(width / Math.max(1e-6, Math.hypot(a, b)), height / Math.max(1e-6, Math.hypot(c, d))),
    colourIn(matrix) {
      const placeAt = placeIn(matrix);
      if (placeAt === undefined) return undefined;
      return (x, y) => {
        const place = placeAt(x, y);
        return place !== undefined && isSolidAt(...place) ? colourAt(...place) : undefined;
      };
    },
    paintIn(matrix) {
      const placeAt = placeIn(matrix);
      if (placeAt === undefined) return undefined;
      return (x, y) => {
        const place = placeAt(x, y);
        if (place === undefined) return { colour: WHITE, alpha: 0 };
        const [across, down] = place;
        const alpha =
          bytes === 4
            ? (data[(down * width + across) * 4 + 3] as number) / 255
            : isSolidAt(across, down)
              ? 1
              : 0;
        return { colour: colourAt(across, down), alpha };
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
      if (last.along !== undefined) last.along = [last.along[0], letter.to];
    } else {
      const along =
        turned && !letter.isMirrored ? { along: [letter.from, letter.to] as const } : {};
      pieces.push({ text, x, end, y, size, bold, turned, mark, look, ...along });
    }
    before = letter;
  }
  return pieces.filter((piece) => piece.text.trim() !== "");
}
