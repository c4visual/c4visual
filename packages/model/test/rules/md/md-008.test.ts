import { describe, expect, test } from "vitest";
import { md008 } from "../../../src/rules/md/md-008";
import { field, masterData, model, range, transactionData } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-008 transaction data with fields but no key field of its own", () => {
  test("is an info", () => {
    expect(md008.code).toBe("C4V-MD-008");
    expect(md008.severity).toBe("info");
  });

  test("reports transaction data whose fields have no key field, at it", () => {
    const m = model(
      transactionData("rechnung", { line: 1 }),
      field("rechnung.nummer", { name: "Rechnungsnummer", line: 2 }),
      field("rechnung.datum", { type: "date", line: 3 }),
    );
    expect(md008.check(m)).toEqual([
      {
        code: "C4V-MD-008",
        severity: "info",
        params: { data: "data:rechnung" },
        target: "data:rechnung",
        source: { file: FILE, range: range(1) },
      },
    ]);
  });

  test("one key field is enough; several make a compound key", () => {
    const m = model(
      transactionData("rechnung"),
      field("rechnung.nummer", { key: true }),
      field("rechnung.datum", { type: "date" }),
      transactionData("lagerbestand", { snapshot: "periodic" }),
      field("lagerbestand.stichtag", { key: true, type: "date" }),
      field("lagerbestand.material", { key: true, references: "material" }),
    );
    expect(md008.check(m)).toEqual([]);
  });

  test("a line needs a key of its own: the header's key does not count", () => {
    const m = model(
      transactionData("rechnung"),
      field("rechnung.nummer", { key: true }),
      transactionData("rechnungsposition", { partOf: "rechnung" }),
      field("rechnungsposition.menge", { type: "quantity" }),
    );
    expect(md008.check(m).map((d) => d.target)).toEqual(["data:rechnungsposition"]);
  });

  test("never fires on transaction data without fields or on master data", () => {
    const m = model(
      transactionData("lieferschein", { grain: "Ein Lieferschein" }),
      masterData("kunde"),
      field("kunde.name", { name: "Name" }),
    );
    expect(md008.check(m)).toEqual([]);
  });

  test("reports each, sorted", () => {
    const m = model(
      transactionData("einkauf.anfrage", { local: true }),
      field("einkauf.anfrage.text", { local: true }),
      transactionData("rechnung", { line: 5 }),
      field("rechnung.datum", { line: 6 }),
    );
    expect(md008.check(m).map((d) => d.target)).toEqual(["data:rechnung", "data:einkauf.anfrage"]);
  });

  test("finds nothing in the example", () => {
    expect(md008.check(musterMasterData())).toEqual([]);
  });
});
