import { readdirSync, readFileSync } from "node:fs";
import { HISTORY_ROLES, SQL_DIALECTS, TABLE_KINDS } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { workspaceDocumentUri } from "../src/index.js";
import {
  type DeclarationInfo,
  HOVER_FACT_NAMES,
  type HoverLabels,
  hoverMarkdown,
  SYMBOL_KIND,
} from "../src/lsp/index.js";
import { type CompletionItem, type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// The language server on the golden example's physical schemas (spec 1.2): completion of
// the closed value sets and of the reference positions a schema adds, hover with the physical
// facts, the outline and navigation across `loadsFrom`, `references` and `maps`. The example is
// loaded once, the cursors marked by searching its text.

const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);
const SCHEMAS = "catalog/schemas/erp.c4v";
const DATA = "catalog/masterdata.c4v";
const PROBE = "catalog/schemas/probe.c4v";

const sources: [string, string][] = readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".c4v"))
  .sort()
  .map((name) => [name, readFileSync(new URL(name, EXAMPLE), "utf8")]);
const text = (file: string): string => sources.find(([name]) => name === file)?.[1] ?? "";

/**
 * A cursor in a file: inside `needle`'s first occurrence (after `after` when given), `offset`
 * characters in. The cursors of a file become langium/test `<|>` markers in text order.
 */
interface Cursor {
  readonly file: string;
  readonly needle: string;
  readonly after?: string;
  readonly offset: number;
}

const CURSORS = {
  // Declarations.
  schema: { file: SCHEMAS, needle: 'schema erp_dbo "dbo"', offset: 8 },
  reportSchema: { file: SCHEMAS, needle: 'schema erp_report "report"', offset: 8 },
  kopf: { file: SCHEMAS, needle: 'table rechnungskopf "RECHNUNGSKOPF"', offset: 7 },
  umsatz: { file: SCHEMAS, needle: 'table umsatz "UMSATZ"', offset: 7 },
  dimKunde: { file: SCHEMAS, needle: 'table dim_kunde "DIM_KUNDE"', offset: 7 },
  kopfNummer: { file: SCHEMAS, needle: 'column nummer "RECHNUNG_NR"', offset: 8 },
  kundeKey: { file: SCHEMAS, needle: 'column kunde_key "KUNDE_KEY" { key', offset: 8 },
  kundeKeyRef: { file: SCHEMAS, needle: 'column kunde_key "KUNDE_KEY" { ref', offset: 8 },
  dimNummer: { file: SCHEMAS, needle: 'column nummer "KUNDEN_NR"', offset: 8 },
  gueltigAb: { file: SCHEMAS, needle: 'column gueltig_ab "GUELTIG_AB"', offset: 8 },
  // References.
  system: { file: SCHEMAS, needle: "system erp.db", offset: 11 },
  loadsSchema: { file: SCHEMAS, needle: "loadsFrom erp_dbo.rechnungsposition", offset: 11 },
  loadsTable: { file: SCHEMAS, needle: "loadsFrom erp_dbo.rechnungsposition", offset: 19 },
  refSchema: { file: SCHEMAS, needle: "references erp_report.dim_kunde.kunde_key", offset: 12 },
  refTable: { file: SCHEMAS, needle: "references erp_report.dim_kunde.kunde_key", offset: 23 },
  refColumn: { file: SCHEMAS, needle: "references erp_report.dim_kunde.kunde_key", offset: 33 },
  refRelative: { file: SCHEMAS, needle: "references dim_datum.datum_key", offset: 12 },
  holds: { file: SCHEMAS, needle: "holds rechnung\n", offset: 7 },
  mapsObject: { file: SCHEMAS, needle: "maps rechnungsposition.nettowert", offset: 6 },
  mapsField: { file: SCHEMAS, needle: "maps rechnungsposition.nettowert", offset: 24 },
  field: {
    file: DATA,
    needle: 'field nummer "Rechnungsnummer"',
    after: "transactionData rechnung",
    offset: 7,
  },
} as const satisfies Record<string, Cursor>;

type CursorName = keyof typeof CURSORS;

