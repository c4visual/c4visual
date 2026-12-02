import { describe, expect, test } from "vitest";
import { block, inline, withoutTrailingNewlines } from "../src/render";

// Declared texts come from the workspace files, so a long run of white space or line breaks must
// cost linear time (CodeQL js/polynomial-redos): the former regexes took seconds on 200 000.

const LONG = 200_000;

function elapsedMs(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

describe("inline", () => {
  test("turns a run of white space with a line break into one space", () => {
    expect(inline("  one \r\n\t two\n\nthree  ")).toBe("one two three");
    expect(inline("a  \n b")).toBe("a b");
  });

  test("keeps white space without a line break as written", () => {
    expect(inline("a  \t b\rc")).toBe("a  \t b\rc");
  });

  test("takes linear time on a long run of white space without a line break", () => {
    const text = `a${" ".repeat(LONG)}b`;
    let result = "";
    expect(elapsedMs(() => (result = inline(text)))).toBeLessThan(1000);
    expect(result).toBe(text);
  });
});

describe("withoutTrailingNewlines", () => {
  test("drops the trailing line breaks only", () => {
    expect(withoutTrailingNewlines("a\n\nb\n\n\n")).toBe("a\n\nb");
    expect(withoutTrailingNewlines("a\r\n")).toBe("a\r");
    expect(withoutTrailingNewlines("\n\n")).toBe("");
    expect(withoutTrailingNewlines("")).toBe("");
  });

  test("takes linear time on many line breaks that do not end the text", () => {
    const text = `${"\n".repeat(LONG)}x`;
    let result = "";
    expect(elapsedMs(() => (result = withoutTrailingNewlines(text)))).toBeLessThan(1000);
    expect(result).toBe(text);
  });
});

// A declared text block is a paragraph of its chunk: a line that would open a block of its own
// (a heading, a fenced code block or an HTML block that runs past the paragraph) is escaped.
describe("block", () => {
  test("escapes a line that would start an ATX heading", () => {
    expect(block("Text\n  # Keine Überschrift")).toEqual(["Text", "  \\# Keine Überschrift", ""]);
  });

  test("escapes a setext underline, which would make the line above a heading", () => {
    expect(block("Titel\n===\nUntertitel\n  --- ")).toEqual([
      "Titel",
      "\\===",
      "Untertitel",
      "  \\---",
      "",
    ]);
    expect(block("Titel\n=\n-")).toEqual(["Titel", "\\=", "\\-", ""]);
  });

  test("escapes a code fence, which would run until a closing fence in a later chunk", () => {
    expect(block("Text\n```sql\nselect\n  ~~~\n````")).toEqual([
      "Text",
      "\\```sql",
      "select",
      "  \\~~~",
      "\\````",
      "",
    ]);
  });

  test("escapes a line that would start an HTML block, which runs until its end marker", () => {
    expect(block("Text\n<!-- offen\n<pre>")).toEqual(["Text", "\\<!-- offen", "\\<pre>", ""]);
  });

  test("keeps every other line as written", () => {
    const text =
      "Text mit # und === und ``` mitten drin\n- - -\n-- Kommentar\n==> Pfeil\n``inline``";
    expect(block(text)).toEqual([...text.split("\n"), ""]);
    expect(block("  \n ")).toEqual([]);
    expect(block(undefined)).toEqual([]);
  });
});
