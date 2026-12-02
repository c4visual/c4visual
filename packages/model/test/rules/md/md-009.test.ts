import { describe, expect, test } from "vitest";
import { md009 } from "../../../src/rules/md/md-009";
import { field, group, masterData, model, range, system, transactionData } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-009 the object's key label names no key field", () => {
  test("is an info", () => {
    expect(md009.code).toBe("C4V-MD-009");
    expect(md009.severity).toBe("info");
  });

  test("reports an object whose label names no key field, at the object", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { businessKey: "Kundennummer", leading: "erp", line: 1 }),
      field("kunde.nummer", { line: 3 }),
      field("kunde.name", { key: true, line: 4 }),
    );
    expect(md009.check(m)).toEqual([
      {
        code: "C4V-MD-009",
        severity: "info",
        params: { data: "data:kunde", label: "Kundennummer" },
        target: "data:kunde",
        source: { file: FILE, range: range(1) },
      },
    ]);
  });

  test("a key field named by its display name or an alias, normalized, satisfies the label", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { businessKey: "Kunden-Nummer", leading: "erp" }),
      field("kunde.nummer", { name: "Kundennummer", key: true }),
      masterData("material", { businessKey: "Materialnummer" }),
      group("material.dispo", { leading: "erp" }),
      field("material.matnr", {
        group: "dispo",
        name: "MATNR",
        key: true,
        aliases: ["Materialnummer"],
      }),
    );
    expect(md009.check(m)).toEqual([]);
  });

  test("a field of that name that is no key field does not satisfy it", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { businessKey: "Kundennummer", leading: "erp" }),
      field("kunde.nummer", { name: "Kundennummer" }),
    );
    expect(md009.check(m).map((d) => d.target)).toEqual(["data:kunde"]);
  });

  test("never fires on an object without fields, without a label, or on transaction data", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { businessKey: "Kundennummer", leading: "erp" }),
      masterData("lieferant", { leading: "erp" }),
      field("lieferant.nummer", { name: "Lieferantennummer" }),
      masterData("artikel", { businessKey: " - ", leading: "erp" }),
      field("artikel.nummer", { name: "Artikelnummer" }),
      transactionData("rechnung", { origin: "erp" }),
      field("rechnung.nummer", { name: "Rechnungsnummer" }),
    );
    expect(md009.check(m)).toEqual([]);
  });

  test("reports each object, sorted", () => {
    const m = model(
      system("erp"),
      masterData("einkauf.bewertung", { local: true, businessKey: "Bewertungsnummer" }),
      field("einkauf.bewertung.note", { local: true }),
      masterData("material", { businessKey: "Materialnummer", line: 5 }),
      field("material.nummer", { line: 6 }),
    );
    expect(md009.check(m).map((d) => d.target)).toEqual([
      "data:material",
      "data:einkauf.bewertung",
    ]);
  });

  test("finds nothing in the example", () => {
    expect(md009.check(musterMasterData())).toEqual([]);
  });
});
