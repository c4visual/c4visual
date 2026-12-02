import { describe, expect, test } from "vitest";
import type { Diagnostic } from "../../../src/diagnostic";
import { kpi008 } from "../../../src/rules/kpi/kpi-008";
import { measure, model, range } from "../../builders";

/** Measure, shared name and other measure of each finding, by measure (findings sort by file). */
function byMeasure(found: readonly Diagnostic[]) {
  return found
    .map((d) => [d.target, d.params.name, d.params.otherMeasure])
    .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
}

describe("C4V-KPI-008: the same measure name in two departments", () => {
  test("a shared alias is a warning at each of the two measures", () => {
    const found = kpi008.check(
      model(
        measure("nettoumsatz", {
          department: "controlling",
          name: "Nettoumsatz",
          aliases: ["Umsatz", "Net sales"],
          line: 2,
        }),
        measure("umsatz", { department: "vertrieb", name: "Umsatz", line: 5 }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-008",
        severity: "warning",
        params: {
          measure: "measure:nettoumsatz",
          name: "Umsatz",
          otherMeasure: "measure:umsatz",
          otherDepartment: "org:vertrieb",
        },
        target: "measure:nettoumsatz",
        source: { file: "departments/controlling/controlling.c4v", range: range(2) },
      },
      {
        code: "C4V-KPI-008",
        severity: "warning",
        params: {
          measure: "measure:umsatz",
          name: "Umsatz",
          otherMeasure: "measure:nettoumsatz",
          otherDepartment: "org:controlling",
        },
        target: "measure:umsatz",
        source: { file: "departments/vertrieb/vertrieb.c4v", range: range(5) },
      },
    ]);
  });

  test("names compare without case, umlauts, spaces and punctuation", () => {
    const found = kpi008.check(
      model(
        measure("a", { department: "controlling", name: "Netto-Umsatz" }),
        measure("b", { department: "vertrieb", name: "netto umsatz" }),
        measure("c", { department: "einkauf", name: "Bestellwert (Lieferanten)" }),
        measure("d", { department: "logistik", aliases: ["Bestellwert Lieferanten"] }),
        measure("e", { department: "qualitaet", name: "Prüfquote" }),
        measure("f", { department: "produktion", name: "Pruefquote" }),
      ),
    );
    expect(byMeasure(found)).toEqual([
      ["measure:a", "Netto-Umsatz", "measure:b"],
      ["measure:b", "netto umsatz", "measure:a"],
      ["measure:c", "Bestellwert (Lieferanten)", "measure:d"],
      ["measure:d", "Bestellwert Lieferanten", "measure:c"],
      ["measure:e", "Prüfquote", "measure:f"],
      ["measure:f", "Pruefquote", "measure:e"],
    ]);
  });

  test("two measures of one department, distinct names and empty names are fine", () => {
    const found = kpi008.check(
      model(
        measure("umsatz", { department: "vertrieb", name: "Umsatz" }),
        measure("umsatz_brutto", { department: "vertrieb", aliases: ["Umsatz"] }),
        measure("dso", { department: "controlling", name: "DSO", aliases: ["%"] }),
        measure("quote", { department: "einkauf", name: "%" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("the first shared name counts, and the other measure with the smallest key", () => {
    const found = kpi008.check(
      model(
        measure("x", { department: "controlling", name: "Liefertreue", aliases: ["OTD"] }),
        measure("z", { department: "vertrieb", name: "OTD" }),
        measure("y", { department: "logistik", name: "Liefertreue" }),
        measure("w", { department: "logistik", name: "OTD" }),
      ),
    );
    expect(byMeasure(found)).toEqual([
      ["measure:w", "OTD", "measure:x"],
      ["measure:x", "Liefertreue", "measure:y"],
      ["measure:y", "Liefertreue", "measure:x"],
      ["measure:z", "OTD", "measure:w"],
    ]);
  });
});
