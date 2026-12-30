import { replacePictures } from "@c4visual/model";

// The text side of the search in documents (#566): what of a Markdown text is searched, how text and
// search words are made comparable, and the passage a hit shows. Pure functions; `search.ts` holds the index.

/**
 * Written with every entry of the index. Raise it when {@link searchableText} or {@link fold} change:
 * entries of another number count as missing and are made again.
 */
export const SEARCH_FORMAT = 1;

/** At most this many words of a search count: enough for a pasted error message. */
export const SEARCH_WORDS_MAX = 8;

/** What of a text is searched. `plain` and `words` have the same lines, separated by "\n". */
export interface SearchableText {
  /** What a reader sees: one line for each paragraph, heading, list entry and table row. */
  readonly plain: string;
  /** The same lines folded ({@link foldSearched}), each between two spaces. */
  readonly words: string;
  /** The folded headings alone. */
  readonly headings: string;
}

// ----------------------------------------------------------------------------------------- folding

/** Signs that belong to a word while they stand inside it: `C_ORDER_ID`, `ORA-00942`, `1.2`. */
const JOINERS = new Set(["-", "_", "."]);
/** Written, but not seen: soft hyphens and zero-width characters. */
const INVISIBLE = /^[\u00AD\u200B-\u200D\u2060\uFEFF]$/;
const DASHES = /^[\u2010-\u2013]$/;
const WORD_CHARACTER = /^[\p{L}\p{N}]+$/u;
const MARKS = /\p{M}+/gu;

const FOLDED = new Map<string, string>();
/** Far more than any alphabet needs; a hostile text cannot fill the memory. */
const FOLDED_MAX = 4096;

/** One character in lower case without its accents; a space for what belongs to no word. */
function foldCharacter(character: string): string {
  let folded = FOLDED.get(character);
  if (folded !== undefined) return folded;
  if (INVISIBLE.test(character)) folded = "";
  else if (DASHES.test(character)) folded = "-";
  else if (JOINERS.has(character)) folded = character;
  else {
    const bare = character
      .normalize("NFKD")
      .replace(MARKS, "")
      .toLowerCase()
      .replaceAll("ß", "ss")
      .replaceAll("ø", "o")
      .replaceAll("æ", "a");
    folded = bare === "" || WORD_CHARACTER.test(bare) ? bare : " ";
  }
  if (FOLDED.size >= FOLDED_MAX) FOLDED.clear();
  FOLDED.set(character, folded);
  return folded;
}

/**
 * A line as it is compared: lower case, without accents (`Stückliste` → `stuckliste`), its words between
 * single spaces, one before the first and one after the last. `at` tells for every character where it comes from.
 */
export function fold(line: string): { readonly text: string; readonly at: readonly number[] } {
  let text = " ";
  const at = [0];
  let joiner: { readonly sign: string; readonly at: number } | undefined;
  let inWord = false;
  let index = 0;
  for (const character of line) {
    const from = index;
    index += character.length;
    const folded = foldCharacter(character);
    if (folded === "") continue;
    if (JOINERS.has(folded) && inWord) {
      joiner = { sign: folded, at: from };
      inWord = false;
      continue;
    }
    if (folded === " " || JOINERS.has(folded)) {
      joiner = undefined;
      inWord = false;
      continue;
    }
    if (joiner !== undefined) {
      text += joiner.sign;
      at.push(joiner.at);
      joiner = undefined;
    } else if (!inWord && text !== " ") {
      text += " ";
      at.push(from);
    }
    for (const one of folded) {
      text += one;
      // A character of two units keeps the positions as long as the text.
      for (let unit = 0; unit < one.length; unit++) at.push(from);
    }
    inWord = true;
  }
  if (text !== " ") {
    text += " ";
    at.push(line.length);
  }
  return { text, at };
}

/** What is also written, and searched, as one word: `E-Mail`, `Not-Halt`, `5.000`. */
const JOINED = / (\p{L}+(?:-\p{L}+)+|\d{1,3}(?:\.\d{3})+)(?= )/gu;

