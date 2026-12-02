import { describe, expect, test } from "vitest";
import {
  dateFieldsOf,
  fiscalYearStartMonth,
  fiscalYearStartOf,
  measureFact,
  measureField,
  measureObject,
  withMeasureTimes,
} from "../src/measure-data";
import type { Measure } from "../src/types/measure";
import { field, group, masterData, measure, model, transactionData } from "./builders";

const DATA = [
  transactionData("rechnung"),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.nettowert", { type: "amount" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.nettowert", { type: "amount" }),
  transactionData("lieferung"),
  field("lieferung.geplant", { type: "date" }),
  field("lieferung.erfolgt", { type: "datetime" }),
  masterData("kunde"),
  group("kunde.allgemein"),
  field("kunde.angelegt", { type: "date", group: "allgemein" }),
] as const;

const VERTRIEB = { department: "vertrieb" } as const;

describe("fiscal year (spec §3)", () => {
  test("a whole month from 1 to 12; anything else is none", () => {
    expect([1, 4, 12].map(fiscalYearStartMonth)).toEqual([1, 4, 12]);
    for (const value of [0, 13, 4.5, "4", "april", null, undefined, true]) {
      expect(fiscalYearStartMonth(value), String(value)).toBeUndefined();
    }
  });

  test("January without a setting", () => {
    expect(fiscalYearStartOf({})).toBe(1);
    expect(fiscalYearStartOf({ fiscalYearStart: 10 })).toBe(10);
  });
});

describe("the data of a measure (spec 1.1)", () => {
  const m = model(
    ...DATA,
    measure("umsatz", { ...VERTRIEB, from: "field:rechnung.nettowert" }),
    measure("rechnungen", { ...VERTRIEB, from: "rechnung" }),
    measure("kunden", { ...VERTRIEB, from: "kunde" }),
    measure("gruppe", { ...VERTRIEB, from: "kunde.allgemein" }),
    measure("tippfehler", { ...VERTRIEB, from: "rechnugn" }),
    measure("frei", VERTRIEB),
  );
  const of = (id: string): Measure => {
    const found = m.elements[`measure:${id}`];
    if (found === undefined) throw new Error(id);
    return found;
  };

  test("the field, object and fact of `from`", () => {
    expect(measureField(m, of("umsatz"))?.key).toBe("field:rechnung.nettowert");
    expect(measureObject(m, of("umsatz"))?.key).toBe("data:rechnung");
    expect(measureFact(m, of("umsatz"))?.key).toBe("data:rechnung");
    expect(measureField(m, of("rechnungen"))).toBeUndefined();
    expect(measureFact(m, of("rechnungen"))?.key).toBe("data:rechnung");
    expect(measureObject(m, of("kunden"))?.key).toBe("data:kunde");
    expect(measureFact(m, of("kunden"))).toBeUndefined();
    for (const id of ["gruppe", "tippfehler", "frei"]) {
      expect(measureObject(m, of(id)), id).toBeUndefined();
    }
  });

  test("an object's own date fields, by key; a line does not get its header's", () => {
    expect(dateFieldsOf(m, "data:lieferung").map((f) => f.key)).toEqual([
      "field:lieferung.erfolgt",
      "field:lieferung.geplant",
    ]);
    expect(dateFieldsOf(m, "data:kunde").map((f) => f.key)).toEqual(["field:kunde.angelegt"]);
    expect(dateFieldsOf(m, "data:rechnungsposition")).toEqual([]);
  });
});

describe("withMeasureTimes: the default `time` (spec 1.1)", () => {
  test("a measure without `time` gets its fact's only date field", () => {
    const m = withMeasureTimes(
      model(
        ...DATA,
        measure("umsatz", { ...VERTRIEB, from: "field:rechnung.nettowert" }),
        measure("rechnungen", { ...VERTRIEB, from: "rechnung", aggregation: "count" }),
      ),
    );
    expect(m.elements["measure:umsatz"]?.time).toEqual(["field:rechnung.datum"]);
    expect(m.elements["measure:rechnungen"]?.time).toEqual(["field:rechnung.datum"]);
  });

  test("a written `time` stays; none or several date fields, master data and no data get none", () => {
    const before = model(
      ...DATA,
      measure("geplant", { department: "logistik", from: "lieferung", time: "lieferung.geplant" }),
      measure("lieferungen", { department: "logistik", from: "lieferung" }),
      measure("positionen", { ...VERTRIEB, from: "field:rechnungsposition.nettowert" }),
      measure("kunden", { ...VERTRIEB, from: "kunde" }),
      measure("frei", VERTRIEB),
    );
    const after = withMeasureTimes(before);
    expect(after).toBe(before);
    expect(after.elements["measure:geplant"]?.time).toEqual(["field:lieferung.geplant"]);
    for (const id of ["lieferungen", "positionen", "kunden", "frei"]) {
      expect(after.elements[`measure:${id}`]?.time, id).toBeUndefined();
    }
  });

  test("the element order and the other members stay", () => {
    const before = {
      ...model(...DATA, measure("umsatz", { ...VERTRIEB, from: "rechnung" })),
      currency: "CHF",
    };
    const after = withMeasureTimes(before);
    expect(after).not.toBe(before);
    expect(Object.keys(after.elements)).toEqual(Object.keys(before.elements));
    expect(after.currency).toBe("CHF");
  });
});
