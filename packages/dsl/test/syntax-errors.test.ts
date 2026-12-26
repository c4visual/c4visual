import { SOFT_KEYWORDS } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  type Diagnostic,
  isSyntaxError,
  type LinkedWorkspace,
  linkWorkspace,
  NESTED_TOO_DEEP,
  PARENTHESES_TOO_DEEP,
  parseSource,
  RESERVED_WORD_AS_ID,
  SYNTAX_ERROR,
  syntaxDiagnostics,
  UNKNOWN_CHARACTER,
  UNREADABLE_FILE,
} from "../src/index.js";
import { parse, services } from "./helpers.js";
import { fileOf, link } from "./link-helpers.js";

/** `found` and `expected` of each diagnostic, with the start position as `line:character`. */
function summary(text: string): [string, string, string][] {
  return parse(text).diagnostics.map((diagnostic) => [
    `${diagnostic.source.range.start.line}:${diagnostic.source.range.start.character}`,
    String(diagnostic.params.found),
    String(diagnostic.params.expected),
  ]);
}

/** Code, start (`line:character`), `found` and `suggestion` of each diagnostic. */
function unknown(text: string): [string, string, string, string | undefined][] {
  return parse(text).diagnostics.map((diagnostic) => [
    diagnostic.code,
    `${diagnostic.source.range.start.line}:${diagnostic.source.range.start.character}`,
    String(diagnostic.params.found),
    diagnostic.params.suggestion as string | undefined,
  ]);
}

const TOP_LEVEL =
  "'company', 'actor', 'system', 'masterData', 'transactionData', 'interface', 'capability', " +
  "'zone', 'asset', 'document', 'schema', 'valueStream', 'department', 'propertyScale', EOF";

const COMMON = "'description', 'tags', 'url', 'properties'";
/** The target statements of a value stream and a stage (spec 1.4). */
const TARGET = "'expects', 'avoids', 'guideline'";

