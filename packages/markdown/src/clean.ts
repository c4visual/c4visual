// The cleaning of texts from outside (files, wikis; #660): what a reader does not see is taken out, because it can carry
// instructions for an AI, make two names look the same or turn a line around. The decisions and what is
// lost: this package's CLAUDE.md. Never applied to the company's own documents.

/** The scripts whose letters change their form with a joiner (U+200C, U+200D) behind them. */
const JOINING = [
  "Arabic",
  "Syriac",
  "Devanagari",
  "Bengali",
  "Gurmukhi",
  "Gujarati",
  "Oriya",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Sinhala",
  "Khmer",
  "Myanmar",
];

/**
 * What no reader sees: everything Unicode says is drawn as nothing (zero-width characters, direction controls, tags,
 * variation selectors, the soft hyphen, fillers), the marks of annotations, and control characters.
 */
const UNSEEN = String.raw`[\p{Default_Ignorable_Code_Point}\u{FFF9}-\u{FFFB}\p{Cc}]`;

/** Of these, what stays, one character at a time: each needs its place right behind (or between) what it changes. */
const NEEDED = [
  // A line feed, a carriage return and a tab are the layout of a text.
  String.raw`[\t\n\r]`,
  // A joiner behind a letter of a script that needs it; two marks of Khmer are letters nobody sees.
  String.raw`(?<=[${JOINING.map((script) => String.raw`\p{Script_Extensions=${script}}`).join("")}])(?<=[\p{L}\p{M}])(?<!${UNSEEN})[\u{200C}\u{200D}]`,
  // An emoji made of several, such as a family.
  String.raw`(?<=\p{Extended_Pictographic}[\u{FE0F}\p{Emoji_Modifier}]?)\u{200D}(?=\p{Extended_Pictographic})`,
  // Whether a sign is drawn as an emoji or as text. Digits, # and * count as emoji: they need it in a key (1️⃣) only.
  String.raw`(?<=\p{Emoji})(?<![0-9#*])[\u{FE0E}\u{FE0F}]`,
  String.raw`(?<=[0-9#*])\u{FE0F}(?=\u{20E3})`,
].join("|");

/** Controls that part words: PowerPoint's line in a line, the end of a page, and Unicode's own ends of lines. */
const PARTING = /[\v\f\u{85}\u{2028}\u{2029}]/gu;

const SEEN_OR_NEEDED = new RegExp(`(?=${UNSEEN})(?:(${NEEDED})|.)`, "gsu");

/**
 * `text` without what a reader does not see. Cleaning a clean text changes nothing. Clean first, then check
 * (`checkMarkdown`): without an unseen character a line can become a heading or a link.
 */
export function cleanForeignText(text: string): string {
  return (
    text
      // Half a character cannot be stored as UTF-8. First, so that two halves never become one here.
      .toWellFormed()
      // A space, not an end of a line: it cannot tear a table or a list apart.
      .replace(PARTING, " ")
      .replace(SEEN_OR_NEEDED, (_, needed: string | undefined) => needed ?? "")
  );
}
