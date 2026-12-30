import { type Run, SPACE, WIDE_SPACE } from "./blocks";

// The texts of a line, cut at its gaps: what may be the cells of a table nobody has drawn lines for.

/** A text of a line. */
export interface Atom {
  readonly run: Run;
  readonly line: number;
  readonly x: number;
  readonly end: number;
  readonly text: string;
}

/** The least gap that is none between two letters. */
const NO_SPACE = 0.2;

/** Whether a gap without a sign, however narrow, stands between two words in a file that writes a sign for every space. Beside a bracket or an operator it is only air. */
const isBetweenWords = ({ exact, text, size }: Run, { x, end, at }: Run["gaps"][number]): boolean =>
  exact &&
  x - end > SPACE * size &&
  /[\p{L}\d]$/u.test(text.slice(0, at)) &&
  /^\s?[\p{L}\d]/u.test(text.slice(at));

/** Whether such a gap may part two cells in a line: a short one that does not end like a sentence. */
export const mayBeCells = (line: readonly Run[]): boolean =>
  line.some((run) => run.gaps.some((gap) => isBetweenWords(run, gap))) &&
  line.reduce((sum, { text }) => sum + text.length, 0) <= 60 &&
  !/[.:;,!?]$/.test(line.at(-1)?.text ?? "");

/**
 * The texts of a run, cut where a gap is certainly no space; `finest`: at every gap that may be none; `asCells`: for a line that is printed as it stands, where a
 * gap too many does no harm: also at one between two words that has no sign, in a file with a sign for every space.
 */
export function atomsOf(run: Run, line = 0, finest = false, asCells = false): Atom[] {
  const atoms: Atom[] = [];
  let [from, x] = [0, run.x];
  const least = (finest ? NO_SPACE : WIDE_SPACE) * run.size;
  const gaps = run.gaps.filter(
    (gap) => gap.x - gap.end > least || (asCells && isBetweenWords(run, gap)),
  );
  for (const gap of [...gaps, { at: run.text.length, x: run.end, end: run.end }]) {
    const text = run.text.slice(from, gap.at).replace(/\s+/g, " ").trim();
    if (text !== "") atoms.push({ run, line, x, end: gap.end, text });
    [from, x] = [gap.at, gap.x];
  }
  return atoms;
}
