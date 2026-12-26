import { DSL_RESERVED_WORDS, SOFT_KEYWORDS, SOFT_KEYWORDS_BY_VERSION } from "@c4visual/model";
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
  expect([...SOFT_KEYWORDS]).toEqual([...SOFT_KEYWORDS].sort());
  // `Value` takes every `Id`, and the 1.0 keywords that are values of the spec 1.1 sets.
  expect(keywordsOf("Value")).toEqual(["manual", "count", "site", "legalEntity"]);
});

test("each spec version's soft keywords stay as released, and together they are the list", () => {
  // Written out by hand: a changed word of a released version must fail here. Closed values of
  // spec 1.2 such as `to`, `current`, `date` and the dialect names are `Value`s and no soft keywords.
  expect(SOFT_KEYWORDS_BY_VERSION).toEqual({
    "1.1": [
      "aggregation",
      "aliases",
      "by",
      "caveat",
      "direction",
      "field",
      "formula",
      "from",
      "grain",
      "in",
      "measure",
      "measures",
      "not",
      "overTime",
      "question",
      "recipients",
      "references",
      "report",
      "snapshot",
      "target",
      "time",
      "type",
      "unit",
      "value",
      "where",
    ],
    "1.2": [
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
    ],
    "1.3": ["notTriggers", "stage", "triggers", "valueStream"],
    "1.4": ["avoids", "expects", "guideline"],
    "1.5": ["calls"],
    "1.6": ["describes", "document", "file"],
  });
  expect(SOFT_KEYWORDS).toHaveLength(new Set(SOFT_KEYWORDS).size);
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
