import { type PdfBlock, type Run, WIDE_SPACE } from "./blocks";
import type { Box } from "./drawing";
import { isOneText, isProven } from "./grid";

// A table without drawn columns is one only when all of it is certain: a head that is written as one, a strip of its own for every column with its
// head and its values, and rows that are told by drawn lines or by even steps. One doubt anywhere, and its lines stay as they are printed: a value
// beside a name it does not belong to misleads, a table that is not recognised costs little. Held by random tables with a known truth
// (examples/knowledge-material/measure/random-tables.ts).

/** A text of a line. */
export interface Atom {
  readonly run: Run;
  readonly line: number;
  readonly x: number;
  readonly end: number;
  readonly text: string;
}

/** The least width of the empty strip between two columns, in parts of the size of the letters. */
const STRIP = 0.9;
/** The least gap that is none between two letters. */
const NO_SPACE = 0.2;
/** Steps between lines that differ by more points are not the same. */
const EVEN = 0.6;

/** The texts of a run, cut where a gap is certainly no space; `finest`: at every gap that may be none. */
export function atomsOf(run: Run, line = 0, finest = false): Atom[] {
  const atoms: Atom[] = [];
  let [from, x] = [0, run.x];
  const least = (finest ? NO_SPACE : WIDE_SPACE) * run.size;
  const gaps = run.gaps.filter((gap) => gap.x - gap.end > least);
  for (const gap of [...gaps, { at: run.text.length, x: run.end, end: run.end }]) {
    const text = run.text.slice(from, gap.at).replace(/\s+/g, " ").trim();
    if (text !== "") atoms.push({ run, line, x, end: gap.end, text });
    [from, x] = [gap.at, gap.x];
  }
  return atoms;
}

/** The table these lines are, when nothing about it is in doubt. */
export function certainTable(
  lines: readonly (readonly Run[])[],
  rules: readonly Box[],
): PdfBlock | undefined {
  if (lines.length < 3) return undefined;
  const rows = rowsOf(lines, rules);
  if (rows === undefined) return undefined;
  const head = lines[0] ?? [];
  const others = lines.slice(1).flat();
  const isRuled = hasRuleBelowHead(lines, rules);
  if (!isProven(head, others) && !isRuled) return undefined;
  // A second line written like the head may belong to it, one that looks like a head, too, may be the only one: the first one is a header of the page.
  if (!isRuled && (lines[1] ?? []).every((run) => run.bold)) return undefined;
  if (isProven(lines[1] ?? [], lines.slice(2).flat())) return undefined;

  const atoms = lines.flatMap((line, at) => line.flatMap((run) => atomsOf(run, at, run.signed)));
  const found = columnsOf(atoms, Math.max(...head.map(({ size }) => size)));
  if (found === undefined) return undefined;
  const { columns, isSplit } = found;
  const table = Array.from({ length: Math.max(...rows) + 1 }, () => columns.map(() => ""));
  for (const [column, own] of columns.entries()) {
    if (
      looksLikeProse(
        own.filter(({ line }) => line > 0),
        own,
      )
    )
      return undefined;
    // Two lines in one row stand only between two drawn lines, and these may part groups of rows. So the second one has to go on with the first.
    const width = Math.max(...own.map(({ end }) => end)) - Math.min(...own.map(({ x }) => x));
    for (const cell of Map.groupBy(own, ({ line }) => rows[line]).values())
      if (
        cell.length > 1 &&
        !isOneText(
          cell.map((atom) => [runOf(atom)]),
          width,
        )
      )
        return undefined;
    for (const { line, text } of own) {
      const row = table[rows[line] as number] as string[];
      row[column] = row[column] === "" ? text : `${row[column]} ${text}`;
    }
  }
  return { kind: "table", rows: table, ...(isSplit ? { isDoubtful: true } : {}) };
}

const runOf = ({ run, x, end, text }: Atom): Run => ({ ...run, x, end, text });

/** The row of each line, or `undefined` when that is not clear. */
function rowsOf(
  lines: readonly (readonly Run[])[],
  rules: readonly Box[],
): readonly number[] | undefined {
  const ruled = rowsByRules(lines, rules);
  if (ruled !== undefined) return ruled;
  // Without lines between them: every line begins in the first column and has more than one text, and all steps are the same. A text that goes on in the
  // next line would lack the first column, or stand closer.
  const ends = lines.map((line) => atomsOf(line[0] as Run, 0, line[0]?.signed)[0]?.end ?? 0);
  const begins = lines.map((line) => line[0]?.x ?? 0);
  const others = lines.map((line) => line.flatMap((run) => atomsOf(run, 0, run.signed))[1]?.x);
  if (others.some((x) => x === undefined)) return undefined;
  // The first text of each line stands left of the second one of every line.
  const edge = Math.min(...(others as number[]));
  if (begins.some((x) => x > edge) || ends.some((end) => end > edge)) return undefined;
  const steps = lines.slice(2).map((line, at) => (lines[at + 1]?.[0]?.y ?? 0) - (line[0]?.y ?? 0));
  if (Math.max(...steps) - Math.min(...steps) > EVEN) return undefined;
  // A header of the page stands further above the rows than the head of a table does.
  const below = (lines[0]?.[0]?.y ?? 0) - (lines[1]?.[0]?.y ?? 0);
  if (below > 2.5 * Math.max(...steps)) return undefined;
  return lines.map((_, at) => at);
}

