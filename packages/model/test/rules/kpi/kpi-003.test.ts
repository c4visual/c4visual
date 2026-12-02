import { describe, expect, test } from "vitest";
import { kpi003 } from "../../../src/rules/kpi/kpi-003";
import { field, group, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true, type: "text" }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.nettowert", { type: "amount" }),
  field("rechnung.menge", { type: "quantity" }),
  field("rechnung.positionen", { type: "number" }),
  field("rechnung.vermerk"),
  masterData("kunde"),
  group("kunde.allgemein"),
] as const;

const CONTROLLING = { department: "controlling" } as const;

describe("C4V-KPI-003: a numeric aggregation over no number", () => {
  test("is an error", () => {
    expect(kpi003.code).toBe("C4V-KPI-003");
    expect(kpi003.severity).toBe("error");
  });

  test("a sum over a field that is no number, amount or quantity is an error at the measure", () => {
    const found = kpi003.check(
      model(
        ...DATA,
        measure("summe", {
          ...CONTROLLING,
          line: 3,
          from: "field:rechnung.datum",
          aggregation: "sum",
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-003",
        severity: "error",
        params: {
          measure: "measure:summe",
          aggregation: "sum",
          from: "field:rechnung.datum",
        },
        target: "measure:summe",
        source: { file: "departments/controlling/controlling.c4v", range: range(3) },
      },
    ]);
  });

  test("average, min and max too; a whole object only takes count and distinct", () => {
    const nummer = "field:rechnung.nummer";
    const found = kpi003.check(
      model(
        ...DATA,
        measure("schnitt", { ...CONTROLLING, line: 1, from: nummer, aggregation: "average" }),
        measure("kleinste", { ...CONTROLLING, line: 2, from: nummer, aggregation: "min" }),
        measure("groesste", { ...CONTROLLING, line: 3, from: nummer, aggregation: "max" }),
        measure("objekt", { ...CONTROLLING, line: 4, from: "rechnung", aggregation: "sum" }),
        measure("kunden", { ...CONTROLLING, line: 5, from: "kunde", aggregation: "max" }),
      ),
    );
    expect(found.map((d) => d.params)).toEqual([
      { measure: "measure:schnitt", aggregation: "average", from: nummer },
      { measure: "measure:kleinste", aggregation: "min", from: nummer },
      { measure: "measure:groesste", aggregation: "max", from: nummer },
      { measure: "measure:objekt", aggregation: "sum", from: "data:rechnung" },
      { measure: "measure:kunden", aggregation: "max", from: "data:kunde" },
    ]);
  });

  test("numeric fields, count and distinct, untyped fields and unresolved sources are fine", () => {
    const numeric = (["nettowert", "menge", "positionen"] as const).map((id) =>
      measure(id, { ...CONTROLLING, from: `field:rechnung.${id}`, aggregation: "sum" }),
    );
    const found = kpi003.check(
      model(
        ...DATA,
        ...numeric,
        measure("anzahl", { ...CONTROLLING, from: "rechnung", aggregation: "count" }),
        measure("kunden", { ...CONTROLLING, from: "kunde", aggregation: "distinct" }),
        measure("nummern", {
          ...CONTROLLING,
          from: "field:rechnung.nummer",
          aggregation: "distinct",
        }),
        measure("vermerk", { ...CONTROLLING, from: "field:rechnung.vermerk", aggregation: "sum" }),
        measure("ohne", { ...CONTROLLING, from: "field:rechnung.nummer" }),
        measure("unbekannt", { ...CONTROLLING, from: "field:rechnung.fehlt", aggregation: "sum" }),
        measure("tippfehler", { ...CONTROLLING, from: "rechnugn", aggregation: "sum" }),
        measure("gruppe", { ...CONTROLLING, from: "kunde.allgemein", aggregation: "sum" }),
        measure("frei", { ...CONTROLLING, aggregation: "sum" }),
      ),
    );
    expect(found).toEqual([]);
  });
});
