import { DSL_RESERVED_WORDS, SOFT_KEYWORDS, SOFT_KEYWORDS_1_1 } from "@c4visual/model";
import { AstUtils, GrammarAST } from "langium";
import { expect, test } from "vitest";
import { reservedWords } from "../src/edit/rename.js";
import { C4visualGrammar } from "../src/generated/grammar.js";

/** The parser rule `name` of the grammar. */
function rule(name: string): GrammarAST.ParserRule {
  const found = C4visualGrammar().rules.find(
    (candidate) => GrammarAST.isParserRule(candidate) && candidate.name === name,
  );
  if (!GrammarAST.isParserRule(found)) throw new Error(`no parser rule ${name}`);
  return found;
}

/** The keywords written in a rule's definition, in grammar order. */
function keywordsOf(name: string): string[] {
  return AstUtils.streamAst(rule(name).definition)
    .filter(GrammarAST.isKeyword)
    .map((keyword) => keyword.value)
    .toArray();
}

test("the compiler-free reserved-word list follows every identifier keyword of the grammar", () => {
  expect([...DSL_RESERVED_WORDS].sort()).toEqual([...reservedWords()].sort());
});

test("the reserved-word list stays at spec 1.0: 57 words, none of them soft", () => {
  expect(DSL_RESERVED_WORDS).toHaveLength(57);
  expect(SOFT_KEYWORDS.filter((word) => reservedWords().has(word))).toEqual([]);
  // Every identifier keyword of the grammar is reserved or soft, never both.
  const keywords = new Set(
    AstUtils.streamAllContents(C4visualGrammar())
      .filter(GrammarAST.isKeyword)
      .map((keyword) => keyword.value)
      .filter((value) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)),
  );
  expect([...keywords].sort()).toEqual([...DSL_RESERVED_WORDS, ...SOFT_KEYWORDS].sort());
});

test("the grammar's Id rule is ID or exactly the soft keywords, in their order", () => {
  expect(keywordsOf("Id")).toEqual([...SOFT_KEYWORDS]);
  const spec15 = ["calls"];
  expect([...SOFT_KEYWORDS]).toEqual([...SOFT_KEYWORDS].sort());
  // `Value` takes every `Id`, and the 1.0 keywords that are values of the spec 1.1 sets.
  expect(keywordsOf("Value")).toEqual(["manual", "count", "site", "legalEntity"]);
});

test("the soft keywords are spec 1.1's, frozen, and the words spec 1.2, 1.3 and 1.4 add at once", () => {
  // The statement words of spec 1.2 (ADR-0042, "Soft keywords"); closed values such as `to`,
  // `current`, `date` and the dialect names are `Value`s and add no soft keyword (`from` already
  // is one since spec 1.1).
  const spec12 = [
    "column",
    "database",
    "datatype",
    "dbt",
    "dialect",
    "history",
    "holds",
    "landing",
    "loadsFrom",
    "maps",
    "schema",
    "surrogate",
    "table",
  ];
  // Spec 1.3 (value streams, ADR-0043).
  const spec13 = ["notTriggers", "stage", "triggers", "valueStream"];
  // Spec 1.4 (value stream targets, ADR-0043 update 2026-12-12).
  const spec14 = ["avoids", "expects", "guideline"];
  const spec15 = ["calls"];
  expect([...SOFT_KEYWORDS]).toEqual(
    [...SOFT_KEYWORDS_1_1, ...spec12, ...spec13, ...spec14, ...spec15].sort(),
  );
  expect(SOFT_KEYWORDS_1_1).toHaveLength(25);
  expect([...SOFT_KEYWORDS_1_1]).toEqual([...SOFT_KEYWORDS_1_1].sort());
});

test("only the Id rule calls the ID terminal: every id position is an Id", () => {
  const callers = C4visualGrammar()
    .rules.filter(GrammarAST.isParserRule)
    .filter((candidate) =>
      AstUtils.streamAst(candidate.definition)
        .filter(GrammarAST.isRuleCall)
        .some((call) => call.rule.ref?.name === "ID"),
    )
    .map((candidate) => candidate.name);
  expect(callers).toEqual(["Id"]);
});
