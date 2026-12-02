import { describe, expect, test } from "vitest";
import { kpi001 } from "../../../src/rules/kpi/kpi-001";
import { department, measure, model, range } from "../../builders";

describe("C4V-KPI-001: measure without description", () => {
  test("a measure without a definition is a warning at the measure", () => {
    const found = kpi001.check(
      model(department("controlling"), measure("dso", { department: "controlling", line: 4 })),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-001",
        severity: "warning",
        params: { measure: "measure:dso" },
        target: "measure:dso",
        source: { file: "departments/controlling/controlling.c4v", range: range(4) },
      },
    ]);
  });

  test("a measure with a description is fine; a blank one counts as none", () => {
    const found = kpi001.check(
      model(
        department("controlling"),
        measure("liefertreue", { department: "controlling", description: "Anteil pünktlich" }),
        measure("leer", { department: "controlling", description: "  " }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["measure:leer"]);
  });

  test("findings are sorted by source", () => {
    const found = kpi001.check(
      model(
        measure("b", { department: "controlling", line: 1 }),
        measure("a", { department: "controlling", line: 2 }),
        measure("c", { department: "vertrieb" }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["measure:b", "measure:a", "measure:c"]);
  });
});
