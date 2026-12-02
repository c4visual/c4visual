import { describe, expect, test } from "vitest";
import { kpi015 } from "../../../src/rules/kpi/kpi-015";
import { field, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  masterData("kunde"),
  field("kunde.branche", { type: "code", values: [{ code: "MB" }] }),
  field("kunde.gruendung", { type: "date" }),
  transactionData("rechnung"),
  field("rechnung.auftraggeber", { references: "kunde" }),
  field("rechnung.art", { type: "code" }),
  field("rechnung.storniert", { type: "boolean" }),
  field("rechnung.betrag", { type: "amount" }),
  field("rechnung.vermerk", { type: "text" }),
  field("rechnung.werk", { type: "site" }),
  field("rechnung.kennung"),
] as const;

const OVER_INVOICES = {
  department: "controlling",
  from: "rechnung",
  aggregation: "count",
} as const;

describe("C4V-KPI-015: a `where` over a field that is neither code nor boolean", () => {
  test("is a warning", () => {
    expect(kpi015.code).toBe("C4V-KPI-015");
    expect(kpi015.severity).toBe("warning");
  });

  test("an amount field, one finding per `where` line, at the measure", () => {
    const found = kpi015.check(
      model(
        ...DATA,
        measure("grosse_rechnungen", {
          ...OVER_INVOICES,
          line: 6,
          where: [{ path: "rechnung.betrag", operator: "in", values: ["1000", "2000"] }],
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-015",
        severity: "warning",
        params: {
          measure: "measure:grosse_rechnungen",
          field: "field:rechnung.betrag",
          fieldType: "amount",
        },
        target: "measure:grosse_rechnungen",
        source: { file: "departments/controlling/controlling.c4v", range: range(6) },
      },
    ]);
  });

  test("a text, a site and a date at the end of a path: one finding each, sorted", () => {
    const found = kpi015.check(
      model(
        ...DATA,
        measure("gefiltert", {
          ...OVER_INVOICES,
          where: [
            { path: "rechnung.vermerk", values: ["Eilig"] },
            { path: "rechnung.werk", values: ["MUC"] },
            { path: ["rechnung.auftraggeber", "kunde.gruendung"], values: ["2020-01-01"] },
          ],
        }),
      ),
    );
    expect(found.map((d) => [d.params.field, d.params.fieldType])).toEqual([
      ["field:kunde.gruendung", "date"],
      ["field:rechnung.vermerk", "text"],
      ["field:rechnung.werk", "site"],
    ]);
  });

  test("code, boolean, an untyped field and a path that does not resolve: no finding", () => {
    const fine = measure("offen", {
      ...OVER_INVOICES,
      where: [
        { path: "rechnung.art", values: ["RE"] },
        { path: "rechnung.storniert", values: ["false"] },
        { path: ["rechnung.auftraggeber", "kunde.branche"], values: ["MB"] },
        { path: "rechnung.kennung", values: ["x"] },
        { path: "rechnung.auftraggeber", values: ["K1"] },
        { path: ["rechnung.auftraggeber", "fehlt"], values: ["x"] },
      ],
    });
    expect(kpi015.check(model(...DATA, fine))).toEqual([]);
  });
});
