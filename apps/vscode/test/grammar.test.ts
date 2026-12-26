import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import { loadWASM, OnigScanner, OnigString } from "vscode-oniguruma";
import {
  type IGrammar,
  INITIAL,
  parseRawGrammar,
  Registry,
  type StateStack,
} from "vscode-textmate";
import { generatedGrammar, shippedGrammar } from "../packaging/build";
import {
  DOUBLE_QUOTED_SCOPE,
  extensionGrammar,
  INTEGER_RULE,
  TEXT_BLOCK_RULE,
  type TextMateGrammar,
} from "../packaging/grammar";

// The shipped TextMate grammar tokenized as VS Code does: vscode-textmate on
// vscode-oniguruma, VS Code's own tokenizer and regular expressions (test-only dependencies).

const require = createRequire(import.meta.url);
const TRIPLE = TEXT_BLOCK_RULE.name ?? "";
const INTEGER = INTEGER_RULE.name ?? "";
const KEYWORD = "keyword.control.c4visual";

interface Token {
  readonly line: number;
  readonly text: string;
  readonly scopes: readonly string[];
}

let shipped: IGrammar;
let generated: IGrammar;

async function load(grammar: TextMateGrammar): Promise<IGrammar> {
  const registry = new Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (sources: string[]) => new OnigScanner(sources),
      createOnigString: (text: string) => new OnigString(text),
    }),
    loadGrammar: async (scopeName: string) =>
      scopeName === grammar.scopeName
        ? parseRawGrammar(JSON.stringify(grammar), "c4visual.tmLanguage.json")
        : null,
  });
  const loaded = await registry.loadGrammar(grammar.scopeName);
  if (!loaded) throw new Error(`no grammar for ${grammar.scopeName}`);
  return loaded;
}

/** The tokens of `source`, line by line, the state carried across lines as VS Code does. */
function tokenize(grammar: IGrammar, source: string): Token[] {
  const tokens: Token[] = [];
  let state: StateStack = INITIAL;
  for (const [line, text] of source.split("\n").entries()) {
    const result = grammar.tokenizeLine(text, state);
    for (const token of result.tokens) {
      const part = text.slice(token.startIndex, token.endIndex);
      if (part !== "") tokens.push({ line, text: part, scopes: token.scopes });
    }
    state = result.ruleStack;
  }
  return tokens;
}

/**
 * The source texts of the runs of tokens that carry `scope`: a run goes on while the next token
 * carries it too, on the same line or at the start of a later one.
 */
function runs(tokens: readonly Token[], scope: string): string[] {
  const found: string[] = [];
  let last: Token | undefined;
  for (const token of tokens) {
    if (!token.scopes.includes(scope)) {
      last = undefined;
    } else if (last === undefined) {
      found.push(token.text);
      last = token;
    } else {
      found[found.length - 1] += `${"\n".repeat(token.line - last.line)}${token.text}`;
      last = token;
    }
  }
  return found;
}

const TEXT_BLOCK = ['"""', '    Komponenten für die "Industrie".', '    """'].join("\n");

beforeAll(async () => {
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await loadWASM(new Uint8Array(wasm).buffer);
  shipped = await load(shippedGrammar());
  generated = await load(generatedGrammar());
});

