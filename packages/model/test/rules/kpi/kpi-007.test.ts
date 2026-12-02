import { describe, expect, test } from "vitest";
import { withMeasureTimes } from "../../../src/measure-data";
import { kpi007 } from "../../../src/rules/kpi/kpi-007";
import { field, masterData, measure, model, range, transactionData } from "../../builders";

const DATA = [
  // No date field.
  transactionData("auftrag"),
  field("auftrag.nummer", { key: true }),
  // One date field: the default `time`.
  transactionData("rechnung"),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.nettowert", { type: "amount" }),
  // Two: a date and a timestamp.
  transactionData("lieferung"),
  field("lieferung.geplant", { type: "date" }),
  field("lieferung.erfolgt", { type: "datetime" }),
  field("lieferung.menge", { type: "quantity" }),
  // Master data is no fact, whatever its date fields.
  masterData("kunde"),
  field("kunde.angelegt", { type: "date" }),
  field("kunde.geaendert", { type: "date" }),
] as const;

const VERTRIEB = { department: "vertrieb" } as const;

describe("C4V-KPI-007: no time although the fact has none or several date fields", () => {
  test("is a warning", () => {
    expect(kpi007.code).toBe("C4V-KPI-007");
    expect(kpi007.severity).toBe("warning");
  });

  test("a fact without a date field is a warning at the measure", () => {
    const found = kpi007.check(
      model(
        ...DATA,
        measure("auftraege", { ...VERTRIEB, line: 5, from: "auftrag", aggregation: "count" }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-007",
        severity: "warning",
        params: { measure: "measure:auftraege", data: "data:auftrag", dateFieldCount: 0 },
        target: "measure:auftraege",
        source: { file: "departments/vertrieb/vertrieb.c4v", range: range(5) },
      },
    ]);
  });

  test("a fact with several date fields counts them", () => {
    const found = kpi007.check(
      model(
        ...DATA,
        measure("liefermenge", { ...VERTRIEB, from: "field:lieferung.menge", aggregation: "sum" }),
      ),
    );
    expect(found.map((d) => d.params)).toEqual([
      {
        measure: "measure:liefermenge",
        data: "data:lieferung",
        dateFieldCount: 2,
      },
    ]);
  });

  test("`time`, a fact's only date field, master data and measures without data are fine", () => {
    const found = kpi007.check(
      model(
        ...DATA,
        measure("liefermenge", {
          ...VERTRIEB,
          from: "field:lieferung.menge",
          aggregation: "sum",
          time: "lieferung.erfolgt",
        }),
        measure("umsatz", { ...VERTRIEB, from: "field:rechnung.nettowert", aggregation: "sum" }),
        measure("kunden", { ...VERTRIEB, from: "kunde", aggregation: "count" }),
        measure("frei", VERTRIEB),
        measure("tippfehler", { ...VERTRIEB, from: "auftarg" }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("the compiled default changes nothing: only the fact without a date field is reported", () => {
    const m = model(
      ...DATA,
      measure("umsatz", { ...VERTRIEB, from: "field:rechnung.nettowert" }),
      measure("auftraege", { ...VERTRIEB, from: "auftrag" }),
    );
    expect(kpi007.check(withMeasureTimes(m)).map((d) => d.target)).toEqual(["measure:auftraege"]);
  });
});
