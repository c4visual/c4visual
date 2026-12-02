import { describe, expect, test } from "vitest";
import { kpi009 } from "../../../src/rules/kpi/kpi-009";
import { field, measure, model, range, transactionData } from "../../builders";

const DATA = [
  transactionData("rechnung"),
  field("rechnung.waehrung", { type: "code" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.nettowert", { type: "amount", unitField: "rechnung.waehrung" }),
  field("rechnungsposition.menge", { type: "quantity", unitField: "mengeneinheit" }),
  field("rechnungsposition.mengeneinheit", { type: "code" }),
  field("rechnungsposition.gewicht", { type: "quantity", unit: "kg" }),
] as const;

const CONTROLLING = { department: "controlling" } as const;

describe("C4V-KPI-009: a sum or average over a row-level unit, not broken down by it", () => {
  test("is a warning", () => {
    expect(kpi009.code).toBe("C4V-KPI-009");
    expect(kpi009.severity).toBe("warning");
  });

  test("a sum over an amount in the header's currency without `by` the currency", () => {
    const found = kpi009.check(
      model(
        ...DATA,
        measure("umsatz", {
          ...CONTROLLING,
          line: 2,
          from: "field:rechnungsposition.nettowert",
          aggregation: "sum",
          by: ["rechnungsposition.mengeneinheit"],
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-009",
        severity: "warning",
        params: {
          measure: "measure:umsatz",
          aggregation: "sum",
          field: "field:rechnungsposition.nettowert",
          unitField: "field:rechnung.waehrung",
        },
        target: "measure:umsatz",
        source: { file: "departments/controlling/controlling.c4v", range: range(2) },
      },
    ]);
  });

  test("an average too; a `by` path that ends at the unit field settles it", () => {
    const average = measure("schnitt", {
      ...CONTROLLING,
      from: "field:rechnungsposition.menge",
      aggregation: "average",
    });
    expect(kpi009.check(model(...DATA, average)).map((d) => d.params.unitField)).toEqual([
      "field:rechnungsposition.mengeneinheit",
    ]);
    const byUnit = measure("je_einheit", {
      ...CONTROLLING,
      from: "field:rechnungsposition.menge",
      aggregation: "sum",
      by: ["rechnungsposition.mengeneinheit"],
    });
    const byCurrency = measure("je_waehrung", {
      ...CONTROLLING,
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      by: ["rechnung.waehrung"],
    });
    expect(kpi009.check(model(...DATA, byUnit, byCurrency))).toEqual([]);
  });

  test("a literal unit, count, distinct, min and max, and no `from` field are not reported", () => {
    const literal = measure("gewicht", {
      ...CONTROLLING,
      from: "field:rechnungsposition.gewicht",
      aggregation: "sum",
    });
    const others = (["count", "distinct", "min", "max"] as const).map((aggregation) =>
      measure(`m_${aggregation}`, {
        ...CONTROLLING,
        from: "field:rechnungsposition.nettowert",
        aggregation,
      }),
    );
    const object = measure("positionen", {
      ...CONTROLLING,
      from: "rechnungsposition",
      aggregation: "sum",
    });
    const none = measure("ohne", { ...CONTROLLING, from: "field:rechnungsposition.nettowert" });
    expect(kpi009.check(model(...DATA, literal, ...others, object, none))).toEqual([]);
  });

  test("a unit field that does not resolve (C4V-REF-001) is not reported", () => {
    const typo = [
      field("rechnungsposition.betrag", { type: "amount", unitField: "waehrungg" }),
      measure("summe", {
        ...CONTROLLING,
        from: "field:rechnungsposition.betrag",
        aggregation: "sum",
      }),
    ];
    expect(kpi009.check(model(...DATA, ...typo))).toEqual([]);
  });
});
