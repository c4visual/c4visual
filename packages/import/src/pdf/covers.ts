import type { Box } from "./drawing";
import { common, type Shape, stretches } from "./shape";

// What lies over a text. A letter counts as seen only when nothing that comes later covers it, but for what is known to leave it readable: a light
// marker, something that lets most light through, a thin line, another letter. Whatever this module does not know hides.

/** Something drawn over a picture, so that the picture does not show what the page hides. */
export interface Bar {
  readonly box: Box;
  readonly shape: Shape | undefined;
  readonly clips: readonly Shape[];
  /** 0xRRGGBB. */
  readonly colour: number;
  /** 0 to 1: several weak ones hide together what each of them leaves. */
  readonly alpha: number;
  /** It darkens what is below it instead of lying over it. */
  readonly isMarker: boolean;
  /** Where it stands among everything the page draws. */
  readonly at: number;
}

/** How a colour is laid on what is there: over it, as a marker pen (`multiply`, `darken`), or in any other way. */
export type Blend = "over" | "marker" | "other";

/** How something is laid on. `colour`: 0xRRGGBB, or `undefined` for a pattern, a gradient, or many. */
export interface Coat {
  readonly colour: number | undefined;
  /** 0 to 1. */
  readonly alpha: number;
  readonly blend: Blend;
}

/** Cells along the longer side of the page. */
const CELLS = 1024;
/** The part of a letter that may be covered and it is still read: an underline, a line through it, the edge of a box beside it. */
const READABLE = 0.2;
/** A coat weaker than this leaves what is below it, as long as they are not too many. */
const WEAK = 0.5;
/** A marker at least as bright as this (yellow, light green, not blue). */
const BRIGHT = 0.4;
/** The difference in red, green or blue, of 255, below which nobody tells a letter from its ground. */
export const CONTRAST = 32;
/** More pieces of lines, or things over a picture, than this are a map; then each path counts with its whole box. */
const THIN_MAX = 60_000;
const BARS_MAX = 60_000;
/** Lines that are remembered as the ground of a text. */
const LINES_MAX = 20_000;
/** Of a pattern or a gradient. */
const GREY = 0x808080;
/** Weak coats that are looked at one by one; any more of them hide. */
const SOFT_MAX = 2000;
/** Shapes of one page that are more than their box; one with many corners counts for several. */
const SHAPES_MAX = 3000;
/** Points of a letter that are looked at, across and up, at least. */
const POINTS = 4;

