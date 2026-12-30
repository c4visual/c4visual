import type { Box, Matrix } from "./drawing";

/** A filled path on the page: closed outlines, their curves cut into short lines. */
export interface Shape {
  readonly box: Box;
  /** It is one upright box and nothing else. */
  readonly isBox: boolean;
  /** x, y of the beginning and of the end of each edge. */
  readonly edges: Float64Array;
  /** Whether an outline inside another one is a hole whatever its direction. */
  readonly evenOdd: boolean;
}

/** More than this is a map or a photograph made of paths; nobody hides a line of text with it. */
const EDGES_MAX = 20_000;
const CURVE_STEPS = 8;

/** `data`: the path as pdf.js packs it. `undefined`: it has no surface or too many edges. */
export function shapeOf(
  data: ArrayLike<number> | null | undefined,
  matrix: Matrix,
  evenOdd: boolean,
): Shape | undefined {
  if (data === null || data === undefined) return undefined;
  const edges: number[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let corners = 0;
  let outlines = 0;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const at = (index: number): readonly [number, number] => {
    const [a, b] = [data[index] as number, data[index + 1] as number];
    return [matrix[0] * a + matrix[2] * b + matrix[4], matrix[1] * a + matrix[3] * b + matrix[5]];
  };
  const line = (toX: number, toY: number) => {
    if (toX === x && toY === y) return;
    edges.push(x, y, toX, toY);
    for (const [a, b] of [
      [x, y],
      [toX, toY],
    ] as const) {
      box[0] = Math.min(box[0], a);
      box[1] = Math.min(box[1], b);
      box[2] = Math.max(box[2], a);
      box[3] = Math.max(box[3], b);
    }
    corners++;
    [x, y] = [toX, toY];
  };
  const close = () => line(startX, startY);
  for (let index = 0; index < data.length; ) {
    if (edges.length > 4 * EDGES_MAX) return undefined;
    switch (data[index]) {
      case 0:
        close();
        [x, y] = at(index + 1);
        [startX, startY] = [x, y];
        outlines++;
        index += 3;
        break;
      case 1:
        line(...at(index + 1));
        index += 3;
        break;
      case 2:
      case 3: {
        const isCubic = data[index] === 2;
        const [fromX, fromY] = [x, y];
        const [ax, ay] = at(index + 1);
        const [bx, by] = isCubic ? at(index + 3) : [ax, ay];
        const [toX, toY] = at(index + (isCubic ? 5 : 3));
        for (let step = 1; step <= CURVE_STEPS; step++) {
          const t = step / CURVE_STEPS;
          const [p, q, r, s] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
          line(p * fromX + q * ax + r * bx + s * toX, p * fromY + q * ay + r * by + s * toY);
        }
        index += isCubic ? 7 : 5;
        break;
      }
      case 4:
        close();
        index += 1;
        break;
      default:
        return undefined;
    }
  }
  close();
  if (edges.length === 0 || !box.every(Number.isFinite)) return undefined;
  const isBox =
    outlines === 1 &&
    corners === 4 &&
    edges.every((value, index) =>
      index % 4 === 0 ? value === edges[index + 2] || edges[index + 1] === edges[index + 3] : true,
    );
  return { box, isBox, edges: Float64Array.from(edges), evenOdd };
}

/** Edges from which on a shape is looked through by height. */
const MANY = 64;
const BANDS_MAX = 512;

/** Which edges reach into each of the bands a shape is cut into from bottom to top: those of band `at` stand from `starts[at]` to `starts[at + 1]` in `all`. */
interface Bands {
  readonly count: number;
  readonly starts: Uint32Array;
  readonly all: Uint32Array;
}
const bandsBy = new WeakMap<Shape, Bands>();

function bandsOf(shape: Shape): Bands {
  const known = bandsBy.get(shape);
  if (known !== undefined) return known;
  const { edges, box } = shape;
  const some = edges.length / 4;
  const high = box[3] - box[1];
  let bands: Bands;
  for (let count = Math.min(BANDS_MAX, Math.ceil(some / 8)); ; count = Math.floor(count / 2)) {
    const bandOf = (y: number) => bandAt(shape, count, y);
    const starts = new Uint32Array(count + 1);
    let total = 0;
    const each = (see: (edge: number, band: number) => void) => {
      for (let edge = 0; edge < some; edge++) {
        const [y0, y1] = [edges[4 * edge + 1] as number, edges[4 * edge + 3] as number];
        const last = bandOf(Math.max(y0, y1));
        for (let band = bandOf(Math.min(y0, y1)); band <= last; band++) see(edge, band);
      }
    };
    each((_, band) => {
      total++;
      starts[band + 1] = (starts[band + 1] as number) + 1;
    });
    // Tall edges reach into many bands: with fewer of them the memory stays that of the shape.
    if (total > 8 * some && count > 1 && high > 0) continue;
    for (let band = 0; band < count; band++)
      starts[band + 1] = (starts[band + 1] as number) + (starts[band] as number);
    const next = starts.slice();
    const all = new Uint32Array(total);
    each((edge, band) => {
      all[next[band] as number] = edge;
      next[band] = (next[band] as number) + 1;
    });
    bands = { count, starts, all };
    break;
  }
  bandsBy.set(shape, bands);
  return bands;
}

const bandAt = ({ box: [, y0, , y1] }: Shape, count: number, y: number): number =>
  Math.min(count - 1, Math.max(0, Math.floor(((y - y0) / (y1 - y0 || 1)) * count)));

/** Where a level line crosses a shape: beginnings and ends of the stretches inside, one after the other. */
export function stretches(shape: Shape, y: number): number[] {
  const { edges, evenOdd, box } = shape;
  if (y < box[1] || y > box[3]) return [];
  const crossings: { readonly x: number; readonly way: number }[] = [];
  const cross = (at: number) => {
    const [x0, y0, x1, y1] = [
      edges[at] as number,
      edges[at + 1] as number,
      edges[at + 2] as number,
      edges[at + 3] as number,
    ];
    if (y0 <= y === y1 <= y) return;
    crossings.push({ x: x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), way: y0 < y1 ? 1 : -1 });
  };
  if (edges.length < 4 * MANY) for (let at = 0; at < edges.length; at += 4) cross(at);
  else {
    const { count, starts, all } = bandsOf(shape);
    const band = bandAt(shape, count, y);
    for (let at = starts[band] as number; at < (starts[band + 1] as number); at++)
      cross(4 * (all[at] as number));
  }
  crossings.sort((a, b) => a.x - b.x);
  const inside: number[] = [];
  let depth = 0;
  for (const { x, way } of crossings) {
    const before = depth;
    depth = evenOdd ? 1 - depth : depth + way;
    if ((before === 0) !== (depth === 0)) inside.push(x);
  }
  return inside;
}

export function isInside(shape: Shape, x: number, y: number): boolean {
  const [x0, y0, x1, y1] = shape.box;
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  if (shape.isBox) return true;
  const inside = stretches(shape, y);
  for (let at = 0; at + 1 < inside.length; at += 2)
    if (x >= (inside[at] as number) && x <= (inside[at + 1] as number)) return true;
  return false;
}

/** What two rows of stretches have in common. */
export function common(a: readonly number[], b: readonly number[]): number[] {
  const both: number[] = [];
  for (let i = 0, j = 0; i + 1 < a.length && j + 1 < b.length; ) {
    const from = Math.max(a[i] as number, b[j] as number);
    const to = Math.min(a[i + 1] as number, b[j + 1] as number);
    if (from < to) both.push(from, to);
    if ((a[i + 1] as number) < (b[j + 1] as number)) i += 2;
    else j += 2;
  }
  return both;
}
