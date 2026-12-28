import type { TextPiece } from "./drawing";

/** What a page of a PDF is made of, between its positions or tags and Markdown. */
export type PdfBlock = (
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | Item
  /** The first row is the head. Every row has as many cells as the first. */
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] }
  /** A table whose cells are not certain: its lines as they stand on the page. */
  | { readonly kind: "printed"; readonly lines: readonly string[] }
  /** A picture of the page, by its place in the list of them. */
  | { readonly kind: "picture"; readonly at: number }
) & {
  /** Where its first line stands, for a page that is read by positions. */
  readonly y?: number;
};

/** An entry of a list. `number`: as it is printed; without: a bullet. */
export interface Item {
  readonly kind: "item";
  readonly text: string;
  readonly number?: number;
}

/** A run of words on one line, without a gap as wide as between two columns. */
export interface Run {
  readonly text: string;
  readonly x: number;
  readonly end: number;
  readonly y: number;
  readonly size: number;
  readonly bold: boolean;
  /** Where a gap inside it is wider than a space: it may be the narrow gap between two cells. */
  readonly gaps: readonly { readonly x: number; readonly at: number }[];
}

/** Pieces whose lines are closer than this part of their size stand on one line, also a raised figure. */
const ONE_LINE = 0.35;
const SPACE = 0.12;
const WIDE_SPACE = 0.42;
const COLUMN = 0.95;

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

/** The runs of some pieces from top to bottom, each line from left to right. */
export function runsOf(pieces: readonly TextPiece[]): Run[] {
  const lines: { readonly y: number; readonly pieces: TextPiece[] }[] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    // They come sorted, so only the last lines can be the one it belongs to.
    let line: (typeof lines)[number] | undefined;
    for (let at = lines.length - 1; at >= 0 && line === undefined; at--) {
      const one = lines[at] as (typeof lines)[number];
      if (one.y - piece.y > 2 * piece.size) break;
      if (Math.abs(one.y - piece.y) < ONE_LINE * piece.size) line = one;
    }
    if (line === undefined) lines.push({ y: piece.y, pieces: [piece] });
    else line.pieces.push(piece);
  }
  return lines.flatMap(({ y, pieces: found }) => {
    const runs: { -readonly [Key in keyof Run]: Run[Key] }[] = [];
    for (const { text, x, end, size, bold } of found.sort((a, b) => a.x - b.x)) {
      const last = runs.at(-1);
      const gap = last === undefined ? 0 : x - last.end;
      if (last === undefined || gap >= COLUMN * Math.max(last.size, size)) {
        runs.push({ text, x, end, y, size, bold, gaps: [] });
        continue;
      }
      if (gap > WIDE_SPACE * size) last.gaps = [...last.gaps, { x, at: last.text.length }];
      const isParted = gap > SPACE * size && !/\s$/.test(last.text) && !/^\s/.test(text);
      last.text += (isParted ? " " : "") + text;
      last.end = Math.max(last.end, end);
      last.size = Math.max(last.size, size);
      last.bold &&= bold;
    }
    return runs.map((run) =>
      run.gaps.length === 0
        ? { ...run, text: oneSpace(run.text) }
        : { ...run, text: run.text.trimEnd() },
    );
  });
}

/** The runs of one line together; `runs` come from top to bottom. */
export function linesOf(runs: readonly Run[]): Run[][] {
  const lines: Run[][] = [];
  for (const run of runs) {
    const last = lines.at(-1);
    if (last?.[0] !== undefined && Math.abs(last[0].y - run.y) < ONE_LINE * run.size)
      last.push(run);
    else lines.push([run]);
  }
  return lines;
}

/** Joins two lines of a text: a word cut at the end of a line becomes whole again, a hyphen that belongs to a name stays. */
export function joinLines(before: string, after: string): string {
  if (before === "" || after === "") return before + after;
  // Browsers part words with a hyphen of its own (U+2010).
  if (/[\p{L}\d][-\u2010]$/u.test(before)) {
    // "MES-" + "305" is a code; "Auf-" + "trag" is a word.
    if (/^[\d\p{Lu}]/u.test(after)) return before + after;
    if (/\p{Ll}.$/u.test(before) && /^\p{Ll}/u.test(after)) return before.slice(0, -1) + after;
  }
  return `${before} ${after}`;
}

/** The text of some pieces that belong together, such as a cell or a paragraph with a tag. */
export const textOf = (pieces: readonly TextPiece[]): string =>
  linesOf(runsOf(pieces))
    .map((line) => oneSpace(line.map(({ text }) => text).join(" ")))
    .reduce(joinLines, "");

/** A line that begins as an entry of a list does, with what stands behind its mark. */
export function itemOf(text: string): Item | undefined {
  const [, mark = "", number, rest = ""] =
    /^([•‣◦▪●○■\uf0b7–-]|(\d{1,3})[.)])\s+(.*)$/su.exec(text) ?? [];
  if (mark === "" || rest === "") return undefined;
  return {
    kind: "item",
    text: rest,
    ...(number === undefined ? {} : { number: Number(number) }),
  };
}
