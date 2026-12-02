/**
 * A matrix column's heading and the width it needs (the rule:
 * „Headings horizontal, centred, wrapped to at most two lines; the full name on hover“). A heading
 * breaks only between its words: at a space, or after a hyphen written in the name, never inside
 * a word and never with an automatic hyphen. A column is at least as wide as its heading's longest
 * word, as the chevron and the first word, and as the width that wraps the name into two lines (up
 * to `HEAD_TEXT_MAX`), measured with the IBM Plex text widths of `packages/views` (`textWidth`,
 * never the DOM), and at least `MATRIX_COLUMN_MIN`; the columns share the rest of the table's room
 * (`shareColumns`). Pure: `matrix-axes.tsx` renders the words and reads the room.
 *
 * Before a table scrolls sideways it gives up room in this order („one horizontal
 * scrollbar only when the columns don't fit“; `planMatrixColumns`): (1) the cells' horizontal
 * padding, down to `HEAD_PADDING_COMPACT`; (2) the first column, down to its longest name on one
 * line; (3) the two-line fit, back to each heading's longest word. Only what still does not fit
 * scrolls, at the unshrunk widths; a word never breaks.
 */
import { textWidth } from "@c4visual/views";

/** The narrowest a column gets („about 96px“); more columns than fit scroll sideways. */
export const MATRIX_COLUMN_MIN = 96;

/** A heading's padding (`px-2`), both sides together. */
export const HEAD_PADDING = 16;

/** The padding a cell keeps when the columns shrink (`px-1`), both sides together. */
export const HEAD_PADDING_COMPACT = 8;

/** A heading's font size; measured semibold, the wider of its weights (medium, semibold). */
const HEAD_FONT = 13;

/**
 * The widest a heading's text makes its column so that the name wraps into two lines: a longer
 * name keeps this width and ends in „…“ after its last whole word on the second line.
 */
export const HEAD_TEXT_MAX = 240;

/** The room of a chevron (16px) and its gap before the name (`mr-1.5`). */
export const CHEVRON_ROOM = 22;

/** A heading's word; `space`: a space follows it (else a hyphen ends it, or it is the last). */
export interface HeadingWord {
  readonly text: string;
  readonly space: boolean;
}

/**
 * A heading's words: split at spaces, and after a hyphen written in the name when a letter follows
 * („Zoll-“ „und“, „E-“ „Rechnungs-“ „Eingang“), where a browser breaks a line too.
 */
export function headingWords(text: string): readonly HeadingWord[] {
  const spaced = text.split(/\s+/u).filter((part) => part !== "");
  return spaced.flatMap((part, index) => {
    const pieces = part.split(/(?<=\p{L}-)(?=\p{L})/u);
    return pieces.map((piece, at) => ({
      text: piece,
      space: at === pieces.length - 1 && index < spaced.length - 1,
    }));
  });
}

function width(text: string): number {
  return textWidth(text, HEAD_FONT, "semibold");
}

/**
 * The lines of a heading in `room` px, broken between its words as a browser breaks them: a word
 * that does not fit starts the next line. `first`: the room a chevron takes on the first line.
 */