/** The marker index of each cursor in its file, and the files with their markers. */
function markedFiles(): { files: Record<string, string>; index: Map<CursorName, number> } {
  const at = new Map<CursorName, { file: string; offset: number }>();
  for (const [name, cursor] of Object.entries(CURSORS) as [CursorName, Cursor][]) {
    const source = text(cursor.file);
    const from = cursor.after === undefined ? 0 : source.indexOf(cursor.after);
    const found = source.indexOf(cursor.needle, from);
    if (from < 0 || found < 0) throw new Error(`no ${cursor.needle} in ${cursor.file}`);
    at.set(name, { file: cursor.file, offset: found + cursor.offset });
  }
  const index = new Map<CursorName, number>();
  const files: Record<string, string> = {};
  for (const [file, source] of sources) {
    const marks = [...at].filter(([, mark]) => mark.file === file);
    marks.sort(([, a], [, b]) => a.offset - b.offset);
    let marked = source;
    for (const [n, [name, mark]] of [...marks.entries()].reverse()) {
      marked = `${marked.slice(0, mark.offset)}<|>${marked.slice(mark.offset)}`;
      index.set(name, n);
    }
    files[file] = marked;
  }
  return { files: { ...files, [PROBE]: "" }, index };
}

/** `file:line text` of the first line of `file` holding `needle` (after `after`), as found. */
function line(file: string, needle: string, found = needle.split(" ").at(-1) ?? "", after = "") {
  const lines = text(file).split("\n");
  const from = after === "" ? 0 : lines.findIndex((candidate) => candidate.includes(after));
  const at = lines.findIndex((candidate, n) => n >= from && candidate.includes(needle));
  if (at < 0) throw new Error(`no ${needle} in ${file}`);
  return `${file}:${at + 1} ${found}`;
}

let workspace: LspWorkspace;
let markers: Map<CursorName, number>;

beforeAll(async () => {
  const { files, index } = markedFiles();
  markers = index;
  workspace = await lspWorkspace(files, { formatHover: (info) => JSON.stringify(info) });
});

const marker = (name: CursorName): number => markers.get(name) ?? -1;
const fileOf = (name: CursorName): string => CURSORS[name].file;

async function infoAt(name: CursorName): Promise<DeclarationInfo | undefined> {
  const hover = await workspace.hover(fileOf(name), marker(name));
  return hover === undefined ? undefined : (JSON.parse(hover) as DeclarationInfo);
}

async function itemsAt(probe: string): Promise<CompletionItem[]> {
  await workspace.write(PROBE, probe);
  return workspace.completion(PROBE);
}

const labels = async (probe: string) => (await itemsAt(probe)).map((item) => item.label);

/** A probe schema with `body` in a table `t` of it. */
const inTable = (body: string) => `schema p "p" {\n  table t "T" {\n    ${body}\n  }\n}`;
const inColumn = (body: string) => inTable(`column c "C" { ${body} }`);

describe("completion on the golden example's schemas", () => {
  test("each closed value set at its value: the model's list, in its order, as values", async () => {
    const sets: [string, readonly string[]][] = [
      [`schema p "p" { dialect <|> }`, SQL_DIALECTS],
      [inTable("kind <|>"), TABLE_KINDS],
      [inColumn("history <|>"), HISTORY_ROLES],
    ];
    for (const [probe, values] of sets) {
      const items = await itemsAt(probe);
      expect(
        items.map((item) => item.label),
        probe,
      ).toEqual([...values]);
      expect(items.every((item) => item.kind === 20)).toBe(true);
    }
    expect(await labels(`schema p "p" { dialect po<|> }`)).toEqual(["postgres"]);
  });

  test("loadsFrom offers the tables, references the columns, never schemas or the other kind", async () => {
    const tables = await labels(inTable("loadsFrom <|>"));
    expect(tables).toEqual(expect.arrayContaining(["erp_dbo.rechnungskopf", "erp_report.umsatz"]));
    expect(tables).not.toContain("erp_dbo");
    expect(tables).not.toContain("erp_dbo.rechnungskopf.nummer");
    const columns = await labels(inColumn("references <|>"));
    expect(columns).toEqual(
      expect.arrayContaining(["erp_report.dim_kunde.kunde_key", "erp_dbo.werk.werk"]),
    );
    expect(columns).not.toContain("erp_report.dim_kunde");
    expect(columns).not.toContain("erp_report");
    // Inside its own schema a table's name alone, before the full paths.
    await workspace.write(PROBE, "");
    const own = text(SCHEMAS).replace('dbt "fct_umsatz"', 'loadsFrom <|>\n    dbt "fct_umsatz"');
    await workspace.write(SCHEMAS, own);
    const local = (await workspace.completion(SCHEMAS)).map((item) => item.label);
    expect(local.slice(0, 4)).toEqual(["bestand", "dim_datum", "dim_kunde", "umsatz"]);
    expect(local).toContain("erp_dbo.rechnungskopf");
    await workspace.write(SCHEMAS, markedFiles().files[SCHEMAS] ?? "");
  });

  test("maps offers the field paths' starts, and after -> the fields the field before references", async () => {
    const starts = await labels(inColumn("maps <|>"));
    expect(starts).toEqual(expect.arrayContaining(["rechnung.nummer", "kunde.nummer"]));
    expect(starts).not.toContain("erp");
    // rechnung.kunde references kunde: the fields of the customer master.
    const hop = await labels(inColumn("maps rechnung.kunde -> <|>"));
    expect(hop).toContain("nummer");
    expect(hop).not.toContain("datum");
  });

  test("holds offers the data and the org dimensions, a schema's system its systems and containers", async () => {
    const holds = await labels(inTable("holds <|>"));
    expect(holds).toEqual(expect.arrayContaining(["rechnung", "kunde", "site", "legalEntity"]));
    expect(holds).not.toContain("erp");
    const system = await labels(`schema p "p" { system <|> }`);
    expect(system).toEqual(expect.arrayContaining(["erp", "erp.db"]));
    expect(system).not.toContain("rechnung");
  });
});

