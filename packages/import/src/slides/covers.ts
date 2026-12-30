import type { Block } from "../word/blocks";
import type { Print, Shape } from "./shapes";

// Which texts of a slide lie below something that was drawn later (#753). A slide says where the box of a text stands, not where its letters do.

type Point = readonly [x: number, y: number];
/** Upper left, upper right, lower right and lower left before it was turned. */
export type Box = readonly [Point, Point, Point, Point];
/** `something`: it may hide what lies below, and the file does not say where or whether. */
export type Cover = "all" | "something" | "nothing";
export type Form = "rectangle" | "rounded" | "ellipse" | "line" | "other";

export interface Turn {
  readonly degrees: number;
  readonly flipsX: boolean;
  readonly flipsY: boolean;
}
export const UNTURNED: Turn = { degrees: 0, flipsX: false, flipsY: false };

/** Below this many percent a colour is a veil: what lies below can be read. */
export const VEIL = 75;
/** In the units of a file, 12,700 to the point. */
const POINT = 12_700;
/** The room PowerPoint keeps free at the edges of a box unless told otherwise: left and right, above and below. */
const INSET = [7.2 * POINT, 3.6 * POINT] as const;
/** Round corners of the shorter side's length, the roundest there are, leave free this much of it. */
const CORNER = (1 - Math.SQRT1_2) / 2;
/** A line at least this part of a letter high may hide it; a thinner one goes through it. */
const THICK = 1 / 3;
/** A shape no longer than this is a dot or the number of a step, about eight millimetres. */
const DOT = 23 * POINT;
const NOWHERE: Box = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
];
/** The part of its sides a picture has to be covered further than, to count as covered. */
const RIM = 0.02;
/** Pairs of a text and a shape above it that are compared in one file. A real one of 1,000 slides has far fewer. */
const PAIRS = 20_000_000;

export function coverOf(fill: string, colours: number, alphas: readonly number[]): Cover {
  if (fill === "a:noFill") return "nothing";
  const isPicture = fill.endsWith(":blipFill");
  const least = alphas.reduce((a, b) => Math.min(a, b), 100);
  const most =
    alphas.length > 0 && (isPicture || colours <= alphas.length)
      ? alphas.reduce((a, b) => Math.max(a, b), 0)
      : 100;
  // Many pictures let something through, and only their dots say where.
  if (!isPicture && least >= 99.5) return "all";
  return most >= VEIL ? "something" : "nothing";
}

interface Frame {
  readonly off?: Point;
  readonly ext?: Point;
  readonly childOff?: Point;
  readonly childExt?: Point;
  readonly turn?: Turn;
}

const turned = ([x, y]: Point, [cx, cy]: Point, { degrees, flipsX, flipsY }: Turn): Point => {
  const [dx, dy] = [flipsX ? cx - x : x - cx, flipsY ? cy - y : y - cy];
  if (degrees === 0) return [cx + dx, cy + dy];
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
};

/** The corners of a shape on the slide, through all the groups it stands in. */
export function onSlide(off: Point, ext: Point, turn: Turn, groups: readonly Frame[]): Box {
  const [x0, y0, x1, y1] = [off[0], off[1], off[0] + ext[0], off[1] + ext[1]];
  const centre: Point = [(x0 + x1) / 2, (y0 + y1) / 2];
  let box = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ].map((point) => turned(point as unknown as Point, centre, turn));
  for (const { off: at, ext: size, childOff, childExt, turn: of } of [...groups].reverse()) {
    if (!at || !size || !childOff || !childExt) continue;
    const wide = childExt[0] === 0 ? 1 : size[0] / childExt[0];
    const high = childExt[1] === 0 ? 1 : size[1] / childExt[1];
    const middle: Point = [at[0] + size[0] / 2, at[1] + size[1] / 2];
    box = box.map(([x, y]) =>
      turned(
        [at[0] + (x - childOff[0]) * wide, at[1] + (y - childOff[1]) * high],
        middle,
        of ?? UNTURNED,
      ),
    );
  }
  return box as unknown as Box;
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const lengthOf = ([x, y]: Point): number => Math.hypot(x, y);

/** The box, longer by so much of its width and height on each side; less than nothing makes it smaller. */
function grown([a, b, , d]: Box, wide: number, high: number): Box {
  const [across, down] = [minus(b, a), minus(d, a)];
  const at = (x: number, y: number): Point => [
    a[0] + across[0] * x + down[0] * y,
    a[1] + across[1] * x + down[1] * y,
  ];
  return [
    at(-wide, -high),
    at(1 + wide, -high),
    at(1 + wide, 1 + high),
    at(-wide, 1 + high),
  ] as const;
}

