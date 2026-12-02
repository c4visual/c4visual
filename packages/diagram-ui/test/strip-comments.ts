// The one comment scanner of the source checks: the raw-colour checks of
// packages/diagram-ui (test/raw-colours.ts) and apps/web (test/raw-colours.ts) and diagram-ui's
// severity check (test/severity.test.tsx). A test helper of diagram-ui, exported as
// `@c4visual/diagram-ui/test/strip-comments`, so the app imports it from a package it depends on.
// It matched Babel's comment ranges on 601 files of apps/web.

/** Words after which a `/` starts a regular expression, not a division. */
const BEFORE_REGEX = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "instanceof",
  "yield",
  "await",
]);

const WORD = /[\w$]/;

/**
 * `source` with every comment blanked out: each comment character but a line break becomes a
 * space, so offsets and line numbers stay as they were. Strings, template literals (with their
 * `${…}` expressions) and regular expressions are kept and read past, so a `//` or `/*` inside
 * them starts no comment. `css` knows only `/* … *\/` comments: `//` in a URL is no comment there.
 */
export function stripComments(source: string, language: "script" | "css"): string {
  const out: string[] = [];
  const length = source.length;
  // One entry per open `${…}` of a template literal: the braces opened inside that expression.
  const templates: number[] = [];
  // Whether a `/` here would start a regular expression (no value before it).
  let regexAllowed = true;
  let i = 0;

  const keep = (end: number) => {
    out.push(source.slice(i, end));
    i = end;
  };
  const blank = (end: number) => {
    out.push(source.slice(i, end).replace(/[^\n]/g, " "));
    i = end;
  };
  /**
   * Keeps the template text from `start` up to its closing backtick or its next `${`, and returns
   * whether it stopped at a `${` (an expression follows, so a `/` there starts a regex).
   */
  const template = (start: number): boolean => {
    let j = start;
    while (j < length) {
      const c = source[j];
      if (c === "\\") j += 2;
      else if (c === "`") {
        keep(j + 1);
        return false;
      } else if (c === "$" && source[j + 1] === "{") {
        templates.push(0);
        keep(j + 2);
        return true;
      } else j++;
    }
    keep(length);
    return false;
  };

  while (i < length) {
    const c = source[i] as string;
    const next = source[i + 1];
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      blank(end < 0 ? length : end + 2);
      continue;
    }
    if (language === "css") {
      if (c === '"' || c === "'") keep(quoted(source, i));
      else keep(i + 1);
      continue;
    }
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      blank(end < 0 ? length : end);
    } else if (c === "'" && !regexAllowed && /[A-Za-z]/.test(source[i - 1] ?? "")) {
      // An apostrophe right after a letter is JSX text (`<p>it's done</p>`), no string: in code
      // a string never follows a name directly.
      keep(i + 1);
    } else if (c === '"' || c === "'") {
      keep(quoted(source, i));
      regexAllowed = false;
    } else if (c === "`") {
      regexAllowed = template(i + 1);
    } else if (c === "}" && templates.length > 0 && templates[templates.length - 1] === 0) {
      templates.pop();
      regexAllowed = template(i + 1);
    } else if (c === "<" && next === "/") {
      // A JSX closing tag (`</p>`, `</>`), not `<` before a regular expression.
      keep(i + 2);
      regexAllowed = false;
    } else if (c === "/" && regexAllowed) {
      keep(regex(source, i));
      regexAllowed = false;
    } else if (WORD.test(c)) {
      let end = i + 1;
      while (end < length && WORD.test(source[end] as string)) end++;
      regexAllowed = BEFORE_REGEX.has(source.slice(i, end));
      keep(end);
    } else {
      if (templates.length > 0) {
        const top = templates.length - 1;
        if (c === "{") templates[top] = (templates[top] as number) + 1;
        else if (c === "}") templates[top] = (templates[top] as number) - 1;
      }
      if (!/\s/.test(c)) regexAllowed = c !== ")" && c !== "]" && c !== "}";
      keep(i + 1);
    }
  }
  return out.join("");
}

/** The end of the string starting at `start` (its quote): after the closing quote or the line. */
function quoted(source: string, start: number): number {
  const quote = source[start];
  let j = start + 1;
  while (j < source.length) {
    const c = source[j];
    if (c === "\\") j += 2;
    else if (c === quote) return j + 1;
    else if (c === "\n") return j;
    else j++;
  }
  return source.length;
}

/** The end of the regular expression starting at `start` (its `/`), flags left to the caller. */
function regex(source: string, start: number): number {
  let inClass = false;
  let j = start + 1;
  while (j < source.length) {
    const c = source[j];
    if (c === "\\") j += 2;
    else if (c === "\n") return j;
    else if (inClass) {
      if (c === "]") inClass = false;
      j++;
    } else if (c === "[") {
      inClass = true;
      j++;
    } else if (c === "/") return j + 1;
    else j++;
  }
  return source.length;
}