describe("snippets for schema, table and column", () => {
  let snippets: LspWorkspace;
  const CATALOG = "catalog/probe.c4v";

  beforeAll(async () => {
    snippets = await lspWorkspace({ [CATALOG]: "" });
    await snippets.services.shared.lsp.LanguageServer.initialize({
      processId: null,
      rootUri: null,
      capabilities: { textDocument: { completion: { completionItem: { snippetSupport: true } } } },
    });
  });

  async function snippetsAt(probe: string): Promise<string[]> {
    await snippets.write(CATALOG, probe);
    return (await snippets.completion(CATALOG))
      .filter((item) => item.kind === 15)
      .map((item) => `${item.label} ${item.textEdit?.newText}`);
  }

  test("a schema at the top level, a table in a schema, a column in a table", async () => {
    // The templates of `@c4visual/dsl/templates`: a schema comes with its first table.
    expect(await snippetsAt("<|>")).toContain(
      'schema schema $1 "$2" {\n\tsystem $3\n\ttable $4 "$5" {\n\t\tholds $6\n\t\tcolumn $7 "$8" { key  datatype "$9"  maps $10 }\n\t}\n}',
    );
    expect(await snippetsAt(`schema p "p" {\n<|>\n}`)).toEqual([
      'table table $1 "$2" {\n\tholds $3\n}',
    ]);
    expect(await snippetsAt(inTable("<|>"))).toEqual([
      'column column $1 "$2" { datatype "$3"  maps $4 }',
    ]);
    // A column's statements are no declarations: no snippets.
    expect(await snippetsAt(inColumn("<|>"))).toEqual([]);
  });
});