export function headingLines(text: string, room: number, first = 0): readonly string[] {
  const lines: string[] = [];
  let line = "";
  let joiner = "";
  for (const word of headingWords(text)) {
    const candidate = line + joiner + word.text;
    if (line === "" || width(candidate) + (lines.length === 0 ? first : 0) <= room) {
      line = candidate;
    } else {
      lines.push(line);
      line = word.text;
    }
    joiner = word.space ? " " : "";
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * The narrowest text width that shows a heading on at most two lines between its words: at least
 * its longest word and the chevron (`first`) with its first word; wider while two lines need it,
 * up to `HEAD_TEXT_MAX`.
 */
export function headingTextWidth(text: string, first = 0): number {
  const lowest = headingWordWidth(text, first);
  if (headingLines(text, lowest, first).length <= 2) return lowest;
  const highest = Math.max(lowest, HEAD_TEXT_MAX);
  if (headingLines(text, highest, first).length > 2) return highest;
  // The lines a width needs never grow with it: the narrowest width with two.
  let low = lowest;
  let high = highest;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (headingLines(text, middle, first).length <= 2) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * The narrowest text width that never breaks inside a heading's word: its longest word, and the
 * chevron (`first`) with its first word. Narrower than `headingTextWidth` when two lines need
 * more; a name that then needs a third line ends in „…“ after its last whole word.
 */
export function headingWordWidth(text: string, first = 0): number {
  const words = headingWords(text).map((word) => width(word.text));
  return Math.ceil(Math.max(first + (words[0] ?? 0), ...words));
}

/**
 * What a column's text needs, without padding, in whole px: `wide` the width it takes while the
 * room allows, `narrow` the least it gives up to before the table scrolls.
 */
export interface ColumnNeed {
  readonly wide: number;
  readonly narrow: number;
}

/** A column's need for its heading texts (`first`: a chevron's room): two lines, its words. */
export function headingNeed(texts: readonly string[], first = 0): ColumnNeed {
  return {
    wide: Math.max(0, ...texts.map((text) => headingTextWidth(text, first))),
    narrow: Math.max(0, ...texts.map((text) => headingWordWidth(text, first))),
  };
}

/** A column's narrowest width for its heading texts (`first`: a chevron's room), with padding. */
export function headingColumnWidth(texts: readonly string[], first = 0): number {
  return Math.max(MATRIX_COLUMN_MIN, headingNeed(texts, first).wide + HEAD_PADDING);
}

/** A heading over several columns (an expanded object's): the columns under it together need it. */
export interface ColumnSpanNeed extends ColumnNeed {
  /** The first column under it, an index into `MatrixColumnNeeds.columns`. */
  readonly start: number;
  readonly span: number;
}

/** What a matrix's columns need (`planMatrixColumns`). */
export interface MatrixColumnNeeds {
  /** The first column's text: `narrow` its longest name on one line (ids may truncate). */
  readonly first: ColumnNeed;
  /** A text column after it, of a fixed width (the Datenhoheitsmatrix's „gepflegt von“). */
  readonly text?: number;
  /** The columns that share the rest. */
  readonly columns: readonly ColumnNeed[];
  readonly spans?: readonly ColumnSpanNeed[];
}

/**
 * How far a plan had to shrink: nothing, the padding, the first column, the two-line fit; or
 * `scroll`: even all of it would not fit, so nothing shrinks and the table scrolls sideways.
 */
export type MatrixShrink = "none" | "padding" | "first" | "words" | "scroll";

/** The columns' widths in px for a room (`planMatrixColumns`). */
export interface MatrixColumnPlan {
  readonly shrink: MatrixShrink;
  /** The heading cells' horizontal padding, both sides together. */
  readonly padding: number;
  readonly first: number;
  readonly text?: number;
  /** The shared columns' widths. */
  readonly widths: readonly number[];
  /** The table's least width: wider than the room only when it scrolls sideways. */
  readonly minimum: number;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * The shared columns' minimums at `padding`, each heading's text at most `cap` (never below its
 * words); the columns under a spanning heading together as wide as it needs.
 */
function columnMinimums(needs: MatrixColumnNeeds, padding: number, cap: number): number[] {
  const column = (need: ColumnNeed) =>
    Math.max(MATRIX_COLUMN_MIN, Math.max(need.narrow, Math.min(need.wide, cap)) + padding);
  const minimums = needs.columns.map(column);
  for (const span of needs.spans ?? []) {
    if (span.span <= 0) continue;
    const short = column(span) - sum(minimums.slice(span.start, span.start + span.span));
    if (short <= 0) continue;
    const more = Math.ceil(short / span.span);
    for (let index = span.start; index < span.start + span.span; index += 1) {
      minimums[index] = (minimums[index] ?? 0) + more;
    }
  }
  return minimums;
}

function layout(
  room: number,
  needs: MatrixColumnNeeds,
  shrink: MatrixShrink,
  padding: number,
  firstText: number,
  cap: number,
): MatrixColumnPlan {
  const first = firstText + padding;
  const fixed = first + (needs.text ?? 0);
  const minimums = columnMinimums(needs, padding, cap);
  return {
    shrink,
    padding,
    first,
    ...(needs.text === undefined ? {} : { text: needs.text }),
    widths: shareColumns(room - fixed, minimums),
    minimum: fixed + sum(minimums),
  };
}

/**
 * The columns in `room` px. As wide as their needs allow (`none`); when they do not fit,
 * the padding gives first, 2px at a time down to `HEAD_PADDING_COMPACT` (`padding`); then the
 * first column, down to its longest name on one line and only as far as needed (`first`); then
 * the headings' two-line fit, back to their longest words, the widest first (`words`: no heading's
 * text wider than one cap, the widest cap that fits). Only when even that does not fit does the
 * table scroll sideways (`scroll`), and then at the widths of `none`: steps 1 and 2
 * would only narrow the columns, step 3 would cut names, and none spares the scrollbar. An unknown room (0, as in jsdom): `none`.
 */
export function planMatrixColumns(room: number, needs: MatrixColumnNeeds): MatrixColumnPlan {
  const { first } = needs;
  const generous = layout(room, needs, "none", HEAD_PADDING, first.wide, Number.POSITIVE_INFINITY);
  if (room <= 0 || generous.minimum <= room) return generous;
  for (let padding = HEAD_PADDING - 2; padding >= HEAD_PADDING_COMPACT; padding -= 2) {
    const plan = layout(room, needs, "padding", padding, first.wide, Number.POSITIVE_INFINITY);
    if (plan.minimum <= room) return plan;
  }
  const compact = HEAD_PADDING_COMPACT;
  const narrow = layout(room, needs, "first", compact, first.narrow, Number.POSITIVE_INFINITY);
  if (narrow.minimum <= room) {
    const firstText = Math.min(first.wide, first.narrow + room - narrow.minimum);
    return layout(room, needs, "first", compact, firstText, Number.POSITIVE_INFINITY);
  }
  // A real overflow scrolls anyway, at the unshrunk widths (steps 1 and 2 would only narrow, step 3
  // would cut names).
  if (layout(room, needs, "words", compact, first.narrow, 0).minimum > room) {
    return { ...generous, shrink: "scroll" };
  }
  // The minimums never shrink as the cap grows: the widest cap that still fits (`high`, the
  // widest heading, is the uncapped one, which does not).
  let low = 0;
  let high = Math.max(0, ...[...needs.columns, ...(needs.spans ?? [])].map((need) => need.wide));
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (layout(room, needs, "words", compact, first.narrow, middle).minimum <= room) low = middle;
    else high = middle;
  }
  return layout(room, needs, "words", compact, first.narrow, low);
}

/**
 * The columns' widths in `room` px: as equal as their minimums allow (a column whose minimum is
 * above the equal share keeps its minimum, the others share the rest equally, in whole pixels);
 * when the minimums do not fit, the minimums (the table scrolls sideways).
 */
export function shareColumns(room: number, minimums: readonly number[]): readonly number[] {
  let rest = room;
  let open = minimums.length;
  for (const minimum of [...minimums].sort((a, b) => b - a)) {
    if (minimum <= rest / open) break;
    rest -= minimum;
    open -= 1;
  }
  const share = open === 0 ? 0 : Math.floor(rest / open);
  return minimums.map((minimum) => Math.max(minimum, share));
}
