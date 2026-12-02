// The literal writer: values (display names, descriptions, tags, paths) back to `.c4v` text, so
// that the value converter reads exactly the value again (spec §2).

import type { SnippetLine } from "./snippet.js";

/**
 * The `"…"` literal of a value; `convertString` of the result is the value. Line breaks become
 * `\n` (`\r\n` and `\r` count as one), `"` becomes `\"`. A backslash is doubled only where it
 * would otherwise start an escape or break the literal (before `"`, `\`, `n`, a line separator or
 * at the end), so `C:\temp` stays as people write it (unknown escapes are kept, spec §2).
 */
export function stringLiteral(value: string): string {
  const text = normalizeLineBreaks(value);
  let result = '"';
  for (let index = 0; index < text.length; index++) {
    const char = text[index] ?? "";
    if (char === "\\") {
      const next = text[index + 1];
      const escapes = next === undefined || /["\\n\n\u2028\u2029]/.test(next);
      result += escapes ? "\\\\" : "\\";
    } else if (char === '"') {
      result += '\\"';
    } else if (char === "\n") {
      result += "\\n";
    } else {
      result += char;
    }
  }
  return `${result}"`;
}

/**
 * The literal of a free text such as a description: a `"""` text block for a value with line
 * breaks, else a `"…"` string. The text block's lines and its closing delimiter sit one level
 * deeper than the statement (as in the example), so `convertTextBlock` reads the value again.
 * A value the text block cannot hold exactly (it contains `"""`, or a line ends with whitespace,
 * which the converter strips) is written as a string with `\n` escapes instead.
 */
export function textLiteral(value: string): readonly SnippetLine[] {
  const text = normalizeLineBreaks(value);
  const lines = text.split("\n");
  if (lines.length === 1 || text.includes('"""') || lines.some((line) => /\s$/.test(line))) {
    return [{ depth: 0, text: stringLiteral(text) }];
  }
  return [
    { depth: 0, text: '"""' },
    ...lines.map((line) => ({ depth: 1, text: line })),
    { depth: 1, text: '"""' },
  ];
}

function normalizeLineBreaks(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}
