import { getResources, type Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  type Diagnostic,
  elementsOfKind,
  type ModelElement,
  type SchemaKey,
  semanticModel,
  tableLoads,
} from "@c4visual/model";
import {
  COLUMN_LIST_COLUMNS,
  columnListLabels,
  DATA_SOURCE_COLUMNS,
  dataSourceHoldsLabel,
  dataSourcesLabels,
  dataSourcesLine,
  deriveColumnList,
  deriveDataSources,
  deriveFieldList,
  deriveLoadTable,
  deriveSourceCoverage,
  deriveStoredIn,
  FIELD_LIST_COLUMNS,
  fieldListLabels,
  filterDataSources,
  filterLoadTable,
  LOAD_TABLE_COLUMNS,
  loadTableLabels,
  sourceCoverageLine,
  storedInLines,
  tableCsv,
  tableTexts,
  type ViewLabel,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  column,
  container,
  field,
  iface,
  masterData,
  model,
  schema,
  system,
  table,
  transactionData,
} from "./builders";
import { exampleDiagnostics, exampleModel } from "./example";

// The tables of Architektur › „Datenquellen“ and the table pages: the table list, the columns
// of a table, the loads, the coverage and „Gespeichert in“,
// wrapping the physical layer of the derived business model over the example
// (examples/muster-fertigung as test/example.ts mirrors it), and the label rows of their
// downloads (CSV and the web's `.xlsx`). The example is derived once per file.

/** A label as the page shows it in `locale`: the text, or the key's text with its params. */
function translator(locale: Locale): (label: ViewLabel) => string {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const count = params.count;
    const name = count === undefined ? label.key : `${label.key}_${count === 1 ? "one" : "other"}`;
    const tree = getResources(locale, params.ns === "enums" ? "enums" : "ui");
    const template = name
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        tree,
      );
    expect(typeof template, name).toBe("string");
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, param: string) => String(params[param]));
  };
}

const de = translator("de");
const en = translator("en");

/** `value`, which the test expects to exist. */
function defined<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  return value as T;
}

/** The same model with its elements inserted in the reverse order. */
function reversed(built: CompanyModel): CompanyModel {
  return {
    ...built,
    elements: Object.fromEntries(
      Object.entries(built.elements).reverse(),
    ) as CompanyModel["elements"],
  };
}

/** `built` declared at `line` (0-based) of its file. */
function at<T extends ModelElement>(built: T, line: number): T {
  const range = { start: { line, character: 2 }, end: { line, character: 30 } };
  return { ...built, provenance: { ...built.provenance, range, selectionRange: range } };
}

const EXAMPLE = exampleModel();
const DIAGNOSTICS: readonly Diagnostic[] = exampleDiagnostics();
const SEMANTIC = semanticModel(EXAMPLE);
const SOURCES = deriveDataSources(EXAMPLE, DIAGNOSTICS, SEMANTIC);

/** A row of the example's Datenquellen table. */
function row(key: string) {
  return defined(SOURCES.rows.find((candidate) => candidate.table === key));
}

/**
 * A small landscape whose DWH loads from two systems: the ERP's invoices through two interfaces
 * with their rhythms, the CRM's customers through none (C4V-SRC-005).
 */