/** Whether every corner of `inner` lies in the part of `outer` that is certainly filled. */
export function holds(outer: Box, form: Form, inner: Box): boolean {
  if (form === "other" || form === "line") return false;
  const [a, b, , d] = outer;
  const [across, down] = [minus(b, a), minus(d, a)];
  const area = across[0] * down[1] - across[1] * down[0];
  const [wide, high] = [lengthOf(across), lengthOf(down)];
  if (Math.abs(area) < 1) return false;
  const round = form === "rounded" ? CORNER * Math.min(wide, high) : 0;
  const [spareX, spareY] = [(round - POINT) / wide, (round - POINT) / high];
  return inner.every((point) => {
    const [x, y] = minus(point, a);
    const across01 = (x * down[1] - y * down[0]) / area;
    const down01 = (across[0] * y - across[1] * x) / area;
    if (form === "ellipse") return (2 * across01 - 1) ** 2 + (2 * down01 - 1) ** 2 <= 1;
    return across01 >= spareX && across01 <= 1 - spareX && down01 >= spareY && down01 <= 1 - spareY;
  });
}

/** Pieces an ellipse is cut into. */
const PIECES = 24;

/** The places a thick line takes: a shape's outline, or a line from one corner to the other. Nobody knows where the line of another form runs, a bent connector's for one. */
function strokesOf(box: Box, form: Form, thick: number): readonly Box[] {
  const [a, b, c, d] = box;
  const along = (from: Point, to: Point): Box => {
    const [x, y] = minus(to, from);
    const by = thick / 2 / (lengthOf([x, y]) || 1);
    const [acrossX, acrossY] = [-y * by, x * by];
    return [
      [from[0] - acrossX, from[1] - acrossY],
      [to[0] - acrossX, to[1] - acrossY],
      [to[0] + acrossX, to[1] + acrossY],
      [from[0] + acrossX, from[1] + acrossY],
    ];
  };
  if (form === "line") return [along(a, c)];
  if (form === "rectangle" || form === "rounded")
    return [along(a, b), along(b, c), along(c, d), along(d, a)];
  if (form !== "ellipse") return [];
  const [middle, right, up] = [
    [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2] as const,
    minus(b, a),
    minus(a, d),
  ];
  const at = (piece: number): Point => {
    const angle = (piece / PIECES) * 2 * Math.PI;
    const [x, y] = [Math.cos(angle) / 2, Math.sin(angle) / 2];
    return [middle[0] + x * right[0] + y * up[0], middle[1] + x * right[1] + y * up[1]];
  };
  return Array.from({ length: PIECES }, (_, piece) => along(at(piece), at(piece + 1)));
}

/** Whether two boxes share a place: no side of either parts them. */
export function meet(one: Box, other: Box): boolean {
  for (const [a, b, , d] of [one, other])
    for (const [x, y] of [minus(b, a), minus(d, a)]) {
      const along = (box: Box) => box.map((point) => point[1] * x - point[0] * y);
      const [first, second] = [along(one), along(other)];
      if (Math.max(...first) <= Math.min(...second) || Math.max(...second) <= Math.min(...first))
        return false;
    }
  return true;
}

/** About how wide a text is, in widths of its letter height. */
const widthOf = (text: string): number =>
  [...text].reduce((all, sign) => all + (sign > "\u2e80" ? 1 : 0.5), 0);

function linesOf(block: Block): string[] {
  if (block.kind !== "paragraph") return [];
  const lines = [""];
  for (const one of block.inlines)
    if (one.kind === "break") lines.push("");
    else if (one.kind === "text") lines[lines.length - 1] += one.text;
  return lines;
}

/** The place its letters may take: a text that is longer than its box runs out of it. */
export function inkOf(box: Box, blocks: readonly Block[], print: Print, size: number): Box {
  const [a, b, , d] = box;
  const sides = [lengthOf(minus(b, a)), lengthOf(minus(d, a))] as const;
  const [wide, high] = print.isUpright ? [sides[1], sides[0]] : sides;
  if (wide === 0 || high === 0) return box;
  const letter = size * print.scale * POINT;
  const tall = (texts: readonly string[], room: number): number => {
    const width = Math.max(room - 2 * INSET[0], letter);
    // A little more than a line is still one: letters differ.
    const lines = texts.reduce(
      (all, text) => all + Math.max(1, Math.ceil((widthOf(text) * letter) / width - 0.15)),
      0,
    );
    return lines * 1.2 * letter + 2 * INSET[1];
  };
  let needed = 0;
  let widest = 0;
  const texts: string[] = [];
  for (const block of blocks)
    if (block.kind === "table")
      for (const row of block.rows) {
        const cells = row.map((cell) => tall(cell.flatMap(linesOf), wide / row.length));
        needed += cells.reduce((most, one) => Math.max(most, one), 0);
      }
    else texts.push(...linesOf(block));
  if (texts.length > 0) {
    needed += print.wraps ? tall(texts, wide) : texts.length * 1.2 * letter + 2 * INSET[1];
    if (!print.wraps)
      for (const text of texts) widest = Math.max(widest, widthOf(text) * letter + 2 * INSET[0]);
  }
  needed = Math.max(needed, print.rows);
  const more = [Math.max(0, widest / wide - 1.15), Math.max(0, needed / high - 1.15)] as const;
  return more[0] === 0 && more[1] === 0
    ? box
    : print.isUpright
      ? grown(box, more[1], more[0])
      : grown(box, ...more);
}