describe("hover on the golden example's schemas", () => {
  test("a schema: its physical name, system and the dialect its container's technology names", async () => {
    expect(await infoAt("schema")).toEqual({
      name: "dbo",
      kind: "schema",
      key: "schema:erp_dbo",
      description: "Tabellen der Ausgangsrechnung in der ERP-Datenbank",
      facts: [
        { name: "physicalName", values: [{ code: "ERPDB.dbo" }] },
        { name: "system", values: [{ key: "element:erp.db", name: "ERP-Datenbank" }] },
        { name: "dialect", values: [{ code: "tsql" }] },
      ],
      file: SCHEMAS,
    });
  });

  test("a table: physical name, what it holds, the tables it loads from and its dbt model", async () => {
    expect((await infoAt("kopf"))?.facts).toEqual([
      { name: "physicalName", values: [{ code: "ERPDB.dbo.RECHNUNGSKOPF" }] },
      { name: "holds", values: [{ key: "data:rechnung", name: "Ausgangsrechnung" }] },
    ]);
    expect(await infoAt("umsatz")).toEqual({
      name: "UMSATZ",
      kind: "table",
      key: "schema:erp_report.umsatz",
      facts: [
        { name: "physicalName", values: [{ code: "ERPDB.report.UMSATZ" }] },
        { name: "holds", values: [{ key: "data:rechnungsposition", name: "Rechnungsposition" }] },
        {
          name: "loadsFrom",
          values: [
            { key: "schema:erp_dbo.rechnungsposition", name: "RECHNUNGSPOS" },
            { key: "schema:erp_dbo.rechnungskopf", name: "RECHNUNGSKOPF" },
          ],
        },
        { name: "dbt", values: [{ code: "fct_umsatz" }] },
      ],
      file: SCHEMAS,
    });
  });

  test("a column: physical name, key flag, datatype and the field it maps", async () => {
    expect(await infoAt("kopfNummer")).toEqual({
      name: "RECHNUNG_NR",
      kind: "column",
      key: "schema:erp_dbo.rechnungskopf.nummer",
      facts: [
        { name: "physicalName", values: [{ code: "ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR" }] },
        { name: "keyColumn", values: [] },
        { name: "datatype", values: [{ code: "NVARCHAR(10)" }] },
        { name: "maps", values: [{ key: "field:rechnung.nummer", name: "Rechnungsnummer" }] },
      ],
      file: SCHEMAS,
    });
    // The mapped field's description is the column's meaning.
    expect((await infoAt("dimNummer"))?.facts).toContainEqual({
      name: "meaning",
      values: [{ text: "Eindeutige Nummer des Kunden, vom CRM vergeben." }],
    });
  });

  test("a surrogate key, a foreign key and a validity column", async () => {
    expect((await infoAt("kundeKey"))?.facts?.map((fact) => fact.name)).toEqual([
      "physicalName",
      "keyColumn",
      "surrogate",
      "datatype",
    ]);
    expect((await infoAt("kundeKeyRef"))?.facts).toEqual([
      { name: "physicalName", values: [{ code: "ERPDB.report.UMSATZ.KUNDE_KEY" }] },
      { name: "maps", values: [{ key: "field:rechnung.kunde", name: "Rechnungsempfänger" }] },
      {
        name: "references",
        values: [{ key: "schema:erp_report.dim_kunde.kunde_key", name: "KUNDE_KEY" }],
      },
    ]);
    expect((await infoAt("gueltigAb"))?.facts).toContainEqual({
      name: "history",
      values: [{ code: "from" }],
    });
  });

  test("on a reference, per segment: the schema, the table, the column", async () => {
    expect((await infoAt("loadsSchema"))?.key).toBe("schema:erp_dbo");
    expect((await infoAt("loadsTable"))?.key).toBe("schema:erp_dbo.rechnungsposition");
    expect((await infoAt("refTable"))?.key).toBe("schema:erp_report.dim_kunde");
    expect((await infoAt("refColumn"))?.key).toBe("schema:erp_report.dim_kunde.kunde_key");
  });

  test("hoverMarkdown labels the physical facts; a flag is its label alone", () => {
    const facts = Object.fromEntries(
      HOVER_FACT_NAMES.map((name) => [name, `label ${name}`]),
    ) as HoverLabels["facts"];
    const markdown = hoverMarkdown(
      {
        name: "RECHNUNG_NR",
        kind: "column",
        key: "schema:erp_dbo.rechnungskopf.nummer",
        facts: [
          { name: "physicalName", values: [{ code: "ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR" }] },
          { name: "keyColumn", values: [] },
          { name: "meaning", values: [{ text: "Die Nummer (eindeutig)." }] },
        ],
        file: SCHEMAS,
      },
      { key: "Key", owner: "Owner", file: "File", facts },
    );
    expect(markdown).toBe(
      [
        "**RECHNUNG\\_NR** `column`",
        [
          "label physicalName: `ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`",
          "label keyColumn",
          "label meaning: Die Nummer \\(eindeutig\\)\\.",
          "Key: `schema:erp_dbo.rechnungskopf.nummer`",
          "File: catalog/schemas/erp\\.c4v",
        ].join("  \n"),
      ].join("\n\n"),
    );
  });

  test("a physical name with a backtick stays one code span", () => {
    const markdown = hoverMarkdown({
      name: "a`b",
      kind: "table",
      key: "schema:s.t",
      facts: [{ name: "physicalName", values: [{ code: "s.a`b" }] }],
      file: SCHEMAS,
    });
    expect(markdown).toContain("`name` `` s.a`b ``");
  });

  test("line breaks in a physical name, datatype or dbt name stay inside one code span", () => {
    const facts = (["physicalName", "datatype", "dbt"] as const).map((name) => ({
      name,
      values: [{ code: "dbo\r\n\n[link](https://example.test)\r\u2028\u2029x" }],
    }));
    const markdown = hoverMarkdown({
      name: "T",
      kind: "table",
      key: "schema:s.t",
      facts,
      file: SCHEMAS,
    });
    const paragraphs = markdown.split("\n\n");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[1]?.split("  \n").slice(0, 3)).toEqual([
      "`name` `dbo  [link](https://example.test)   x`",
      "`datatype` `dbo  [link](https://example.test)   x`",
      "`dbt` `dbo  [link](https://example.test)   x`",
    ]);
  });
});

