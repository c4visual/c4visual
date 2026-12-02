import { readFileSync } from "node:fs";
import { SOFT_KEYWORDS } from "@c4visual/model";
import { AstUtils, GrammarAST } from "langium";
import { expect, test } from "vitest";
import { createC4visualServices } from "../src/index.js";

// The TextMate grammar for the VS Code extension, generated from the Langium grammar
// (`langium-config.json`, `languages[0].textMate`). Monarch stays the browser editor's
// highlighter; its keyword check is in `test/lsp-services.test.ts`.

interface TextMatePattern {
  readonly name?: string;
  readonly match?: string;
}

interface TextMateGrammar {
  readonly scopeName: string;
  readonly patterns: readonly TextMatePattern[];
}

const file = new URL("../src/generated/c4visual.tmLanguage.json", import.meta.url);
const text = readFileSync(file, "utf8");
const grammar = JSON.parse(text) as TextMateGrammar;

/** The words of the `keyword.control` pattern, a `\b(a|b|…)\b` alternation. */
function textMateKeywords(): string[] {
  const patterns = grammar.patterns.filter(
    (pattern) => pattern.name === "keyword.control.c4visual",
  );
  expect(patterns).toHaveLength(1);
  const alternation = /^\\b\(([A-Za-z|]+)\)\\b$/.exec(patterns[0]?.match ?? "");
  expect(alternation, patterns[0]?.match).not.toBeNull();
  return (alternation?.[1] ?? "").split("|");
}

/** The grammar's word keywords (punctuation such as `{` or `->` is not highlighted). */
function grammarKeywords(): string[] {
  const { C4visual } = createC4visualServices();
  return [
    ...new Set(
      AstUtils.streamAllContents(C4visual.Grammar)
        .filter(GrammarAST.isKeyword)
        .map((keyword) => keyword.value)
        .filter((value) => /^[A-Za-z]+$/.test(value)),
    ),
  ];
}

test("the TextMate grammar highlights exactly the grammar's keywords", () => {
  const keywords = textMateKeywords();
  expect(keywords.length).toBeGreaterThan(10);
  // The soft keywords (spec §2) only at a statement start: test/highlighting.test.ts.
  const soft = new Set<string>(SOFT_KEYWORDS);
  expect([...keywords].sort()).toEqual(
    grammarKeywords()
      .filter((word) => !soft.has(word))
      .sort(),
  );
});

test("the TextMate grammar is committed with LF line endings under source.c4visual", () => {
  expect(text).not.toContain("\r");
  expect(grammar.scopeName).toBe("source.c4visual");
});