/** {@link fold}, and behind it once more in one word what has a hyphen or a thousands separator. */
export function foldSearched(line: string): ReturnType<typeof fold> {
  const folded = fold(line);
  let { text } = folded;
  const at = [...folded.at];
  for (const { 1: word = "", index } of folded.text.matchAll(JOINED)) {
    for (let unit = 0; unit < word.length; unit++) {
      if (word[unit] === "-" || word[unit] === ".") continue;
      text += word[unit];
      at.push(folded.at[index + 1 + unit] as number);
    }
    text += " ";
    at.push(line.length);
  }
  return { text, at };
}

// ---------------------------------------------------------------------------------------- the text

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTES = /^(?:[ \t]*>)+/;
const LIST_MARKER = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?/;
const HEADING = /^[ \t]*(#{1,6})(?:[ \t]+|$)/;
const UNDERLINE = /^[ \t]*(?:=+|-+)[ \t]*$/;
const TABLE_RULE = /^[ \t|:-]+$/;
const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|nbsp));/g;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " ",
};
const PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const ALPHANUMERIC = /[\p{L}\p{N}]/u;

/**
 * What of a Markdown text a reader sees, read line by line in one pass: a parser takes minutes for some hostile
 * texts, and a sign too many or too few costs a search nothing. Of a picture it keeps the description, of
 * a link its words.
 */
export function searchableText(markdown: string): SearchableText {
  const lines: { text: string; heading: boolean }[] = [];
  let paragraph: string[] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) lines.push({ text: paragraph.join(" "), heading: false });
    paragraph = [];
  };
  let fence: string | undefined;
  for (const raw of replacePictures(markdown, ({ alt }) => ` ${alt} `).split("\n")) {
    const mark = FENCE.exec(raw)?.[1];
    if (fence !== undefined) {
      if (mark?.startsWith(fence)) fence = undefined;
      else lines.push({ text: raw, heading: false });
      continue;
    }
    if (mark !== undefined) {
      endParagraph();
      fence = mark;
      continue;
    }
    const line = raw.replace(QUOTES, "");
    if (line.trim() === "") {
      endParagraph();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      endParagraph();
      lines.push({ text: seen(line.slice(heading[0].length)), heading: true });
      continue;
    }
    if (UNDERLINE.test(line)) {
      // A line of dashes or equals signs makes a heading of the paragraph above it.
      if (paragraph.length > 0) lines.push({ text: paragraph.join(" "), heading: true });
      paragraph = [];
      continue;
    }
    if (TABLE_RULE.test(line) && line.includes("|")) continue;
    if (line.trimStart().startsWith("|")) {
      endParagraph();
      lines.push({ text: cells(line), heading: false });
      continue;
    }
    const marker = LIST_MARKER.exec(line);
    if (marker !== null) {
      endParagraph();
      paragraph.push(seen(line.slice(marker[0].length)));
      continue;
    }
    paragraph.push(seen(line));
  }
  endParagraph();
  const kept = lines
    // PostgreSQL stores no NUL.
    .map(({ text, heading }) => ({
      text: text.replaceAll("\0", " ").replace(/\s+/g, " ").trim(),
      heading,
    }))
    .filter(({ text }) => text !== "")
    .map((line) => ({ ...line, words: foldSearched(line.text).text }));
  return {
    plain: kept.map(({ text }) => text).join("\n"),
    words: kept.map(({ words }) => words).join("\n"),
    headings: kept
      .filter(({ heading }) => heading)
      .map(({ words }) => words)
      .join("\n"),
  };
}

/** A table row with a point between its cells. */
function cells(line: string): string {
  return line
    .split(/(?<!\\)\|/)
    .map((cell) => seen(cell).trim())
    .filter((cell) => cell !== "")
    .join(" · ");
}