describe("outline of the golden example's schemas", () => {
  interface OutlineSymbol {
    readonly name: string;
    readonly kind: number;
    readonly detail?: string;
    readonly children?: readonly OutlineSymbol[];
  }
  const kindName = (kind: number) =>
    Object.entries(SYMBOL_KIND).find(([, value]) => value === kind)?.[0] ?? String(kind);
  const outline = (symbols: readonly OutlineSymbol[], depth = 0): string[] =>
    symbols.flatMap((symbol) => [
      `${"  ".repeat(depth)}${symbol.name} (${kindName(symbol.kind)}) ${symbol.detail ?? ""}`,
      ...outline(symbol.children ?? [], depth + 1),
    ]);

  test("schemas as namespaces, their tables as structs, columns as fields, physical names as detail", async () => {
    const document = workspace.services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri(SCHEMAS),
    );
    if (document === undefined) throw new Error(`no document ${SCHEMAS}`);
    const symbols =
      (await workspace.services.C4visual.lsp.DocumentSymbolProvider?.getSymbols(document, {
        textDocument: { uri: document.uri.toString() },
      })) ?? [];
    const lines = outline(symbols);
    expect(lines.slice(0, 5)).toEqual([
      "erp_dbo (Namespace) dbo",
      "  rechnungskopf (Struct) RECHNUNGSKOPF",
      "    nummer (Field) RECHNUNG_NR",
      "    datum (Field) RECHNUNGSDATUM",
      "    kunde (Field) KUNDEN_NR",
    ]);
    expect(lines.filter((entry) => !entry.startsWith(" "))).toEqual([
      "erp_dbo (Namespace) dbo",
      "erp_report (Namespace) report",
    ]);
    expect(lines.filter((entry) => /^ {2}\S/.test(entry))).toEqual([
      "  rechnungskopf (Struct) RECHNUNGSKOPF",
      "  rechnungsposition (Struct) RECHNUNGSPOS",
      "  kunde (Struct) KUNDE",
      "  werk (Struct) WERK",
      "  umsatz (Struct) UMSATZ",
      "  dim_kunde (Struct) DIM_KUNDE",
      "  umsatz_tag (Struct) UMSATZ_TAG",
      "  bestand (Struct) BESTAND",
      "  dim_datum (Struct) DIM_DATUM",
    ]);
  });
});

