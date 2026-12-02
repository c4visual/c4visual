import { describe, expect, test } from "vitest";
import { kpi002 } from "../../../src/rules/kpi/kpi-002";
import { department, field, measure, model, range, transactionData } from "../../builders";

describe("C4V-KPI-002: measure linked to no data", () => {
  test("is an info", () => {
    expect(kpi002.code).toBe("C4V-KPI-002");
    expect(kpi002.severity).toBe("info");
  });

  test("a measure without `from` is an info at the measure", () => {
    const found = kpi002.check(
      model(
        department("controlling"),
        measure("liefertreue", { department: "controlling", line: 4 }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-002",
        severity: "info",
        params: { measure: "measure:liefertreue" },
        target: "measure:liefertreue",
        source: { file: "departments/controlling/controlling.c4v", range: range(4) },
      },
    ]);
  });

  test("a field, an object or a text that names nothing is a link (REF-001 reports the last)", () => {
    const found = kpi002.check(
      model(
        transactionData("rechnung"),
        field("rechnung.nettowert", { type: "amount" }),
        measure("umsatz", { department: "controlling", from: "field:rechnung.nettowert" }),
        measure("rechnungen", { department: "controlling", from: "rechnung" }),
        measure("tippfehler", { department: "controlling", from: "rechnugn" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("a formula over other measures is a link, also one whose operand names nothing", () => {
    const found = kpi002.check(
      model(
        measure("umsatz", { department: "controlling", from: "rechnung" }),
        measure("quote", {
          department: "controlling",
          formula: {
            operands: [{ measure: "measure:umsatz" }, { number: "100" }],
            operators: ["*"],
          },
        }),
        measure("tippfehler", {
          department: "controlling",
          formula: { measure: "measure:umsazt" },
        }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("findings are sorted by source", () => {
    const found = kpi002.check(
      model(
        measure("b", { department: "controlling", line: 1 }),
        measure("a", { department: "controlling", line: 2 }),
        measure("c", { department: "vertrieb" }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["measure:b", "measure:a", "measure:c"]);
  });
});
