import { linesOf, type Run } from "./blocks";
import { atomsOf } from "./cells";

// A sheet that is wider than a page goes on beside it: the next page, or one some pages later, holds other columns of the same rows, and nothing on it says whose
// values they are.

/** Pages back that are compared: a long sheet comes from top to bottom first and goes on to the right then. */
const PAGES = 64;
/** Rows from which on it is no chance that they stand at the same heights. Two or three do so in any two short lists (#932). */
const ROWS = 4;

/** The texts of a table are shorter than this. */
const CELL = 24;
/** Letters wide the last column of a page may be empty on its right. */
const ROOM = 6;
/** Rows of their own height from which on it is no chance that two pages have the same ones. */
const UNEVEN = 2;

/** A text of a page with its left and right end. */
interface Cell {
  readonly x: number;
  readonly end: number;
  readonly text: string;
}

/** The rows of a page: how high each stands, and what stands in it. */
interface Rows {
  readonly heights: readonly number[];
  readonly lines: readonly (readonly Cell[])[];
  /** The part of them that hold several texts. */
  readonly share: number;
  readonly left: number;
  readonly right: number;
  /** Names each text with its place across. */
  readonly keys: ReadonlySet<string>;
}

const keyOf = ({ x, text }: Cell) => `${Math.round(x)} ${text}`;

function rowsOf(runs: readonly Run[]): Rows {
  const all = linesOf(runs);
  const lines = all.map((line) =>
    line.flatMap((run) => atomsOf(run).map(({ x, end, text }) => ({ x, end, text }))),
  );
  const cells = lines.flat();
  return {
    heights: all.map((line) => line[0]?.y ?? 0),
    lines,
    share: lines.filter((line) => line.length > 1).length / Math.max(1, lines.length),
    left: cells.reduce((least, { x }) => Math.min(least, x), Infinity),
    right: cells.reduce((most, { end }) => Math.max(most, end), -Infinity),
    keys: new Set(cells.map(keyOf)),
  };
}

const isNear = (one: number, other: number) => Math.abs(one - other) < 1;

/**
 * Whether the rows are not all as high as each other, or as several of them: one with two lines, one that was pulled larger. The step below the first one does not count,
 * for the head of every list may be higher.
 */
function areUneven({ heights }: Rows): boolean {
  const steps = heights.slice(2).map((y, at) => Math.abs((heights[at + 1] ?? 0) - y));
  const usual = steps.reduce((least, step) => Math.min(least, step), Infinity);
  const odd = steps.filter((step) => {
    const by = Math.abs(step / usual - Math.round(step / usual));
    return by > 0.1 && by * usual > 2;
  });
  return odd.length >= UNEVEN;
}

/** The part of the texts that begin, end or have their middle where one of the others does. */
function placed(own: Rows, others: Rows): number {
  const places = [
    ({ x }: Cell) => x,
    ({ end }: Cell) => end,
    ({ x, end }: Cell) => (x + end) / 2,
  ].map((placeOf) => ({
    placeOf,
    all: new Set(others.lines.flat().map((cell) => Math.round(placeOf(cell)))),
  }));
  const cells = own.lines.flat();
  const found = cells.filter((cell) =>
    places.some(({ placeOf, all }) => {
      const at = Math.round(placeOf(cell));
      return all.has(at) || all.has(at - 1) || all.has(at + 1);
    }),
  );
  return found.length / Math.max(1, cells.length);
}

/** Whether every line of a page is a row: several texts in most, or one short one in all, which is a last column alone. */
const areRows = ({ lines, share }: Rows): boolean =>
  lines.length >= ROWS &&
  (share > 0.5 || (share === 0 && lines.every(([cell]) => (cell?.text.length ?? 0) <= CELL)));

/** Tells one page after the other whether it goes on beside an earlier one. `width`: of the page. */
export function splitSheets(): (runs: readonly Run[], width: number) => boolean {
  const before: Rows[] = [];
  return (runs, width) => {
    const own = rowsOf(runs);
    // How wide its first column is, or its only one.
    const first = own.lines.reduce(
      (most, [one, next]) =>
        one === undefined ? most : Math.max(most, (next?.x ?? one.end) - one.x),
      0,
    );
    const size = runs[0]?.size ?? 0;
    const isUneven = areUneven(own);
    // The title of a page is no row of a sheet, and a sheet has its own above its first part only.
    const hasTitle = own.share > 0 && own.lines[0]?.length === 1;
    const isBeside = (other: Rows) =>
      other.share > 0.5 &&
      own.heights.length > 0.6 * other.heights.length &&
      isNear(own.left, other.left) &&
      // The next column had no room there, or somebody has set the end of the page by hand, and the rows say themselves that they belong together.
      (isUneven || other.right + first + ROOM * size > width - other.left) &&
      own.heights.every((y) => other.heights.some((one) => isNear(one, y))) &&
      // Pages made from one form say the same at the same place.
      ![...own.keys].some((key) => other.keys.has(key)) &&
      // A table that goes on below has the same columns.
      Math.min(placed(own, other), placed(other, own)) < 0.75;
    const found = !hasTitle && areRows(own) && before.some(isBeside);
    before.push(own);
    if (before.length > PAGES) before.shift();
    return found;
  };
}
