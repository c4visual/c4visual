import type { ModelElement } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { MAX_SRC011_MEASURES_PER_TABLE, src011 } from "../../../src/rules/src/src-011";
import {
  column,
  department,
  field,
  masterData,
  measure,
  model,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const DATA = [
  department("controlling"),
  system("erp"),
  system("bi"),
  masterData("kunde"),
  field("kunde.nummer", { key: true }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.kunde", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.nettowert", { type: "amount" }),
  field("rechnungsposition.lieferdatum", { type: "date" }),
  schema("erp_dbo", { name: "dbo", system: "erp" }),
  table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition"] }),
  schema("bi_mart", { name: "mart", system: "bi" }),
  table("bi_mart.dim_datum", { name: "DIM_DATUM", kind: "date" }),
  column("bi_mart.dim_datum.sk", { name: "DATE_KEY", key: true, surrogate: true }),
  column("bi_mart.dim_datum.datum", { name: "CALENDAR_DATE", datatype: "DATE" }),
];

/** A fact table of the invoice lines in the DWH, loaded from the ERP's line table. */
const fact = (line?: number) =>
  table("bi_mart.fakt", {
    name: "FACT_SALES",
    holds: ["rechnungsposition"],
    loadsFrom: ["erp_dbo.pos"],
    ...(line === undefined ? {} : { line }),
  });

const UMSATZ = measure("umsatz", {
  department: "controlling",
  from: "field:rechnungsposition.nettowert",
  aggregation: "sum",
  time: "rechnung.datum",
});

const found = (...extra: ModelElement[]) =>
  src011.check(model(...DATA, ...extra)).map((d) => d.params);

describe("C4V-SRC-011 a DWH fact table has no column for a measure's time field", () => {
  test("is a warning", () => {
    expect(src011.code).toBe("C4V-SRC-011");
    expect(src011.severity).toBe("warning");
  });

  test("a column mapping the time field satisfies it", () => {
    expect(
      found(
        UMSATZ,
        fact(),
        column("bi_mart.fakt.datum", { name: "INVOICE_DATE", maps: "rechnung.datum" }),
      ),
    ).toEqual([]);
    // Written from the line through its header: the same mapping (its canonical form).
    expect(
      found(
        UMSATZ,
        fact(),
        column("bi_mart.fakt.datum", {
          name: "INVOICE_DATE",
          maps: "rechnung.datum",
          mapsLine: "rechnungsposition",
        }),
      ),
    ).toEqual([]);
  });

  test("reports a fact table without one, at the table, with the measure as a param", () => {
    const m = model(...DATA, UMSATZ, fact(9));
    expect(src011.check(m)).toEqual([
      {
        code: "C4V-SRC-011",
        severity: "warning",
        params: {
          table: "schema:bi_mart.fakt",
          measure: "measure:umsatz",
          field: "field:rechnung.datum",
        },
        target: "schema:bi_mart.fakt",
        source: { file: "catalog/schemas.c4v", range: range(9) },
      },
    ]);
  });

  test("a references column maps the date's role, never its value", () => {
    expect(
      found(
        UMSATZ,
        fact(),
        column("bi_mart.fakt.datum_key", {
          name: "DATE_KEY",
          maps: "rechnung.datum",
          references: "bi_mart.dim_datum.sk",
        }),
      ),
    ).toEqual([
      { table: "schema:bi_mart.fakt", measure: "measure:umsatz", field: "field:rechnung.datum" },
    ]);
  });

  test("another date field does not stand in for the measure's time", () => {
    expect(
      found(
        UMSATZ,
        fact(),
        column("bi_mart.fakt.lieferdatum", {
          name: "DELIVERY_DATE",
          maps: "rechnungsposition.lieferdatum",
        }),
      ),
    ).toHaveLength(1);
  });

  test("only DWH fact tables holding the measure's own data directly", () => {
    // A source table (no loads) and a header's fact table are not checked for a measure over
    // the lines; a measure without time (C4V-KPI-007) is not checked at all.
    expect(
      found(
        UMSATZ,
        table("bi_mart.kopf", {
          name: "FACT_INVOICE",
          holds: ["rechnung"],
          loadsFrom: ["erp_dbo.pos"],
        }),
        measure("ohne_zeit", {
          department: "controlling",
          from: "field:rechnungsposition.nettowert",
          aggregation: "sum",
        }),
        measure("fehlt", {
          department: "controlling",
          from: "rechnungsposition",
          time: "rechnung.fehlt",
        }),
      ),
    ).toEqual([]);
  });

  test(`reports at most ${MAX_SRC011_MEASURES_PER_TABLE} measures per table, the first by key`, () => {
    const measures = Array.from({ length: MAX_SRC011_MEASURES_PER_TABLE + 5 }, (_, i) =>
      measure(`m${String(i).padStart(3, "0")}`, {
        department: "controlling",
        from: "rechnungsposition",
        aggregation: "count",
        time: "rechnung.datum",
      }),
    );
    const params = found(...measures, fact());
    expect(params).toHaveLength(MAX_SRC011_MEASURES_PER_TABLE);
    expect(params.map((p) => p.measure)).toEqual(
      measures.slice(0, MAX_SRC011_MEASURES_PER_TABLE).map((m) => m.key),
    );
  });
});
