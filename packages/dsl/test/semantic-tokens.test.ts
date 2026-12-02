import { readdirSync, readFileSync } from "node:fs";
import type { LangiumDocument } from "langium";
import { beforeAll, describe, expect, test } from "vitest";
import { createWorkspaceSession, workspaceDocumentUri } from "../src/index.js";
import {
  type C4visualLspServicesResult,
  createC4visualLspServices,
  semanticRoles,
} from "../src/lsp/index.js";
import {
  SEMANTIC_TOKEN_MODIFIERS,
  SEMANTIC_TOKEN_TYPES,
  SEMANTIC_TOKENS_LEGEND,
} from "../src/semantic-tokens.js";

// The semantic tokens (docs/design/README.md, "Editor") on the golden
// example: every role of the legend at words of the example, found by searching its text. A probe
// department adds what the example does not have: a block comment over two lines, paths that do
// not resolve and a contribution block. The workspace is loaded once.

const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);
const PROBE = "departments/probe/probe.c4v";
const CONTRIBUTION = "departments/probe/weitere.c4v";
const PROBE_TEXT = `/* Ein Kommentar
   über zwei Zeilen */
department probe "Probe" {
  measure probe_umsatz "Probeumsatz" {
    from rechnungsposition.nettowrt
    by rechnung.kundx -> branche
  }
}
`;

const sources = new Map<string, string>(
  readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, EXAMPLE), "utf8")]),
);
sources.set(PROBE, PROBE_TEXT);
sources.set(CONTRIBUTION, 'department probe {\n  role probe_rolle "Proberolle"\n}\n');

/** A decoded token: where it is and its role as `type` or `type.family`. */
interface Token {
  readonly line: number;
  readonly char: number;
  readonly length: number;
  readonly role: string;
}

let services: C4visualLspServicesResult;
const tokens = new Map<string, Token[]>();

function document(file: string): LangiumDocument {
  const found = services.shared.workspace.LangiumDocuments.getDocument(workspaceDocumentUri(file));
  if (found === undefined) throw new Error(`no document ${file}`);
  return found;
}

/** The LSP tokens (relative line and character, type index, modifier bits) decoded. */
function decode(data: readonly number[]): Token[] {
  const decoded: Token[] = [];
  let line = 0;
  let char = 0;
  for (let at = 0; at < data.length; at += 5) {
    const [deltaLine = 0, deltaChar = 0, length = 0, type = 0, modifiers = 0] = data.slice(
      at,
      at + 5,
    );
    line += deltaLine;
    char = deltaLine === 0 ? char + deltaChar : deltaChar;
    const family = SEMANTIC_TOKEN_MODIFIERS.filter((_, bit) => (modifiers & (1 << bit)) !== 0);
    decoded.push({ line, char, length, role: [SEMANTIC_TOKEN_TYPES[type], ...family].join(".") });
  }
  return decoded;
}

async function tokensOf(file: string): Promise<Token[]> {
  const provider = services.C4visual.lsp.SemanticTokenProvider;
  if (provider === undefined) throw new Error("no semantic token provider");
  const result = await provider.semanticHighlight(document(file), {
    textDocument: { uri: workspaceDocumentUri(file).toString() },
  });
  return decode(result.data);
}

/**
 * The role of `word` inside the first occurrence of `needle` in `file` (after `after`, when given):
 * the token that starts at the word and spans it exactly, else `(none)` or the token's text.
 */
function roleOf(file: string, needle: string, word = needle, after = ""): string {
  const text = sources.get(file) ?? "";
  const from = text.indexOf(needle, after === "" ? 0 : text.indexOf(after));
  if (from < 0) throw new Error(`no "${needle}" in ${file}`);
  const offset = from + needle.indexOf(word);
  const line = text.slice(0, offset).split("\n").length - 1;
  const char = offset - (text.lastIndexOf("\n", offset - 1) + 1);
  const token = (tokens.get(file) ?? []).find((each) => each.line === line && each.char === char);
  if (token === undefined) return "(none)";
  return token.length === word.length ? token.role : `${token.role} (${token.length})`;
}

