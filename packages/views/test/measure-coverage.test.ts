import { getResources, type Locale } from "@c4visual/i18n";
import { type CompanyModel, semanticModel } from "@c4visual/model";
import {
  coverageLines,
  deriveMeasureCoverage,
  filterMeasureCoverage,
  MEASURE_COVERAGE_COLUMNS,
  type MeasureCoverageRow,
  measureCoverageLabels,
  measureCoverageLine,
  tableCsv,
  tableTexts,
  type ViewLabel,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  column,
  department,
  field,
  masterData,
  measure,
  model,
  report,
  schema,
  system,
  table,
  transactionData,
} from "./builders";
import { exampleModel } from "./example";

// The coverage report „Herkunft der Kennzahlen“: every KPI with whether its origin
// reaches a source column (`PhysicalCoverage.sourced`), the source columns of a traced
// one and the reason of an untraced one, over the example (examples/muster-fertigung as
// test/example.ts mirrors it) and small models; the filters, the count line and the download's
// label rows. The example is derived once per file.

/** A label as the page shows it in `locale`: the text, or the key's text with its params. */
function translator(locale: Locale): (label: ViewLabel) => string {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const count = params.count;
    const name = count === undefined ? label.key : `${label.key}_${count === 1 ? "one" : "other"}`;
    const template = name
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        getResources(locale, "ui"),
      );
    expect(typeof template, name).toBe("string");
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, param: string) => String(params[param]));
  };
}

const de = translator("de");
const en = translator("en");
const EXAMPLE = exampleModel();
const COVERAGE = deriveMeasureCoverage(EXAMPLE, semanticModel(EXAMPLE));

function row(rows: readonly MeasureCoverageRow[], key: string): MeasureCoverageRow {
  const found = rows.find((candidate) => candidate.measure === key);
  expect(found, key).toBeDefined();
  return found as MeasureCoverageRow;
}

/**
 * A landscape with two source systems: invoices in the ERP (lines with NETTO), deliveries in the
 * WMS (a table without a mapped column), orders nowhere; KPIs over a field, over records, a
 * formula over both systems, a formula without operands and a `from` that names nothing.
 */
function landscape(): CompanyModel {
  return model(
    system("erp", { name: "ERP" }),
    system("wms", { name: "LVS" }),
    department("controlling", { name: "Controlling" }),
    masterData("kunde", { name: "Kundenstamm", leading: "erp" }),
    transactionData("rechnung", { name: "Rechnung", origin: "erp" }),
    field("rechnung.netto", { name: "Nettowert", type: "amount" }),
    transactionData("lieferung", { name: "Lieferung", origin: "wms" }),
    transactionData("auftrag", { name: "Auftrag", origin: "erp" }),
    field("auftrag.netto", { name: "Auftragswert", type: "amount" }),
    schema("erp_dbo", { name: "dbo", system: "erp" }),
    table("erp_dbo.pos", { name: "RECHNUNGSPOS", holds: ["rechnung"] }),
    column("erp_dbo.pos.netto", { name: "NETTO", maps: ["field:rechnung.netto"] }),
    schema("wms_dbo", { name: "dbo", system: "wms" }),
    table("wms_dbo.lief", { name: "LIEFERUNG", holds: ["lieferung"] }),
    measure("umsatz", "controlling", { name: "Umsatz", from: "field:rechnung.netto" }),
    measure("lieferungen", "controlling", {
      name: "Lieferungen",
      from: "data:lieferung",
      aggregation: "count",
    }),
    measure("je_lieferung", "controlling", {
      name: "Umsatz je Lieferung",
      formula: {
        operands: [{ measure: "measure:umsatz" }, { measure: "measure:lieferungen" }],
        operators: ["/"],
      },
    }),
    measure("auftragswert", "controlling", { name: "Auftragswert", from: "field:auftrag.netto" }),
    measure("auftraege", "controlling", {
      name: "Anzahl Aufträge",
      from: "data:auftrag",
      aggregation: "count",
    }),
    measure("quote", "controlling", {
      name: "Auftragsquote",
      formula: {
        operands: [{ measure: "measure:auftragswert" }, { measure: "measure:umsatz" }],
        operators: ["/"],
      },
    }),
    measure("konstante", "controlling", { name: "Konstante", formula: { number: "100" } }),
    measure("verwaist", "controlling", { name: "Verwaist", from: "field:auftrag.fehlt" }),
    measure("ohne", "controlling", { name: "Ohne Daten" }),
    report("monat", "controlling", { name: "Monatsbericht", measures: ["umsatz", "quote"] }),
  );
}

const LANDSCAPE = landscape();
const LANDSCAPE_COVERAGE = deriveMeasureCoverage(LANDSCAPE);

