import { z } from "zod";

// What reading a Word file can answer (ADR-0049): why a file is refused, and what of a file that was read
// is missing in the text. Codes only: the texts are in `packages/i18n` (`wordImport`).

/**
 * Why a Word file is not read: `details.reason` of `invalid_word_file`. Stable codes. Append only.
 *
 * - `not_word`: no Word document by its content (also a template or another Office file).
 * - `old_format`: a `.doc` file of Word 97 to 2003. Word saves it as `.docx`.
 * - `encrypted`: it needs a password.
 * - `macros`: it carries macros (`.docm`, or a `.docx` with a macro part).
 * - `damaged`: it cannot be read to its end.
 * - `unpacked_too_large`: it unpacks to more than a real document does.
 * - `too_complex`: reading it takes too long or too much memory.
 * - `text_too_long`: its text is longer than one document may be.
 * - `empty`: it has neither text nor a picture that can be read.
 */
export const INVALID_WORD_FILE_REASONS = [
  "not_word",
  "old_format",
  "encrypted",
  "macros",
  "damaged",
  "unpacked_too_large",
  "too_complex",
  "text_too_long",
  "empty",
] as const;

export const InvalidWordFileReason = z.enum(INVALID_WORD_FILE_REASONS);

export type InvalidWordFileReason = z.infer<typeof InvalidWordFileReason>;

/**
 * What a Word file holds and its text does not, in the order it is listed. Stable codes. **This list is closed:** a page
 * that is still open after an upgrade was loaded with the kinds of its own version and refuses a whole answer with
 * another one in `lost`. A new kind goes into `LATER_KINDS` and is sent beside it ({@link sentLosses}).
 *
 * Pictures: `picture_type` (a format no browser shows, such as EMF or TIFF), `picture_broken`,
 * `picture_too_large`, `picture_linked` (only linked; nothing is ever loaded from outside),
 * `picture_removed` (an admin removed it for good). `picture_cropped` is a warning: the picture is there,
 * **with the parts that were cropped away in Word**.
 *
 * Content: `text_box`, `shape` (arrows, frames, drawings), `chart`, `diagram` (SmartArt), `equation`,
 * `embedded_file`, `footnote` (and endnotes), `comment`, `header_footer`, `table_of_contents`,
 * `property_field` (author, user or file name put in by Word), `hidden_text`, `symbol` (of a symbol font),
 * `field` (a value that Word works out and the file does not hold).
 *
 * The text is there, but not how it looked or worked: `tracked_change` (read as if accepted), `link` (to a
 * file or a place in the document), `numbering` (of headings, and "a)", "1.1" or "Step 1"),
 * `table_layout` (merged cells, a table in a cell), `strikethrough`, `raised_lowered` (superscript, subscript).
 */
const CLOSED_KINDS = [
  "picture_type",
  "picture_broken",
  "picture_too_large",
  "picture_linked",
  "picture_removed",
  "picture_cropped",
  "text_box",
  "shape",
  "chart",
  "diagram",
  "equation",
  "embedded_file",
  "footnote",
  "comment",
  "header_footer",
  "table_of_contents",
  "property_field",
  "hidden_text",
  "symbol",
  "field",
  "tracked_change",
  "link",
  "numbering",
  "table_layout",
  "strikethrough",
  "raised_lowered",
] as const;

/**
 * The kinds that came after 0.6.2. Append only. `link_sign_in`: a user name or a password in the address of a link, which
 * stays without them.
 */
const LATER_KINDS = ["link_sign_in"] as const;

/** Every kind, in the order they are listed. */
export const WORD_LOST_KINDS = [...CLOSED_KINDS, ...LATER_KINDS] as const;

export const WordLostKind = z.enum(WORD_LOST_KINDS);

export type WordLostKind = z.infer<typeof WordLostKind>;

/** One kind of content that is missing, and how often. */
export const WordLost = z.object({ kind: WordLostKind, count: z.int().positive() });

export type WordLost = z.infer<typeof WordLost>;

/** The fields of an answer that say what a Word file lost. {@link lossesOf} reads them, {@link sentLosses} writes them. */
export const WORD_LOSSES = {
  /** What the Word file holds and the text does not, of the kinds every page knows. */
  lost: z.array(z.object({ kind: z.enum(CLOSED_KINDS), count: z.int().positive() })),
  /** The same of later kinds: as text, so that no page refuses the answer. Left out without one, and by an older server. */
  laterLost: z.array(z.object({ kind: z.string(), count: z.int().positive() })).optional(),
};

type SentLosses = z.infer<z.ZodObject<typeof WORD_LOSSES>>;

const isClosed = (lost: WordLost): lost is SentLosses["lost"][number] =>
  (CLOSED_KINDS as readonly string[]).includes(lost.kind);

/** What a file lost, as an answer says it. */
export function sentLosses(all: readonly WordLost[]): SentLosses {
  const laterLost = all.filter((lost) => !isClosed(lost));
  return { lost: all.filter(isClosed), ...(laterLost.length === 0 ? {} : { laterLost }) };
}

/** What a file of an answer lost, in the order of {@link WORD_LOST_KINDS}: of later kinds only those this version knows. */
export function lossesOf({ lost, laterLost = [] }: SentLosses): WordLost[] {
  return [...lost, ...laterLost.flatMap((later) => WordLost.safeParse(later).data ?? [])].sort(
    (a, b) => WORD_LOST_KINDS.indexOf(a.kind) - WORD_LOST_KINDS.indexOf(b.kind),
  );
}