function platform(): CompanyModel {
  return model(
    system("erp", { name: "ERP" }),
    system("crm", { name: "CRM" }),
    system("bi", { name: "Berichtsplattform" }),
    container("bi.dwh", { name: "DWH" }),
    masterData("kunde", { name: "Kundenstamm", leading: "crm" }),
    field("kunde.nummer", { name: "Kundennummer", key: true }),
    transactionData("rechnung", { name: "Ausgangsrechnung", origin: "erp" }),
    field("rechnung.nummer", { name: "Rechnungsnummer", key: true }),
    field("rechnung.netto", { name: "Nettowert", type: "amount" }),
    iface("erp_bi", "erp", "bi", {
      name: "Bewegungsdaten",
      carries: ["rechnung"],
      trigger: { schedule: "nächtlich" },
    }),
    iface("erp_bi_tag", "erp", "bi.dwh", {
      name: "Tagesabzug",
      carries: ["rechnung"],
      trigger: "event",
    }),
    schema("erp_dbo", { name: "dbo", system: "erp", database: "ERPDB" }),
    table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
    column("erp_dbo.kopf.nummer", { name: "NR", key: true, maps: ["field:rechnung.nummer"] }),
    column("erp_dbo.kopf.netto", { name: "NETTO", maps: ["field:rechnung.netto"] }),
    schema("crm_dbo", { name: "dbo", system: "crm" }),
    table("crm_dbo.account", { name: "ACCOUNT", holds: ["kunde"] }),
    column("crm_dbo.account.nr", { name: "ACCOUNT_NO", key: true, maps: ["field:kunde.nummer"] }),
    schema("bi_mart", { name: "mart", system: "bi.dwh", database: "BIDW" }),
    table("bi_mart.fakt", {
      name: "FACT_SALES",
      holds: ["rechnung"],
      loadsFrom: ["erp_dbo.kopf"],
      dbt: "fct_sales",
    }),
    at(column("bi_mart.fakt.nummer", { name: "INVOICE_NO", maps: ["field:rechnung.nummer"] }), 3),
    at(column("bi_mart.fakt.kunde", { name: "CUSTOMER_KEY", references: "bi_mart.dim.key" }), 4),
    at(column("bi_mart.fakt.netto", { name: "NET_AMOUNT", maps: ["field:rechnung.netto"] }), 5),
    table("bi_mart.dim", {
      name: "DIM_CUSTOMER",
      holds: ["kunde"],
      loadsFrom: ["crm_dbo.account"],
    }),
    column("bi_mart.dim.key", { name: "CUSTOMER_KEY", key: true, surrogate: true }),
    column("bi_mart.dim.nr", { name: "CUSTOMER_NO", maps: ["field:kunde.nummer"] }),
  );
}

