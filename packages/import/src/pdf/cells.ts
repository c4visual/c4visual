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

/** The texts of a run, cut where a gap is certainly no space; `finest`: at every gap that may be none. Where every space has a sign, that is every gap. */
export function atomsOf(run: Run, line = 0, finest = false): Atom[] {
  const atoms: Atom[] = [];
  let [from, x] = [0, run.x];
  const least = (run.exact ? SPACE : finest ? NO_SPACE : WIDE_SPACE) * run.size;
  const gaps = run.gaps.filter((gap) => gap.x - gap.end > least);
  for (const gap of [...gaps, { at: run.text.length, x: run.end, end: run.end }]) {
    const text = run.text.slice(from, gap.at).replace(/\s+/g, " ").trim();
    if (text !== "") atoms.push({ run, line, x, end: gap.end, text });
    [from, x] = [gap.at, gap.x];
  }
  return atoms;
}
