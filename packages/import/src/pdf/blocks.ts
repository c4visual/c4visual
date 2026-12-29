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
  /** The page can be read in another way, too, and nothing proves which one is right: whoever reads this has to look at the original. */
  readonly isDoubtful?: true;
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
  /** As of its first piece. */
  readonly look: string;
  /** Whether the texts around it hold signs for their spaces: then a gap without one is no space, however narrow it is. */
  readonly signed: boolean;
  /** The gaps inside it without a sign for a space: spaces, or narrow gaps between two cells. */
  readonly gaps: readonly {
    /** Where the text goes on. */
    readonly x: number;
    /** Where the text before it ends. */
    readonly end: number;
    /** The place in `text`. */
    readonly at: number;
  }[];
}

/** Pieces whose lines are closer than this part of their size stand on one line, also a raised figure. */
const ONE_LINE = 0.35;
const SPACE = 0.12;
/** A gap wider than a space, for files that write no signs for spaces. */
export const WIDE_SPACE = 0.42;
const COLUMN = 0.95;

const oneSpace = (text: string) => text.replace(/\s+/g, " ").trim();

/** The runs of some pieces from top to bottom, each line from left to right; `signed`: the other pages have signs for their spaces. */
export function runsOf(pieces: readonly TextPiece[], signed = false): Run[] {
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
  const all = lines.flatMap(({ y, pieces: found }) => {
    const runs: { -readonly [Key in keyof Run]: Run[Key] }[] = [];
    for (const { text, x, end, size, bold, look } of found.sort((a, b) => a.x - b.x)) {
      const last = runs.at(-1);
      const gap = last === undefined ? 0 : x - last.end;
      if (last === undefined || gap >= COLUMN * Math.max(last.size, size)) {
        runs.push({ text, x, end, y, size, bold, look, signed: false, gaps: [] });
        continue;
      }
      const isParted = gap > SPACE * size && !/\s$/.test(last.text) && !/^\s/.test(text);
      if (isParted || gap > WIDE_SPACE * size)
        last.gaps = [...last.gaps, { x, end: last.end, at: last.text.length }];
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
  return signed || hasSigns(all) ? all.map((run) => ({ ...run, signed: true })) : all;
}

/** Whether a file writes signs for its spaces: most have them, except a stamp or a line at the edge that comes from another program. */
export function hasSigns(runs: readonly Run[]): boolean {
  const gaps = runs.reduce((sum, run) => sum + run.gaps.length, 0);
  const spaces = runs.reduce((sum, { text }) => sum + text.split(" ").length - 1, 0);
  return spaces > gaps && 20 * (spaces - gaps) >= gaps;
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

/** A text with its left and right end. */
interface Reach {
  readonly text: string;
  readonly x: number;
  readonly end: number;
}

/**
 * Lines as they stand on the page, for letters of one width: each text where it begins there. So a gap stays a gap, and what stands below a head still does,
 * where a value is missing.
 */
export function asPrinted(lines: readonly (readonly Reach[])[]): string[] {
  const all = lines.flat().filter(({ text }) => text.trim() !== "");
  const left = Math.min(...all.map(({ x }) => x));
  const letters = all.reduce((sum, { text }) => sum + text.length, 0);
  const width = all.reduce((sum, { x, end }) => sum + end - x, 0) / Math.max(1, letters);
  // Somewhat narrower than the mean, so that most texts fit in front of the next one.
  const unit = Math.max(0.85 * width, 0.5);
  return lines.map((line) =>
    line.reduce((before, { text, x }) => {
      const own = oneSpace(text);
      if (own === "") return before;
      const place = Math.min(200, Math.max(0, Math.round((x - left) / unit)));
      return before.padEnd(before === "" ? place : Math.max(place, before.length + 2)) + own;
    }, ""),
  );
}

/** Words behind which a hyphen stands for the rest of a word: "Ein- und Ausgang". */
const LEFT_OPEN = /^(?:und|oder|bzw|sowie|bis|and|or|to)\b/;

/** Joins two lines of a text: a word cut at the end of a line becomes whole again, a hyphen that belongs to a name stays. */
export function joinLines(before: string, after: string): string {
  if (before === "" || after === "") return before + after;
  // Browsers part words with a hyphen of its own (U+2010).
  if (/[\p{L}\d][-\u2010]$/u.test(before) && !LEFT_OPEN.test(after)) {
    // "db-" + "prod01", "mes-" + "config.ini": names with a sign or a digit in them are no words.
    const name = `${/\S+$/.exec(before)?.[0] ?? ""}${/^\S+/.exec(after)?.[0] ?? ""}`;
    if (before.endsWith("-") && /[\d_\\/@]|\.\p{L}/u.test(name)) return before + after;
    // "MES-" + "305" is a code; "Auf-" + "trag" is a word.
    if (/^[\d\p{Lu}]/u.test(after)) return before + after;
    if (/\p{Ll}.$/u.test(before) && /^\p{Ll}/u.test(after)) return before.slice(0, -1) + after;
  }
  return `${before} ${after}`;
}

/**
 * The text of pieces in the order the file writes them, for those that belong together by a tag or that a scanner has recognised: their heights
 * may jump from one column to the next, or be uneven. `parted`: where a paragraph ends, by a wide step or a step upwards.
 */
export function inOwnOrder(pieces: readonly TextPiece[], parted = false): string[] {
  const texts: string[] = [];
  let text = "";
  let before: TextPiece | undefined;
  for (const piece of pieces) {
    const own = oneSpace(piece.text);
    if (own === "") continue;
    const step = before === undefined ? 0 : before.y - piece.y;
    if (parted && (step > 1.8 * piece.size || step < -piece.size)) {
      texts.push(text);
      text = "";
    }
    const isSameLine =
      before !== undefined &&
      Math.abs(step) < 0.6 * piece.size &&
      piece.x > before.x - 0.5 * piece.size;
    if (!isSameLine || before === undefined) text = joinLines(text, own);
    else {
      const isParted =
        piece.x - before.end > SPACE * piece.size ||
        /\s$/.test(before.text) ||
        /^\s/.test(piece.text);
      text += isParted ? ` ${own}` : own;
    }
    before = piece;
  }
  if (text !== "") texts.push(text);
  return texts;
}

/** The text of the pieces of one tag. */
export const textOf = (pieces: readonly TextPiece[]): string => inOwnOrder(pieces)[0] ?? "";

const RAISED = "0123456789+-=()ni";
const RAISED_AS =
  "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b\u207c\u207d\u207e\u207f\u2071";
const LOWERED = "0123456789+-=()";
const LOWERED_AS =
  "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208c\u208d\u208e";

/** A raised or lowered text as text shows it: "10" and a raised "5" are 10⁵ and never 105. */
function scriptOf(text: string, isRaised: boolean): string {
  const [from, to] = isRaised ? [RAISED, RAISED_AS] : [LOWERED, LOWERED_AS];
  const signs = [...text.trim()].map((sign) => [...to][[...from].indexOf(sign)]);
  if (signs.every((sign) => sign !== undefined)) return signs.join("");
  // A mark such as * means the same on the line.
  return /[\p{L}\d]/u.test(text) ? `${isRaised ? "^" : "_"}${text.trim()}` : text.trim();
}

/** Puts raised and lowered figures on the line they belong to, as such. */
export function withScripts(pieces: readonly TextPiece[]): TextPiece[] {
  // By where they end, so that each one looks at a few neighbours only.
  const ends = new Map<string, TextPiece[]>();
  const STEP = 8;
  const cell = (value: number) => Math.round(value / STEP);
  for (const piece of pieces) {
    if (piece.turned) continue;
    const key = `${cell(piece.end)} ${cell(piece.y)}`;
    const same = ends.get(key);
    if (same === undefined) ends.set(key, [piece]);
    else same.push(piece);
  }
  const baseOf = (piece: TextPiece): TextPiece | undefined => {
    if (piece.turned || piece.text.trim() === "" || piece.text.trim().length > 6) return undefined;
    for (let x = cell(piece.x) - 1; x <= cell(piece.x) + 1; x++)
      for (let y = cell(piece.y) - 1; y <= cell(piece.y) + 1; y++)
        for (const base of ends.get(`${x} ${y}`) ?? []) {
          const by = (piece.y - base.y) / base.size;
          const isSmall = piece.size < 0.85 * base.size;
          const isBeside = Math.abs(piece.x - base.end) < 0.25 * base.size;
          const isOff = isSmall ? by > 0.12 || by < -0.06 : Math.abs(by) > 0.2;
          if (
            base !== piece &&
            isBeside &&
            isOff &&
            by < 0.7 &&
            by > -0.45 &&
            piece.size < 1.05 * base.size
          )
            return base;
        }
    return undefined;
  };
  return pieces.map((piece) => {
    const base = baseOf(piece);
    if (base === undefined) return piece;
    const text = scriptOf(piece.text, piece.y > base.y) + (/\s$/.test(piece.text) ? " " : "");
    return { ...piece, text, y: base.y, size: base.size, bold: base.bold };
  });
}

/** A line that begins as an entry of a list does, with what stands behind its mark. "- 20 °C" is a temperature and "007." no number of a list. */
export function itemOf(text: string): Item | undefined {
  const [, mark = "", number, rest = ""] =
    /^([•‣◦▪●○■\uf0b7–-]|((?!0\d)\d{1,3})[.)])\s+(.*)$/su.exec(text) ?? [];
  if (mark === "" || rest === "" || (/^[–-]$/.test(mark) && /^\d/.test(rest))) return undefined;
  return {
    kind: "item",
    text: rest,
    ...(number === undefined ? {} : { number: Number(number) }),
  };
}