describe("the coverage report", () => {
  test("every KPI of the example: the untraced first, then the traced, each by name", () => {
    expect(COVERAGE.rows.map((entry) => [entry.name, entry.sourced])).toEqual([
      ["Gutschriftenquote", false],
      ["Lagerbestand", false],
      ["Umsatz", false],
      ["Nettoumsatz", true],
    ]);
    expect(COVERAGE.rows.filter((entry) => entry.sourced).map((entry) => entry.measure)).toEqual(
      semanticModel(EXAMPLE).physical.coverage.sourced,
    );
  });

  test("a traced KPI names its source columns per system, Expert or systems only", () => {
    const nettoumsatz = row(COVERAGE.rows, "measure:nettoumsatz");
    expect(nettoumsatz.reason).toBeUndefined();
    expect(coverageLines(COVERAGE, nettoumsatz)).toEqual(["ERP · RECHNUNGSPOS.NETTO"]);
    expect(coverageLines(COVERAGE, nettoumsatz, true)).toEqual(["ERP"]);
    expect(nettoumsatz.reports).toEqual(["report:monatsbericht"]);
  });

  test("an untraced KPI names its reason: the field, the formula's untraced operands, no data", () => {
    expect(row(COVERAGE.rows, "measure:bestandsmenge").reason).toEqual({
      kind: "field",
      field: "field:lagerbestand.menge",
      data: "data:lagerbestand",
    });
    expect(row(COVERAGE.rows, "measure:gutschriftenquote").reason).toEqual({
      kind: "formula",
      operands: ["measure:umsatz"],
    });
    expect(row(COVERAGE.rows, "measure:umsatz").reason).toEqual({ kind: "withoutData" });
    for (const entry of COVERAGE.rows.filter((candidate) => !candidate.sourced)) {
      expect(entry.storedIn).toEqual([]);
    }
  });

  test("records name their tables; a formula its operands' sources, per system in order", () => {
    const rows = LANDSCAPE_COVERAGE.rows;
    expect(rows.map((entry) => [entry.name, entry.sourced])).toEqual([
      ["Anzahl Aufträge", false],
      ["Auftragsquote", false],
      ["Auftragswert", false],
      ["Konstante", false],
      ["Ohne Daten", false],
      ["Verwaist", false],
      ["Lieferungen", true],
      ["Umsatz", true],
      ["Umsatz je Lieferung", true],
    ]);
    expect(coverageLines(LANDSCAPE_COVERAGE, row(rows, "measure:lieferungen"))).toEqual([
      "LVS · LIEFERUNG",
    ]);
    const perDelivery = row(rows, "measure:je_lieferung");
    expect(perDelivery.storedIn).toEqual([
      {
        system: "element:erp",
        sources: [{ table: "schema:erp_dbo.pos", column: "schema:erp_dbo.pos.netto" }],
      },
      { system: "element:wms", sources: [{ table: "schema:wms_dbo.lief" }] },
    ]);
    expect(coverageLines(LANDSCAPE_COVERAGE, perDelivery)).toEqual([
      "ERP · RECHNUNGSPOS.NETTO",
      "LVS · LIEFERUNG",
    ]);
    expect(coverageLines(LANDSCAPE_COVERAGE, perDelivery, true)).toEqual(["ERP", "LVS"]);
    expect(row(rows, "measure:auftraege").reason).toEqual({
      kind: "records",
      data: "data:auftrag",
    });
    expect(row(rows, "measure:auftragswert").reason).toEqual({
      kind: "field",
      field: "field:auftrag.netto",
      data: "data:auftrag",
    });
    // Only the untraced operand: Umsatz is traced.
    expect(row(rows, "measure:quote").reason).toEqual({
      kind: "formula",
      operands: ["measure:auftragswert"],
    });
    expect(row(rows, "measure:konstante").reason).toEqual({ kind: "withoutData" });
    expect(row(rows, "measure:verwaist").reason).toEqual({ kind: "withoutData" });
    expect(row(rows, "measure:ohne").reason).toEqual({ kind: "withoutData" });
  });

  test("the same model gives the same rows, whatever the element order", () => {
    const reversed: CompanyModel = {
      ...LANDSCAPE,
      elements: Object.fromEntries(
        Object.entries(LANDSCAPE.elements).reverse(),
      ) as CompanyModel["elements"],
    };
    expect(deriveMeasureCoverage(reversed)).toEqual(LANDSCAPE_COVERAGE);
  });
});