describe("the Datenquellen table", () => {
  test("one row per table of the derived model, every cell the physical model's", () => {
    const { tables, storage } = SEMANTIC.physical;
    expect(SOURCES.rows.map((entry) => entry.table).sort()).toEqual(
      tables.map((entry) => entry.table),
    );
    for (const lineage of tables) {
      const entry = row(lineage.table);
      expect(entry, lineage.table).toMatchObject({
        system: lineage.system,
        role: lineage.role,
        side: lineage.role === "source" ? "source" : "dwh",
        loadsFrom: lineage.loadsFrom,
        loadedInto: lineage.loadedBy,
        stores: storage.objects
          .filter((data) => data.tables.some((stored) => stored.table === lineage.table))
          .map((data) => data.data),
        columns: elementsOfKind(EXAMPLE, "column").filter((col) => col.parent === lineage.table)
          .length,
      });
    }
  });

  test("rows by physical name, then key; the filter „Quellsysteme | DWH“ splits them", () => {
    expect(SOURCES.rows.map((entry) => `${entry.name} ${entry.side}`)).toEqual([
      "BESTAND dwh",
      "DIM_DATUM dwh",
      "DIM_KUNDE dwh",
      "KUNDE source",
      "KUNDE source",
      "RECHNUNGSKOPF source",
      "RECHNUNGSPOS source",
      "UMSATZ dwh",
      "UMSATZ_TAG dwh",
      "WERK source",
    ]);
    expect(filterDataSources(SOURCES, { side: "source" }).map((entry) => entry.table)).toEqual([
      "schema:erp_dbo.kunde",
      "schema:wms_dbo.kunde",
      "schema:erp_dbo.rechnungskopf",
      "schema:erp_dbo.rechnungsposition",
      "schema:erp_dbo.werk",
    ]);
    expect(filterDataSources(SOURCES, { side: "dwh" }).map((entry) => entry.name)).toEqual([
      "BESTAND",
      "DIM_DATUM",
      "DIM_KUNDE",
      "UMSATZ",
      "UMSATZ_TAG",
    ]);
  });

  test("a row names its schema, system, role, data, loads, dbt model and caveats", () => {
    expect(row("schema:erp_report.umsatz")).toMatchObject({
      name: "UMSATZ",
      schema: "schema:erp_report",
      schemaName: "report",
      database: "ERPDB",
      owner: "element:erp.db",
      system: "element:erp",
      role: "fact",
      holds: ["data:rechnungsposition"],
      holdsOrg: [],
      stores: ["data:rechnung", "data:rechnungsposition"],
      loadsFrom: ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      dbt: "fct_umsatz",
      caveats: ["Gutschriften sind negative Zeilen."],
    });
    expect(row("schema:erp_report.dim_datum")).toMatchObject({ role: "dimension", kind: "date" });
    expect(row("schema:erp_dbo.werk")).toMatchObject({ holds: [], holdsOrg: ["site"] });
    // The warehouse system's schema is on the system itself and names no database.
    const wms = row("schema:wms_dbo.kunde");
    expect(wms).toMatchObject({ owner: "element:wms", system: "element:wms" });
    expect(wms).not.toHaveProperty("database");
  });

  test("a repeated `holds` adds nothing: „Bildet ab“ names each org dimension and data once", () => {
    // Repeated `holds` statements add (spec 1.2): the builder keeps every one.
    const built = model(
      system("erp", { name: "ERP" }),
      masterData("kunde", { name: "Kundenstamm", leading: "erp" }),
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site", "site"] }),
      table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde", "kunde"] }),
    );
    const sources = deriveDataSources(built, [], semanticModel(built));
    const entry = (key: string) =>
      defined(sources.rows.find((candidate) => candidate.table === key));
    expect(entry("schema:erp_dbo.werk").holdsOrg).toEqual(["site"]);
    expect(entry("schema:erp_dbo.kunde").holds).toEqual(["data:kunde"]);
    expect(de(dataSourceHoldsLabel(sources.refs, entry("schema:erp_dbo.werk")))).toBe("Werk");
    expect(de(dataSourceHoldsLabel(sources.refs, entry("schema:erp_dbo.kunde")))).toBe(
      "Kundenstamm",
    );
  });

  test("Befunde counts the findings of the table and of its columns", () => {
    for (const entry of SOURCES.rows) {
      const found = DIAGNOSTICS.filter(
        (d) => d.target === entry.table || d.target?.startsWith(`${entry.table}.`),
      );
      const count = (severity: string) => found.filter((d) => d.severity === severity).length;
      expect(entry.findings, entry.table).toEqual({
        error: count("error"),
        warning: count("warning"),
        info: count("info"),
      });
    }
    // C4V-SRC-016 is a finding of the dimension's column BRANCHE.
    expect(row("schema:erp_report.dim_kunde")).toMatchObject({
      severity: "warning",
      codes: ["C4V-SRC-003", "C4V-SRC-004", "C4V-SRC-005", "C4V-SRC-016"],
    });
    expect(row("schema:erp_dbo.rechnungskopf")).not.toHaveProperty("severity");
  });

  test("the search finds tables by name, path, column, schema, database and system", () => {
    const found = (text: string) =>
      filterDataSources(SOURCES, { text }).map((entry) => entry.table);
    expect(found("empfaenger_id")).toEqual(["schema:wms_dbo.kunde"]);
    expect(found("Lagerverwaltung")).toEqual(["schema:wms_dbo.kunde"]);
    expect(found("erp_report.dim")).toEqual([
      "schema:erp_report.dim_datum",
      "schema:erp_report.dim_kunde",
    ]);
    expect(found("ERPDB report umsatz")).toEqual([
      "schema:erp_report.umsatz",
      "schema:erp_report.umsatz_tag",
    ]);
    expect(found("erp-datenbank werk_name")).toEqual(["schema:erp_dbo.werk"]);
    expect(filterDataSources(SOURCES, { system: "element:wms" })).toHaveLength(1);
    expect(
      filterDataSources(SOURCES, { side: "dwh", findings: true }).map((entry) => entry.name),
    ).toEqual(["BESTAND", "DIM_KUNDE", "UMSATZ", "UMSATZ_TAG"]);
    expect(filterDataSources(SOURCES, {})).toEqual(SOURCES.rows);
  });

  test("the count line in de and en", () => {
    const line = (side: "source" | "dwh", t: (label: ViewLabel) => string) =>
      dataSourcesLine(filterDataSources(SOURCES, { side }), side)
        .map((group) => group.map(t).join(" "))
        .join(" · ");
    expect(line("source", de)).toBe("5 Tabellen in 2 Systemen · 12 Spalten");
    expect(line("dwh", de)).toBe("5 Tabellen in 1 DWH · 21 Spalten");
    expect(line("source", en)).toBe("5 tables in 2 systems · 12 columns");
    const one = dataSourcesLine([row("schema:erp_dbo.werk")], "source");
    expect(one.map((group) => group.map(de).join(" ")).join(" · ")).toBe(
      "1 Tabelle in 1 System · 2 Spalten",
    );
  });

  test("the download rows of both lists in de and en, Expert columns too", () => {
    const source = tableTexts(dataSourcesLabels(SOURCES, "source"), de);
    expect(source[0]).toEqual([
      "Tabelle",
      "System",
      "Schema",
      "Bildet ab",
      "Spalten",
      "Geladen in",
      "Befunde",
    ]);
    expect(source.slice(1)).toEqual([
      ["KUNDE", "ERP · ERP-Datenbank", "ERPDB · dbo", "Kundenstamm", "2", "DIM_KUNDE (ERP)", ""],
      ["KUNDE", "Lagerverwaltung (LVS)", "dbo", "Kundenstamm", "2", "DIM_KUNDE (ERP)", "1"],
      [
        "RECHNUNGSKOPF",
        "ERP · ERP-Datenbank",
        "ERPDB · dbo",
        "Ausgangsrechnung",
        "3",
        "UMSATZ (ERP), UMSATZ_TAG (ERP)",
        "",
      ],
      [
        "RECHNUNGSPOS",
        "ERP · ERP-Datenbank",
        "ERPDB · dbo",
        "Rechnungsposition",
        "3",
        "UMSATZ (ERP)",
        "",
      ],
      ["WERK", "ERP · ERP-Datenbank", "ERPDB · dbo", "Werk", "2", "", ""],
    ]);
    const dwh = tableTexts(dataSourcesLabels(SOURCES, "dwh", undefined, true), de);
    expect(dwh[0]).toEqual([
      "Tabelle",
      "System",
      "Schema",
      "Rolle",
      "Bildet ab",
      "Lädt aus",
      "dbt-Modell",
      "Befunde",
      "DSL-Pfad",
      "Quelle",
    ]);
    expect(dwh.map((cells) => cells.slice(3, 8))).toEqual([
      ["Rolle", "Bildet ab", "Lädt aus", "dbt-Modell", "Befunde"],
      ["Fakt", "Lagerbestand", "", "", "1"],
      ["Datum", "Kalender", "", "", ""],
      ["Dimension", "Kundenstamm", "KUNDE (ERP), KUNDE (Lagerverwaltung (LVS))", "dim_kunde", "5"],
      ["Fakt", "Rechnungsposition", "RECHNUNGSKOPF (ERP), RECHNUNGSPOS (ERP)", "fct_umsatz", "2"],
      ["Fakt", "Ausgangsrechnung", "RECHNUNGSKOPF (ERP)", "", "1"],
    ]);
    expect(dwh[3]?.slice(8)).toEqual(["erp_report.dim_kunde", "catalog/test.c4v:1"]);
    expect(tableTexts(dataSourcesLabels(SOURCES, "dwh"), en)[0]).toEqual([
      "Table",
      "System",
      "Schema",
      "Role",
      "Maps",
      "Loads from",
      "dbt model",
      "Findings",
    ]);
    expect(DATA_SOURCE_COLUMNS.source).toHaveLength(7);
  });
});