/** Lines drawn across from edge to edge between the rows. */
function rowsByRules(
  lines: readonly (readonly Run[])[],
  rules: readonly Box[],
): readonly number[] | undefined {
  const levels = levelsAcross(lines, rules);
  const middle = (line: readonly Run[]) => (line[0]?.y ?? 0) + 0.3 * (line[0]?.size ?? 0);
  const rows = lines.map((line) => levels.filter((y) => y > middle(line)).length);
  const first = rows[0] ?? 0;
  const own = rows.map((row) => row - first);
  const count = (own.at(-1) ?? 0) + 1;
  // Each row its own lines, and more than a line below the head.
  return count >= 3 && own[1] !== 0 && new Set(own).size === count ? own : undefined;
}

function levelsAcross(lines: readonly (readonly Run[])[], rules: readonly Box[]): number[] {
  const runs = lines.flat();
  const [from, to] = [Math.min(...runs.map(({ x }) => x)), Math.max(...runs.map(({ end }) => end))];
  const [top, bottom] = [(lines[0]?.[0]?.y ?? 0) + 40, (lines.at(-1)?.[0]?.y ?? 0) - 20];
  const found = new Map<number, { from: number; to: number }[]>();
  for (const [x0, y0, x1, y1] of rules) {
    if (y1 - y0 > 2 || y0 > top || y1 < bottom) continue;
    const key = [...found.keys()].find((y) => Math.abs(y - y0) < 1.5) ?? y0;
    found.set(key, [...(found.get(key) ?? []), { from: x0, to: x1 }]);
  }
  return [...found].flatMap(([y, parts]) => {
    let done = from + 1;
    for (const part of parts.sort((a, b) => a.from - b.from))
      if (part.from <= done + 2) done = Math.max(done, part.to);
    return done >= to - 1 ? [y] : [];
  });
}

/** Whether a line is drawn below the first line and none below the second: the first one is the head. */
function hasRuleBelowHead(lines: readonly (readonly Run[])[], rules: readonly Box[]): boolean {
  const levels = levelsAcross(lines, rules);
  const isBetween = (at: number) => {
    const [above, below] = [lines[at]?.[0]?.y ?? 0, lines[at + 1]?.[0]?.y ?? 0];
    return levels.some((y) => y < above + 1 && y > below);
  };
  return isBetween(0) && lines.slice(2).every((_, at) => !isBetween(at + 1));
}

/**
 * The texts of each column, its head among them; `undefined` when that is not certain. Only a text above or below another one proves that the two stand in
 * one column: a number at the right edge of its column is often closer to the head of the next one than to its own.
 */
function columnsOf(
  atoms: readonly Atom[],
  size: number,
): { readonly columns: Atom[][]; readonly isSplit: boolean } | undefined {
  const strips: Atom[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const atom of [...atoms].sort((a, b) => a.x - b.x)) {
    if (atom.x >= end) {
      // Too close to be told apart from a space.
      if (atom.x - end < STRIP * size) return undefined;
      strips.push([atom]);
    } else strips.at(-1)?.push(atom);
    end = Math.max(end, atom.end);
  }
  if (strips.length < 2) return undefined;
  const split = strips.flatMap((strip) => splitBelowHead(strip, size));
  if (split.some((column) => column === undefined)) return undefined;
  const columns = split as Atom[][];
  // Each has one head, and no line has two texts in it.
  const isCertain = columns.every(
    (strip) =>
      strip.some(({ line }) => line === 0) &&
      new Set(strip.map(({ line }) => line)).size === strip.length,
  );
  if (!isCertain) return undefined;
  return {
    columns: columns.map((strip) => strip.sort((a, b) => a.line - b.line)),
    isSplit: columns.length > strips.length,
  };
}

/**
 * Values below one head that leave an empty strip between them are two columns: "yes" on the left and "no" on the right. Each gets the head, from the second one
 * on with its number, or an x would say nothing any more.
 */
function splitBelowHead(strip: readonly Atom[], size: number): (Atom[] | undefined)[] {
  const parts: Atom[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const atom of strip.filter(({ line }) => line > 0).sort((a, b) => a.x - b.x)) {
    if (atom.x >= end) {
      if (atom.x - end < STRIP * size) return [undefined];
      parts.push([atom]);
    } else parts.at(-1)?.push(atom);
    end = Math.max(end, atom.end);
  }
  const heads = strip.filter(({ line }) => line === 0);
  if (parts.length < 2) return [[...strip]];
  return parts.map((part, at) => [
    ...heads.map((head) => (at === 0 ? head : { ...head, text: `${head.text} (${at + 1})` })),
    ...part,
  ]);
}

/** Whether the lines of a column are running text: two texts beside each other below a heading each look like a table. */
function looksLikeProse(values: readonly Atom[], all: readonly Atom[]): boolean {
  if (values.length < 3) return false;
  const width = Math.max(...all.map(({ end }) => end)) - Math.min(...all.map(({ x }) => x));
  const whole = values.filter(({ x, end, text }) => end - x > 0.75 * width && text.length > 17);
  return whole.length >= 0.5 * values.length && values.some(({ text }) => /^\p{Ll}/u.test(text));
}