/** A line without its marks for bold, italic, code and links. */
function seen(line: string): string {
  const out: string[] = [];
  /** Where in `out` each open bracket stands. */
  const brackets: number[] = [];
  const lastClose = line.lastIndexOf(")");
  for (let at = 0; at < line.length; ) {
    const character = line[at] as string;
    const next = line[at + 1];
    if (character === "\\" && next !== undefined && PUNCTUATION.test(next)) {
      out.push(next);
      at += 2;
    } else if (character === "`") {
      at++;
    } else if (character === "*" || character === "_" || character === "~") {
      let end = at + 1;
      while (line[end] === character) end++;
      const inside = ALPHANUMERIC.test(line[at - 1] ?? " ") && ALPHANUMERIC.test(line[end] ?? " ");
      // `C_ORDER_ID` keeps its signs, and so does a `*` that stands alone.
      if ((inside && end - at === 1) || (line[at - 1] ?? " ") + (line[end] ?? " ") === "  ")
        out.push(line.slice(at, end));
      at = end;
    } else if (character === "[") {
      brackets.push(out.length);
      out.push(character);
      at++;
    } else if (character === "]") {
      const open = brackets.pop();
      if (open !== undefined && next === "(" && lastClose > at) {
        out[open] = "";
        at = line.indexOf(")", at) + 1;
      } else {
        out.push(character);
        at++;
      }
    } else {
      out.push(character);
      at++;
    }
  }
  return out.join("").replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED[name] ?? whole;
    const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// --------------------------------------------------------------------------------------- the search

/** One word of a search. */
export interface SearchWord {
  /** As it was typed, folded; also with `ae` for `ä` and the other way round. */
  readonly forms: readonly string[];
  /** Beginnings its other forms share: `bestell` for „Bestellungen“. A text without any of them has no form either. */
  readonly stems: readonly string[];
  /**
   * „MES“ among words with small letters. It is there where a text has it in capitals (`written`) or, however written, for itself (`alone`, folded). „Messe“ has
   * it at level 1, which is no hit.
   */
  readonly abbreviation?: { readonly written: string; readonly alone: readonly string[] };
}

/** Words that say nothing about what is searched, folded. */
const STOP_WORDS = new Set(
  (
    "aber als am an auch auf aus bei beim bin bis da das dass dem den der des die dies diese dieser dieses doch " +
    "ein eine einem einen einer eines er es fur hat habe haben ich ihr im in ins ist kann kein keine konnen man " +
    "mein meine meinen mich mir mit muss nach nicht noch nur ob oder ohne sich sie sind so soll uber um und uns " +
    "unser vom von vor war warum was wenn wer werden wie wieder wir wird wo zu zum zur " +
    "and are at be by can do does for from has have how is it my not of on or the this to what when where why with"
  ).split(" "),
);

const LETTERS = /^\p{L}+$/u;
const ENDINGS = "ierungen ierung ieren iert ungen ung ien ern ier en er em es et a e n o s t".split(
  " ",
);
/** The shortest beginning that is searched: a shorter one stands in too many other words. */
const STEM_MIN = 4;
/** Up to three capitals; with a digit or a sign it is a code. */
const ABBREVIATION = /^\p{Lu}{2,3}$/u;
/** Where an abbreviation in small letters stands for itself beside a sign, folded: `mes.example.com`. Between spaces it is a whole word. */
const standingAlone = (word: string): string[] =>
  [" ", "-", "."].flatMap((before) => [" ", "-", "."].map((behind) => `${before}${word}${behind}`));
/** First parts that take the `ge` and the `zu` behind them: anlegen, angelegt, anzulegen. */
const PREFIXES =
  "zusammen zuruck weiter wieder durch frei fest nach ab an auf aus bei ein her hin los mit um vor weg zu".split(
    " ",
  );
/** Verbs whose noun or participle has another vowel, as at the end of a stem: freigeben, Freigabe. */
const VOWELS = [
  ["geb", "gab", "gib"],
  ["nehm", "nahm", "nomm"],
  ["schliess", "schluss", "schloss"],
  ["send", "sand"],
];

/**
 * The words of a search, those with digits or signs first, since a code says most. Words such as „wie“ and „der“
 * count only when there is nothing else.
 */
export function searchWords(query: string): SearchWord[] {
  const words = new Map<string, SearchWord>();
  for (const token of query
    .normalize("NFC")
    .split(/[^\p{L}\p{N}\p{M}\u00AD\u200B-\u200D\u2010-\u2013._-]+/u)) {
    const base = foldWord(token);
    if (base === "" || words.has(base)) continue;
    const forms = new Set([base]);
    if (LETTERS.test(base)) {
      forms.add(foldWord(token.replace(/[äöü]/gi, "$&e")));
      forms.add(base.replace(/([ao])e|(?<![aeoq])(u)e/g, "$1$2"));
    }
    // „SAP-System“ also finds „SAP System“ and „SAPSystem“, `5.000` also `5000`.
    if (/^\p{L}+(?:-\p{L}+)+$/u.test(base)) {
      forms.add(base.replaceAll("-", ""));
      forms.add(base.replaceAll("-", " "));
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(base)) forms.add(base.replaceAll(".", ""));
    // A single digit counts only where it stands alone: „Halle 3“.
    if (/^\d$/.test(base)) {
      words.set(base, { forms: [` ${base} `], stems: [` ${base} `] });
      continue;
    }
    // At the end of a sentence it has its point here.
    const written = token.replace(/^[-_.]+|[-_.]+$/g, "");
    words.set(base, {
      forms: [...forms],
      stems: shortest([...forms].flatMap(stemsOf)),
      ...(ABBREVIATION.test(written)
        ? { abbreviation: { written, alone: [...forms].flatMap(standingAlone) } }
        : {}),
    });
  }
  const all = [...words];
  const long = all.filter(([base]) => base.length > 1 || /\d/.test(base));
  const telling = long.filter(([base]) => !STOP_WORDS.has(base));
  const kept = [telling, long].find((some) => some.length > 0) ?? [];
  const isCode = ([base]: (typeof kept)[number]) => !LETTERS.test(base);
  // Alone it may be what somebody has typed so far, and who writes everything in capitals says nothing by them.
  const tells = kept.length > 1 && /\p{Ll}/u.test(query);
  return [...kept.filter(isCode), ...kept.filter((word) => !isCode(word))]
    .slice(0, SEARCH_WORDS_MAX)
    .map(([, { forms, stems, abbreviation }]) =>
      tells && abbreviation !== undefined ? { forms, stems, abbreviation } : { forms, stems },
    );
}

const foldWord = (word: string) => fold(word).text.trim();

/** Without those that contain another one. */
function shortest(stems: readonly string[]): string[] {
  const unique = [...new Set(stems)];
  return unique.filter((stem) => !unique.some((other) => other !== stem && stem.includes(other)));
}

function stemsOf(word: string): string[] {
  if (!LETTERS.test(word)) return [word];
  let stem = word;
  for (let round = 0; round < 2; round++) {
    const ending = ENDINGS.find(
      (one) =>
        stem.endsWith(one) &&
        stem.length - one.length >= STEM_MIN &&
        // The end of „Abschluss“ is no ending.
        !(one === "s" && stem.endsWith("ss")),
    );
    if (ending === undefined) break;
    stem = stem.slice(0, -ending.length);
  }
  const stems = [stem];
  const prefix = PREFIXES.find((one) => stem.startsWith(one) && stem.length - one.length >= 3);
  if (prefix !== undefined) {
    const rest = stem.slice(prefix.length);
    const infix = ["ge", "zu"].find((one) => rest.startsWith(one) && rest.length >= 5);
    const verb = infix === undefined ? rest : rest.slice(infix.length);
    stems.push(prefix + verb, `${prefix}ge${verb}`, `${prefix}zu${verb}`);
  } else if (/^ge.*(?:t|en)$/.test(word) && stem.length - 2 >= STEM_MIN) {
    stems.push(stem.slice(2));
  }
  return stems.flatMap((one) => {
    const vowels = VOWELS.find((group) => group.some((end) => one.endsWith(end)));
    const end = vowels?.find((some) => one.endsWith(some));
    if (vowels === undefined || end === undefined) return [one];
    return vowels.map((other) => one.slice(0, -end.length) + other);
  });
}

/** How well a text has a word: 0 not at all, 1 and 2 another form of it, 3 a part of a word, 4 its beginning, 5 the word. */
export type SearchLevel = 0 | 1 | 2 | 3 | 4 | 5;

/** What each {@link SearchLevel} is worth. */
export const LEVEL_WEIGHTS = [0, 0.3, 0.5, 0.7, 0.9, 1] as const satisfies Record<
  SearchLevel,
  number
>;

/** The {@link SearchLevel} of a word in folded text, which `written` has as it is written; `search.ts` asks PostgreSQL the same. */
export function levelOf(
  folded: string,
  { forms, stems, abbreviation }: SearchWord,
  written: string,
): SearchLevel {
  if (!stems.some((stem) => folded.includes(stem))) return 0;
  if (forms.some((form) => folded.includes(` ${form} `))) return 5;
  if (abbreviation !== undefined)
    return written.includes(abbreviation.written) ||
      abbreviation.alone.some((one) => folded.includes(one))
      ? 4
      : 1;
  if (forms.some((form) => folded.includes(` ${form}`))) return 4;
  if (forms.some((form) => folded.includes(form))) return 3;
  return stems.some((stem) => folded.includes(` ${stem}`)) ? 2 : 1;
}

/** Whether a word with this level is there: „MES“ is not in „Messe“. */
export const isHit = (level: SearchLevel, { abbreviation }: SearchWord): boolean =>
  level > (abbreviation === undefined ? 0 : 1);

/**
 * How well a name has a word, as {@link levelOf}, but another form of the word counts nearly like the word itself, and
 * a word that only shares a beginning counts little: „Bestellungen“ is in „Bestellung anlegen“, „Stelle“ is not.
 */
export function levelInName(folded: string, word: SearchWord, name: string): SearchLevel {
  const level = levelOf(folded, word, name);
  if (level === 0 || level >= 3) return level;
  const same = folded
    .split(" ")
    .some((one) => one !== "" && stemsOf(one).some((stem) => word.stems.includes(stem)));
  return same ? 4 : 1;
}

// -------------------------------------------------------------------------------------- the passage

/** A piece of a name or a passage; `found` where it holds a word of the search. */
export interface SearchPiece {
  readonly text: string;
  readonly found: boolean;
}

/** About as long is a passage, in characters. */
const PASSAGE_LENGTH = 220;
/** So much stands before the first word found. */
const PASSAGE_LEAD = 50;
/** At most so many places of one word are looked at in a line, and so much of a word is marked: a hostile text. */
const PLACES_MAX = 200;
const MARKED_MAX = 60;
/** A line shorter than this says little alone: the next ones follow it. */
const PASSAGE_SHORT = 80;

interface Range {
  start: number;
  end: number;
  readonly words: Set<number>;
}

const IN_WORD = /[\p{L}\p{M}\p{N}\u00AD_]/u;

/** Whether the word at `position` goes on there, `step` says in which direction: also over the signs inside a code. */
function goesOn(text: string, position: number, step: 1 | -1): boolean {
  const character = text[position] ?? " ";
  if (IN_WORD.test(character)) return true;
  return JOINERS.has(character) && IN_WORD.test(text[position + step] ?? " ");
}

/** Where the words stand in a text, each range a whole word of it. */
function rangesIn(text: string, words: readonly SearchWord[]): Range[] {
  const { text: folded, at } = foldSearched(text);
  const found: Range[] = [];
  for (const [index, word] of words.entries()) {
    const typed = word.forms.filter((form) => folded.includes(form));
    const { abbreviation } = word;
    const isThere = (from: number) =>
      abbreviation === undefined ||
      abbreviation.alone.some((one) => folded.startsWith(one, from - 1)) ||
      text.startsWith(abbreviation.written, at[from]);
    for (const needle of typed.length > 0 ? typed : word.stems) {
      let places = 0;
      for (let from = folded.indexOf(needle); from !== -1 && places < PLACES_MAX; places++) {
        // A single digit is searched with the spaces around it.
        const alone = needle.startsWith(" ") ? 1 : 0;
        let start = at[from + alone] as number;
        const until = at[from + needle.length - 1 - alone] as number;
        let end = until + ((text.codePointAt(until) ?? 0) > 0xffff ? 2 : 1);
        const [first, last] = [start - MARKED_MAX, end + MARKED_MAX];
        while (start > Math.max(0, first) && goesOn(text, start - 1, -1)) start--;
        while (end < Math.min(text.length, last) && goesOn(text, end, 1)) end++;
        if (isThere(from)) found.push({ start, end, words: new Set([index]) });
        from = folded.indexOf(needle, from + needle.length - alone);
      }
    }
  }
  found.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last === undefined || range.start >= last.end) merged.push(range);
    else {
      last.end = Math.max(last.end, range.end);
      for (const word of range.words) last.words.add(word);
    }
  }
  return merged;
}