const partsOf = (colour: number) => [colour >> 16, (colour >> 8) & 255, colour & 255] as const;
const brightness = (colour: number) => {
  const [red, green, blue] = partsOf(colour);
  return (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
};
const areaOf = ([x0, y0, x1, y1]: Box) => Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
const shared = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

interface Thin {
  readonly box: Box;
  readonly at: number;
  /** How much of its box the line fills: a slanted one is cut into small pieces. */
  readonly fills: number;
}

interface Soft {
  readonly box: Box;
  readonly at: number;
  readonly coat: Coat;
}

export class Covers {
  readonly #cell: number;
  readonly #columns: number;
  readonly #rows: number;
  /** Which operation last covered a cell. */
  #hidden: Int32Array | undefined;
  /** Which operation last put the picture of a scanned page there. */
  #scan: Int32Array | undefined;
  /** The last operation that covers anything: most letters of most pages come after it. */
  #last = -1;
  /** By rows of the page: a line through a letter is looked up where the letter stands. */
  readonly #thin = new Map<number, Thin[]>();
  /** The same for lines below a text. */
  readonly #lines = new Map<number, Thin[]>();
  #lineCount = 0;
  #scanCount = 0;
  #thinCount = 0;
  #shapes = 0;
  readonly #soft: Soft[] = [];
  /** What is still to be laid into `#hidden`, from the last one down: where something lies already, nothing below it matters. */
  #waiting: { readonly at: number; lay(into: Layer): void }[] = [];
  readonly #bars: Bar[] = [];
  /** Around all pictures so far. */
  #pictures: Box = [Infinity, Infinity, -Infinity, -Infinity];

  constructor(width: number, height: number) {
    this.#cell = Math.max(width, height, 1) / CELLS;
    this.#columns = Math.max(1, Math.ceil(width / this.#cell));
    this.#rows = Math.max(1, Math.ceil(height / this.#cell));
  }

  /** What is to be painted onto the pictures; `null`: more than anybody can. */
  get bars(): readonly Bar[] | null {
    if (this.#bars.length > BARS_MAX) return null;
    return [...this.#bars].sort((a, b) => a.at - b.at);
  }

  /** The part of the page the picture of a scan covers. */
  get scanned(): number {
    return this.#scanCount / (this.#columns * this.#rows);
  }

  addPicture(box: Box): void {
    const [x0, y0, x1, y1] = this.#pictures;
    this.#pictures = [
      Math.min(x0, box[0]),
      Math.min(y0, box[1]),
      Math.max(x1, box[2]),
      Math.max(y1, box[3]),
    ];
  }

  addScan(box: Box, clips: readonly Shape[], at: number): void {
    this.#last = Math.max(this.#last, at);
    this.#scan ??= new Int32Array(this.#columns * this.#rows).fill(-1);
    const scan = this.#scan;
    this.#stretch(box, undefined, clips, (_, from, to) => {
      for (let place = from; place < to; place++) {
        if (scan[place] === -1) this.#scanCount++;
        scan[place] = at;
      }
      return true;
    });
  }

  /** Something laid over the page: a box, or a shape inside it. */
  add(
    box: Box,
    given: Shape | undefined,
    clips: readonly Shape[],
    coat: Coat,
    at: number,
    fills = 1,
  ): void {
    if (!(box[0] < box[2] && box[1] < box[3])) return;
    this.#last = Math.max(this.#last, at);
    if (isLight(coat) && this.#soft.length < SOFT_MAX) {
      this.#soft.push({ box, at, coat });
      this.#addBar(box, given, clips, coat, at);
      return;
    }
    // Of a drawing with thousands of shapes only the box of each counts.
    if (given?.isBox === false) this.#shapes += Math.max(1, given.edges.length / 400);
    const shape = this.#shapes > SHAPES_MAX ? undefined : given;
    const isThin = Math.min(box[2] - box[0], box[3] - box[1]) < 2 * this.#cell;
    if (isThin) this.#addThin({ box, at, fills });
    else
      this.#waiting.push({
        at,
        lay: (into) =>
          this.#stretch(box, shape, clips, (row, from, to) => into.fill(row, from, to, at)),
      });
    this.#addBar(box, shape, clips, { ...coat, alpha: 1, blend: "over" }, at);
  }

  /** Whatever lies over a picture is painted onto it, a weak one as weak as it is. */
  #addBar(
    box: Box,
    shape: Shape | undefined,
    clips: readonly Shape[],
    { colour = GREY, alpha, blend }: Coat,
    at: number,
  ): void {
    const [x0, y0, x1, y1] = this.#pictures;
    if (box[0] < x1 && box[2] > x0 && box[1] < y1 && box[3] > y0 && this.#bars.length <= BARS_MAX)
      this.#bars.push({ box, shape, clips, colour, alpha, isMarker: blend === "marker", at });
  }

  /** A picture that lets light through in places: covers where `isSolid` says so. */
  addSampled(box: Box, isSolid: (x: number, y: number) => boolean, at: number): void {
    const cell = this.#cell;
    this.#last = Math.max(this.#last, at);
    this.#waiting.push({
      at,
      lay: (into) =>
        this.#stretch(box, undefined, [], (row, from, to) => {
          const start = row * this.#columns;
          for (let place = from; place < to; place++)
            if (isSolid((place - start + 0.5) * cell, (row + 0.5) * cell))
              into.fill(row, place, place + 1, at);
          return true;
        }),
    });
  }

  /** Lays down what was added. Before the first question. */
  settle(): void {
    if (this.#waiting.length === 0) return;
    this.#hidden = new Int32Array(this.#columns * this.#rows).fill(-1);
    const into = new Layer(this.#hidden, this.#columns, this.#rows);
    for (const { lay } of this.#waiting.sort((a, b) => b.at - a.at)) lay(into);
    this.#waiting = [];
  }

  /** Whether more lines are drawn than are looked at one by one. */
  get isFull(): boolean {
    return this.#thinCount > THIN_MAX;
  }

  #addThin(thin: Thin): void {
    this.#thinCount++;
    this.#enter(this.#thin, thin);
  }

  #enter(into: Map<number, Thin[]>, thin: Thin): void {
    const { box } = thin;
    for (let row = Math.floor(box[1] / ROW); row <= Math.floor(box[3] / ROW); row++) {
      const own = into.get(row);
      if (own === undefined) into.set(row, [thin]);
      else own.push(thin);
    }
  }

  /** Goes through the cells of a box, or of a shape inside it, row by row; `see` answers whether more of the row is wanted. */
  #stretch(
    box: Box,
    shape: Shape | undefined,
    clips: readonly Shape[],
    see: (row: number, from: number, to: number) => boolean,
  ): void {
    const cell = this.#cell;
    const outlines = [...(shape === undefined || shape.isBox ? [] : [shape]), ...clips];
    // An upright box ends where it ends; of a shape every cell counts that it touches.
    const isExact = outlines.length === 0;
    const bottom = Math.max(0, isExact ? Math.round(box[1] / cell) : Math.floor(box[1] / cell));
    const top = Math.min(
      this.#rows,
      isExact ? Math.round(box[3] / cell) : Math.ceil(box[3] / cell),
    );
    for (let row = bottom; row < top; row++) {
      const start = row * this.#columns;
      // Nothing left to lay there.
      if (!see(row, start, start)) continue;
      for (const up of isExact ? [0.5] : [0.1, 0.5, 0.9]) {
        let inside: readonly number[] = [box[0], box[2]];
        for (const outline of outlines)
          inside = common(inside, stretches(outline, (row + up) * cell));
        for (let one = 0; one + 1 < inside.length; one += 2) {
          const [from, to] = [(inside[one] as number) / cell, (inside[one + 1] as number) / cell];
          const first = Math.max(0, isExact ? Math.round(from) : Math.floor(from));
          const last = Math.min(this.#columns, isExact ? Math.round(to) : Math.ceil(to));
          if (first < last) see(row, start + first, start + last);
        }
      }
    }
  }

  /**
   * Whether what comes after the operation `after` leaves a letter in this box unread. `ink` and `ground`: its colour and that below it, where they are known.
   */
  isHidden(box: Box, after: number, ink?: number, ground?: number): boolean {
    if (after >= this.#last) return false;
    let covered = 0;
    let points = 0;
    const [hidden, scan] = [this.#hidden, this.#scan];
    this.#look(box, (place) => {
      points++;
      if ((hidden?.[place] ?? -1) > after || (scan?.[place] ?? -1) > after) covered++;
    });
    if (covered / points + this.#thinOver(box, after) > READABLE) return true;
    return this.#isDimmed(box, after, ink, ground);
  }

  /**
   * Whether a letter a scanner may have recognised lies with all of its box on or below the picture of the page, and nothing that is known to cover touches it.
   * Answers which operation drew that picture.
   */
  scanAt(box: Box): number | undefined {
    const [hidden, scan] = [this.#hidden, this.#scan];
    if (scan === undefined) return undefined;
    let isWhole = true;
    let from = Infinity;
    this.#look(box, (place) => {
      const at = scan[place] as number;
      if (at < 0 || (hidden?.[place] ?? -1) > at) isWhole = false;
      else from = Math.min(from, at);
    });
    return isWhole && this.#thinOver(box, from) <= READABLE && !this.#isDimmed(box, from)
      ? from
      : undefined;
  }

  /** Whether lines drawn before the operation `before` fill much of a box: a hatching is a ground, and no map of colours shows it. */
  isOnLines(box: Box, before: number): boolean {
    const area = Math.max(areaOf(box), 1e-6);
    const seen = new Set<Thin>();
    let sum = 0;
    for (let row = Math.floor(box[1] / ROW); row <= Math.floor(box[3] / ROW); row++)
      for (const line of this.#lines.get(row) ?? []) {
        if (line.at >= before || seen.has(line)) continue;
        seen.add(line);
        sum += shared(line.box, box) * line.fills;
        if (sum > READABLE * area) return true;
      }
    return false;
  }

  /** A line that something may stand on. */
  addLine(box: Box, at: number, fills: number): void {
    if (this.#lineCount++ > LINES_MAX) return;
    this.#enter(this.#lines, { box, at, fills });
  }

  #look([x0, y0, x1, y1]: Box, see: (place: number) => void): void {
    const cell = this.#cell;
    const [across, up] = [
      Math.max(POINTS, Math.ceil((x1 - x0) / cell)),
      Math.max(POINTS, Math.ceil((y1 - y0) / cell)),
    ];
    for (let i = 0; i < up; i++) {
      const row = Math.floor((y0 + ((i + 0.5) / up) * (y1 - y0)) / cell);
      const start = Math.min(this.#rows - 1, Math.max(0, row)) * this.#columns;
      for (let j = 0; j < across; j++) {
        const column = Math.floor((x0 + ((j + 0.5) / across) * (x1 - x0)) / cell);
        see(start + Math.min(this.#columns - 1, Math.max(0, column)));
      }
    }
  }

  /** The part of a box that thin lines cover; where they cross each other it counts twice. */
  #thinOver(box: Box, after: number): number {
    const seen = new Set<Thin>();
    let sum = 0;
    for (let row = Math.floor(box[1] / ROW); row <= Math.floor(box[3] / ROW); row++)
      for (const thin of this.#thin.get(row) ?? []) {
        if (thin.at <= after || seen.has(thin)) continue;
        const part = shared(thin.box, box);
        if (part === 0) continue;
        seen.add(thin);
        sum += part * thin.fills;
      }
    return sum / Math.max(areaOf(box), 1e-6);
  }

  /** Whether weak coats together take the letter away: too many of them, or its colour and that of its ground have become the same. */
  #isDimmed(box: Box, after: number, ink?: number, ground?: number): boolean {
    let left = 1;
    let colours =
      ink === undefined || ground === undefined ? undefined : [partsOf(ink), partsOf(ground)];
    for (const { box: own, at, coat } of this.#soft) {
      if (at <= after || shared(own, box) <= READABLE * areaOf(box)) continue;
      const { colour, alpha, blend } = coat;
      left *=
        blend === "marker" && colour !== undefined
          ? 1 - alpha * (1 - brightness(colour))
          : 1 - alpha;
      const laid = colour === undefined ? undefined : partsOf(colour);
      colours =
        laid === undefined
          ? undefined
          : colours?.map(
              (one) =>
                one.map((part, channel) => {
                  const own = laid[channel] as number;
                  const over = blend === "marker" ? (part * own) / 255 : own;
                  return part * (1 - alpha) + over * alpha;
                }) as unknown as readonly [number, number, number],
            );
    }
    if (left < BRIGHT) return true;
    const [first, second] = colours ?? [];
    return (
      left < 1 &&
      first !== undefined &&
      second !== undefined &&
      first.every((part, channel) => Math.abs(part - (second[channel] as number)) < CONTRAST)
    );
  }
}

/** Height of a row of the page in which thin lines are looked up. */
const ROW = 16;

/** Whether a coat alone leaves what is below it readable. */
const isLight = ({ colour, alpha, blend }: Coat): boolean =>
  (alpha < WEAK && blend !== "other") ||
  (blend === "marker" && colour !== undefined && brightness(colour) >= BRIGHT);

/** A map that is filled from the top down: a cell takes the first thing laid there. */
class Layer {
  readonly #map: Int32Array;
  /** The cells of each row that nothing lies on yet. */
  readonly #left: Int32Array;

  constructor(map: Int32Array, columns: number, rows: number) {
    this.#map = map;
    this.#left = new Int32Array(rows).fill(columns);
  }

  /** Answers whether anything is left of the row. */
  fill(row: number, from: number, to: number, at: number): boolean {
    let left = this.#left[row] as number;
    if (left === 0) return false;
    for (let place = from; place < to; place++) {
      if (this.#map[place] !== -1) continue;
      this.#map[place] = at;
      left--;
    }
    this.#left[row] = left;
    return left > 0;
  }
}
