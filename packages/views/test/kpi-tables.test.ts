import { getResources, type Locale } from "@c4visual/i18n";
import { elementsOfKind } from "@c4visual/model";
import {
  deriveMeasureCatalog,
  deriveReportInventory,
  filterMeasureCatalog,
  filterReportInventory,
  MEASURE_CATALOG_COLUMNS,
  type MeasureCatalog,
  measureCatalogLabels,
  REPORT_INVENTORY_COLUMNS,
  reportInventoryLabels,
  tableCsv,
  tableTexts,
  type ViewLabel,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  department,
  field,
  finding,
  measure,
  model,
  report,
  system,
  transactionData,
} from "./builders";
import { exampleDiagnostics, exampleElements, exampleModel } from "./example";

// The two tables of „Kennzahlen“: the KPI catalogue and the report
// inventory, derived from the example (examples/muster-fertigung as test/example.ts mirrors
// it), their filters and the label rows of their downloads (CSV and the web's `.xlsx`).

function catalog() {
  return deriveMeasureCatalog(exampleModel(), exampleDiagnostics());
}

function inventory() {
  return deriveReportInventory(exampleModel());
}

/** A label as the page shows it in `locale`: the text, or the key's text with its params. */
function translator(locale: Locale): (label: ViewLabel) => string {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const tree = getResources(locale, params.ns === "enums" ? "enums" : "ui");
    const template = label.key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        tree,
      );
    expect(typeof template, label.key).toBe("string");
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]));
  };
}

// A measure with `from` or a `formula` is linked: the Daten column
// follows C4V-KPI-002.
test("a measure that names its data or a formula is linked", () => {
  const built = catalog();
  for (const element of elementsOfKind(exampleModel(), "measure")) {
    const fields = element as unknown as Record<string, unknown>;
    if (fields.from === undefined && fields.formula === undefined) continue;
    expect(built.rows.find((row) => row.measure === element.key)?.linked, element.key).toBe(true);
  }
  expect(built.rows.map((row) => [row.measure, row.linked])).toEqual([
    ["measure:gutschriftenquote", true],
    ["measure:bestandsmenge", true],
    ["measure:nettoumsatz", true],
    ["measure:umsatz", false],
  ]);
});

