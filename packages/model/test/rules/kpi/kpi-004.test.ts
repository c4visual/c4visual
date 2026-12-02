import { describe, expect, test } from "vitest";
import { kpi004 } from "../../../src/rules/kpi/kpi-004";
import { field, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  masterData("kunde"),
  field("kunde.branche", { type: "code" }),
  transactionData("rechnung"),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.auftraggeber", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.nettowert", { type: "amount" }),
  field("rechnungsposition.material"),
  transactionData("lagerbestand"),
  field("lagerbestand.material"),
] as const;

const OVER_LINES = {
  department: "controlling",
  from: "field:rechnungsposition.nettowert",
  aggregation: "sum",
} as const;

describe("C4V-KPI-004: a path that does not start at the measure's data or an ancestor", () => {
  test("is a warning", () => {
    expect(kpi004.code).toBe("C4V-KPI-004");
    expect(kpi004.severity).toBe("warning");
  });

  test("a path from another object is reported at the measure, once per path (sorted)", () => {
    const found = kpi004.check(
      model(
        ...DATA,
        measure("umsatz", {
          ...OVER_LINES,
          line: 4,
          time: "rechnung.datum",
          by: ["lagerbestand.material", ["rechnung.auftraggeber", "kunde.branche"]],
          where: [{ path: "kunde.branche", values: ["MB"] }],
        }),
      ),
    );
    const at = { file: "departments/controlling/controlling.c4v", range: range(4) };
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-004",
        severity: "warning",
        params: {
          measure: "measure:umsatz",
          keyword: "where",
          field: "field:kunde.branche",
          start: "data:kunde",
          data: "data:rechnungsposition",
        },
        target: "measure:umsatz",
        source: at,
      },
      {
        code: "C4V-KPI-004",
        severity: "warning",
        params: {
          measure: "measure:umsatz",
          keyword: "by",
          field: "field:lagerbestand.material",
          start: "data:lagerbestand",
          data: "data:rechnungsposition",
        },
        target: "measure:umsatz",
        source: at,
      },
    ]);
  });

  test("paths from the data or a header of it are fine; a `unit` path is checked too", () => {
    const fine = measure("fine", {
      ...OVER_LINES,
      time: "rechnung.datum",
      by: ["rechnungsposition.material", ["rechnung.auftraggeber", "kunde.branche"]],
      unitPath: "rechnung.datum",
    });
    expect(kpi004.check(model(...DATA, fine))).toEqual([]);
    const unit = measure("unit", { ...OVER_LINES, unitPath: "lagerbestand.material" });
    expect(kpi004.check(model(...DATA, unit)).map((d) => d.params.keyword)).toEqual(["unit"]);
    // A path that starts at a line of the measure's data does not start at the data.
    const header = measure("kopf", {
      department: "controlling",
      from: "rechnung",
      aggregation: "count",
      by: ["rechnungsposition.material"],
    });
    expect(kpi004.check(model(...DATA, header)).map((d) => d.params.start)).toEqual([
      "data:rechnungsposition",
    ]);
  });

  test("a measure without data, and a path that does not resolve, are not checked", () => {
    const loose = measure("ohne", { department: "controlling", by: ["lagerbestand.material"] });
    const dangling = measure("offen", { ...OVER_LINES, by: [["rechnung.auftraggeber", "fehlt"]] });
    expect(kpi004.check(model(...DATA, loose, dangling))).toEqual([]);
  });

  test("a measure over master data: its paths start at the master data", () => {
    const kunden = measure("kunden", {
      department: "vertrieb",
      from: "kunde",
      aggregation: "count",
      by: ["kunde.branche", "rechnung.datum"],
    });
    expect(kpi004.check(model(...DATA, kunden)).map((d) => d.params.field)).toEqual([
      "field:rechnung.datum",
    ]);
  });
});
