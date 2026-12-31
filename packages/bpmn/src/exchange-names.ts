// The words of a drawing in another language (the demo company, #1027). By the attribute `name` of an element, the words of a note or a description, and the comments; never by searching.
//
// The document is read once from its beginning to its end, sign after sign, so that the time grows with its length whatever stands in it (`test/exchange-names-speed.test.ts`).

/** What is no tag, by its beginning, and how it ends. */
const SECTIONS = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
] as const;

/** Asked for at one place only. */
const NAME = /[^\s=<>"'/]+/y;

/** Where words of a drawing stand: in a name, a note or a description, or in a comment, whose lines are handed over one by one. */
export type NamePlace = "name" | "comment";

/**
 * The document with each name, note, description and comment replaced by what `exchange` answers; `undefined` leaves it. The words are handed over with single spaces, whatever parted them.
 * Everything else stays byte for byte. For documents {@link parseBpmn} reads; what comes behind something that never ends stays as it is.
 *
 * @throws Error for a new comment that would end before its last word
 */
export function exchangeNames(
  xml: string,
  exchange: (words: string, place: NamePlace) => string | undefined,
): string {
  /** What `exchange` answers, `undefined` when it says nothing new. */
  const other = (written: string, place: NamePlace = "name") => {
    const words = written.replace(/\s+/g, " ").trim();
    const next = words === "" ? undefined : exchange(words, place);
    return next === words ? undefined : next;
  };
  const comment = (line: string) => {
    const next = other(line, "comment");
    if (next === undefined) return line;
    if (next.includes("--") || next.endsWith("-"))
      throw new Error(`"${next}" cannot stand in a comment`);
    return line.replace(line.trim(), () => next);
  };
  const parts: string[] = [];
  let from = 0;
  const replace = (start: number, end: number, next: string) => {
    parts.push(xml.slice(from, start), next);
    from = end;
  };

  let at = xml.indexOf("<");
  while (at !== -1) {
    const section = sectionAt(xml, at);
    if (section !== undefined) {
      const { start, end, after } = section;
      if (end === -1) break;
      if (xml.startsWith("<!--", at))
        replace(start, end, xml.slice(start, end).split("\n").map(comment).join("\n"));
      at = xml.indexOf("<", after);
      continue;
    }
    const tag = tagAt(xml, at);
    if (tag === undefined) break;
    const { element, name, end, holdsMore } = tag;
    if (name !== undefined) {
      const next = other(plain(xml.slice(name.start + 1, name.end - 1)));
      if (next !== undefined) replace(name.start, name.end, `"${escaped(next)}"`);
    }
    at = end;
    if (holdsMore && (element === "text" || element === "documentation")) {
      const written = wordsAt(xml, end + 1);
      const next = other(written.words);
      if (next !== undefined) replace(end + 1, written.end, escaped(next));
      at = written.end;
    }
    at = xml.indexOf("<", at);
  }
  return parts.join("") + xml.slice(from);
}

/** The comment, section or instruction that begins at `at`: its content from `start` to `end`, which is -1 when it never ends. */
function sectionAt(xml: string, at: number) {
  const signs = SECTIONS.find(([begin]) => xml.startsWith(begin, at));
  if (signs === undefined) return undefined;
  const start = at + signs[0].length;
  const end = xml.indexOf(signs[1], start);
  return { start, end, after: end + signs[1].length };
}

function nameAt(xml: string, at: number): string {
  NAME.lastIndex = at;
  return NAME.exec(xml)?.[0] ?? "";
}

/** Where the spaces that begin at `at` end. */
function afterSpaces(xml: string, at: number): number {
  let next = at;
  while (/\s/.test(xml.charAt(next))) next += 1;
  return next;
}

/**
 * The tag that begins at `at`, up to its `>` or to the next `<`, which no tag holds outside a value. `name`: where the value of that attribute stands, with its quotes. `undefined` when a value never
 * ends.
 */
function tagAt(xml: string, at: number) {
  const written = nameAt(xml, at + 1);
  const element = written.slice(written.lastIndexOf(":") + 1);
  let name: { start: number; end: number } | undefined;
  let next = at + 1 + written.length;
  while (next < xml.length && xml[next] !== ">" && xml[next] !== "<") {
    const attribute = nameAt(xml, next);
    next = afterSpaces(xml, next + attribute.length);
    const isGiven = attribute !== "" && xml[next] === "=";
    if (isGiven) next = afterSpaces(xml, next + 1);
    const quote = xml[next];
    if (quote === '"' || quote === "'") {
      const close = xml.indexOf(quote, next + 1);
      if (close === -1) return undefined;
      if (attribute === "name" && isGiven) name ??= { start: next, end: close + 1 };
      next = close + 1;
    } else if (xml[next] === "/" || xml[next] === "=") next += 1;
  }
  const holdsMore = xml[next] === ">" && xml[next - 1] !== "/";
  return { element, name, holdsMore, end: next };
}

/** The words from `at` to the next tag, among comments and sections, and where they end. */
function wordsAt(xml: string, at: number): { readonly words: string; readonly end: number } {
  const words: string[] = [];
  let from = at;
  for (;;) {
    const open = xml.indexOf("<", from);
    const end = open === -1 ? xml.length : open;
    words.push(plain(xml.slice(from, end)));
    const section = open === -1 ? undefined : sectionAt(xml, open);
    if (section === undefined || section.end === -1) return { words: words.join(""), end };
    if (xml.startsWith("<![", open)) words.push(xml.slice(section.start, section.end));
    from = section.after;
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  ...{ amp: "&", lt: "<", gt: ">" },
  ...{ quot: '"', apos: "'" },
};

const plain = (written: string) =>
  written.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) => {
    if (name !== undefined) return ENTITIES[name] ?? all;
    return String.fromCodePoint(hex === undefined ? Number(decimal) : Number.parseInt(hex, 16));
  });

const escaped = (words: string) =>
  words.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`).replaceAll("&#38;", "&amp;");
