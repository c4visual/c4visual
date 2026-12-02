import { describe, expect, test } from "vitest";
import { inline, withoutTrailingNewlines } from "../src/render";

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
