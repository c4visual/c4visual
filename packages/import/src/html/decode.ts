// The characters of a page: by its mark, by what the server said, by what the page says, else UTF-8 or the Windows alphabet of old.

/** How far into a page a browser looks for what it says of itself. */
const LOOKED_AT = 2048;

export function decodeHtml(bytes: Uint8Array, said?: string): string {
  const marked = markOf(bytes);
  if (marked !== undefined) return new TextDecoder(marked).decode(bytes);
  const own = alphabetIn(new TextDecoder("latin1").decode(bytes.subarray(0, LOOKED_AT)));
  // Read as single bytes, a page cannot say truly that it has two for each character.
  for (const label of [said, own !== undefined && /^utf-?16/i.test(own) ? "utf-8" : own]) {
    if (label === undefined) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // A name nobody knows says nothing.
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** By an XML declaration or a `meta` element; one in a comment, a program or the text of another `meta` says nothing. */
function alphabetIn(start: string): string | undefined {
  const xml = /^\s*<\?xml\s[^>]*?encoding\s*=\s*["']([\w:.-]{1,40})/i.exec(start)?.[1];
  if (xml !== undefined) return xml;
  const plain = start
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style|title)\b[\s\S]*?(?:<\/\1|$)/gi, "");
  for (const [tag] of plain.matchAll(/<meta\s[^>]*/gi)) {
    const isType = /\shttp-equiv\s*=\s*["']?\s*content-type/i.test(tag);
    const where = isType
      ? tag
      : tag.replace(/"[^"]*"|'[^']*'/g, (text) => (/\s/.test(text) ? '""' : text));
    const name = /(?:^|[\s;"'])charset\s*=\s*["']?\s*([\w:.-]{1,40})/i.exec(where)?.[1];
    if (name !== undefined) return name;
  }
  return undefined;
}

function markOf([a, b, c]: Uint8Array): string | undefined {
  if (a === 0xef && b === 0xbb && c === 0xbf) return "utf-8";
  if (a === 0xfe && b === 0xff) return "utf-16be";
  return a === 0xff && b === 0xfe ? "utf-16le" : undefined;
}
