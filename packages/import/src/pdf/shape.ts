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

/** Where a level line crosses a shape: beginnings and ends of the stretches inside, one after the other. */
export function stretches({ edges, evenOdd }: Shape, y: number): number[] {
  const crossings: { readonly x: number; readonly way: number }[] = [];
  for (let at = 0; at < edges.length; at += 4) {
    const [x0, y0, x1, y1] = [
      edges[at] as number,
      edges[at + 1] as number,
      edges[at + 2] as number,
      edges[at + 3] as number,
    ];
    if (y0 <= y === y1 <= y) continue;
    crossings.push({ x: x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), way: y0 < y1 ? 1 : -1 });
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
