// The words of a drawing in another language (the demo company, #1027). By the attribute `name` of an element, and the words of a note or a description; never by searching.

const TAG =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w.-]+:)?([\w.-]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
const NAME = /(\sname\s*=\s*)(?:"([^"]*)"|'([^']*)')/;

/**
 * The document with each name, note and description replaced by what `exchange` answers; `undefined` leaves it. The words are handed over with single spaces, whatever parted them. Everything
 * else stays byte for byte. For documents {@link parseBpmn} reads.
 */
export function exchangeNames(
  xml: string,
  exchange: (words: string) => string | undefined,
): string {
  const other = (written: string) => {
    const words = plain(written).replace(/\s+/g, " ").trim();
    const next = words === "" ? undefined : exchange(words);
    return next === undefined || next === words ? written : escaped(next);
  };
  const parts: string[] = [];
  let from = 0;
  for (const tag of xml.matchAll(TAG)) {
    const [whole, closes, , element, attributes = ""] = tag;
    const end = tag.index + whole.length;
    if (element === undefined || closes === "/") continue;
    parts.push(xml.slice(from, tag.index));
    parts.push(
      attributes === ""
        ? whole
        : whole.replace(attributes, () =>
            attributes.replace(NAME, (_, before: string, double?: string, single?: string) => {
              const written = double ?? single ?? "";
              return other(written) === written
                ? `${before}${double === undefined ? `'${written}'` : `"${written}"`}`
                : `${before}"${other(written)}"`;
            }),
          ),
    );
    from = end;
    if (whole.endsWith("/>") || (element !== "text" && element !== "documentation")) continue;
    const close = xml.indexOf("<", end);
    parts.push(other(xml.slice(end, close)));
    from = close;
  }
  return parts.join("") + xml.slice(from);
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
