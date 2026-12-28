import { getResolvedPDFJS } from "unpdf";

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
  /** What a scanner lays invisibly over its picture, and any other text drawn as invisible, beside the page or below something. */
  readonly unseen: readonly TextPiece[];
  readonly pictures: readonly DrawnPicture[];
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
/** Differences of red, green and blue below which nobody tells text from its ground. */
const SAME_COLOUR = 12;
/** Letters smaller than this many points are not meant to be read. */
const SMALLEST = 1.5;
const LIGHTEST = 0.05;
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

const isSameColour = (a: number, b: number): boolean =>
  a !== UNKNOWN &&
  b !== UNKNOWN &&
  [16, 8, 0].every((shift) => Math.abs(((a >> shift) & 255) - ((b >> shift) & 255)) <= SAME_COLOUR);

/**
 * What lies on the page, in cells of about a point and a half: the colour of the ground, and which operation last put something over
 * it that hides what was there. Two small maps instead of a comparison of every text with every box, which a page with many of both
 * would turn into hours.
 */
class Ground {
  readonly #columns: number;
  readonly #rows: number;
  readonly #cell: number;
  readonly #colours: Int32Array;
  readonly #hidden: Int32Array;
  readonly #pictures: Uint8Array;

  constructor(width: number, height: number) {
    this.#cell = Math.max(width, height, 1) / CELLS;
    this.#columns = Math.max(1, Math.ceil(width / this.#cell));
    this.#rows = Math.max(1, Math.ceil(height / this.#cell));
    const cells = this.#columns * this.#rows;
    this.#colours = new Int32Array(cells).fill(0xffffff);
    this.#hidden = new Int32Array(cells).fill(-1);
    this.#pictures = new Uint8Array(cells);
  }

