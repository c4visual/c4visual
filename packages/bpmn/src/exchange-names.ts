// The words of a drawing in another language (the demo company, #1027). By the attribute `name` of an element, the words of a note or a description, and the comments; never by searching.

const TAG =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w.-]+:)?([\w.-]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
/** One attribute after the other, so that a `name=` inside the value of another one is none. */
const ATTRIBUTE = /([^\s=]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
/** What stands in an element that holds only words. */
const WORDS = /(?:[^<]+|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>)*/y;

/** Where words of a drawing stand: in a name, a note or a description, or in a comment, whose lines are handed over one by one. */
export type NamePlace = "name" | "comment";

/**
 * The document with each name, note, description and comment replaced by what `exchange` answers; `undefined` leaves it. The words are handed over with single spaces, whatever parted them.
 * Everything else stays byte for byte. For documents {@link parseBpmn} reads.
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
    if (/--|-$/.test(next)) throw new Error(`"${next}" cannot stand in a comment`);
    return line.replace(line.trim(), () => next);
  };
  const parts: string[] = [];
  let from = 0;
  for (const tag of xml.matchAll(TAG)) {
    const [whole, closes, , element, attributes = ""] = tag;
    const end = tag.index + whole.length;
    // A comment among the words of a note has been read with them.
    if (tag.index < from) continue;
    if (whole.startsWith("<!--")) {
      parts.push(xml.slice(from, tag.index));
      parts.push(`<!--${whole.slice(4, -3).split("\n").map(comment).join("\n")}-->`);
      from = end;
    }
    if (element === undefined || closes === "/") continue;
    parts.push(xml.slice(from, tag.index));
    const named = attributes.replace(ATTRIBUTE, (all, name: string, is: string, value: string) => {
      const next = name === "name" ? other(plain(value.slice(1, -1))) : undefined;
      return next === undefined ? all : `${name}${is}"${escaped(next)}"`;
    });
    parts.push(attributes === "" ? whole : whole.replace(attributes, () => named));
    from = end;
    if (whole.endsWith("/>") || (element !== "text" && element !== "documentation")) continue;
    WORDS.lastIndex = end;
    const written = WORDS.exec(xml)?.[0] ?? "";
    const next = other(wordsOf(written));
    parts.push(next === undefined ? written : escaped(next));
    from = end + written.length;
  }
  return parts.join("") + xml.slice(from);
}

/** The words among comments and CDATA sections. */
const wordsOf = (written: string) =>
  written
    .split(/(<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) => {
      if (part.startsWith("<!--")) return "";
      return part.startsWith("<![CDATA[") ? part.slice(9, -3) : plain(part);
    })
    .join("");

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
