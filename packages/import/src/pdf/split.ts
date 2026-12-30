import { linesOf, type Run } from "./blocks";
import { atomsOf } from "./cells";

// A sheet that is wider than a page goes on beside it: the next page, or one some pages later, holds other columns of the same rows, and nothing on it says whose
// values they are.

/** Pages back that are compared: a long sheet comes from top to bottom first and goes on to the right then. */
const PAGES = 64;
/** Rows from which on it is no chance that they stand at the same heights. */
const ROWS = 4;

/** The rows of a page: how high each stands, and where its columns begin and end. */
interface Rows {
  readonly heights: readonly number[];
  readonly edges: readonly (readonly [number, number])[];
  /** The part of its lines that hold several texts. */
  readonly share: number;
}

function rowsOf(runs: readonly Run[]): Rows {
  const lines = linesOf(runs).map((line) => line.flatMap((run) => atomsOf(run)));
  const several = lines.filter((line) => line.length > 1).length;
  return {
    heights: linesOf(runs).map((line) => line[0]?.y ?? 0),
    edges: lines.flat().map(({ x, end }) => [x, end] as const),
    share: several / Math.max(1, lines.length),
  };
}

const isNear = (one: number, other: number) => Math.abs(one - other) < 1;

/** The part of the texts that begin, end or have their middle where one of the others does. */
function placed(own: Rows["edges"], others: Rows["edges"]): number {
  const places = [
    ([x]: readonly [number, number]) => x,
    ([, end]: readonly [number, number]) => end,
    ([x, end]: readonly [number, number]) => (x + end) / 2,
  ].map((placeOf) => ({ placeOf, all: new Set(others.map((edge) => Math.round(placeOf(edge)))) }));
  const found = own.filter((edge) =>
    places.some(({ placeOf, all }) => {
      const at = Math.round(placeOf(edge));
      return all.has(at) || all.has(at - 1) || all.has(at + 1);
    }),
  );
  return found.length / Math.max(1, own.length);
}

/** Tells one page after the other whether it goes on beside an earlier one. */
export function splitSheets(): (runs: readonly Run[]) => boolean {
  const before: Rows[] = [];
  return (runs) => {
    const own = rowsOf(runs);
    const isBeside = ({ heights, edges, share }: Rows) =>
      share > 0.5 &&
      own.heights.length >= ROWS &&
      own.heights.length > 0.6 * heights.length &&
      own.heights.every((y) => heights.some((other) => isNear(other, y))) &&
      // A table that goes on below has the same columns.
      Math.min(placed(own.edges, edges), placed(edges, own.edges)) < 0.75;
    const found = before.some(isBeside);
    before.push(own);
    if (before.length > PAGES) before.shift();
    return found;
  };
}
