import { describe, expect, test } from "vitest";
import { block, code, inline, withoutTrailingNewlines } from "../src/render";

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

/**
 * The content of the code span that opens at the start of `markdown`, read as CommonMark does
 * (0.31.2 §6.1): the span closes at the next backtick run of the opening run's length; one space
 * is stripped on each side when both are there and the content is not all spaces. `undefined`
 * when no span opens or it does not take the whole text.
 */
function codeSpanContent(markdown: string): string | undefined {
  let open = 0;
  while (markdown[open] === "`") open += 1;
  if (open === 0) return undefined;
  let index = open;
  while (index < markdown.length) {
    if (markdown[index] !== "`") {
      index += 1;
      continue;
    }
    const start = index;
    while (markdown[index] === "`") index += 1;
    if (index - start !== open) continue;
    if (index !== markdown.length) return undefined;
    const content = markdown.slice(open, start);
    const padded =
      content.length >= 2 &&
      content.startsWith(" ") &&
      content.endsWith(" ") &&
      content.trim() !== "";
    return padded ? content.slice(1, -1) : content;
  }
  return undefined;
}

// A code span holds workspace text (codes, datatypes, quoted physical names): its fence is longer
// than any backtick run inside, so no run closes the span early (#308).
describe("code", () => {
  test("text without a backtick stands in single backticks", () => {
    expect(code("data:kunde")).toBe("`data:kunde`");
    expect(code("f.net_amt")).toBe("`f.net_amt`");
    expect(code("  a\n b ")).toBe("`a b`");
    expect(code("")).toBe("``");
  });

  test("text with single backticks keeps the two-backtick fence with a space on both sides", () => {
    expect(code("a`b")).toBe("`` a`b ``");
    expect(code("`a`")).toBe("`` `a` ``");
    expect(code("f.`net amt`")).toBe("`` f.`net amt` ``");
    expect(code("`a` `b` `")).toBe("`` `a` `b` ` ``");
    expect(code("`")).toBe("`` ` ``");
  });

  test("a run of two backticks gets a three-backtick fence, a longer run a longer one", () => {
    expect(code("a``b")).toBe("``` a``b ```");
    expect(code("``")).toBe("``` `` ```");
    expect(code("a`b``c")).toBe("``` a`b``c ```");
    expect(code("a```b``c")).toBe("```` a```b``c ````");
    expect(code("`````")).toBe("`````` ````` ``````");
  });

  test("a Databricks column name with a backtick, quoted with the backtick doubled", () => {
    expect(code("f.`net``amt`")).toBe("``` f.`net``amt` ```");
    expect(codeSpanContent(code("f.`net``amt`"))).toBe("f.`net``amt`");
  });

  test("a CommonMark reader gets the text back", () => {
    const texts = [
      "data:kunde",
      "a b",
      "a`b",
      "`a`",
      "`",
      "``",
      "a``b",
      "`a``b`",
      "``a`b```c`",
      "f.`net``amt`",
      "`net```",
      "```sql",
      "a ` `` ``` ```` b",
      "WHERE `x``y` = 'a``b'",
    ];
    for (const text of texts) expect(codeSpanContent(code(text))).toBe(text);
  });

  test("the reader of this test closes a two-backtick span at a run of two inside", () => {
    expect(codeSpanContent("`` f.`net``amt` ``")).toBeUndefined();
  });

  test("takes linear time on a long text of backtick runs", () => {
    const text = "`` a".repeat(LONG / 4);
    let result = "";
    expect(elapsedMs(() => (result = code(text)))).toBeLessThan(1000);
    expect(result).toBe(`\`\`\` ${text} \`\`\``);
  });
});
