import { CONTRAST } from "./covers";
import type { Box, Matrix } from "./drawing";
import { common, type Shape, stretches } from "./shape";

// What stands below the letters of a page when they are drawn: its colour where that is one, and where it is a picture or a gradient, its colour at each point.

/** A colour nobody can say: a picture, a pattern. */
export const UNKNOWN = -1;
/** What lies there takes too long to work out. No text on it counts as seen. */
export const TOO_MUCH = -2;
/** Corners times lines of cells that are worked out for the grounds of one page. */
const WORK_MAX = 200_000_000;
/** Cells along the longer side of the page. */
const CELLS = 512;
export const LIGHTEST = 0.05;
/** Coats that let something through, one for each place where they differ. More of them, and nobody can say the colour any more. */
const COATS_MAX = 200_000;
/** So many coats on each other are worked out. */
const DEEPEST = 100;
/** Cells that coats are laid into, and coats that are looked through for the letters of one page. A page with more of either has a ground nobody can say. */
const LAID_MAX = 20_000_000;
const LOOKED_MAX = 5_000_000;

/** The colour of something at a point of the page and how strong it is, 0 to 1; `undefined`: nobody can say. `within`: the masks through which it is looked at. */
export type Paint = (
  x: number,
  y: number,
  within?: readonly unknown[],
) => { readonly colour: number; readonly alpha: number } | undefined;

export const colourOf = (text: unknown): number =>
  typeof text === "string" && /^#[0-9a-f]{6}$/i.test(text)
    ? Number.parseInt(text.slice(1), 16)
    : UNKNOWN;

export const parts = (colour: number): readonly number[] => [
  colour >> 16,
  (colour >> 8) & 255,
  colour & 255,
];

export const WHITE = 0xffffff;

/** Whether a colour that covers this part of its ground stands out from it. */
export function standsOut(colour: number, ground: number, alpha: number): boolean {
  if (ground === TOO_MUCH) return false;
  if (colour === UNKNOWN || ground === UNKNOWN) return alpha > 2 * LIGHTEST;
  const below = parts(ground);
  return parts(colour).some(
    (part, at) => Math.abs(part - (below[at] as number)) * alpha >= CONTRAST,
  );
}