describe("the columns of a table", () => {
  test("every column with its type, key, reference, mapping and the physical model's lineage", () => {
    const list = defined(deriveColumnList(EXAMPLE, "schema:erp_report.umsatz", DIAGNOSTICS));
    expect(list).toMatchObject({ table: "schema:erp_report.umsatz", role: "fact" });
    for (const entry of list.rows) {
      const lineage = SEMANTIC.physical.columns.find((col) => col.column === entry.column);
      expect(entry.loadsFrom, entry.column).toEqual(lineage?.sources ?? []);
      expect(entry.ambiguous, entry.column).toBe(lineage?.ambiguous ?? false);
    }
    const byName = (name: string) => defined(list.rows.find((entry) => entry.name === name));
    expect(byName("KUNDE_KEY")).toMatchObject({
      references: "schema:erp_report.dim_kunde.kunde_key",
      maps: ["field:rechnung.kunde"],
      field: "field:rechnung.kunde",
      object: "data:rechnung",
      role: true,
      loadsFrom: [],
    });
    expect(byName("NETTO")).toMatchObject({
      datatype: "DECIMAL(15,2)",
      field: "field:rechnungsposition.nettowert",
      role: false,
      loadsFrom: ["schema:erp_dbo.rechnungsposition.nettowert"],
      caveats: ["In der Belegwährung der Rechnung, nicht umgerechnet."],
    });
    expect(byName("POS_NR")).toMatchObject({ key: true });
    expect(deriveColumnList(EXAMPLE, "schema:erp_report" as SchemaKey)).toBeUndefined();
  });

  test("an ambiguous lineage lists both columns, the other system's with its system", () => {
    const list = defined(deriveColumnList(EXAMPLE, "schema:erp_report.dim_kunde", DIAGNOSTICS));
    const branche = defined(list.rows.find((entry) => entry.name === "BRANCHE"));
    expect(branche).toMatchObject({
      ambiguous: true,
      loadsFrom: ["schema:erp_dbo.kunde.branche", "schema:wms_dbo.kunde.branche"],
      findings: { error: 0, warning: 1, info: 0 },
      codes: ["C4V-SRC-016"],
    });
    expect(list.systems).toEqual({
      "schema:erp_dbo.kunde": "element:erp",
      "schema:wms_dbo.kunde": "element:wms",
    });
    const rows = tableTexts(columnListLabels(list), de);
    expect(rows.find((cells) => cells[0] === "BRANCHE")?.[5]).toBe(
      "KUNDE.BRANCHE, KUNDE.BRANCHE (Lagerverwaltung (LVS))",
    );
    // The surrogate key is the DWH's own.
    expect(rows.find((cells) => cells[0] === "KUNDE_KEY")?.slice(1, 6)).toEqual([
      "INT",
      "ja",
      "",
      "",
      "Schlüssel des DWH",
    ]);
  });

  test("columns in source order; the download rows in de and en", () => {
    const list = defined(deriveColumnList(platform(), "schema:bi_mart.fakt"));
    expect(list.rows.map((entry) => entry.name)).toEqual([
      "INVOICE_NO",
      "CUSTOMER_KEY",
      "NET_AMOUNT",
    ]);
    const rows = tableTexts(columnListLabels(list, true), de);
    expect(rows).toEqual([
      [
        "Spalte",
        "Datentyp",
        "Schlüssel",
        "Verweis auf",
        "Bildet ab",
        "Lädt aus",
        "Hinweise",
        "DSL-Pfad",
        "Quelle",
      ],
      [
        "INVOICE_NO",
        "",
        "",
        "",
        "Rechnungsnummer · Ausgangsrechnung",
        "KOPF.NR (ERP)",
        "",
        "bi_mart.fakt.nummer",
        "catalog/test.c4v:4",
      ],
      [
        "CUSTOMER_KEY",
        "",
        "",
        "DIM_CUSTOMER.CUSTOMER_KEY",
        "",
        "Schlüssel des DWH",
        "",
        "bi_mart.fakt.kunde",
        "catalog/test.c4v:5",
      ],
      [
        "NET_AMOUNT",
        "",
        "",
        "",
        "Nettowert · Ausgangsrechnung",
        "KOPF.NETTO (ERP)",
        "",
        "bi_mart.fakt.netto",
        "catalog/test.c4v:6",
      ],
    ]);
    expect(tableTexts(columnListLabels(list), en)[0]).toEqual([
      "Column",
      "Data type",
      "Key",
      "References to",
      "Maps",
      "Loads from",
      "Caveats",
    ]);
    expect(COLUMN_LIST_COLUMNS).toHaveLength(7);
    // A references column maps a role.
    const umsatz = defined(deriveColumnList(EXAMPLE, "schema:erp_report.umsatz"));
    const roles = tableTexts(columnListLabels(umsatz), en).filter((cells) => cells[3] !== "");
    expect(roles.map((cells) => cells[4]).slice(1)).toEqual([
      "Rechnungsdatum (role)",
      "Rechnungsempfänger (role)",
    ]);
  });
});