describe("C4V-SYN-001 (spec §15)", () => {
  test("a parser error has code, severity, params and source", () => {
    const [diagnostic, ...rest] = parse(`actor kunde {}`).diagnostics;
    expect(rest).toEqual([]);
    expect(diagnostic).toEqual({
      code: SYNTAX_ERROR,
      severity: "error",
      params: { found: "{", expected: "STRING" },
      source: {
        file: "test.c4v",
        range: { start: { line: 0, character: 12 }, end: { line: 0, character: 13 } },
      },
    } satisfies Diagnostic);
  });

  test("an unclosed comment is a syntax error at its opening characters", () => {
    expect(parse(`actor a "A" /* unclosed`).diagnostics[0]).toEqual({
      code: SYNTAX_ERROR,
      severity: "error",
      params: { found: "/*", expected: TOP_LEVEL },
      source: {
        file: "test.c4v",
        range: { start: { line: 0, character: 12 }, end: { line: 0, character: 14 } },
      },
    } satisfies Diagnostic);
  });

  test("an unclosed string expects what the parser expected at the next token", () => {
    // The parser stops at the next token: the same `expected` as its error there.
    expect(summary(`system s "S {}`)).toEqual([
      ["0:9", '"', "STRING"],
      ["0:10", "S", "STRING"],
    ]);
    expect(summary(`system s "S" { app a "A" { "`)).toEqual([
      ["0:19", "a", "'->'"],
      ["0:26", "EOF", `'technology', ${COMMON}, '}'`],
      ["0:27", '"', `'technology', ${COMMON}, '}'`],
    ]);
    // The parser accepts the next token, or the file ends: what it accepts there.
    expect(summary(`actor a "A"\n"`)).toEqual([["1:0", '"', TOP_LEVEL]]);
  });

  test("params are exactly found and expected, never empty (packages/i18n diagnosticParams)", () => {
    const broken = [
      `actor kunde {}`,
      `system s "S {}\nactor a "A"`,
      `zone z "Z" {\n  level 2\n`,
      `sytem erp "ERP" {}`,
      `department d "D" { local }`,
      `actor a "A" /* unclosed`,
    ];
    for (const text of broken) {
      const diagnostics = parse(text).diagnostics;
      expect(diagnostics.length, text).toBeGreaterThan(0);
      for (const { code, params } of diagnostics) {
        expect(code, text).toBe(SYNTAX_ERROR);
        expect(Object.keys(params).sort(), text).toEqual(["expected", "found"]);
        expect(params.found, text).not.toBe("");
        expect(params.expected, text).not.toBe("");
      }
    }
  });

  test("a missing closing brace is reported after the last token, found EOF", () => {
    const [diagnostic] = parse(`zone z "Z" {\n  level 2\n`).diagnostics;
    expect(diagnostic?.params.found).toBe("EOF");
    expect(diagnostic?.source.range).toEqual({
      start: { line: 1, character: 9 },
      end: { line: 1, character: 9 },
    });
  });

  test("expected lists the statements allowed in the block", () => {
    expect(summary(`zone z "Z" {\n  owner it\n}`)).toEqual([
      ["1:2", "owner", "'site', 'level', 'description', 'tags', 'url', 'properties', '}'"],
    ]);
  });

  test.each([
    [
      "department",
      `department d "D" {\n  owner it\n}`,
      "1:2",
      `'role', 'local', 'process', 'measure', 'report', 'document', 'partOf', 'sites', 'uses', ${COMMON}, '}'`,
    ],
    [
      "department contribution",
      `department d {\n  owner it\n}`,
      "1:2",
      `'role', 'local', 'process', 'measure', 'report', 'document', 'partOf', 'sites', 'uses', ${COMMON}, '}'`,
    ],
    [
      "role",
      `department d "D" { role r "R" { owner it } }`,
      "0:32",
      `'count', 'uses', ${COMMON}, '}'`,
    ],
    [
      "process",
      `department d "D" { process p "P" { owner it } }`,
      "0:35",
      `'lane', 'step', 'category', 'bpmn', 'capabilities', 'stage', 'triggers', 'notTriggers', ${COMMON}, '}'`,
    ],
    [
      "step",
      `department d "D" { process p "P" { step s "S" { owner it } } }`,
      "0:48",
      `'system', 'reads', 'writes', 'via', 'role', 'manual', 'calls', ${COMMON}, '}'`,
    ],
    [
      "measure",
      `department d "D" { measure m "M" { owner it } }`,
      "0:35",
      `'unit', 'direction', 'target', 'aliases', 'caveat', 'question', 'from', 'aggregation', 'time', 'overTime', 'by', 'where', 'formula', ${COMMON}, '}'`,
    ],
    [
      "report",
      `department d "D" { report r "R" { owner it } }`,
      "0:34",
      `'system', 'measures', 'recipients', 'trigger', 'aliases', ${COMMON}, '}'`,
    ],
    // Fields (spec 1.1): in a group, at object level and in transaction data.
    [
      "transactionData",
      `transactionData t "T" { owner it }`,
      "0:24",
      `'field', 'origin', 'grain', 'partOf', 'snapshot', 'aliases', 'caveat', ${COMMON}, '}'`,
    ],
    [
      "field",
      `transactionData t "T" { field f "F" { owner it } }`,
      "0:38",
      `'key', 'type', 'unit', 'value', 'references', 'aliases', 'caveat', ${COMMON}, '}'`,
    ],
  ])("expected lists the statements allowed in a %s block", (_, text, start, expected) => {
    expect(summary(text)).toEqual([[start, "owner", expected]]);
  });

  test("expected lists the alternatives of local and lane", () => {
    expect(summary(`department d "D" { local }`)).toEqual([
      ["0:25", "}", "'system', 'interface', 'masterData', 'transactionData'"],
    ]);
    expect(summary(`department d "D" { process p "P" { lane L {} } }`)[0]).toEqual([
      "0:43",
      "}",
      "'role', 'actor', 'department'",
    ]);
    expect(summary(`department d "D" { process p "P" { lane L { role a role b } } }`)[0]).toEqual([
      "0:51",
      "role",
      "'}'",
    ]);
    expect(summary(`department d "D" { process p "P" { step {} } }`)).toEqual([
      ["0:40", "{", "ID, STRING"],
    ]);
  });

  test("a measure lives only in a department block, never `local` (spec 1.1)", () => {
    expect(summary(`measure m "M" {}`)[0]).toEqual(["0:0", "measure", TOP_LEVEL]);
    expect(summary(`department d "D" { local measure m "M" }`)[0]).toEqual([
      "0:25",
      "measure",
      "'system', 'interface', 'masterData', 'transactionData'",
    ]);
    expect(summary(`department d "D" { process p "P" { measure m "M" } }`)[0]?.[1]).toBe("measure");
    expect(summary(`department d "D" { measure m }`)).toEqual([["0:29", "}", "STRING"]]);
  });

  test("expected lists the statements allowed in a group block, `field` first (spec 1.1)", () => {
    // Not `owner`: error recovery would end the group there for the object's own `owner`.
    expect(summary(`masterData m "M" { group g "G" { origin it } }`)).toEqual([
      [
        "0:33",
        "origin",
        `'field', 'leading', 'maintainedBy', 'consumers', 'attributes', ${COMMON}, '}'`,
      ],
    ]);
  });

  test("expected lists `field`, `aliases` and `caveat` at a masterData object's level (spec 1.1)", () => {
    expect(summary(`masterData m "M" { origin it }`)).toEqual([
      [
        "0:19",
        "origin",
        `'group', 'field', 'key', 'owner', 'leading', 'maintainedBy', 'consumers', 'attributes', 'aliases', 'caveat', ${COMMON}, '}'`,
      ],
    ]);
  });

  test("a field's attributes (spec 1.1): `key` is a flag, `value` needs its code, `unit` one value", () => {
    // The object's `key "…"` label is no field statement: the flag takes no text.
    expect(summary(`transactionData t "T" { field f "F" { key "K" } }`)[0]?.slice(0, 2)).toEqual([
      "0:42",
      '"K"',
    ]);
    expect(summary(`transactionData t "T" { field f "F" { value } }`)).toEqual([
      ["0:44", "}", "STRING"],
    ]);
    expect(summary(`transactionData t "T" { field f "F" { unit } }`)).toEqual([
      ["0:43", "}", "STRING, ID"],
    ]);
    expect(summary(`masterData m "M" { group g "G" { type text } }`)[0]?.[1]).toBe("type");
  });

  test("a report lives only in a department block, never `local` (spec 1.1)", () => {
    expect(summary(`report r "R" {}`)[0]).toEqual(["0:0", "report", TOP_LEVEL]);
    expect(summary(`department d "D" { local report r "R" }`)[0]).toEqual([
      "0:25",
      "report",
      "'system', 'interface', 'masterData', 'transactionData'",
    ]);
    expect(summary(`department d "D" { measure m "M" { report r "R" } }`)[0]?.[1]).toBe("report");
    expect(summary(`department d "D" { report r }`)).toEqual([["0:28", "}", "STRING"]]);
  });

  test("a schema is a top-level declaration, never in a department block or `local` (spec 1.2)", () => {
    expect(summary(`department d "D" { local schema s "S" {} }`)[0]).toEqual([
      "0:25",
      "schema",
      "'system', 'interface', 'masterData', 'transactionData'",
    ]);
    expect(summary(`department d "D" { schema s "S" {} }`)[0]?.[1]).toBe("schema");
    // In a system block `schema` is an id (a relationship's endpoint), so its id is the error.
    expect(summary(`system s "S" { schema x "X" {} }`)[0]?.[1]).toBe("x");
    expect(summary(`schema s {}`)).toEqual([["0:9", "{", "STRING"]]);
  });

  test("a value stream is a top-level declaration, its stages only inside it (spec 1.3)", () => {
    expect(summary(`department d "D" { local valueStream v "V" {} }`)[0]).toEqual([
      "0:25",
      "valueStream",
      "'system', 'interface', 'masterData', 'transactionData'",
    ]);
    expect(summary(`department d "D" { valueStream v "V" {} }`)[0]?.[1]).toBe("valueStream");
    expect(summary(`valueStream v {}`)).toEqual([["0:14", "{", "STRING"]]);
    // Inside a value stream only stages, the targets (spec 1.4) and the common attributes; a
    // stage has no stages.
    expect(summary(`valueStream v "V" { owner it }`)).toEqual([
      ["0:20", "owner", `'stage', ${TARGET}, ${COMMON}, '}'`],
    ]);
    expect(summary(`valueStream v "V" { stage a "A" { stage b "B" } }`)[0]).toEqual([
      "0:34",
      "stage",
      `${TARGET}, ${COMMON}, '}'`,
    ]);
    // In a process `stage` takes a reference, never a display name.
    expect(summary(`department d "D" { process p "P" { stage a "A" } }`)[0]?.[1]).toBe('"A"');
  });

  test("a target names a category or a system list (spec 1.4)", () => {
    expect(summary(`valueStream v "V" { expects erp }`)).toEqual([
      ["0:28", "erp", "'category', 'system'"],
    ]);
    expect(summary(`valueStream v "V" { stage a "A" { avoids category } }`)[0]?.[1]).toBe("}");
    expect(summary(`valueStream v "V" { guideline leitlinie }`)[0]?.[1]).toBe("leitlinie");
    expect(
      summary(`valueStream v "V" { expects category erp, crm avoids system excel guideline "G" }`),
    ).toEqual([]);
  });

  test("expected lists the statements of a schema, a table and a column block (spec 1.2)", () => {
    expect(summary(`schema s "S" { owner it }`)).toEqual([
      [
        "0:15",
        "owner",
        `'table', 'system', 'database', 'landing', 'dialect', 'caveat', ${COMMON}, '}'`,
      ],
    ]);
    expect(summary(`schema s "S" { table t "T" { owner it } }`)).toEqual([
      ["0:29", "owner", `'column', 'holds', 'kind', 'loadsFrom', 'dbt', 'caveat', ${COMMON}, '}'`],
    ]);
    expect(summary(`schema s "S" { table t "T" { column c "C" { owner it } } }`)).toEqual([
      [
        "0:44",
        "owner",
        `'key', 'datatype', 'maps', 'references', 'surrogate', 'history', 'caveat', ${COMMON}, '}'`,
      ],
    ]);
    expect(summary(`schema s "S" { landing "BIDW" }`)).toEqual([["0:30", "}", "STRING"]]);
  });

  test("`holds`, `maps` and `datatype` need their argument (spec 1.2)", () => {
    // `holds` takes data by reference or the keyword `site` or `legalEntity`.
    expect(summary(`schema s "S" { table t "T" { holds } }`)).toEqual([
      ["0:35", "}", "ID, 'site', 'legalEntity'"],
    ]);
    expect(summary(`schema s "S" { table t "T" { holds company } }`)[0]?.[1]).toBe("company");
    expect(summary(`schema s "S" { table t "T" { column c "C" { maps } } }`)).toEqual([
      ["0:49", "}", "ID"],
    ]);
    expect(summary(`schema s "S" { table t "T" { column c "C" { datatype } } }`)).toEqual([
      ["0:53", "}", "STRING"],
    ]);
    // `key` on a column is a flag: `key "Nummer"` is no column statement.
    expect(summary(`schema s "S" { table t "T" { column c "C" { key "Nr" } } }`)[0]?.[1]).toBe(
      '"Nr"',
    );
  });

  test("`references`, `history` and a table's `kind` need their argument (spec 1.2)", () => {
    expect(summary(`schema s "S" { table t "T" { column c "C" { references } } }`)).toEqual([
      ["0:55", "}", "ID"],
    ]);
    // Their values are `Value`s, so the expected tokens are the `Value` rule's.
    const VALUE = "ID, 'manual', 'count', 'site', 'legalEntity'";
    expect(summary(`schema s "S" { table t "T" { column c "C" { history } } }`)).toEqual([
      ["0:52", "}", VALUE],
    ]);
    expect(summary(`schema s "S" { table t "T" { kind } }`)).toEqual([["0:34", "}", VALUE]]);
    // `surrogate` is a flag: `surrogate "SK"` is no column statement.
    expect(
      summary(`schema s "S" { table t "T" { column c "C" { surrogate "SK" } } }`)[0]?.[1],
    ).toBe('"SK"');
  });

  test("`loadsFrom`, `dbt` and `caveat` need their argument (spec 1.2)", () => {
    expect(summary(`schema s "S" { table t "T" { loadsFrom } }`)).toEqual([["0:39", "}", "ID"]]);
    expect(summary(`schema s "S" { table t "T" { loadsFrom a, } }`)).toEqual([["0:42", "}", "ID"]]);
    expect(summary(`schema s "S" { table t "T" { dbt } }`)).toEqual([["0:33", "}", "STRING"]]);
    expect(summary(`schema s "S" { caveat }`)).toEqual([["0:22", "}", "STRING"]]);
    // `dbt` takes a string: an identifier is no dbt name.
    expect(summary(`schema s "S" { table t "T" { dbt fct } }`)[0]?.[1]).toBe("fct");
  });

  test("expected lists the top-level declarations after a stray token", () => {
    expect(summary(`sytem erp "ERP" {}`)).toEqual([["0:0", "sytem", TOP_LEVEL]]);
    expect(summary(`actor a "A"\n}`)).toEqual([["1:0", "}", TOP_LEVEL]]);
  });

  test("expected lists keywords quoted and terminals by name", () => {
    expect(summary(`interface i a -> b "I" { trigger }`)).toEqual([
      // The soft keywords count as ID (spec §2); the 1.0 keywords `Value` accepts stay named.
      ["0:33", "}", "'schedule', ID, 'manual', 'count', 'site', 'legalEntity'"],
    ]);
    expect(summary(`system s "S" { app db }`)).toEqual([["0:19", "db", "'->'"]]);
  });

  test("parsing recovers, so later declarations survive an error", () => {
    const result = parse(`system erp "ERP" { owner }\nsystem crm "CRM" {}\nfoo\nactor a "A"`);
    expect(
      result.ast.declarations.map((declaration) =>
        "name" in declaration ? declaration.name : undefined,
      ),
    ).toEqual(["erp", "crm", "a"]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.params.found)).toEqual(["}", "foo"]);
  });

  test("diagnostics are sorted by position", () => {
    const starts = parse(`actor a {}\nactor b § "B"\nactor c "C" {`).diagnostics.map(
      (diagnostic) => diagnostic.source.range.start,
    );
    expect(starts.length).toBeGreaterThan(1);
    const sorted = [...starts].sort((a, b) => a.line - b.line || a.character - b.character);
    expect(starts).toEqual(sorted);
  });

  test("syntaxDiagnostics maps a Langium parse result", () => {
    const text = `actor kunde {}`;
    const parseResult = services.parser.LangiumParser.parse(text);
    const diagnostics = syntaxDiagnostics(services.parser, parseResult, "catalog/actors.c4v", text);
    expect(diagnostics.map((diagnostic) => [diagnostic.source.file, diagnostic.params])).toEqual([
      ["catalog/actors.c4v", { found: "{", expected: "STRING" }],
    ]);
  });
});