/** A shape with what its layout says for it. */
export interface Drawn {
  readonly shape: Shape;
  readonly box: Box | undefined;
  readonly cover: Cover;
  /** The one colour it is filled with. */
  readonly paint: number | undefined;
  /** The height of its letters in points when nothing else says it. */
  readonly size: number;
}

type Finding = "hidden" | "covered" | undefined;

interface Above {
  readonly box: Box;
  readonly form: Form;
  readonly bounds: Bounds;
  readonly hidesAll: boolean;
  /** Of a line: how thick it is. */
  readonly thick?: number;
}

type Bounds = readonly [left: number, top: number, right: number, bottom: number];
const boundsOf = (box: Box): Bounds => {
  const [xs, ys] = [box.map(([x]) => x), box.map(([, y]) => y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/** What lies over the texts of the slides of one file. */
export class Covers {
  private pairs = 0;

  /** For each of `shapes`, in the order they are drawn: whether nobody sees its text, or something lies over it. */
  over(shapes: readonly Drawn[], moving: ReadonlySet<string>): Finding[] {
    const above: Above[] = [];
    const found: Finding[] = [];
    for (const { shape, box, cover, size } of [...shapes].reverse()) {
      // What comes or goes during the show hides a text only for a while.
      const isStill = !shape.isAskew && !shape.ids.some((id) => moving.has(id));
      found.push(
        shape.blocks.length === 0 || above.length === 0
          ? undefined
          : box === undefined
            ? "covered"
            : this.find(
                inkOf(box, shape.blocks, shape.print, shape.print.size ?? size),
                above,
                isStill,
                (shape.print.size ?? size) * shape.print.scale * POINT,
              ),
      );
      if (cover !== "nothing" && box !== undefined)
        above.push({
          ...{ box, form: shape.form, bounds: boundsOf(box) },
          hidesAll: cover === "all" && isStill,
        });
      if (shape.stroke > 0 && box !== undefined)
        for (const own of strokesOf(box, shape.form, shape.stroke))
          above.push({
            ...{ box: own, form: "other", bounds: boundsOf(own) },
            ...{ hidesAll: false, thick: shape.stroke },
          });
    }
    return found.reverse();
  }

  /**
   * For each of `shapes` whether it is a picture below a shape that lets nothing through and has no text: the slide hides a part of it, and the picture comes as a
   * whole. A label or a number on a picture is none, and a frame around a part of it hides nothing. Nor is an arrow or a dot: what is meant to hide is a bar.
   */
  overPictures(shapes: readonly Drawn[]): boolean[] {
    const above: Above[] = [];
    const found: boolean[] = [];
    for (const { shape, box, cover } of [...shapes].reverse()) {
      this.pairs += shape.picture === undefined ? 0 : above.length;
      const own = box && grown(box, -RIM, -RIM);
      const [left, top, right, bottom] = boundsOf(own ?? NOWHERE);
      const isOver = ({ box: other, bounds }: Above) =>
        bounds[0] < right &&
        bounds[1] < bottom &&
        bounds[2] > left &&
        bounds[3] > top &&
        meet(other, own ?? NOWHERE);
      found.push(
        shape.picture !== undefined &&
          above.length > 0 &&
          (own === undefined || this.pairs > PAIRS || above.some(isOver)),
      );
      if (box === undefined || cover !== "all" || shape.blocks.length > 0 || shape.picture)
        continue;
      const [wide, high] = [lengthOf(minus(box[1], box[0])), lengthOf(minus(box[3], box[0]))];
      if (shape.form !== "other" && Math.max(wide, high) > DOT)
        above.push({ box, form: shape.form, bounds: boundsOf(box), hidesAll: true });
    }
    return found.reverse();
  }

  private find(ink: Box, above: readonly Above[], isStill: boolean, letter: number): Finding {
    this.pairs += above.length;
    if (this.pairs > PAIRS) return "covered";
    // Boxes that only touch are on nearly every slide, and no letter stands at the very edge.
    const [a, b, , d] = ink;
    const edge = (of: Point) => -Math.min(0.25, INSET[1] / (lengthOf(of) || 1));
    const middle = grown(ink, edge(minus(b, a)), edge(minus(d, a)));
    const [left, top, right, bottom] = boundsOf(middle);
    let found: Finding;
    for (const { box, form, bounds, hidesAll, thick = Infinity } of above) {
      if (thick < THICK * letter) continue;
      if (bounds[0] >= right || bounds[1] >= bottom || bounds[2] <= left || bounds[3] <= top)
        continue;
      if (isStill && hidesAll && holds(box, form, ink)) return "hidden";
      if (found === undefined && meet(box, middle)) found = "covered";
    }
    return found;
  }
}