beforeAll(async () => {
  services = createC4visualLspServices();
  await createWorkspaceSession({ shared: services.shared }).load(sources);
  for (const file of sources.keys()) tokens.set(file, await tokensOf(file));
});

const INTERFACES = "catalog/interfaces.c4v";
const GF = "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v";
const ERP = "catalog/schemas/erp.c4v";

describe("the legend", () => {
  test("is the roles of the design table, the families as modifiers, and what the server sends", () => {
    expect(SEMANTIC_TOKENS_LEGEND).toEqual({
      tokenTypes: [
        "declarationKeyword",
        "attributeKeyword",
        "fixedValue",
        "declaredId",
        "reference",
        "unresolvedReference",
        "string",
        "number",
        "operator",
        "comment",
      ],
      tokenModifiers: ["architecture", "data", "physical"],
    });
    expect(services.C4visual.lsp.SemanticTokenProvider?.semanticTokensOptions).toEqual({
      legend: SEMANTIC_TOKENS_LEGEND,
      full: { delta: false },
      range: true,
    });
  });
});

describe("each role on the golden example", () => {
  test("declaration keywords: a keyword that starts a declaration, `local` too", () => {
    expect(roleOf(INTERFACES, "interface crm_erp_kunde", "interface")).toBe("declarationKeyword");
    expect(roleOf(GF, "measure nettoumsatz", "measure")).toBe("declarationKeyword");
    expect(roleOf(GF, "report monatsbericht", "report")).toBe("declarationKeyword");
    expect(roleOf(GF, 'department geschaeftsfuehrung "', "department")).toBe("declarationKeyword");
    expect(roleOf(ERP, "table rechnungskopf", "table")).toBe("declarationKeyword");
    expect(roleOf(ERP, "column nummer", "column")).toBe("declarationKeyword");
    expect(roleOf(ERP, "schema erp_dbo", "schema")).toBe("declarationKeyword");
    const local = [...sources].find(([, text]) => /^\s*local system /m.test(text));
    expect(local).toBeDefined();
    expect(roleOf(local?.[0] ?? "", "local system", "local")).toBe("declarationKeyword");
    expect(roleOf(local?.[0] ?? "", "local system", "system")).toBe("declarationKeyword");
  });

  test("attribute keywords: the statements' words, also a keyword that declares elsewhere", () => {
    expect(roleOf(INTERFACES, "protocol rest", "protocol")).toBe("attributeKeyword");
    expect(roleOf(INTERFACES, "carries kunde.kontakt", "carries")).toBe("attributeKeyword");
    expect(roleOf(GF, "from rechnungsposition", "from")).toBe("attributeKeyword");
    expect(roleOf(GF, "by rechnung.waehrung", "by")).toBe("attributeKeyword");
    expect(roleOf(GF, "where rechnung.kunde", "where")).toBe("attributeKeyword");
    expect(roleOf(GF, 'not in "SO"', "not")).toBe("attributeKeyword");
    expect(roleOf(GF, 'not in "SO"', "in")).toBe("attributeKeyword");
    expect(roleOf(ERP, "maps rechnung.nummer", "maps")).toBe("attributeKeyword");
    expect(roleOf(ERP, "{ key  datatype", "key")).toBe("attributeKeyword");
    // `system` starts a system declaration, but here it is the schema's statement.
    expect(roleOf(ERP, "system erp.db", "system")).toBe("attributeKeyword");
    expect(roleOf(GF, "system erp\n", "system")).toBe("attributeKeyword");
  });

  test("fixed values: the values of the value sets, `schedule`, `holds site`", () => {
    expect(roleOf(INTERFACES, "protocol rest", "rest")).toBe("fixedValue");
    expect(roleOf(INTERFACES, "format json", "json")).toBe("fixedValue");
    expect(roleOf(INTERFACES, "trigger event", "event")).toBe("fixedValue");
    expect(roleOf(INTERFACES, "trigger schedule", "schedule")).toBe("fixedValue");
    expect(roleOf(GF, "aggregation sum", "sum")).toBe("fixedValue");
    expect(roleOf(GF, "direction up", "up")).toBe("fixedValue");
    expect(roleOf(ERP, "holds site", "site")).toBe("fixedValue");
  });

  test("declared ids: each declaration's id with its family", () => {
    expect(roleOf(INTERFACES, "interface crm_erp_kunde", "crm_erp_kunde")).toBe(
      "declaredId.architecture",
    );
    expect(roleOf(GF, "measure nettoumsatz", "nettoumsatz")).toBe("declaredId.data");
    expect(roleOf(GF, "report monatsbericht", "monatsbericht")).toBe("declaredId.data");
    expect(roleOf(GF, 'role gf "', "gf")).toBe("declaredId.architecture");
    expect(roleOf(ERP, "schema erp_dbo", "erp_dbo")).toBe("declaredId.physical");
    expect(roleOf(ERP, "table rechnungskopf", "rechnungskopf")).toBe("declaredId.physical");
    expect(roleOf(ERP, "column nummer", "nummer")).toBe("declaredId.physical");
  });

  test("references: each segment by the family of what it names", () => {
    // Architecture: systems and their parts, interfaces' ends, the organisation, roles.
    expect(roleOf(INTERFACES, "crm -> erp", "crm")).toBe("reference.architecture");
    expect(roleOf(INTERFACES, "crm -> erp", "erp")).toBe("reference.architecture");
    expect(roleOf(INTERFACES, "owner it", "it")).toBe("reference.architecture");
    expect(roleOf(ERP, "system erp.db", "erp")).toBe("reference.architecture");
    expect(roleOf(ERP, "system erp.db", "db")).toBe("reference.architecture");
    expect(roleOf(GF, "recipients gf, vertrieb", "gf")).toBe("reference.architecture");
    expect(roleOf(GF, "recipients gf, vertrieb", "vertrieb")).toBe("reference.architecture");
    // Data: objects, groups, fields along a path, KPIs.
    expect(roleOf(INTERFACES, "carries kunde.kontakt", "kunde")).toBe("reference.data");
    expect(roleOf(INTERFACES, "carries kunde.kontakt", "kontakt")).toBe("reference.data");
    expect(roleOf(GF, "from rechnungsposition.nettowert", "rechnungsposition")).toBe(
      "reference.data",
    );
    expect(roleOf(GF, "from rechnungsposition.nettowert", "nettowert")).toBe("reference.data");
    const path = "by rechnungsposition.rechnung -> kunde -> branche";
    expect(roleOf(GF, path, "rechnungsposition")).toBe("reference.data");
    expect(roleOf(GF, ".rechnung -> kunde", "rechnung")).toBe("reference.data");
    expect(roleOf(GF, path, "kunde")).toBe("reference.data");
    expect(roleOf(GF, path, "branche")).toBe("reference.data");
    expect(roleOf(GF, "measures nettoumsatz, umsatz", "nettoumsatz")).toBe("reference.data");
    expect(roleOf(GF, "formula (umsatz", "umsatz")).toBe("reference.data");
    expect(roleOf(ERP, "holds rechnung\n", "rechnung")).toBe("reference.data");
    expect(roleOf(ERP, "maps rechnung.nummer", "nummer")).toBe("reference.data");
    // Physical: schemas, tables, columns.
    const loads = "loadsFrom erp_dbo.rechnungsposition";
    expect(roleOf(ERP, loads, "erp_dbo")).toBe("reference.physical");
    expect(roleOf(ERP, loads, "rechnungsposition")).toBe("reference.physical");
  });

  test("an unresolved reference: from its first unknown segment on, without a family", () => {
    expect(roleOf(PROBE, "from rechnungsposition.nettowrt", "rechnungsposition")).toBe(
      "reference.data",
    );
    expect(roleOf(PROBE, "from rechnungsposition.nettowrt", "nettowrt")).toBe(
      "unresolvedReference",
    );
    expect(roleOf(PROBE, "by rechnung.kundx -> branche", "rechnung")).toBe("reference.data");
    expect(roleOf(PROBE, "by rechnung.kundx -> branche", "kundx")).toBe("unresolvedReference");
    expect(roleOf(PROBE, "by rechnung.kundx -> branche", "branche")).toBe("unresolvedReference");
  });

  test("strings, text blocks, numbers", () => {
    expect(roleOf(INTERFACES, '"Kundenkontaktdaten"')).toBe("string");
    expect(roleOf(INTERFACES, 'schedule "nächtlich"', '"nächtlich"')).toBe("string");
    expect(roleOf(GF, "count 2", "2")).toBe("number");
    expect(roleOf(GF, "* 100", "100")).toBe("number");
    // A text block over several lines: one token per line, without the line breaks.
    const [file = "", text = ""] = [...sources].find(([, each]) => each.includes('"""')) ?? [];
    const start = text.indexOf('"""');
    const end = text.indexOf('"""', start + 3) + 3;
    const lines = text.slice(start, end).split("\n");
    expect(lines.length).toBeGreaterThan(1);
    const first = text.slice(0, start).split("\n").length - 1;
    const column = start - (text.lastIndexOf("\n", start) + 1);
    const blockTokens = (tokens.get(file) ?? []).filter(
      (token) =>
        (token.line === first && token.char >= column) ||
        (token.line > first && token.line < first + lines.length),
    );
    expect(blockTokens.map(({ role, length }) => `${role} ${length}`)).toEqual(
      lines.filter((line) => line !== "").map((line) => `string ${line.length}`),
    );
  });

  test("operators: arrows, dots, commas, the formula's signs and parentheses, braces", () => {
    expect(roleOf(INTERFACES, "crm -> erp", "->")).toBe("operator");
    expect(roleOf(INTERFACES, "cad <-> plm", "<->")).toBe("operator");
    expect(roleOf(INTERFACES, "carries kunde.kontakt", ".")).toBe("operator");
    expect(roleOf(INTERFACES, 'Kundenkontaktdaten" {', "{")).toBe("operator");
    expect(roleOf(GF, "measures nettoumsatz, umsatz", ",")).toBe("operator");
    for (const sign of ["(", "-", ")", "/", "*"]) {
      expect(roleOf(GF, "formula (umsatz - nettoumsatz) / umsatz * 100", sign), sign).toBe(
        "operator",
      );
    }
  });

  test("comments: line comments and a block comment, one token per line", () => {
    expect(roleOf(INTERFACES, "// Interfaces between systems")).toBe(
      `comment (${"// Interfaces between systems and to external actors. Shop-floor interfaces are in ot.c4v.".length})`,
    );
    expect(roleOf(ERP, "// its technology")).toBe(
      `comment (${'// its technology "Microsoft SQL Server" gives the dialect tsql'.length})`,
    );
    const probe = tokens.get(PROBE) ?? [];
    expect(probe.slice(0, 2)).toEqual([
      { line: 0, char: 0, length: "/* Ein Kommentar".length, role: "comment" },
      { line: 1, char: 0, length: "   über zwei Zeilen */".length, role: "comment" },
    ]);
  });

  test("a department's contribution block names the department: a reference", () => {
    expect(roleOf(CONTRIBUTION, "department probe {", "department")).toBe("declarationKeyword");
    expect(roleOf(CONTRIBUTION, "department probe {", "probe")).toBe("reference.architecture");
    expect(roleOf(CONTRIBUTION, "role probe_rolle", "probe_rolle")).toBe("declaredId.architecture");
  });

  test("every token of every file has a role, and none overlaps the next", () => {
    for (const [file, list] of tokens) {
      expect(list.length, file).toBeGreaterThan(0);
      for (const [index, token] of list.entries()) {
        const next = list[index + 1];
        if (next === undefined || next.line !== token.line) continue;
        expect(next.char, `${file}:${token.line + 1}`).toBeGreaterThanOrEqual(
          token.char + token.length,
        );
      }
    }
  });

  test("every word of the example is covered by a token", () => {
    // Words outside a token would keep only the editor's first pass; comments and strings are
    // tokens, so this checks the identifiers and keywords.
    for (const [file, text] of sources) {
      const roles = semanticRoles(document(file).parseResult.value);
      const covered = (offset: number) =>
        roles.some((role) => role.offset <= offset && offset < role.end);
      const missing = [...text.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)]
        .filter((match) => !covered(match.index))
        .map((match) => match[0]);
      expect(missing, file).toEqual([]);
    }
  });
});