describe("C4V-SYN-003 (spec §15)", () => {
  test("an unknown character has code, severity, found and source", () => {
    expect(parse(`actor a "A" §`).diagnostics).toEqual([
      {
        code: UNKNOWN_CHARACTER,
        severity: "error",
        params: { found: "§" },
        source: {
          file: "test.c4v",
          range: { start: { line: 0, character: 12 }, end: { line: 0, character: 13 } },
        },
      },
    ] satisfies Diagnostic[]);
    expect(unknown(`department d "D" {\n  uses erp;\n}`)).toEqual([
      [UNKNOWN_CHARACTER, "1:10", ";", undefined],
    ]);
    expect(unknown(`§ /* comment */ actor a "A"`)).toEqual([
      [UNKNOWN_CHARACTER, "0:0", "§", undefined],
    ]);
  });

  test("an umlaut in an id suggests the transliterated id, once for the word", () => {
    expect(parse(`system stückliste "Stückliste" {}`).diagnostics).toEqual([
      {
        code: UNKNOWN_CHARACTER,
        severity: "error",
        params: { found: "ü", suggestion: "stueckliste" },
        source: {
          file: "test.c4v",
          range: { start: { line: 0, character: 9 }, end: { line: 0, character: 10 } },
        },
      },
    ] satisfies Diagnostic[]);
    // No C4V-SYN-001 at the rest of the word (`ckliste`, where the parser expected the name).
    expect(unknown(`system über "Über" {}`)).toEqual([[UNKNOWN_CHARACTER, "0:7", "ü", "ueber"]]);
    expect(unknown(`system maß "Maß" {}`)).toEqual([[UNKNOWN_CHARACTER, "0:9", "ß", "mass"]]);
    expect(unknown(`actor a "A" grün`)).toEqual([[UNKNOWN_CHARACTER, "0:14", "ü", "gruen"]]);
  });

  test("every unknown letter of a word suggests the whole word, keeping its case", () => {
    expect(unknown(`system Müllerstraße "M" {}`)).toEqual([
      [UNKNOWN_CHARACTER, "0:8", "ü", "Muellerstrasse"],
      [UNKNOWN_CHARACTER, "0:17", "ß", "Muellerstrasse"],
    ]);
    expect(unknown(`system süß "S" {}`)).toEqual([[UNKNOWN_CHARACTER, "0:8", "üß", "suess"]]);
    expect(unknown(`system café "C" {}`)).toEqual([[UNKNOWN_CHARACTER, "0:10", "é", "cafe"]]);
  });

  test("a reference suggests its segment; errors outside the word stay", () => {
    expect(unknown(`department d "D" {\n  uses erp.bär\n}`)).toEqual([
      [UNKNOWN_CHARACTER, "1:12", "ä", "baer"],
    ]);
    // `bär` lexes as `b`, `r`: the parser reads `r` as a relationship and fails at `}`.
    expect(unknown(`system s "S" { owner bär }`)).toEqual([
      [UNKNOWN_CHARACTER, "0:22", "ä", "baer"],
      [SYNTAX_ERROR, "0:25", "}", undefined],
    ]);
  });

  test("no suggestion for other characters, letters without an ASCII form or a keyword", () => {
    expect(unknown(`actor a "A" §§`)).toEqual([[UNKNOWN_CHARACTER, "0:12", "§§", undefined]]);
    expect(unknown(`system s 'S' {}`)).toEqual([
      [UNKNOWN_CHARACTER, "0:9", "'", undefined],
      [SYNTAX_ERROR, "0:10", "S", undefined],
      [UNKNOWN_CHARACTER, "0:11", "'", undefined],
    ]);
    expect(unknown(`actor 日本 "N"`)[0]).toEqual([UNKNOWN_CHARACTER, "0:6", "日本", undefined]);
    // `rôle` → `role`, a keyword: no id, and the parser's error at `le` stays.
    expect(unknown(`actor rôle "R"`)).toEqual([
      [UNKNOWN_CHARACTER, "0:7", "ô", undefined],
      [SYNTAX_ERROR, "0:8", "le", undefined],
    ]);
    // A word starting with a digit is no id.
    expect(unknown(`actor 3dü "D"`)).toContainEqual([UNKNOWN_CHARACTER, "0:8", "ü", undefined]);
  });

  test("letters outside the BMP count as one character of the word", () => {
    // Deseret 𐐀 has no ASCII form, so there is no suggestion.
    expect(unknown(`actor a𐐀ü "A"`)).toEqual([[UNKNOWN_CHARACTER, "0:7", "𐐀ü", undefined]]);
    // A compatibility form outside the BMP reads as its plain letter (NFKC): 𝒜 is A.
    expect(unknown(`actor a𝒜ü "A"`)).toEqual([[UNKNOWN_CHARACTER, "0:7", "𝒜ü", "aAue"]]);
  });

  test("unknown characters inside strings and comments are fine", () => {
    expect(parse(`actor a "Stückliste §;" // Grüße\n/* Maß */`).diagnostics).toEqual([]);
  });

  test("params are found and at most suggestion (packages/i18n diagnosticParams)", () => {
    for (const text of [`§`, `actor a "A" §`, `actor stück "S"`, `actor a "A" grün`]) {
      const diagnostics = parse(text).diagnostics.filter(({ code }) => code === UNKNOWN_CHARACTER);
      expect(diagnostics.length, text).toBeGreaterThan(0);
      for (const { params } of diagnostics) {
        expect(
          Object.keys(params).filter((key) => key !== "suggestion"),
          text,
        ).toEqual(["found"]);
        expect(params.found, text).not.toBe("");
      }
    }
  });

  test("all six partial-tree codes are syntax errors, other codes are not", () => {
    expect(
      [
        SYNTAX_ERROR,
        UNKNOWN_CHARACTER,
        RESERVED_WORD_AS_ID,
        NESTED_TOO_DEEP,
        UNREADABLE_FILE,
        PARENTHESES_TOO_DEEP,
      ].map(isSyntaxError),
    ).toEqual([true, true, true, true, true, true]);
    expect(["C4V-SYN-002", "C4V-REF-001"].map(isSyntaxError)).toEqual([false, false]);
  });
});