describe("the filters and the count line", () => {
  test("search, Abteilung, Bericht and the segment narrow the rows", () => {
    const names = (rows: readonly MeasureCoverageRow[]) => rows.map((entry) => entry.name);
    expect(filterMeasureCoverage(COVERAGE, {})).toEqual(COVERAGE.rows);
    expect(names(filterMeasureCoverage(COVERAGE, { text: "net sales" }))).toEqual(["Nettoumsatz"]);
    expect(names(filterMeasureCoverage(COVERAGE, { text: "bestandsmenge" }))).toEqual([
      "Lagerbestand",
    ]);
    expect(names(filterMeasureCoverage(COVERAGE, { department: "org:logistik" }))).toEqual([
      "Lagerbestand",
    ]);
    expect(names(filterMeasureCoverage(COVERAGE, { report: "report:monatsbericht" }))).toEqual([
      "Umsatz",
      "Nettoumsatz",
    ]);
    expect(names(filterMeasureCoverage(COVERAGE, { sourced: true }))).toEqual(["Nettoumsatz"]);
    expect(
      names(filterMeasureCoverage(COVERAGE, { sourced: false, report: "report:monatsbericht" })),
    ).toEqual(["Umsatz"]);
  });

  test("the count line counts the rows it is given, in de and en", () => {
    expect(de(measureCoverageLine(COVERAGE.rows))).toBe("1 von 4 Kennzahlen bis zur Quelle belegt");
    expect(en(measureCoverageLine(COVERAGE.rows))).toBe("1 of 4 KPIs traced to the source");
    const report = filterMeasureCoverage(COVERAGE, { report: "report:monatsbericht" });
    expect(de(measureCoverageLine(report))).toBe("1 von 2 Kennzahlen bis zur Quelle belegt");
  });
});

describe("the download", () => {
  test("the header, then the shown rows: „ja“ or „nein“, the sources or the reason", () => {
    const rows = tableTexts(measureCoverageLabels(LANDSCAPE_COVERAGE), de);
    expect(rows[0]).toEqual([
      "Kennzahl",
      "Abteilung",
      "Berichte",
      "Bis zur Quelle belegt",
      "Gespeichert in",
    ]);
    expect(rows[0]).toHaveLength(MEASURE_COVERAGE_COLUMNS.length);
    expect(rows.slice(1)).toEqual([
      ["Anzahl Aufträge", "Controlling", "", "nein", "Auftrag in keiner Quelltabelle"],
      [
        "Auftragsquote",
        "Controlling",
        "Monatsbericht",
        "nein",
        "berechnet aus der nicht belegten Kennzahl Auftragswert",
      ],
      ["Auftragswert", "Controlling", "", "nein", "Auftragswert (Auftrag) in keiner Quelltabelle"],
      ["Konstante", "Controlling", "", "nein", "ohne Daten"],
      ["Ohne Daten", "Controlling", "", "nein", "ohne Daten"],
      ["Verwaist", "Controlling", "", "nein", "ohne Daten"],
      ["Lieferungen", "Controlling", "", "ja", "LVS"],
      ["Umsatz", "Controlling", "Monatsbericht", "ja", "ERP"],
      ["Umsatz je Lieferung", "Controlling", "", "ja", "ERP\nLVS"],
    ]);
    const expert = tableTexts(
      measureCoverageLabels(LANDSCAPE_COVERAGE, LANDSCAPE_COVERAGE.rows.slice(-1), true),
      en,
    );
    expect(expert).toEqual([
      ["KPI", "Department", "Reports", "Traced to the source", "Stored in"],
      [
        "Umsatz je Lieferung",
        "Controlling",
        "",
        "yes",
        "ERP · RECHNUNGSPOS.NETTO\nLVS · LIEFERUNG",
      ],
    ]);
    const two = deriveMeasureCoverage(
      model(
        department("controlling", { name: "Controlling" }),
        measure("a", "controlling", { name: "A" }),
        measure("b", "controlling", { name: "B" }),
        measure("q", "controlling", {
          name: "Q",
          formula: {
            operands: [{ measure: "measure:a" }, { measure: "measure:b" }],
            operators: ["/"],
          },
        }),
      ),
    );
    expect(tableTexts(measureCoverageLabels(two, two.rows.slice(-1)), en)[1]?.[4]).toBe(
      "calculated from the untraced KPIs A, B",
    );
  });

  test("CSV guards a text that starts like a formula (=, +, -, @)", () => {
    const formulas = deriveMeasureCoverage(
      model(
        department("controlling", { name: "=Controlling" }),
        measure("marge", "controlling", { name: "=SUMME(A1:A9)" }),
        report("bericht", "controlling", { name: "@Bericht", measures: ["marge"] }),
      ),
    );
    expect(tableCsv(tableTexts(measureCoverageLabels(formulas), de))).toBe(
      "﻿Kennzahl;Abteilung;Berichte;Bis zur Quelle belegt;Gespeichert in\r\n" +
        "'=SUMME(A1:A9);'=Controlling;'@Bericht;nein;ohne Daten\r\n",
    );
  });
});