describe("the loads", () => {
  test("one row per load of the physical model; what no interface carries is C4V-SRC-005's", () => {
    const loads = deriveLoadTable(EXAMPLE, SEMANTIC);
    expect(loads.rows.map((entry) => `${entry.from} ${entry.into}`).sort()).toEqual(
      SEMANTIC.physical.tables
        .flatMap((lineage) => lineage.loadsFrom.map((from) => `${from} ${lineage.table}`))
        .sort(),
    );
    expect(loads.rows.map((entry) => [entry.into, entry.from])).toEqual([
      ["schema:erp_report.dim_kunde", "schema:erp_dbo.kunde"],
      ["schema:erp_report.dim_kunde", "schema:wms_dbo.kunde"],
      ["schema:erp_report.umsatz", "schema:erp_dbo.rechnungskopf"],
      ["schema:erp_report.umsatz", "schema:erp_dbo.rechnungsposition"],
      ["schema:erp_report.umsatz_tag", "schema:erp_dbo.rechnungskopf"],
    ]);
    const uncovered = loads.rows.flatMap((entry) =>
      entry.uncovered.map((data) => `${entry.into} ${entry.from} ${data}`),
    );
    expect(uncovered).toEqual(
      DIAGNOSTICS.filter((d) => d.code === "C4V-SRC-005").map(
        (d) => `${d.params.table} ${d.params.from} ${d.params.data}`,
      ),
    );
    expect(loads.rows.every((entry) => entry.interfaces.length === 0)).toBe(true);
    const rows = tableTexts(loadTableLabels(loads), de);
    expect(rows[2]).toEqual([
      "KUNDE (Lagerverwaltung (LVS))",
      "DIM_KUNDE (ERP)",
      "Kundenstamm · Kontakt- und Vertriebsdaten",
      "",
      "",
    ]);
  });

  test("the covering interfaces and their rhythm, one download row per interface", () => {
    const built = platform();
    const loads = deriveLoadTable(built);
    expect(loads.rows).toEqual([
      {
        from: "schema:crm_dbo.account",
        into: "schema:bi_mart.dim",
        fromSystem: "element:crm",
        intoSystem: "element:bi",
        data: ["data:kunde"],
        interfaces: [],
        uncovered: ["data:kunde"],
      },
      {
        from: "schema:erp_dbo.kopf",
        into: "schema:bi_mart.fakt",
        fromSystem: "element:erp",
        intoSystem: "element:bi",
        data: ["data:rechnung"],
        interfaces: [
          {
            interface: "interface:erp_bi",
            trigger: { kind: "schedule", schedule: "nächtlich" },
          },
          { interface: "interface:erp_bi_tag", trigger: { kind: "event" } },
        ],
        uncovered: [],
      },
    ]);
    // The same as the model's reading of the loads (C4V-SRC-005's).
    expect(
      loads.rows.map((entry) => ({
        table: entry.into,
        from: entry.from,
        interfaces: entry.interfaces.map((covering) => covering.interface),
      })),
    ).toEqual(
      tableLoads(built).map((load) => ({
        table: load.table,
        from: load.from,
        interfaces: load.interfaces,
      })),
    );
    expect(tableTexts(loadTableLabels(loads), de)).toEqual([
      ["Lädt aus", "Geladen in", "Daten", "Schnittstelle", "Rhythmus"],
      ["ACCOUNT (CRM)", "DIM_CUSTOMER (Berichtsplattform)", "Kundenstamm", "", ""],
      [
        "KOPF (ERP)",
        "FACT_SALES (Berichtsplattform)",
        "Ausgangsrechnung",
        "Bewegungsdaten",
        "nächtlich",
      ],
      [
        "KOPF (ERP)",
        "FACT_SALES (Berichtsplattform)",
        "Ausgangsrechnung",
        "Tagesabzug",
        "Ereignisgesteuert",
      ],
    ]);
    expect(tableTexts(loadTableLabels(loads), en)[0]).toEqual([
      "Loads from",
      "Loaded into",
      "Data",
      "Interface",
      "Frequency",
    ]);
    expect(LOAD_TABLE_COLUMNS).toHaveLength(5);
    expect(filterLoadTable(loads, { table: "schema:erp_dbo.kopf" })).toEqual([loads.rows[1]]);
    expect(filterLoadTable(loads, { system: "element:crm" })).toEqual([loads.rows[0]]);
    expect(filterLoadTable(loads, { system: "element:bi" })).toEqual(loads.rows);
  });
});

