import { describe, expect, test } from "vitest";
import { kpi010 } from "../../../src/rules/kpi/kpi-010";
import { department, model, module, range, report, system } from "../../builders";

describe("C4V-KPI-010: a report on a local system", () => {
  test("a report whose tool is a local system is an info at the report", () => {
    const found = kpi010.check(
      model(
        department("einkauf"),
        system("einkauf.lieferantenbewertung", { local: true, category: "spreadsheet" }),
        report("lieferantenbericht", {
          department: "einkauf",
          system: "einkauf.lieferantenbewertung",
          line: 7,
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-010",
        severity: "info",
        params: {
          report: "report:lieferantenbericht",
          system: "element:einkauf.lieferantenbewertung",
        },
        target: "report:lieferantenbericht",
        source: { file: "departments/einkauf/einkauf.c4v", range: range(7) },
      },
    ]);
  });

  test("a catalog system, a module, no system or a dangling one is no finding", () => {
    const found = kpi010.check(
      model(
        system("bi", { category: "bi" }),
        module("bi.planung"),
        report("a", { department: "controlling", system: "bi" }),
        report("b", { department: "controlling", system: "bi.planung" }),
        report("c", { department: "controlling" }),
        report("d", { department: "controlling", system: "controlling.fehlt" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("findings are sorted by source", () => {
    const found = kpi010.check(
      model(
        system("einkauf.liste", { local: true }),
        system("vertrieb.liste", { local: true }),
        report("z", { department: "vertrieb", system: "vertrieb.liste", line: 1 }),
        report("y", { department: "einkauf", system: "einkauf.liste", line: 3 }),
        report("x", { department: "einkauf", system: "einkauf.liste", line: 2 }),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["report:x", "report:y", "report:z"]);
  });
});
