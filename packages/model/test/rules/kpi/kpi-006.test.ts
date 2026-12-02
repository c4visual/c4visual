import { describe, expect, test } from "vitest";
import { kpi006 } from "../../../src/rules/kpi/kpi-006";
import { field, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  transactionData("lagerbestand", { snapshot: "periodic" }),
  field("lagerbestand.stichtag", { key: true, type: "date" }),
  field("lagerbestand.wert", { type: "amount" }),
  transactionData("rechnung"),
  field("rechnung.nettowert", { type: "amount" }),
  masterData("material"),
] as const;

const CONTROLLING = { department: "controlling" } as const;

describe("C4V-KPI-006: measure over a periodic snapshot without overTime", () => {
  test("is a warning", () => {
    expect(kpi006.code).toBe("C4V-KPI-006");
    expect(kpi006.severity).toBe("warning");
  });

  test("a snapshot KPI without `overTime` is a warning at the measure", () => {
    const found = kpi006.check(
      model(
        ...DATA,
        measure("bestandswert", {
          ...CONTROLLING,
          line: 2,
          from: "field:lagerbestand.wert",
          aggregation: "sum",
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-006",
        severity: "warning",
        params: { measure: "measure:bestandswert", data: "data:lagerbestand" },
        target: "measure:bestandswert",
        source: { file: "departments/controlling/controlling.c4v", range: range(2) },
      },
    ]);
  });

  test("a count of the snapshot's records counts too", () => {
    const found = kpi006.check(
      model(
        ...DATA,
        measure("positionen", { ...CONTROLLING, from: "lagerbestand", aggregation: "count" }),
      ),
    );
    expect(found.map((d) => d.params)).toEqual([
      { measure: "measure:positionen", data: "data:lagerbestand" },
    ]);
  });

  test("`overTime`, other facts, master data and measures without data are fine", () => {
    const withOverTime = (["last", "first", "average", "sum"] as const).map((overTime) =>
      measure(`bestand_${overTime}`, {
        ...CONTROLLING,
        from: "field:lagerbestand.wert",
        aggregation: "sum",
        overTime,
      }),
    );
    const found = kpi006.check(
      model(
        ...DATA,
        ...withOverTime,
        measure("umsatz", { ...CONTROLLING, from: "field:rechnung.nettowert" }),
        measure("materialien", { ...CONTROLLING, from: "material", aggregation: "count" }),
        measure("frei", CONTROLLING),
        measure("tippfehler", { ...CONTROLLING, from: "lagerbestnad" }),
      ),
    );
    expect(found).toEqual([]);
  });
});