describe("the shipped TextMate grammar", () => {
  test('a """ text block, also with " inside and across lines, is one string', () => {
    const source = `company muster "Muster" {\n  description ${TEXT_BLOCK}\n  vendor "SAP"\n}`;
    const tokens = tokenize(shipped, source);
    expect(runs(tokens, TRIPLE)).toEqual([TEXT_BLOCK]);
    // Its tokens are only the text block: no double-quoted string and no keyword inside.
    const inside = tokens.filter((token) => token.scopes.includes(TRIPLE));
    for (const token of inside) {
      expect(token.scopes, token.text).toEqual(["source.c4visual", TRIPLE]);
    }
    // The block ends at its """: the strings before and after it stay double-quoted.
    expect(runs(tokens, DOUBLE_QUOTED_SCOPE)).toEqual(['"Muster"', '"SAP"']);
    expect(tokens.find((token) => token.text === "vendor")?.scopes).toContain(
      "keyword.control.c4visual",
    );
  });

  test('a text block on one line and one with "" inside end at the first """', () => {
    const tokens = tokenize(shipped, 'description """ein ""x"" Wort""" level 2');
    expect(runs(tokens, TRIPLE)).toEqual(['"""ein ""x"" Wort"""']);
    expect(tokens.find((token) => token.text === "2")?.scopes).toContain(INTEGER);
  });

  test("an integer gets constant.numeric, digits in an id, a string or a comment do not", () => {
    const source = [
      'asset presse_2 "Presse 2" {',
      "  level 2",
      "  count 12",
      '  description """Werk 3"""',
      "  // 4 Schichten",
      "}",
    ].join("\n");
    const tokens = tokenize(shipped, source);
    const numbers = tokens.filter((token) => token.scopes.includes(INTEGER));
    expect(numbers.map((token) => token.text)).toEqual(["2", "12"]);
    for (const token of numbers) {
      expect(token.scopes).toEqual(["source.c4visual", "constant.numeric.integer.c4visual"]);
    }
  });

  test("is the generated grammar plus the two rules; Langium's own breaks a text block", () => {
    const raw = generatedGrammar();
    const result = extensionGrammar(raw);
    expect(result).toEqual(shippedGrammar());
    expect({ ...result, patterns: undefined }).toEqual({ ...raw, patterns: undefined });
    expect(
      result.patterns.filter((rule) => rule !== TEXT_BLOCK_RULE && rule !== INTEGER_RULE),
    ).toEqual(raw.patterns);
    const names = result.patterns.map((rule) => rule.name);
    expect(names.indexOf(TRIPLE)).toBe(names.indexOf(DOUBLE_QUOTED_SCOPE) - 1);
    // The reason for the step: without it, a `"` inside a text block ends a string (`Zitat`
    // falls out of it) and the integer has no scope. When this fails, Langium writes both
    // itself: drop the step.
    const source = 'description """ein "Zitat" die Zeile""" level 2';
    const word = (grammar: IGrammar) =>
      tokenize(grammar, source).find((token) => token.text.includes("Zitat"))?.scopes;
    expect(word(generated)).toEqual(["source.c4visual"]);
    expect(word(shipped)).toEqual(["source.c4visual", TRIPLE]);
    const scoped = tokenize(generated, source).flatMap((token) => token.scopes);
    expect(scoped.filter((scope) => scope.startsWith("constant.numeric"))).toEqual([]);
  });

  test("a soft keyword is a keyword only at a statement start (spec §2)", () => {
    const source = [
      'transactionData rechnung "Rechnung" {',
      '  field nummer "Nummer" { type text }',
      "  // field in a comment",
      '  properties { unit "Stück"',
      '    value "x" }',
      "}",
      'system erp "ERP" {',
      "  owner field",
      '  field -> db "SQL"',
      "  field.app -> db",
      "}",
    ].join("\n");
    const keywords = tokenize(shipped, source)
      .filter((token) => token.scopes.includes(KEYWORD))
      .map((token) => `${token.line}:${token.text.trim()}`);
    expect(keywords).toEqual([
      "0:transactionData",
      "1:field",
      "1:type",
      "3:properties",
      "6:system",
      "7:owner",
    ]);
  });

  // The words spec 1.2 adds follow the same rule: keywords at a statement start (first on
  // their line or after `{`), names after a statement keyword, before `.` or `->` and as
  // `properties` keys.
  test("the words spec 1.2 adds are keywords only at a statement start", () => {
    const source = [
      'system dwh "DWH" {',
      "  schema x { table y",
      "    column z }",
      "  owner table",
      "  schema.part -> db",
      '  properties { loadsFrom "x"',
      '    dialect "y" }',
      "  loadsFrom erp",
      "}",
    ].join("\n");
    const keywords = tokenize(shipped, source)
      .filter((token) => token.scopes.includes(KEYWORD))
      .map((token) => `${token.line}:${token.text.trim()}`);
    expect(keywords).toEqual([
      "0:system",
      "1:schema",
      "1:table",
      "2:column",
      "3:owner",
      "5:properties",
      "7:loadsFrom",
    ]);
  });

  // The soft keywords of spec 1.1 at a statement start (first on its line or after `{`); a field
  // id (`type`), a KPI named `report` and a formula operand `measure` stay names.
  test("measures, reports and fields colour their statements, not names or values", () => {
    const source = [
      "department controlling {",
      '  measure umsatz "Umsatz" {',
      "    from position.netto",
      "    aggregation sum",
      "    time position.rechnung -> datum",
      "    by rechnung.kunde -> gruppe",
      '    where rechnung.art not in "IC"',
      "    formula umsatz / measure * 90",
      '    unit "EUR"',
      "  }",
      '  report monat "Monat" { measures umsatz, report',
      "    recipients controlling }",
      "}",
      'transactionData rechnung "Rechnung" {',
      '  field type "Art" { key',
      "    type code",
      '    value "RE" "Rechnung" }',
      '  field kunde "Kunde" { references kunde }',
      "}",
    ].join("\n");
    const keywords = tokenize(shipped, source)
      .filter((token) => token.scopes.includes(KEYWORD))
      .map((token) => `${token.line}:${token.text.trim()}`);
    expect(keywords).toEqual([
      "0:department",
      "1:measure",
      "2:from",
      "3:aggregation",
      "4:time",
      "5:by",
      "6:where",
      "7:formula",
      "8:unit",
      "10:report",
      "10:measures",
      "11:recipients",
      "13:transactionData",
      "14:field",
      "14:key",
      "15:type",
      "16:value",
      "17:field",
      "17:references",
    ]);
  });

  // The statements of spec 1.2's schemas at a statement start (first on their line or after `{`);
  // a column named `table`, a field `maps` in a path and the values of `history` and `dialect`
  // stay names and values.
  test("schemas, tables and columns colour their statements, not names or values", () => {
    const source = [
      'schema erp_report "report" {',
      "  system erp.db",
      '  database "ERPDB"',
      '  landing "BIDW" "raw_erp"',
      "  dialect tsql",
      '  caveat "Nächtlich geladen"',
      '  table umsatz "UMSATZ" {',
      "    holds rechnungsposition",
      "    loadsFrom erp_dbo.rechnungsposition, table",
      '    dbt "fct_umsatz"',
      "    kind date",
      '    column table "TABELLE" { key',
      "      surrogate",
      '      datatype "INT"',
      "      maps rechnung.maps -> nummer",
      "      references dim_kunde.kunde_key",
      "      history from }",
      "  }",
      "}",
    ].join("\n");
    const keywords = tokenize(shipped, source)
      .filter((token) => token.scopes.includes(KEYWORD))
      .map((token) => `${token.line}:${token.text.trim()}`);
    expect(keywords).toEqual([
      "0:schema",
      "1:system",
      "2:database",
      "3:landing",
      "4:dialect",
      "5:caveat",
      "6:table",
      "7:holds",
      "8:loadsFrom",
      "9:dbt",
      "10:kind",
      "11:column",
      "11:key",
      "12:surrogate",
      "13:datatype",
      "14:maps",
      "15:references",
      "16:history",
    ]);
  });

  // The statements of spec 1.6's documents at a statement start (first on their line or after `{`).
  // As ids, references, values and keys `document`, `file` and `describes` stay names; `kind` and
  // `step` are reserved words, so no name can be spelled so.
  test("documents colour their statements, not names or values", () => {
    const source = [
      "department logistik {",
      '  document file "Datei" {',
      "    kind work_instruction",
      '    file "anleitungen/document.md"',
      '    describes ware_annehmen step "annehmen" }',
      '  document document "Dokument" { kind test_case',
      "    describes describes",
      "    owner file",
      '    properties { describes "x"',
      '      file "y" } }',
      '  document.app -> file "SQL"',
      "}",
    ].join("\n");
    const keywords = tokenize(shipped, source)
      .filter((token) => token.scopes.includes(KEYWORD))
      .map((token) => `${token.line}:${token.text.trim()}`);
    expect(keywords).toEqual([
      "0:department",
      "1:document",
      "2:kind",
      "3:file",
      "4:describes",
      "4:step",
      "5:document",
      "5:kind",
      "6:describes",
      "7:owner",
      "8:properties",
    ]);
  });

  test("refuses a generated grammar it cannot follow", () => {
    const raw = generatedGrammar();
    const noString = {
      ...raw,
      patterns: raw.patterns.filter((r) => r.name !== DOUBLE_QUOTED_SCOPE),
    };
    expect(() => extensionGrammar(noString)).toThrow(DOUBLE_QUOTED_SCOPE);
    const already = { ...raw, patterns: [...raw.patterns, INTEGER_RULE] };
    expect(() => extensionGrammar(already)).toThrow(INTEGER);
  });
});