  /** Something is painted: from now on the ground there has `colour`, and with `hides` what was there before is gone. */
  paint(box: Box, colour: number, at: number, hides: boolean, isPicture = false): void {
    // The cells whose middle lies in the box: a thin line changes nothing.
    const first = Math.max(0, Math.ceil(box[0] / this.#cell - 0.5));
    const last = Math.min(this.#columns, Math.floor(box[2] / this.#cell - 0.5) + 1);
    if (!(first < last)) return;
    const bottom = Math.max(0, Math.ceil(box[1] / this.#cell - 0.5));
    const top = Math.min(this.#rows, Math.floor(box[3] / this.#cell - 0.5) + 1);
    for (let row = bottom; row < top; row++) {
      const start = row * this.#columns;
      this.#colours.fill(colour, start + first, start + last);
      if (hides) this.#hidden.fill(at, start + first, start + last);
      if (isPicture) this.#pictures.fill(1, start + first, start + last);
    }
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
  readonly seen: boolean;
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

/** Whether a path is one upright box, so that it hides whatever lies below it. */
function isBox(data: ArrayLike<number> | null | undefined): boolean {
  // Move, three or four lines, close: 0 x y, 1 x y …, 4.
  if (data === null || data === undefined || data.length < 12 || data.length > 16) return false;
  const points: (readonly [number, number])[] = [];
  let at = 0;
  for (; at + 2 < data.length && data[at] === (at === 0 ? 0 : 1); at += 3)
    points.push([data[at + 1] as number, data[at + 2] as number]);
  if (at < data.length && !(data[at] === 4 && at === data.length - 1)) return false;
  if (points.length < 4) return false;
  return points.every(([x, y], index) => {
    const [a, b] = points[(index + 1) % points.length] as readonly [number, number];
    return x === a || y === b;
  });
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
  const rules: Box[] = [];
  const fonts = new Map<string, Font | undefined>();
  const shapes: Box[] = [];

  let now: State = {
    matrix,
    clip: [0, 0, width, height],
    ...{ fill: 0, stroke: 0, alpha: 1, normal: true, font: undefined, size: 0 },
    ...{ letterGap: 0, wordGap: 0, stretch: 1, leading: 0, rise: 0, mode: 0 },
    ...{ text: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0 },
  };
  const kept: State[] = [];
  const back = () => {
    now = kept.pop() ?? now;
  };
  let isClipNext = false;
  /** Content of a layer that is switched off, and of masks, which only say how strong something is drawn. */
  const layersOpen: boolean[] = [];
  let off = 0;
  /** The tags around what is drawn next, the innermost last. */
  const marks: TextPiece["mark"][] = [];
  const markNow = () =>
    marks.includes("artifact") ? "artifact" : (marks.findLast((one) => one !== null) ?? null);
  const groups: { readonly mask: boolean; readonly faint: boolean }[] = [];

  const isOpaque = () =>
    now.normal && now.alpha > 1 - LIGHTEST && !groups.some((group) => group.faint);

  const move = (x: number, y: number) => {
    now.lineX += x;
    now.lineY += y;
    now.x = now.lineX;
    now.y = now.lineY;
  };

  const setFont = async (id: string, size: number) => {
    if (!fonts.has(id)) fonts.set(id, await loaded<Font>(page.commonObjs, id));
    now.font = fonts.get(id);
    now.size = size;
  };

  const setState = async (settings: readonly (readonly [string, unknown])[]) => {
    for (const [name, value] of settings) {
      if (name === "ca") now.alpha = Number(value);
      else if (name === "BM") now.normal = value === "source-over";
      else if (name === "Font" && Array.isArray(value))
        await setFont(String(value[0]), Number(value[1]));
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
    const isDrawn = drawn !== 3 && off === 0 && now.alpha >= LIGHTEST && tall >= SMALLEST;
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
      const isInside = x >= now.clip[0] && x <= now.clip[2] && y >= now.clip[1] && y <= now.clip[3];
      const text = (glyph.unicode ?? "").replace(/[\ufb00-\ufb4f]/g, (one) =>
        one.normalize("NFKC"),
      );
      letters.push({
        ...{ text, x: Math.min(startX, endX), end: Math.max(startX, endX), y: startY },
        ...{ size: tall, bold, turned: turned || isVertical, mark, middle, from, to, at },
        seen: isDrawn && isInside && !isSameColour(colour, ground.colour(x, y)),
      });
    }
  };

  const addPicture = async (
    source: DrawnPicture["source"],
    put: Matrix,
    at: number,
    ink: number | null = null,
  ) => {
    if (off > 0 || now.alpha < LIGHTEST) return;
    const box = both(boxAfter(put, [0, 0, 1, 1]), now.clip);
    if (!(box[0] < box[2] && box[1] < box[3])) return;
    pictures.push({ box, matrix: put, ink, source, mark: markNow() });
    // One with holes in it does not hide what lies below; whether it has some, only its pixels say.
    const kind =
      ink !== null
        ? undefined
        : (typeof source === "string" ? await objectOf<Pixels>(page, source) : source)?.kind;
    const hides = isOpaque() && (kind === ImageKind.RGB_24BPP || kind === ImageKind.GRAYSCALE_1BPP);
    ground.paint(box, UNKNOWN, at, hides, true);
  };
  /** The colour a form is filled with; black for a pattern. */
  const ink = () => (now.fill === UNKNOWN ? 0 : now.fill);

  for (const [at, fn] of list.fnArray.entries()) {
    const args = (list.argsArray[at] ?? []) as readonly unknown[];
    switch (fn) {
      case OPS.save:
        kept.push({ ...now });
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
      case OPS.endAnnotation:
        back();
        break;
      case OPS.transform:
        now.matrix = times(now.matrix, args as readonly number[]);
        break;
      case OPS.paintFormXObjectBegin: {
        kept.push({ ...now });
        const [form, box] = args as readonly (ArrayLike<number> | null | undefined)[];
        if (form) now.matrix = times(now.matrix, form);
        if (box) now.clip = both(now.clip, boxAfter(now.matrix, Array.from(box) as unknown as Box));
        break;
      }
      case OPS.beginAnnotation: {
        kept.push({ ...now });
        const [, , place, form] = args as readonly ArrayLike<number>[];
        now = { ...now, clip: [0, 0, width, height], alpha: 1, normal: true, mode: 0 };
        now.matrix = times(times(matrix, place ?? IDENTITY), form ?? IDENTITY);
        break;
      }
      case OPS.beginGroup: {
        const group = args[0] as { readonly smask?: unknown } | undefined;
        const mask = Boolean(group?.smask);
        groups.push({ mask, faint: !isOpaque() });
        if (mask) off++;
        kept.push({ ...now });
        now.alpha = 1;
        now.normal = true;
        break;
      }
      case OPS.endGroup:
        if (groups.pop()?.mask) off--;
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
      case OPS.eoClip:
        isClipNext = true;
        break;
      case OPS.shadingFill:
        if (off === 0) ground.paint(now.clip, UNKNOWN, at, false);
        break;
      case OPS.constructPath: {
        const [how, [data] = [], around] = args as readonly unknown[] as readonly [
          number,
          readonly (ArrayLike<number> | null)[] | undefined,
          ArrayLike<number> | null,
        ];
        const box = around
          ? boxAfter(now.matrix, Array.from(around) as unknown as Box)
          : ([0, 0, 0, 0] as const);
        const isLevel = now.matrix[1] === 0 || now.matrix[0] === 0;
        const isFilled =
          how === OPS.fill ||
          how === OPS.eoFill ||
          how === OPS.fillStroke ||
          how === OPS.eoFillStroke ||
          how === OPS.closeFillStroke ||
          how === OPS.closeEOFillStroke;
        if (off === 0 && around && how !== OPS.endPath && now.alpha >= LIGHTEST) {
          if (isFilled) {
            // What is drawn half through leaves a colour nobody reckons here.
            const colour = isOpaque() ? now.fill : UNKNOWN;
            const hides = isOpaque() && now.fill !== UNKNOWN && isLevel && isBox(data);
            ground.paint(both(box, now.clip), colour, at, hides);
          }
          const thin = Math.min(box[2] - box[0], box[3] - box[1]) < 2;
          if (!isLevel || !isStraight(data)) {
            if (shapes.length < SHAPES_MAX) shapes.push(both(box, now.clip));
          } else if ((thin || !isFilled) && rules.length < RULES_MAX) rules.push(box);
        }
        if (isClipNext) now.clip = both(now.clip, box);
        isClipNext = false;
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
        ground.paint(both(boxAfter(now.matrix, [0, 0, 1, 1]), now.clip), ink(), at, isOpaque());
        break;
      default:
    }
  }

  const texts: Letter[] = [];
  const unseen: Letter[] = [];
  for (const letter of letters) {
    const [x, y] = letter.middle;
    (letter.seen && !ground.isHidden(x, y, letter.at) ? texts : unseen).push(letter);
  }
  return {
    ...{ width, height, pictures, covered: ground.covered, rules, shapes },
    texts: joined(texts),
    unseen: joined(unseen),
  };
}

/** Letters that follow each other on one line without a gap become one piece. */
function joined(letters: readonly Letter[]): TextPiece[] {
  const pieces: { -readonly [Key in keyof TextPiece]: TextPiece[Key] }[] = [];
  let before: Letter | undefined;
  for (const letter of letters) {
    const { text, x, end, y, size, bold, turned, mark } = letter;
    const last = pieces.at(-1);
    const goesOn =
      last !== undefined &&
      before !== undefined &&
      last.bold === bold &&
      last.turned === turned &&
      last.mark === mark &&
      Math.abs(last.size - size) < 0.05 * size &&
      (turned
        ? Math.hypot(letter.from[0] - before.to[0], letter.from[1] - before.to[1]) < GAP * size
        : Math.abs(last.y - y) < 0.05 * size &&
          x - last.end < GAP * size &&
          x - last.end > -0.5 * size);
    if (goesOn) {
      last.text += text;
      last.x = Math.min(last.x, x);
      last.end = Math.max(last.end, end);
    } else pieces.push({ text, x, end, y, size, bold, turned, mark });
    before = letter;
  }
  return pieces.filter((piece) => piece.text.trim() !== "");
}
