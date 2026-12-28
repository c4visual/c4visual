// The words of passages and questions (#665): what is a word, a code, a German text. Pure functions.

/** Signs that belong to a word while they stand inside it: `EK-2140`, `VBAK.VBELN`, `C_ORDER_ID`, `MM/PP`. */
const WORD = /[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+|__[\p{L}\p{N}]+)*/gu;
const SIGNS = /[-_./]+/;
const UNSEEN = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const DASHES = /[\u2010-\u2013]/g;
/** A longer one says nothing, and a database index takes no entry of any length. */
const WORD_MAX = 100;

const written = (text: string): string[] =>
  (text.normalize("NFC").replace(UNSEEN, "").replace(DASHES, "-").match(WORD) ?? []).filter(
    (word) => word.length <= WORD_MAX,
  );

/** The words of a text in small letters, in their order, each as often as it stands there. */
export const wordsOf = (text: string): string[] => written(text).map((word) => word.toLowerCase());

/** Marks a word that is only a part of one, or one written in another way: it counts less and never like the word itself. */
export const PART = "~";

/**
 * What a word with signs inside is also found by: its parts (`vbeln` of `VBAK.VBELN`) and, for one of letters, both in one
 * (`email` of `E-Mail`). `undefined` for a word without signs.
 */
export function partsOf(word: string): string[] | undefined {
  const parts = word.split(SIGNS);
  if (parts.length < 2) return undefined;
  const long = parts.filter((part) => part.length > 1);
  const isName = /^\p{L}+(?:-\p{L}+)+$/u.test(word);
  return [...new Set([...long, ...(isName ? [parts.join("")] : [])])];
}

const CODES = [/\d/, /_/, /\p{L}{2}\.\p{L}{2}/u, /^[\p{Lu}\d]{4,}$/u, /^\p{Lu}{2,}\/\p{Lu}{2,}/u];

/**
 * The codes and exact names of a question, in small letters: letters with a digit (`EK-2140`), a name with a sign inside
 * (`YY_FIELD`, `erp.retry.max`) or at least four capitals. A bare number is none: „300 Euro“ would put every page with 300 in front.
 */
export function codesOf(question: string): string[] {
  const words = written(question);
  // Somebody who writes everything in capitals names nothing by it.
  const shouts = words.length > 3 && words.every((word) => word === word.toUpperCase());
  const shapes = shouts ? CODES.slice(0, 2) : CODES;
  return [
    ...new Set(
      words
        .filter((word) => /\p{L}/u.test(word) && shapes.some((shape) => shape.test(word)))
        .map((word) => word.toLowerCase()),
    ),
  ];
}

const GERMAN = new Set(
  "der die das und ist nicht mit für auf ein eine werden sie von den im zu".split(" "),
);
const ENGLISH = new Set("the and is not with for on a an are you of to in it that this".split(" "));

/** Whether a text is German rather than English, by its small words: that says how its words are bent. */
export function isGerman(words: readonly string[]): boolean {
  let german = 0;
  for (const word of words) german += Number(GERMAN.has(word)) - Number(ENGLISH.has(word));
  return german > 0;
}

/** Other ways to write a German word: „Stueckliste“ for „Stückliste“ and the other way round. */
export function spellingsOf(word: string): string[] {
  const long = word.replace(/[äöüß]/g, (one) => LONG[one] ?? one);
  const short = word.replace(/ae|oe|(?<![aeoq])ue/g, (one) => SHORT[one] ?? one);
  return [...new Set([long, short])].filter((one) => one !== word);
}
const LONG: Readonly<Record<string, string>> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
const SHORT: Readonly<Record<string, string>> = { ae: "ä", oe: "ö", ue: "ü" };
