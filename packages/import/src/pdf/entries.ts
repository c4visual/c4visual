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

/** The entries anybody asks for. A dictionary may have hundreds of thousands of others. */
const ASKED: ReadonlySet<string> = new Set([
  ...["Contents", "Resources", "Parent", "XObject", "Subtype", "Filter", "Length", "Of"],
]);

/**
 * The {@link ASKED} entries of a dictionary by their names, not those of one in it. A value stands there word by word with one space between, without comments, and with "()" for each
 * text. Of two with the same name the first one counts, as for pdf.js.
 */
export function valuesOf(text: string): Map<string, string> {
  const values = new Map<string, string>();
  /** What was begun and not ended, the innermost last. */
  const open: string[] = [];
  let name: string | undefined;
  /** `undefined`: of an entry nobody asks for. */
  let value: string[] | undefined;
  let hasValue = true;
  const close = () => {
    if (name !== undefined && value !== undefined) values.set(name, value.join(" "));
  };
  for (let at = 0; at < text.length; ) {
    TOKEN.lastIndex = at;
    let token = TOKEN.exec(text)?.[0] ?? "";
    if (token === "(") {
      at = behindText(text, at);
      token = "()";
    } else at += Math.max(1, token.length);
    if (/^[\s\0%]/.test(token)) continue;
    // A text in numbers.
    if (/^<(?!<)/.test(token)) token = "()";
    if (open.length === 0 && token !== "<<") break;
    // One that ends nothing is a slip of the program that wrote it.
    if (token === "]" && open.at(-1) !== "[") continue;
    if (token === ">>") while (open.at(-1) === "[") open.pop();
    if (token === ">>" || token === "]") {
      open.pop();
      if (open.length === 0) break;
    }
    // A name behind a finished value, or the first one, begins an entry.
    if (open.length === 1 && token.startsWith("/") && hasValue) {
      close();
      name = nameOf(token.slice(1));
      value = ASKED.has(name) && !values.has(name) ? [] : undefined;
      hasValue = false;
    } else {
      value?.push(token);
      hasValue = true;
    }
    if (token === "<<" || token === "[") open.push(token);
  }
  close();
  return values;
}

/** The words of any one object, as those of a value. */
export const wordsOf = (text: string): string => valuesOf(`<< /Of ${text} >>`).get("Of") ?? "";

/** A name as it is meant: any sign of it may be written as a number. */
export const nameOf = (name: string): string =>
  name.replace(/#([\da-f]{2})/gi, (_, code: string) =>
    String.fromCharCode(Number.parseInt(code, 16)),
  );