describe("the coverage", () => {
  test("the counts are the physical model's, the line in de and en", () => {
    const coverage = deriveSourceCoverage(EXAMPLE, SEMANTIC);
    const physical = SEMANTIC.physical.coverage;
    expect(coverage).toEqual({
      measures: SEMANTIC.coverage.measures.length,
      sourced: physical.sourced.length,
      facts: physical.facts.length,
      factTables: physical.facts.filter((fact) => fact.tables.length > 0).length,
      dimensions: physical.dimensions.length,
      dimensionTables: physical.dimensions.filter((dimension) => dimension.tables.length > 0)
        .length,
    });
    expect(coverage).toEqual({
      measures: 4,
      sourced: 1,
      facts: 3,
      factTables: 3,
      dimensions: 3,
      dimensionTables: 1,
    });
    expect(sourceCoverageLine(coverage).map(de)).toEqual([
      "1 von 4 Kennzahlen bis zur Quelle belegt",
      "3 von 3 Bewegungsdaten mit Faktentabelle",
      "1 von 3 Dimensionen mit Dimensionstabelle",
    ]);
    expect(sourceCoverageLine(coverage).map(en)).toEqual([
      "1 of 4 KPIs traced to the source",
      "3 of 3 transaction data with a fact table",
      "1 of 3 dimensions with a dimension table",
    ]);
  });
});

