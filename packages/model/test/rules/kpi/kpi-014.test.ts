import { describe, expect, test } from "vitest";
import { kpi014 } from "../../../src/rules/kpi/kpi-014";
import { department, field, measure, model, range, transactionData } from "../../builders";

describe("C4V-KPI-014: measure with both `from` and `formula`", () => {
  test("is an error", () => {
    expect(kpi014.code).toBe("C4V-KPI-014");
    expect(kpi014.severity).toBe("error");
  });

  test("a formula measure that also names `from`: one error at the measure", () => {
    const found = kpi014.check(
      model(
        department("controlling"),
        transactionData("rechnung"),
        field("rechnung.nettowert", { type: "amount" }),
        measure("umsatz", { department: "controlling" }),
        measure("marge", {
          department: "controlling",
          from: "field:rechnung.nettowert",
          formula: { operands: [{ measure: "measure:umsatz" }, { number: "2" }], operators: ["/"] },
          line: 6,
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-014",
        severity: "error",
        params: { measure: "measure:marge", from: "field:rechnung.nettowert" },
        target: "measure:marge",
        source: { file: "departments/controlling/controlling.c4v", range: range(6) },
      },
    ]);
  });

  test("`from` alone, `formula` alone or neither: none", () => {
    const found = kpi014.check(
      model(
        measure("umsatz", { department: "controlling", from: "rechnung" }),
        measure("marge", { department: "controlling", formula: { measure: "measure:umsatz" } }),
        measure("liefertreue", { department: "controlling" }),
      ),
    );
    expect(found).toEqual([]);
  });
});
