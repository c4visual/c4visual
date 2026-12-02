import { describe, expect, test } from "vitest";
import { md006 } from "../../../src/rules/md/md-006";
import { field, group, masterData, model, range, system, transactionData } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-006 object-level field beside explicit groups", () => {
  test("is an error", () => {
    expect(md006.code).toBe("C4V-MD-006");
    expect(md006.severity).toBe("error");
  });

  test("reports an object-level field of an object with groups, at the field", () => {
    const m = model(
      system("erp"),
      masterData("material", { line: 1 }),
      group("material.dispo", { leading: "erp", line: 2 }),
      field("material.nummer", { group: "dispo", line: 3 }),
      field("material.bezeichnung", { line: 5 }),
    );
    expect(md006.check(m)).toEqual([
      {
        code: "C4V-MD-006",
        severity: "error",
        params: { field: "field:material.bezeichnung", data: "data:material" },
        target: "field:material.bezeichnung",
        source: { file: FILE, range: range(5) },
      },
    ]);
  });

  test("allows fields in the implicit group and in transaction data", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { leading: "erp" }),
      field("kunde.nummer"),
      transactionData("rechnung", { origin: "erp" }),
      field("rechnung.datum"),
    );
    expect(md006.check(m)).toEqual([]);
  });

  test("reports each object-level field, also of a local object, sorted", () => {
    const m = model(
      system("erp"),
      masterData("einkauf.bewertung", { local: true }),
      group("einkauf.bewertung.kriterien", { local: true, leading: "erp" }),
      field("einkauf.bewertung.note", { local: true, line: 4 }),
      masterData("material"),
      group("material.dispo", { leading: "erp" }),
      field("material.nummer", { line: 7 }),
      field("material.gewicht", { line: 8 }),
    );
    // By file (the catalog before the department folder), then line.
    expect(md006.check(m).map((d) => d.target)).toEqual([
      "field:material.nummer",
      "field:material.gewicht",
      "field:einkauf.bewertung.note",
    ]);
  });

  test("finds nothing in the example", () => {
    expect(md006.check(musterMasterData())).toEqual([]);
  });
});