describe("„Gespeichert in“", () => {
  test("per field one line per system, the physical model's storage; a references column is none", () => {
    const stored = defined(deriveStoredIn(EXAMPLE, "data:rechnung", SEMANTIC));
    const storage = SEMANTIC.physical.storage.fields.filter((entry) =>
      entry.field.startsWith("field:rechnung."),
    );
    expect(stored.fields.map((entry) => entry.field)).toEqual(storage.map((entry) => entry.field));
    for (const entry of stored.fields) {
      expect(entry.systems.flatMap((line) => line.columns)).toEqual(
        storage.find((candidate) => candidate.field === entry.field)?.columns,
      );
    }
    expect(storedInLines(stored, "field:rechnung.nummer")).toEqual([
      "ERP · RECHNUNGSKOPF.RECHNUNG_NR, RECHNUNGSPOS.RECHNUNG_NR, UMSATZ.RECHNUNG_NR",
    ]);
    // UMSATZ.KUNDE_KEY references the customer dimension: no storage of the Rechnungsempfänger.
    expect(storedInLines(stored, "field:rechnung.kunde")).toEqual([
      "ERP · RECHNUNGSKOPF.KUNDEN_NR",
    ]);
    expect(storedInLines(stored, "field:rechnung.faelligkeit")).toEqual([]);
    expect(deriveStoredIn(EXAMPLE, "element:erp" as never)).toBeUndefined();
  });

  test("the leading system first, then the others", () => {
    const stored = defined(deriveStoredIn(platform(), "data:kunde"));
    expect(stored.fields).toEqual([
      {
        field: "field:kunde.nummer",
        systems: [
          {
            system: "element:crm",
            leading: true,
            columns: [expect.objectContaining({ column: "schema:crm_dbo.account.nr" })],
          },
          {
            system: "element:bi",
            leading: false,
            columns: [expect.objectContaining({ column: "schema:bi_mart.dim.nr" })],
          },
        ],
      },
    ]);
    expect(storedInLines(stored, "field:kunde.nummer")).toEqual([
      "CRM · ACCOUNT.ACCOUNT_NO",
      "Berichtsplattform · DIM_CUSTOMER.CUSTOMER_NO",
    ]);
    const kunde = defined(deriveStoredIn(EXAMPLE, "data:kunde", SEMANTIC));
    expect(storedInLines(kunde, "field:kunde.branche")).toEqual([
      "ERP · KUNDE.BRANCHE, DIM_KUNDE.BRANCHE",
      "Lagerverwaltung (LVS) · KUNDE.BRANCHE",
    ]);
  });

  test("the field list's download gains „Gespeichert in“ after „Verweis auf“", () => {
    const list = defined(deriveFieldList(platform(), "data:rechnung"));
    const stored = defined(deriveStoredIn(platform(), "data:rechnung"));
    expect(tableTexts(fieldListLabels(list), de)[0]).toHaveLength(FIELD_LIST_COLUMNS.length + 1);
    const rows = tableTexts(fieldListLabels(list, false, stored), de);
    expect(rows[0]?.slice(4, 6)).toEqual(["Verweis auf", "Gespeichert in"]);
    expect(rows.slice(1).map((cells) => [cells[1], cells[5]])).toEqual([
      ["Nettowert", "ERP · KOPF.NETTO\nBerichtsplattform · FACT_SALES.NET_AMOUNT"],
      ["Rechnungsnummer", "ERP · KOPF.NR\nBerichtsplattform · FACT_SALES.INVOICE_NO"],
    ]);
    expect(tableTexts(fieldListLabels(list, false, stored), en)[0]?.[5]).toBe("Stored in");
  });
});

