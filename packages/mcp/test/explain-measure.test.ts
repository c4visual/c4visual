import { ExplainMeasureOutputSchema } from "@c4visual/mcp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext, MAIN_COMMIT } from "./helpers";

// explain_measure (ADR-0013 update 2026-11-28): one KPI of the example, its definition,
// how it is computed and where its number comes from. The example is compiled once for the file
// before the first test: no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("explain_measure", () => {
  test("the data-linked KPI: definition, owner, unit, additivity, aliases, caveats, fact, time, by, filter, leading system and reports", async () => {
    const outcome = await session.call("explain_measure", { measure: "nettoumsatz" });
    expect(outcome.isError, outcome.text).toBe(false);
    const json = ExplainMeasureOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({
      ref: "main",
      commit: MAIN_COMMIT,
      measure: "measure:nettoumsatz",
      department: "org:geschaeftsfuehrung",
      description: "Fakturierter Nettowert nach Gutschriften.",
      unit: "EUR",
      direction: "up",
      target: "+5 % gegenüber dem Vorjahr",
      additivity: "additive",
      aliases: ["Umsatz", "Net sales"],
      caveats: ["Gutschriften mindern den Monat, in dem sie gebucht werden."],
      questions: ["Wie hoch war der Nettoumsatz im letzten Quartal?"],
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      fact: "data:rechnungsposition",
      time: ["field:rechnung.datum"],
      fiscalYearStart: 1,
      reports: ["report:monatsbericht"],
    });
    expect(json.by).toEqual([
      { path: ["field:rechnung.kunde", "field:kunde.branche"], dimension: "data:kunde" },
      { path: ["field:rechnungsposition.material"], dimension: "data:material" },
      { path: ["field:rechnung.waehrung"] },
    ]);
    expect(json.where).toEqual([
      {
        path: ["field:rechnung.kunde", "field:kunde.branche"],
        operator: "notIn",
        values: ["SO"],
      },
    ]);
    // The leading system: a line's records are created where its header's are (the ERP).
    expect(json.origin).toEqual({
      field: "field:rechnungsposition.nettowert",
      data: "data:rechnungsposition",
      origin: "element:erp",
      writtenBy: [
        {
          process: "process:o2c",
          step: "Task_Rechnung",
          name: "Rechnung stellen",
          system: "element:erp.fibu",
          data: "data:rechnung",
        },
      ],
    });
    expect(json).not.toHaveProperty("formula");
    expect(json).not.toHaveProperty("facts");
    expect(json.diagnostics?.map((diagnostic) => diagnostic.code)).toEqual(["C4V-KPI-008"]);
    expect(json.names).toMatchObject({
      "measure:nettoumsatz": "Nettoumsatz",
      "field:kunde.branche": "Branche",
      "element:erp": "ERP",
      "report:monatsbericht": "Monatsbericht Geschäftsführung",
    });
  });

  test("a formula KPI: the formula with its operands and their facts, non-additive", async () => {
    const { json } = await session.call("explain_measure", {
      measure: "measure:gutschriftenquote",
    });
    expect(json).toMatchObject({
      measure: "measure:gutschriftenquote",
      additivity: "nonAdditive",
      unit: "%",
      direction: "down",
      formula: "(umsatz - nettoumsatz) / umsatz * 100",
      operands: ["measure:nettoumsatz", "measure:umsatz"],
      facts: ["data:rechnungsposition"],
    });
    expect(json).not.toHaveProperty("origin");
    expect(json).not.toHaveProperty("fiscalYearStart");
  });

  test("a snapshot KPI is semi-additive with its time defaulting to the fact's date field", async () => {
    const { json } = await session.call("explain_measure", { measure: "bestandsmenge" });
    expect(json).toMatchObject({
      additivity: "semiAdditive",
      overTime: "last",
      fact: "data:lagerbestand",
      time: ["field:lagerbestand.stichtag"],
    });
  });

  test("a KPI before its data: only the owner, its findings and the reports", async () => {
    const { json } = await session.call("explain_measure", { measure: "umsatz" });
    expect(json).toMatchObject({
      measure: "measure:umsatz",
      department: "org:vertrieb",
      reports: ["report:monatsbericht"],
    });
    expect(json).not.toHaveProperty("additivity");
    expect(json.diagnostics.map((diagnostic: { code: string }) => diagnostic.code)).toEqual([
      "C4V-KPI-001",
      "C4V-KPI-002",
      "C4V-KPI-008",
    ]);
  });

  test("another kind is wrong_kind, an unknown id not_found with candidates", async () => {
    const wrong = await session.call("explain_measure", { measure: "report:monatsbericht" });
    expect(wrong.json.error.code).toBe("wrong_kind");
    const unknown = await session.call("explain_measure", { measure: "nettoumsat" });
    expect(unknown.json.error.code).toBe("not_found");
    expect(unknown.json.error.candidates).toContain("measure:nettoumsatz");
  });

  test("messages follow the ctx locale", async () => {
    const german = await connect(exampleContext({ locale: "de" }));
    const { json } = await german.call("explain_measure", { measure: "nettoumsatz" });
    await german.close();
    expect(json.diagnostics[0].message).toMatch(/Kennzahl/);
  });

  test("the physical layer: NETTO in RECHNUNGSPOS and UMSATZ, its lineage and the fact's joins", async () => {
    const { json } = await session.call("explain_measure", { measure: "nettoumsatz" });
    const physical = ExplainMeasureOutputSchema.parse(json).physical;
    expect(physical).toMatchObject({
      sourceColumns: [
        {
          column: "schema:erp_dbo.rechnungsposition.nettowert",
          physicalName: "ERPDB.dbo.RECHNUNGSPOS.NETTO",
          sql: "ERPDB.dbo.RECHNUNGSPOS.NETTO",
          role: "source",
          leading: true,
        },
      ],
      dwhColumns: [{ column: "schema:erp_report.umsatz.nettowert", role: "fact" }],
      sourceTables: [{ table: "schema:erp_dbo.rechnungsposition", role: "source" }],
      dwhTables: [{ table: "schema:erp_report.umsatz", physicalName: "ERPDB.report.UMSATZ" }],
      lineage: [
        {
          column: "schema:erp_report.umsatz.nettowert",
          sources: ["schema:erp_dbo.rechnungsposition.nettowert"],
          origins: ["schema:erp_dbo.rechnungsposition.nettowert"],
        },
      ],
    });
    // The joins of its time field first: the date dimension of the DWH through DATUM_KEY.
    expect(physical?.joins?.[0]).toEqual({
      role: ["field:rechnung.datum"],
      dimension: "date",
      factTable: "schema:erp_report.umsatz",
      system: "element:erp",
      layer: "dwh",
      table: "schema:erp_report.dim_datum",
      derivable: true,
      fragments: ["ON f.DATUM_KEY = d.DATUM_KEY"],
    });
    // The breakdown through kunde.branche and the filter go through the role rechnung.kunde.
    expect(
      physical?.joins?.some(
        (join) =>
          join.layer === "dwh" &&
          join.dimension === "data:kunde" &&
          join.table === "schema:erp_report.dim_kunde" &&
          join.fragments?.[0] === "ON f.KUNDE_KEY = d.KUNDE_KEY",
      ),
    ).toBe(true);
    expect(physical?.joins?.every((join) => join.derivable || join.blocked !== undefined)).toBe(
      true,
    );
    // A formula has no column of its own.
    const formula = await session.call("explain_measure", { measure: "gutschriftenquote" });
    expect(formula.json).not.toHaveProperty("physical");
  });
});