describe("navigation on the golden example's schemas", () => {
  const definition = (name: CursorName) => workspace.definition(fileOf(name), marker(name));
  const references = (name: CursorName) => workspace.references(fileOf(name), marker(name));

  test("each segment of loadsFrom and references leads to the schema, table or column it names", async () => {
    expect(await definition("loadsSchema")).toEqual([line(SCHEMAS, "schema erp_dbo", "erp_dbo")]);
    expect(await definition("loadsTable")).toEqual([
      line(SCHEMAS, "table rechnungsposition", "rechnungsposition"),
    ]);
    expect(await definition("refSchema")).toEqual([
      line(SCHEMAS, "schema erp_report", "erp_report"),
    ]);
    expect(await definition("refTable")).toEqual([line(SCHEMAS, "table dim_kunde", "dim_kunde")]);
    expect(await definition("refColumn")).toEqual([
      line(SCHEMAS, 'column kunde_key "KUNDE_KEY" { key', "kunde_key"),
    ]);
    // Inside its own schema a table's name alone.
    expect(await definition("refRelative")).toEqual([
      line(SCHEMAS, "table dim_datum", "dim_datum"),
    ]);
    expect(await workspace.origins(fileOf("refTable"), marker("refTable"))).toEqual(["dim_kunde"]);
  });

  test("maps leads to the data object and its field, holds to the data, system to the container", async () => {
    expect(await definition("mapsObject")).toEqual([
      line(DATA, "transactionData rechnungsposition", "rechnungsposition"),
    ]);
    expect(await definition("mapsField")).toEqual([
      line(DATA, "field nettowert", "nettowert", "transactionData rechnungsposition"),
    ]);
    expect(await definition("holds")).toEqual([
      line(DATA, "transactionData rechnung ", "rechnung"),
    ]);
    expect(await definition("system")).toEqual([line("catalog/systems.c4v", "container db", "db")]);
  });

  test("a table's references: the loadsFrom that names it", async () => {
    // UMSATZ's and UMSATZ_TAG's loads.
    expect(await references("kopf")).toEqual([
      line(SCHEMAS, "loadsFrom erp_dbo.rechnungsposition", "erp_dbo.rechnungskopf"),
      line(SCHEMAS, "loadsFrom erp_dbo.rechnungskopf", "erp_dbo.rechnungskopf"),
    ]);
  });

  test("a schema's and a table's references include the segments that name them in longer paths", async () => {
    // Both loads of UMSATZ start with erp_dbo, and so do DIM_KUNDE's first and UMSATZ_TAG's.
    expect(await references("schema")).toEqual([
      line(SCHEMAS, "loadsFrom erp_dbo.rechnungsposition", "erp_dbo"),
      line(SCHEMAS, "loadsFrom erp_dbo.rechnungsposition", "erp_dbo"),
      line(SCHEMAS, "loadsFrom erp_dbo.kunde", "erp_dbo"),
      line(SCHEMAS, "loadsFrom erp_dbo.rechnungskopf", "erp_dbo"),
    ]);
    expect(await references("reportSchema")).toEqual([
      line(SCHEMAS, "references erp_report.dim_kunde", "erp_report"),
    ]);
    expect(await references("dimKunde")).toEqual([
      line(SCHEMAS, "references erp_report.dim_kunde", "dim_kunde"),
      line(SCHEMAS, "references dim_kunde.kunde_key", "dim_kunde"),
    ]);
  });

  test("a key column's references: the foreign keys that point to it", async () => {
    expect(await references("kundeKey")).toEqual([
      line(SCHEMAS, "references erp_report.dim_kunde", "erp_report.dim_kunde.kunde_key"),
      line(SCHEMAS, "references dim_kunde.kunde_key", "dim_kunde.kunde_key"),
    ]);
  });

  test("a field's references include the maps paths that end at it", async () => {
    // RECHNUNGSKOPF's number, the line's and UMSATZ's header key.
    const lines = text(SCHEMAS).split("\n");
    const maps = lines.flatMap((source, n) =>
      source.includes("maps rechnung.nummer") ? [`${SCHEMAS}:${n + 1} rechnung.nummer`] : [],
    );
    expect(maps).toHaveLength(3);
    const found = await references("field");
    expect(found.filter((entry) => entry.startsWith(SCHEMAS))).toEqual(maps);
  });
});

describe("a column whose maps path the parser recovered without its start", () => {
  // `maps ->` while the field is not typed yet: a FieldPath with neither start nor hop.
  const FILE = "catalog/schemas/unfinished.c4v";
  let unfinished: LspWorkspace;

  beforeAll(async () => {
    unfinished = await lspWorkspace(
      {
        "catalog/systems.c4v": `system erp "ERP" { }`,
        [FILE]: `
schema s "S" {
  system erp
  table t "T" {
    column <|>c1 "C1" { key maps -> }
  }
  table u "U" {
    column c2 "C2" { references s.t.<|>c1 }
    column c3 "C3" { references t.<|> }
  }
}`,
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  const facts = [
    { name: "physicalName", values: [{ code: "S.T.C1" }] },
    { name: "keyColumn", values: [] },
  ];

  test("hover on the column and on a reference to it: its other facts, no maps", async () => {
    for (const marker of [0, 1]) {
      const hover = await unfinished.hover(FILE, marker);
      expect((JSON.parse(hover ?? "{}") as DeclarationInfo).facts).toEqual(facts);
    }
  });

  test("completion still offers the column, with its documentation", async () => {
    const items = await unfinished.completion(FILE, 2);
    expect(items.map((item) => item.label)).toEqual(["t.c1"]);
    const documentation = items[0]?.documentation;
    const value = typeof documentation === "object" ? documentation.value : "{}";
    expect((JSON.parse(value) as DeclarationInfo).facts).toEqual(facts);
  });
});