test("the downloads guard a text that starts like a formula (=, +, -, @)", () => {
  const formulas = model(
    system("erp", { name: "=ERP" }),
    masterData("kunde", { name: "+Kunde", leading: "erp" }),
    field("kunde.nummer", { name: "@Nummer", key: true }),
    schema("dbo", { name: "-dbo", system: "erp" }),
    table("dbo.kunde", { name: "=HYPERLINK(1)", holds: ["kunde"] }),
    column("dbo.kunde.nr", { name: "@NR", key: true, maps: ["field:kunde.nummer"] }),
  );
  const t = translator("de");
  const sources = deriveDataSources(formulas);
  expect(tableCsv(tableTexts(dataSourcesLabels(sources, "source"), t))).toBe(
    "﻿Tabelle;System;Schema;Bildet ab;Spalten;Geladen in;Befunde\r\n" +
      "'=HYPERLINK(1);'=ERP;'-dbo;'+Kunde;1;;\r\n",
  );
  const list = defined(deriveColumnList(formulas, "schema:dbo.kunde"));
  expect(tableCsv(tableTexts(columnListLabels(list), t))).toContain(
    "'@NR;;ja;;'@Nummer · +Kunde;;",
  );
  expect(
    tableCsv(
      tableTexts(
        fieldListLabels(
          defined(deriveFieldList(formulas, "data:kunde")),
          false,
          deriveStoredIn(formulas, "data:kunde"),
        ),
        t,
      ),
    ),
  ).toContain(";'=ERP · =HYPERLINK(1).@NR;");
});

test("a data `holds` names twice is one entry of „Bildet ab“", () => {
  // List statements add up, duplicates included (spec §5): `holds kunde, kunde`.
  const twice = model(
    system("erp", { name: "ERP" }),
    masterData("kunde", { name: "Kunde", leading: "erp" }),
    schema("dbo", { name: "dbo", system: "erp" }),
    table("dbo.kunde", { name: "KUNDE", holds: ["kunde", "kunde"] }),
  );
  const sources = deriveDataSources(twice);
  expect(sources.rows[0]?.holds).toEqual(["data:kunde"]);
  expect(tableTexts(dataSourcesLabels(sources, "source"), translator("de"))[1]?.[3]).toBe("Kunde");
});

test("a repeated `holds site` stays „Werk“, never „Werk, Gesellschaft“", () => {
  const twice = model(
    system("erp", { name: "ERP" }),
    schema("dbo", { name: "dbo", system: "erp" }),
    table("dbo.werk", { name: "WERK", holdsOrg: ["site", "site"] }),
    table("dbo.beides", { name: "BEIDES", holdsOrg: ["site", "legalEntity", "site"] }),
  );
  const sources = deriveDataSources(twice);
  const row = (key: string) => sources.rows.find((entry) => entry.table === key);
  expect(row("schema:dbo.werk")?.holdsOrg).toEqual(["site"]);
  expect(row("schema:dbo.werk")?.role).toBe(
    deriveDataSources(
      model(
        system("erp", { name: "ERP" }),
        schema("dbo", { name: "dbo", system: "erp" }),
        table("dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
      ),
    ).rows[0]?.role,
  );
  expect(row("schema:dbo.beides")?.holdsOrg).toEqual(["site", "legalEntity"]);
  const t = translator("de");
  const texts = tableTexts(dataSourcesLabels(sources, "source"), t);
  expect(texts.find((cells) => cells[0] === "WERK")?.[3]).toBe(
    t({ key: "views.table.sources.holds.site" }),
  );
  expect(texts.find((cells) => cells[0] === "BEIDES")?.[3]).toBe(
    t({ key: "views.table.sources.holds.siteAndLegalEntity" }),
  );
});

test("the tables are deterministic and independent of the element order", () => {
  const derive = (built: CompanyModel) => {
    const semantic = semanticModel(built);
    return {
      sources: deriveDataSources(built, DIAGNOSTICS, semantic),
      columns: deriveColumnList(built, "schema:erp_report.dim_kunde", DIAGNOSTICS, semantic),
      loads: deriveLoadTable(built, semantic),
      coverage: deriveSourceCoverage(built, semantic),
      stored: deriveStoredIn(built, "data:kunde", semantic),
    };
  };
  const once = derive(EXAMPLE);
  expect(derive(exampleModel())).toEqual(once);
  expect(derive(reversed(exampleModel()))).toEqual(once);
  expect(JSON.parse(JSON.stringify(once))).toEqual(once);
});