/** How much a colour differs from its ground, 0 to 255: in the one of red, green and blue where it does most. */
export function difference(colour: number, ground: number): number {
  const [own, below] = [parts(colour), parts(ground)];
  return Math.max(...own.map((part, at) => Math.abs(part - (below[at] as number))));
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

/** A colour laid on with a marker: multiplied, or the darker one of both; `UNKNOWN` where that makes a difference. */
export function darkened(colour: number, ground: number): number {
  if (ground < 0) return UNKNOWN;
  const below = parts(ground);
  const both = parts(colour).map((part, at) => {
    const own = below[at] as number;
    return [Math.round((part * own) / 255), Math.min(part, own)] as const;
  });
  return both.some(([a, b]) => b - a >= CONTRAST)
    ? UNKNOWN
    : both.reduce((all, [part]) => (all << 8) + part, 0);
}

/** Something laid on the page that is not one colour, or lets through what is. */
interface Laid {
  readonly paint: number | Paint;
  readonly alpha: number;
  readonly isMarker?: boolean;
  /** Nothing below it is seen, wherever it lies. */
  readonly isSolid?: boolean;
  /** The coat below it, counted from 1; 0: `ground`. */
  readonly below: number;
  readonly ground: number;
}

/** What is laid on, before it lies anywhere. */
export type Coating = Omit<Laid, "below" | "ground">;

/** What pdf.js hands out for a gradient. */
type Gradient = readonly [
  kind: string,
  type: string,
  box: ArrayLike<number> | null,
  stops: readonly (readonly [at: number, colour: string])[],
  from: ArrayLike<number>,
  to: ArrayLike<number>,
  radius: number,
  radiusTo: number,
];

/** A gradient that may be laid on the page in many places; `matrix`: from its own places to those of the page. */
export type GradientAt = (matrix: Matrix) => Paint | undefined;

/** What pdf.js hands out for a gradient, made ready once. `undefined`: it is of a kind that cannot be worked out. */
export function gradientOf(given: unknown): GradientAt | undefined {
  if (!Array.isArray(given) || given[0] !== "RadialAxial") return undefined;
  const [, type, box, stops, from, to, radius, radiusTo] = given as unknown as Gradient;
  if (stops.length === 0) return undefined;
  const [x0, y0] = [from[0] as number, from[1] as number];
  const [wide, high] = [(to[0] as number) - x0, (to[1] as number) - y0];
  const [grows, long] = [radiusTo - radius, wide * wide + high * high];
  const isStraight = type === "axial";
  if (isStraight && long === 0) return undefined;
  /** How far along a point lies, 0 to 1; `undefined`: nothing is drawn there. */
  const partAt = (x: number, y: number): number | undefined => {
    const [ownX, ownY] = [x - x0, y - y0];
    const along = ownX * wide + ownY * high;
    if (isStraight) return along / long;
    // The largest circle that goes through the point.
    const [p, q] = [long - grows * grows, along + radius * grows];
    const r = ownX * ownX + ownY * ownY - radius * radius;
    if (Math.abs(p) < 1e-9) return Math.abs(q) < 1e-9 ? undefined : r / (2 * q);
    const root = q * q - p * r;
    if (root < 0) return undefined;
    const both = [(q + Math.sqrt(root)) / p, (q - Math.sqrt(root)) / p].sort((m, n) => n - m);
    return both.find((part) => radius + part * grows >= 0);
  };
  const colours = stops.map(([at, colour]) => ({ at, colour: colourOf(colour) }));
  const nothing = { colour: WHITE, alpha: 0 };
  const colourOn = ([a, b, c, d, e, f]: Matrix, by: number, pageX: number, pageY: number) => {
    const [x, y] = [
      ((pageX - e) * d - (pageY - f) * c) / by,
      ((pageY - f) * a - (pageX - e) * b) / by,
    ];
    if (
      box &&
      (x < (box[0] as number) ||
        y < (box[1] as number) ||
        x > (box[2] as number) ||
        y > (box[3] as number))
    )
      return nothing;
    const part = partAt(x, y);
    if (part === undefined) return nothing;
    const next = colours.findIndex(({ at }) => at > part);
    const [before, behind] = [
      colours[next === -1 ? colours.length - 1 : Math.max(0, next - 1)],
      colours[next === -1 ? colours.length - 1 : next],
    ] as [(typeof colours)[number], (typeof colours)[number]];
    // It ends there, and lets through what is below.
    if (before.colour === UNKNOWN || behind.colour === UNKNOWN) return nothing;
    const room = behind.at - before.at;
    const share = room > 0 ? Math.min(1, Math.max(0, (part - before.at) / room)) : 0;
    return { colour: mixedAt(before.colour, behind.colour, share), alpha: 1 };
  };
  return (matrix) => {
    const by = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    // Not a number is neither smaller nor larger.
    if (!(Math.abs(by) >= 1e-12)) return undefined;
    return (x, y) => colourOn(matrix, by, x, y);
  };
}

const mixedAt = (from: number, to: number, share: number): number => {
  const end = parts(to);
  return parts(from).reduce(
    (all, part, at) => (all << 8) + Math.round(part + ((end[at] as number) - part) * share),
    0,
  );
};

/**
 * The colour of the ground, in cells of about a point and a half, as far as it is known when a letter is drawn: white letters on a dark box are read, the same
 * ones on paper are not.
 */
export class Ground {
  readonly #columns: number;
  readonly #rows: number;
  readonly #cell: number;
  readonly #colours: Int32Array;
  /** 1: a picture lies there, 2: one with something to see on it. */
  readonly #pictures: Uint8Array;
  /** Which of `#coats` lies on top in each cell, counted from 1; 0: one colour, that of `#colours`. */
  #tops: Int32Array | undefined;
  readonly #coats: Laid[] = [];
  #laid = 0;
  #looked = 0;
  /** The number of the coat for places nobody can say anything about. */
  #unknown = 0;
  /** The rows in which any coat lies. */
  #coated = [Infinity, -Infinity];
  #work = 0;

  /** `base`: the colour of the page before anything is drawn. */
  constructor(width: number, height: number, base = WHITE) {
    this.#cell = Math.max(width, height, 1) / CELLS;
    this.#columns = Math.max(1, Math.ceil(width / this.#cell));
    this.#rows = Math.max(1, Math.ceil(height / this.#cell));
    const cells = this.#columns * this.#rows;
    this.#colours = new Int32Array(cells).fill(base);
    this.#pictures = new Uint8Array(cells);
  }

  /** `real`: what `coat` stands for when it is not one colour, or when only a part of it is known. Paints a box, or a shape inside it, as far as `clips` let it. A thin line changes nothing: the middle of a cell counts. */
  paint(
    box: Box,
    given: Shape | undefined,
    clips: readonly Shape[],
    coat: { readonly colour: number; readonly alpha: number },
    picture = 0,
    real?: Coating,
  ): void {
    const cell = this.#cell;
    const bottom = Math.max(0, Math.ceil(box[1] / cell - 0.5));
    const top = Math.min(this.#rows, Math.floor(box[3] / cell - 0.5) + 1);
    if (given?.isBox === false) this.#work += (given.edges.length / 4) * Math.max(0, top - bottom);
    const isTooMuch = given?.isBox === false && this.#work > WORK_MAX;
    const shape = isTooMuch ? undefined : given;
    const { colour, alpha } = isTooMuch ? { colour: TOO_MUCH, alpha: 1 } : coat;
    if (real !== undefined && !isTooMuch) this.#tops ??= new Int32Array(this.#colours.length);
    const lay = isTooMuch ? undefined : this.#layer(real ?? { paint: colour, alpha }, real);
    if (lay !== undefined && real !== undefined)
      this.#coated = [
        Math.min(this.#coated[0] as number, bottom),
        Math.max(this.#coated[1] as number, top - 1),
      ];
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
        if (this.#tops !== undefined) {
          const isBare =
            real === undefined &&
            (row < (this.#coated[0] as number) || row > (this.#coated[1] as number));
          if (isBare) {
            // Only its one colour changes.
          } else if (typeof lay !== "function")
            this.#tops.fill(lay ?? 0, start + first, start + last);
          else for (let place = start + first; place < start + last; place++) lay(place);
        }
        if (picture > 0) this.#pictures.fill(picture, start + first, start + last);
        // Nearly always it is one colour, and strong.
        const flat = this.#colours;
        if (alpha > 1 - LIGHTEST) flat.fill(colour, start + first, start + last);
        else if (colour === UNKNOWN) {
          for (let place = start + first; place < start + last; place++)
            if (flat[place] !== TOO_MUCH) flat[place] = UNKNOWN;
        } else
          for (let place = start + first; place < start + last; place++)
            flat[place] = mixed(colour, flat[place] as number, alpha);
      }
    }
  }

  #place(x: number, y: number): number {
    const column = Math.min(this.#columns - 1, Math.max(0, Math.floor(x / this.#cell)));
    const row = Math.min(this.#rows - 1, Math.max(0, Math.floor(y / this.#cell)));
    return row * this.#columns + column;
  }

  colour(x: number, y: number): number {
    return this.#colours[this.#place(x, y)] as number;
  }

  /** Answers what puts a coat into a cell, or the number of one that is the same in all of them; `undefined`: all that counts there is one colour. */
  #layer(
    { paint, alpha, isMarker, isSolid }: Coating,
    real: unknown,
  ): ((place: number) => void) | number | undefined {
    const tops = this.#tops;
    if (tops === undefined || (real === undefined && alpha > 1 - LIGHTEST)) return undefined;
    const unknown = () => {
      if (this.#unknown === 0)
        this.#unknown = this.#coats.push({ paint: UNKNOWN, alpha: 1, below: 0, ground: UNKNOWN });
      return this.#unknown;
    };
    if (this.#laid > LAID_MAX || this.#coats.length > COATS_MAX) return unknown();
    if (isSolid === true) return this.#coats.push({ paint, alpha: 1, below: 0, ground: UNKNOWN });
    const colours = this.#colours;
    const known = new Map<number, number>();
    // Cells beside each other nearly always lie on the same.
    let [last, lastOwn] = [Number.NaN, 0];
    return (place) => {
      const below = tops[place] as number;
      this.#laid++;
      if (below === 0 && real === undefined) return;
      const ground = colours[place] as number;
      const key = below > 0 ? below : -3 - ground;
      if (key === last) {
        tops[place] = lastOwn;
        return;
      }
      let own = known.get(key);
      if (own === undefined) {
        own =
          this.#coats.length < COATS_MAX
            ? this.#coats.push({ paint, alpha, isMarker, below, ground })
            : unknown();
        known.set(key, own);
      }
      [last, lastOwn] = [key, own];
      tops[place] = own;
    };
  }

  /** So many coats lie there now: with it {@link sight} says later what was seen then. */
  get mark(): number {
    return this.#coats.length;
  }

  /** The colour at a point, worked out through everything that lies there; {@link UNKNOWN}: nobody can say. `until`: only what lay there at that {@link mark}. */
  sight(x: number, y: number, within?: readonly unknown[], until = Infinity): number {
    const place = this.#place(x, y);
    const coats: Laid[] = [];
    let colour = this.#colours[place] as number;
    for (let at = this.#tops?.[place] ?? 0; at > 0; ) {
      const coat = this.#coats[at - 1] as Laid;
      if (++this.#looked > LOOKED_MAX) return UNKNOWN;
      if (at <= until && coats.push(coat) > DEEPEST) return UNKNOWN;
      ({ below: at, ground: colour } = coat);
    }
    for (const { paint, alpha, isMarker } of coats.reverse()) {
      const own = typeof paint === "number" ? { colour: paint, alpha: 1 } : paint(x, y, within);
      if (own === undefined || own.colour < 0) colour = UNKNOWN;
      else if (isMarker !== true) colour = mixed(own.colour, colour, alpha * own.alpha);
      else colour = mixed(darkened(own.colour, colour), colour, alpha * own.alpha);
    }
    return colour;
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
