import { describe, expect, test } from "vitest";
import { kpi013 } from "../../../src/rules/kpi/kpi-013";
import { field, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  masterData("kunde"),
  field("kunde.branche", {
    type: "code",
    values: [{ code: "MB", label: "Maschinenbau" }, { code: "AU" }],
  }),
  masterData("kundengruppe"),
  transactionData("rechnung"),
  field("rechnung.auftraggeber", { references: "kunde" }),
  field("rechnung.storniert", { type: "boolean" }),
  field("rechnung.gruppe", { type: "code", references: "kundengruppe" }),
  field("rechnung.waehrung", { type: "code" }),
  field("rechnung.vermerk", { type: "text" }),
] as const;

const OVER_INVOICES = {
  department: "controlling",
  from: "rechnung",
  aggregation: "count",
} as const;

describe("C4V-KPI-013: a `where` value the field does not have", () => {
  test("is a warning", () => {
    expect(kpi013.code).toBe("C4V-KPI-013");
    expect(kpi013.severity).toBe("warning");
  });

  test("a code outside the field's code list, one finding per value, at the measure", () => {
    const found = kpi013.check(
      model(
        ...DATA,
        measure("rechnungen", {
          ...OVER_INVOICES,
          line: 6,
          where: [
            {
              path: ["rechnung.auftraggeber", "kunde.branche"],
              operator: "notIn",
              values: ["MB", "XX", "mb"],
            },
          ],
        }),
      ),
    );
    const at = { file: "departments/controlling/controlling.c4v", range: range(6) };
    const params = (value: string) => ({
      measure: "measure:rechnungen",
      field: "field:kunde.branche",
      value,
      codes: ["MB", "AU"],
    });
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-013",
        severity: "warning",
        params: params("XX"),
        target: "measure:rechnungen",
        source: at,
      },
      {
        code: "C4V-KPI-013",
        severity: "warning",
        params: params("mb"),
        target: "measure:rechnungen",
        source: at,
      },
    ]);
  });

  test("a boolean field takes `true` and `false` only", () => {
    const flags = measure("storniert", {
      ...OVER_INVOICES,
      where: [{ path: "rechnung.storniert", values: ["true", "ja"] }],
    });
    const found = kpi013.check(model(...DATA, flags));
    expect(found.map((d) => [d.params.value, d.params.codes])).toEqual([["ja", ["true", "false"]]]);
  });

  test("no code list, a code table, another type, a path that does not resolve: no finding", () => {
    const unchecked = measure("offen", {
      ...OVER_INVOICES,
      where: [
        { path: "rechnung.waehrung", values: ["EUR"] },
        { path: "rechnung.gruppe", values: ["A"] },
        { path: "rechnung.vermerk", values: ["x"] },
        { path: ["rechnung.auftraggeber", "fehlt"], values: ["x"] },
      ],
    });
    expect(kpi013.check(model(...DATA, unchecked))).toEqual([]);
  });
});