describe("C4V-SYN-004 (spec §15)", () => {
  /** Code, start (`line:character`) and `found` of each diagnostic. */
  function codes(text: string): [string, string, string][] {
    return parse(text).diagnostics.map((diagnostic) => [
      diagnostic.code,
      `${diagnostic.source.range.start.line}:${diagnostic.source.range.start.character}`,
      String(diagnostic.params.found),
    ]);
  }

  test("a keyword as a declaration's id has code, severity, found and source", () => {
    const [diagnostic, ...rest] = parse(`masterData vendor "Vendor master" {\n}`).diagnostics;
    expect(rest).toEqual([]);
    expect(diagnostic).toEqual({
      code: RESERVED_WORD_AS_ID,
      severity: "error",
      params: { found: "vendor", example: "vendor_id" },
      source: {
        file: "test.c4v",
        range: { start: { line: 0, character: 11 }, end: { line: 0, character: 17 } },
      },
    } satisfies Diagnostic);
  });

  test.each([
    ["an actor", `actor role "R"`, "0:6", "role"],
    ["a module", `system erp "ERP" {\n  module key "K"\n}`, "1:9", "key"],
    ["a step", `department it "IT" { process p "P" { step group "G" } }`, "0:42", "group"],
    ["a reference", `department it "IT" {\n  uses vendor\n}`, "1:7", "vendor"],
    ["a later list item", `department it "IT" { uses erp, asset }`, "0:31", "asset"],
    ["a path segment", `department it "IT" { uses erp.module }`, "0:30", "module"],
    ["an owner", `system erp "ERP" {\n  owner site\n}`, "1:8", "site"],
    ["a value", `system erp "ERP" { category process }`, "0:28", "process"],
    ["the soft keyword as an id", `actor manual "M"`, "0:6", "manual"],
  ])("a keyword where only an ID fits: %s", (_, text, start, found) => {
    expect(codes(text)[0]).toEqual([RESERVED_WORD_AS_ID, start, found]);
  });

  test("a keyword as a properties key is reported once, the follow-up errors stay C4V-SYN-001", () => {
    const found = codes(`system erp "ERP" {\n  properties { owner "Max" }\n}`);
    expect(found[0]).toEqual([RESERVED_WORD_AS_ID, "1:15", "owner"]);
    expect(found.slice(1).map(([code]) => code)).toEqual([SYNTAX_ERROR, SYNTAX_ERROR]);
    // Quoted, the key is fine.
    expect(parse(`system erp "ERP" {\n  properties { "owner" "Max" }\n}`).diagnostics).toEqual([]);
  });

  // A keyword that starts a new line follows an unfinished statement (the state while typing):
  // the id or value is missing, the keyword is not meant as one.
  test.each([
    ["a lone declaration keyword", `system\nmasterData material "M" {}`, "1:0", "masterData"],
    ["a lone statement", `system erp "ERP" {\n  owner\n  category core\n}`, "2:2", "category"],
    ["a lone list", `department it "IT" {\n  uses\n  role admin "Admin"\n}`, "2:2", "role"],
    ["an open list", `department it "IT" {\n  uses erp,\n  role admin "A"\n}`, "2:2", "role"],
  ])(
    "a keyword on the next line after a forgotten id is C4V-SYN-001: %s",
    (_, text, start, found) => {
      const [diagnostic] = parse(text).diagnostics;
      expect(codes(text)[0]).toEqual([SYNTAX_ERROR, start, found]);
      expect(diagnostic?.params).toEqual({ found, expected: "ID" });
    },
  );

  test("a keyword on the line of the token before it is C4V-SYN-004, wherever the statement began", () => {
    // The line break is after `uses`, not before the keyword written as a reference.
    expect(codes(`department it "IT" {\n  uses\n  erp, asset\n}`)[0]).toEqual([
      RESERVED_WORD_AS_ID,
      "2:7",
      "asset",
    ]);
  });

  test("where keywords fit too, a misplaced keyword stays C4V-SYN-001 with what is allowed", () => {
    // A system block accepts statements and relationships (which start with an ID).
    const [diagnostic] = parse(`system erp "ERP" {\n  leading erp\n}`).diagnostics;
    expect(diagnostic?.code).toBe(SYNTAX_ERROR);
    expect(diagnostic?.params.found).toBe("leading");
    expect(String(diagnostic?.params.expected)).toContain("'module', 'container', ID, ");
    // No ID fits where the display name or the block goes.
    expect(codes(`system erp vendor`)[0]?.[0]).toBe(SYNTAX_ERROR);
  });

  test("an id that only starts with a keyword, and a keyword in quotes, are fine", () => {
    for (const text of [`actor vendors "V"`, `actor a "vendor"`, `actor Vendor "V"`]) {
      expect(
        parse(text).diagnostics.filter(({ code }) => isSyntaxError(code)),
        text,
      ).toEqual([]);
    }
  });

  test("the example id is made from the keyword in lower_snake_case", () => {
    const examples = (text: string) =>
      parse(text)
        .diagnostics.filter(({ code }) => code === RESERVED_WORD_AS_ID)
        .map(({ params }) => params.example);
    expect(examples(`department it "IT" { uses masterData }`)).toEqual(["master_data_id"]);
    expect(examples(`system s "S" { properties { owner "Max" } }`)).toEqual(["owner_id"]);
  });

  test("params are exactly found and example (packages/i18n diagnosticParams)", () => {
    for (const text of [`actor role "R"`, `department it "IT" { uses vendor }`]) {
      const diagnostics = parse(text).diagnostics.filter(
        ({ code }) => code === RESERVED_WORD_AS_ID,
      );
      expect(diagnostics.length, text).toBeGreaterThan(0);
      for (const { params } of diagnostics)
        expect(Object.keys(params), text).toEqual(["found", "example"]);
    }
  });
});

