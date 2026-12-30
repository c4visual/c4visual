/** A name, a word, the beginning or end of something, and what does not count. A text in round brackets is passed over by hand, for it may hold brackets itself. */
const TOKEN = /[\s\0]+|%[^\r\n]*|<<|>>|<[^<>]*>?|\/[^\s\0()<>[\]{}/%]*|[^\s\0()<>[\]{}/%]+|[\s\S]/y;

/** Behind the text in round brackets that begins at `at`. */
function behindText(text: string, at: number): number {
  let depth = 0;
  for (let here = at; here < text.length; here++) {
    const sign = text[here];
    if (sign === "\\") here++;
    else if (sign === "(") depth++;
    else if (sign === ")" && --depth === 0) return here + 1;
  }
  return text.length;
}

/**
 * The entries of a dictionary by their names, not those of one in it. A value stands there word by word with one space between, without comments, and with "()" for each
 * text. Of two with the same name the first one counts, as for pdf.js.
 */
export function valuesOf(text: string): Map<string, string> {
  const values = new Map<string, string>();
  let [depth, name]: [number, string | undefined] = [0, undefined];
  let value: string[] = [];
  const close = () => {
    if (name !== undefined && !values.has(name)) values.set(name, value.join(" "));
    [name, value] = [undefined, []];
  };
  for (let at = 0; at < text.length; ) {
    TOKEN.lastIndex = at;
    let token = TOKEN.exec(text)?.[0] ?? "";
    if (token === "(") {
      at = behindText(text, at);
      token = "()";
    } else at += Math.max(1, token.length);
    if (/^[\s\0%]/.test(token)) continue;
    if (depth === 0 && token !== "<<") break;
    if ((token === ">>" || token === "]") && --depth === 0) break;
    // A name behind a finished value, or the first one, begins an entry.
    if (depth === 1 && token.startsWith("/") && (name === undefined || value.length > 0)) {
      close();
      name = nameOf(token.slice(1));
    } else if (depth > 0) value.push(token);
    if (token === "<<" || token === "[") depth++;
  }
  close();
  return values;
}

/** A name as it is meant: any sign of it may be written as a number. */
export const nameOf = (name: string): string =>
  name.replace(/#([\da-f]{2})/gi, (_, code: string) =>
    String.fromCharCode(Number.parseInt(code, 16)),
  );