describe("KPI catalogue", () => {
  test("one row per measure of the example, by name", () => {
    const { rows } = catalog();
    expect(rows.map((row) => row.measure)).toEqual([
      "measure:gutschriftenquote",
      "measure:bestandsmenge",
      "measure:nettoumsatz",
      "measure:umsatz",
    ]);
    expect(rows).toHaveLength(elementsOfKind(exampleModel(), "measure").length);
  });

  test("a row names department, unit, target, reports, data link and findings", () => {
    const [gutschriftenquote, bestandsmenge, nettoumsatz, umsatz] = catalog().rows;
    expect(nettoumsatz).toEqual({
      measure: "measure:nettoumsatz",
      name: "Nettoumsatz",
      aliases: ["Umsatz", "Net sales"],
      department: "org:geschaeftsfuehrung",
      unit: "EUR",
      targetValue: "+5 % gegenüber dem Vorjahr",
      reports: ["report:monatsbericht"],
      linked: true,
      findings: { error: 0, warning: 1, info: 0 },
      severity: "warning",
      codes: ["C4V-KPI-008"],
      declaredAt: {
        file: "departments/geschaeftsfuehrung/test.c4v",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    });
    expect(umsatz).toMatchObject({
      department: "org:vertrieb",
      reports: ["report:monatsbericht"],
      linked: false,
      findings: { error: 0, warning: 2, info: 1 },
      codes: ["C4V-KPI-001", "C4V-KPI-002", "C4V-KPI-008"],
    });
    expect(bestandsmenge).toMatchObject({
      department: "org:logistik",
      unit: "Stück",
      reports: [],
      linked: true,
      findings: { error: 0, warning: 0, info: 0 },
    });
    // A formula over other KPIs is linked to data (spec 1.1).
    expect(gutschriftenquote).toMatchObject({
      department: "org:geschaeftsfuehrung",
      unit: "%",
      reports: [],
      linked: true,
      findings: { error: 0, warning: 0, info: 0 },
    });
    expect(umsatz).not.toHaveProperty("unit");
    expect(umsatz).not.toHaveProperty("targetValue");
    expect(Object.keys(catalog().refs)).toEqual([
      "measure:bestandsmenge",
      "measure:gutschriftenquote",
      "measure:nettoumsatz",
      "measure:umsatz",
      "org:geschaeftsfuehrung",
      "org:logistik",
      "org:vertrieb",
      "report:monatsbericht",
    ]);
  });

  test("reports are listed by name; a measure no report shows has none", () => {
    const built = deriveMeasureCatalog(
      model(
        department("controlling"),
        measure("dso", "controlling", { name: "DSO" }),
        measure("ohne", "controlling", { name: "Ohne Bericht" }),
        report("zeta", "controlling", { name: "Zahlen", measures: ["dso", "dso"] }),
        report("alpha", "controlling", { name: "Wochenbericht", measures: ["dso"] }),
      ),
    );
    expect(built.rows.map((row) => [row.measure, row.reports])).toEqual([
      ["measure:dso", ["report:alpha", "report:zeta"]],
      ["measure:ohne", []],
    ]);
    // A page orders by its locale: the comparison is a parameter.
    const reversed = deriveMeasureCatalog(exampleModel(), [], (a, b) => (a < b ? 1 : -1));
    expect(reversed.rows[0]?.name).toBe("Umsatz");
  });

  test("the search finds a measure by its id, its name or an alias", () => {
    const shown = (text: string) =>
      filterMeasureCatalog(catalog(), { text }).map((row) => row.measure);
    expect(shown("net sales")).toEqual(["measure:nettoumsatz"]);
    expect(shown("SALES")).toEqual(["measure:nettoumsatz"]);
    expect(shown("umsatz")).toEqual(["measure:nettoumsatz", "measure:umsatz"]);
    expect(shown("nettoumsatz")).toEqual(["measure:nettoumsatz"]);
    expect(shown("  ")).toEqual([
      "measure:gutschriftenquote",
      "measure:bestandsmenge",
      "measure:nettoumsatz",
      "measure:umsatz",
    ]);
    expect(shown("Monatsbericht")).toEqual([]);
  });

  test("the Abteilung filter and „Nur ohne Daten“ narrow the rows", () => {
    const shown = (source: MeasureCatalog, filter: Parameters<typeof filterMeasureCatalog>[1]) =>
      filterMeasureCatalog(source, filter).map((row) => row.measure);
    expect(shown(catalog(), { department: "org:vertrieb" })).toEqual(["measure:umsatz"]);
    expect(shown(catalog(), { department: "org:it" })).toEqual([]);
    // Vertrieb's Umsatz names no data yet (C4V-KPI-002); the others have `from` or a `formula`.
    expect(shown(catalog(), { withoutData: true })).toEqual(["measure:umsatz"]);
    expect(shown(catalog(), { withoutData: true, department: "org:geschaeftsfuehrung" })).toEqual(
      [],
    );
    expect(shown(catalog(), { withoutData: false })).toEqual([
      "measure:gutschriftenquote",
      "measure:bestandsmenge",
      "measure:nettoumsatz",
      "measure:umsatz",
    ]);
  });

  test("the download's rows: the header, then the shown rows with the table's columns", () => {
    const t = translator("de");
    expect(tableTexts(measureCatalogLabels(catalog()), t)).toEqual([
      ["Kennzahl", "Abteilung", "Einheit", "Ziel", "Berichte", "Daten", "Befunde"],
      ["Gutschriftenquote", "Geschäftsführung", "%", "", "", "verknüpft", ""],
      ["Lagerbestand", "Logistik", "Stück", "", "", "verknüpft", ""],
      [
        "Nettoumsatz",
        "Geschäftsführung",
        "EUR",
        "+5 % gegenüber dem Vorjahr",
        "Monatsbericht Geschäftsführung",
        "verknüpft",
        "1",
      ],
      ["Umsatz", "Vertrieb", "", "", "Monatsbericht Geschäftsführung", "ohne Daten", "3"],
    ]);
    const shown = filterMeasureCatalog(catalog(), { department: "org:vertrieb" });
    expect(tableTexts(measureCatalogLabels(catalog(), shown, true), translator("en"))).toEqual([
      ["KPI", "Department", "Unit", "Target", "Reports", "Data", "Findings", "DSL path", "Source"],
      [
        "Umsatz",
        "Vertrieb",
        "",
        "",
        "Monatsbericht Geschäftsführung",
        "no data",
        "3",
        "umsatz",
        "departments/vertrieb/test.c4v:1",
      ],
    ]);
    expect(MEASURE_CATALOG_COLUMNS).toHaveLength(7);
  });
});

describe("KPI catalogue: a unit path", () => {
  // `unit rechnung.waehrung` (spec 1.1): the unit is given row by row by the currency field.
  const withPath = model(
    department("controlling"),
    transactionData("rechnung"),
    field("rechnung.waehrung", { name: "Währung" }),
    measure("umsatz", "controlling", { name: "Umsatz", unitPath: ["field:rechnung.waehrung"] }),
  );

  test("the row keeps the path and its field's name; the download names the field", () => {
    const built = deriveMeasureCatalog(withPath);
    const [row] = built.rows;
    expect(row?.unitPath).toEqual(["field:rechnung.waehrung"]);
    expect(row).not.toHaveProperty("unit");
    expect(built.refs["field:rechnung.waehrung"]?.name).toBe("Währung");
    const t = translator("de");
    expect(tableTexts(measureCatalogLabels(built), t)[1]?.[2]).toBe("Währung");
    expect(tableTexts(measureCatalogLabels(built, built.rows, true), t)[1]?.[2]).toBe(
      "rechnung.waehrung",
    );
  });
});

describe("report inventory", () => {
  test("one row per report of the example, by name", () => {
    const { rows } = inventory();
    expect(rows.map((row) => row.report)).toEqual([
      "report:monatsbericht",
      "report:schichtbericht",
    ]);
    expect(rows).toHaveLength(elementsOfKind(exampleModel(), "report").length);
  });

  test("a row names tool, local flag, KPIs, recipients and rhythm", () => {
    const [monatsbericht, schichtbericht] = inventory().rows;
    expect(monatsbericht).toEqual({
      report: "report:monatsbericht",
      name: "Monatsbericht Geschäftsführung",
      aliases: [],
      department: "org:geschaeftsfuehrung",
      tool: "element:erp",
      local: false,
      measures: ["measure:nettoumsatz", "measure:umsatz"],
      recipients: ["role:geschaeftsfuehrung.gf", "org:vertrieb"],
      trigger: { kind: "schedule", schedule: "monatlich, 3. Werktag" },
      declaredAt: {
        file: "departments/geschaeftsfuehrung/test.c4v",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    });
    expect(schichtbericht).toMatchObject({
      department: "org:produktion",
      tool: "element:produktion.schichtplan",
      local: true,
      measures: [],
      recipients: ["role:produktion.fertigungsplaner", "org:geschaeftsfuehrung"],
      trigger: { kind: "schedule", schedule: "wöchentlich" },
    });
  });

  test("the search finds a report by its id, its name or an alias; the Abteilung filter", () => {
    const built = deriveReportInventory(
      model(
        department("einkauf"),
        report("lieferanten", "einkauf", { name: "Lieferantenbewertung", aliases: ["Scorecard"] }),
      ),
    );
    expect(filterReportInventory(built, { text: "score" }).map((row) => row.report)).toEqual([
      "report:lieferanten",
    ]);
    const shown = (filter: Parameters<typeof filterReportInventory>[1]) =>
      filterReportInventory(inventory(), filter).map((row) => row.report);
    expect(shown({ text: "schicht" })).toEqual(["report:schichtbericht"]);
    expect(shown({ text: "monatsbericht" })).toEqual(["report:monatsbericht"]);
    expect(shown({ department: "org:produktion" })).toEqual(["report:schichtbericht"]);
    expect(shown({ department: "org:produktion", text: "monat" })).toEqual([]);
    expect(shown({})).toEqual(["report:monatsbericht", "report:schichtbericht"]);
  });

  test("the download's rows: a local tool says „lokal“, the rhythm is the schedule or the trigger", () => {
    expect(tableTexts(reportInventoryLabels(inventory()), translator("de"))).toEqual([
      ["Bericht", "Abteilung", "Werkzeug", "Kennzahlen", "Empfänger", "Rhythmus"],
      [
        "Monatsbericht Geschäftsführung",
        "Geschäftsführung",
        "ERP",
        "Nettoumsatz, Umsatz",
        "Geschäftsführer/in, Vertrieb",
        "monatlich, 3. Werktag",
      ],
      [
        "Schichtbericht",
        "Produktion",
        "Schichtplan.xlsx (lokal)",
        "",
        "Fertigungsplaner/in, Geschäftsführung",
        "wöchentlich",
      ],
    ]);
    const built = deriveReportInventory(
      model(
        department("vertrieb", { name: "Vertrieb" }),
        report("bedarf", "vertrieb", { trigger: "ondemand" }),
        report("leer", "vertrieb"),
      ),
    );
    expect(tableTexts(reportInventoryLabels(built, built.rows, true), translator("en"))).toEqual([
      ["Report", "Department", "Tool", "KPIs", "Recipients", "Frequency", "DSL path", "Source"],
      ["bedarf", "Vertrieb", "", "", "", "On demand", "bedarf", "departments/vertrieb/test.c4v:1"],
      ["leer", "Vertrieb", "", "", "", "", "leer", "departments/vertrieb/test.c4v:1"],
    ]);
    expect(REPORT_INVENTORY_COLUMNS).toHaveLength(6);
  });
});

describe("the tables' downloads", () => {
  test("CSV guards a text that starts like a formula (=, +, -, @)", () => {
    const formulas = model(
      department("controlling", { name: "=Controlling" }),
      system("controlling.tabelle", { name: "@Tabelle", local: true }),
      measure("marge", "controlling", {
        name: "=SUMME(A1:A9)",
        unit: "+EUR",
        targetValue: "-5 %",
      }),
      report("bericht", "controlling", {
        name: "@Bericht",
        system: "controlling.tabelle",
        measures: ["marge"],
        trigger: { schedule: "=monatlich" },
      }),
    );
    const t = translator("de");
    const kpis = deriveMeasureCatalog(formulas, [
      finding("C4V-KPI-001", "warning", "measure:marge"),
    ]);
    expect(tableCsv(tableTexts(measureCatalogLabels(kpis), t))).toBe(
      "﻿Kennzahl;Abteilung;Einheit;Ziel;Berichte;Daten;Befunde\r\n" +
        "'=SUMME(A1:A9);'=Controlling;'+EUR;'-5 %;'@Bericht;ohne Daten;1\r\n",
    );
    const reports = deriveReportInventory(formulas);
    expect(tableCsv(tableTexts(reportInventoryLabels(reports), t))).toBe(
      "﻿Bericht;Abteilung;Werkzeug;Kennzahlen;Empfänger;Rhythmus\r\n" +
        "'@Bericht;'=Controlling;'@Tabelle (lokal);'=SUMME(A1:A9);;'=monatlich\r\n",
    );
  });

  test("the same model gives the same rows, whatever the element order", () => {
    const reversed = model(...[...exampleElements()].reverse());
    expect(deriveMeasureCatalog(reversed, exampleDiagnostics())).toEqual(catalog());
    expect(deriveReportInventory(reversed)).toEqual(inventory());
    expect(JSON.parse(JSON.stringify(catalog()))).toEqual(catalog());
    expect(JSON.parse(JSON.stringify(inventory()))).toEqual(inventory());
  });
});