// Soft keywords (spec §2): the words spec 1.1 adds are identifiers wherever one fits. An
// unfinished statement takes the next line's soft keyword for its identifier; where that names
// nothing (or is no value of a closed set), it is C4V-SYN-001 at the soft keyword, as a reserved
// keyword there is, instead of a C4V-REF-001 or C4V-VAL-001.
describe("soft keywords (spec §2)", () => {
  const FILES = {
    "catalog/org.c4v": `company acme "Acme" { site field "Werk Feld" }`,
    "catalog/systems.c4v": `system erp "ERP" {
  owner
  unit
}
system crm "CRM" {
  sites
    field
  category
    type
}`,
    "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  uses erp,
    report
  process p "P" {
    category
    measure
  }
}`,
    // The words spec 1.2 adds: the same, with no statement of their own yet.
    "catalog/dwh.c4v": `system dwh "DWH" {
  owner
  table
  sites
    landing
  supports
    column
}`,
    "departments/bi/bi.c4v": `department bi "BI" {
  process q "Q" {
    category
    loadsFrom
  }
}`,
  };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(FILES);
  });

  /** Code, start (`line:character`), `found` and `expected` of each diagnostic of `file`. */
  function findings(file: string): [string, string, unknown, unknown][] {
    return fileOf(linked, file).diagnostics.map((diagnostic) => [
      diagnostic.code,
      `${diagnostic.source.range.start.line}:${diagnostic.source.range.start.character}`,
      diagnostic.params.found ?? diagnostic.params.reference ?? diagnostic.params.value,
      diagnostic.params.expected,
    ]);
  }

  test("an unfinished statement that swallowed a soft keyword on the next line is C4V-SYN-001", () => {
    // `owner` above `unit`: the reference names nothing, the statement misses its id.
    // `sites` above `field` names the site `field`, and `type` is a system category of the
    // company's own (an open set): both compiled under spec 1.0, so neither is reported.
    expect(findings("catalog/systems.c4v")).toEqual([[SYNTAX_ERROR, "2:2", "unit", "ID"]]);
    const [diagnostic] = fileOf(linked, "catalog/systems.c4v").diagnostics;
    expect(diagnostic).toEqual({
      code: SYNTAX_ERROR,
      severity: "error",
      params: { found: "unit", expected: "ID" },
      source: {
        file: "catalog/systems.c4v",
        range: { start: { line: 2, character: 2 }, end: { line: 2, character: 6 } },
      },
      target: "element:erp",
    } satisfies Diagnostic);
  });

  test("a list item, a value of an open set and a value of a closed set", () => {
    expect(findings("departments/einkauf/einkauf.c4v")).toEqual([
      // After a comma the list goes on: a reference that names nothing (C4V-REF-001).
      ["C4V-REF-001", "2:4", "report", undefined],
      // `category` above `measure`: outside the closed set of a process, the statement is
      // unfinished.
      [SYNTAX_ERROR, "5:4", "measure", "ID"],
    ]);
  });

  test("the words spec 1.2 adds are swallowed and reported the same way", () => {
    // `owner` above `table`, `sites` above `landing` and `supports` above `column` name
    // nothing; `category` above `loadsFrom` is outside the closed set of a process.
    expect(findings("catalog/dwh.c4v")).toEqual([
      [SYNTAX_ERROR, "2:2", "table", "ID"],
      [SYNTAX_ERROR, "4:4", "landing", "ID"],
      [SYNTAX_ERROR, "6:4", "column", "ID"],
    ]);
    expect(findings("departments/bi/bi.c4v")).toEqual([[SYNTAX_ERROR, "3:4", "loadsFrom", "ID"]]);
  });

  test("the parser reports a soft keyword nowhere: it is an identifier wherever one fits", () => {
    for (const word of SOFT_KEYWORDS) {
      const text = `system ${word} "S" {}
actor a "A" { uses ${word} }`;
      expect(parse(text).diagnostics, word).toEqual([]);
    }
  });

  test("a reserved keyword where an ID fits stays C4V-SYN-004", () => {
    expect(parse(`system vendor "V" {}`).diagnostics.map(({ code }) => code)).toEqual([
      RESERVED_WORD_AS_ID,
    ]);
  });
});

describe("a relationship without a target: C4V-SYN-001, never a thrown error", () => {
  // Error recovery keeps the relationship with its source alone; a source that is another
  // system's part (C4V-REF-003) reads the other endpoint to suggest one of the system's own.
  const FILES = {
    "catalog/systems.c4v":
      'system crm "CRM" {\n  container app "App"\n}\nsystem erp "ERP" {\n  crm.app ->\n}\n',
    "departments/einkauf/einkauf.c4v":
      'department einkauf "Einkauf" {\n  local system x "X" { crm.app -> }\n}\n',
  };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(FILES);
  });

  test.each(Object.keys(FILES))("%s: the foreign part, then the syntax error", (file) => {
    expect(fileOf(linked, file).diagnostics.map(({ code }) => code)).toEqual([
      "C4V-REF-003",
      SYNTAX_ERROR,
    ]);
  });
});

// Chevrotain reports every error at the end of a file on one shared end-of-file token, with the
// same message for the same missing token, so the errors of several files must not mix.
describe("a finding at the end of a file depends only on its own file (invariant 2)", () => {
  const UNCLOSED = {
    "catalog/a.c4v": `interface x erp -> erp "X" {`,
    "catalog/s.c4v": `system erp "E" {`,
    "catalog/z.c4v": `zone z "Z" { level 2 "`,
    "departments/lo/a.c4v": `department lo "L" {`,
  };
  const CLOSED: Readonly<Record<string, string>> = {
    "catalog/a.c4v": `interface x erp -> erp "X" {}`,
    "catalog/s.c4v": `system erp "E" {}`,
    "catalog/z.c4v": `zone z "Z" { level 2 }`,
    "departments/lo/a.c4v": `department lo "L" {}`,
  };
  const paths = Object.keys(UNCLOSED) as (keyof typeof UNCLOSED)[];
  /** Per file, its findings when it is parsed alone. */
  const alone = new Map(
    paths.map((file) => [file, parseSource(services, file, UNCLOSED[file]).diagnostics]),
  );

  test("each file alone expects the statements of its own block", () => {
    const expected = (file: keyof typeof UNCLOSED) => String(alone.get(file)?.[0]?.params.expected);
    expect(expected("catalog/a.c4v")).toMatch(/^'protocol', 'format', 'trigger', /);
    expect(expected("departments/lo/a.c4v")).toMatch(/^'role', 'local', 'process', /);
    expect(new Set(paths.map(expected)).size).toBe(paths.length);
  });

  test("every file unclosed, in any file order", async () => {
    for (const order of [paths, [...paths].reverse()]) {
      const linked = await linkWorkspace(order.map((file) => [file, UNCLOSED[file]]));
      for (const file of paths)
        expect(fileOf(linked, file).diagnostics, file).toEqual(alone.get(file));
    }
  });

  test("one file unclosed, the others closed", async () => {
    for (const file of paths) {
      const linked = await link({ ...CLOSED, [file]: UNCLOSED[file] });
      expect(linked.diagnostics, file).toEqual(alone.get(file));
    }
  });

  test("diagnostics read after another parse are those of their own parse", () => {
    const parser = services.parser;
    const results = paths.map((file) => parser.LangiumParser.parse(UNCLOSED[file]));
    for (const [index, file] of paths.entries()) {
      const result = results[index] as (typeof results)[number];
      expect(syntaxDiagnostics(parser, result, file, UNCLOSED[file]), file).toEqual(
        alone.get(file),
      );
    }
  });
});