function piecesOf(text: string, from: number, to: number, ranges: readonly Range[]): SearchPiece[] {
  const pieces: SearchPiece[] = [];
  let at = from;
  const push = (end: number, found: boolean) => {
    if (end > at) pieces.push({ text: text.slice(at, end), found });
    at = Math.max(at, end);
  };
  for (const { start, end } of ranges) {
    if (end <= from || start >= to) continue;
    push(Math.max(start, from), false);
    push(Math.min(end, to), true);
  }
  push(to, false);
  return pieces;
}

/** A name with the words found in it. */
export function markWords(name: string, words: readonly SearchWord[]): SearchPiece[] {
  return piecesOf(name, 0, name.length, rangesIn(name, words));
}

/**
 * The passage of a text that has most of the words, with the words found; `null` when it has none.
 * `weights` says what each word is worth.
 */
export function passageOf(
  { plain, words: folded }: Pick<SearchableText, "plain" | "words">,
  words: readonly SearchWord[],
  weights: readonly number[],
): SearchPiece[] | null {
  const lines = folded.split("\n");
  const visible = plain.split("\n");
  let best = -1;
  let most = 0;
  for (const [index, line] of lines.entries()) {
    let worth = 0;
    for (const [at, word] of words.entries()) {
      const level = levelOf(line, word, visible[index] ?? "");
      if (isHit(level, word)) worth += LEVEL_WEIGHTS[level] * (weights[at] ?? 1);
    }
    if (worth > most) {
      best = index;
      most = worth;
    }
  }
  if (best === -1) return null;
  let text = visible[best] ?? "";
  for (let next = best + 1; text.length < PASSAGE_SHORT && next < visible.length; next++)
    text += `${/[.:!?]$/.test(text) ? "" : " ·"} ${visible[next]}`;
  const ranges = rangesIn(text, words);
  // The window that holds most of the words, the first of several.
  let from = 0;
  let held = 0;
  for (const [index, { start }] of ranges.entries()) {
    const inside = new Set<number>();
    for (let next = index; next < ranges.length; next++) {
      const range = ranges[next] as Range;
      if (range.end > start + PASSAGE_LENGTH - PASSAGE_LEAD) break;
      for (const word of range.words) inside.add(word);
    }
    if (inside.size > held) {
      held = inside.size;
      from = Math.max(0, start - PASSAGE_LEAD);
    }
  }
  let to = Math.min(text.length, from + PASSAGE_LENGTH);
  // Between words, unless one word is longer than the lead.
  if (from > 0) from = nextSpace(text, from, from + PASSAGE_LEAD);
  if (to < text.length) {
    const space = text.lastIndexOf(" ", to);
    if (space > from + PASSAGE_LEAD) to = space;
  }
  const pieces = piecesOf(text, from, to, ranges);
  return [
    ...(from > 0 ? [{ text: "… ", found: false }] : []),
    ...pieces,
    ...(to < text.length ? [{ text: " …", found: false }] : []),
  ];
}

function nextSpace(text: string, from: number, limit: number): number {
  const space = text.indexOf(" ", from);
  return space === -1 || space >= limit ? from : space + 1;
}
