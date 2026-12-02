import { describe, expect, test } from "vitest";
import { md010 } from "../../../src/rules/md/md-010";
import { field, group, masterData, model, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-010 an attributes entry equals a field's display name", () => {
  test("is an info", () => {
    expect(md010.code).toBe("C4V-MD-010");
    expect(md010.severity).toBe("info");
  });

  test("reports the entry at the group that lists it, naming the field of any group", () => {
    const m = model(
      system("erp"),
      masterData("material", { line: 1 }),
      group("material.konstruktion", {
        leading: "erp",
        attributes: ["Benennung", "Werkstoff"],
        line: 2,
      }),
      group("material.dispo", { leading: "erp", line: 6 }),
      field("material.werkstoff", { group: "dispo", name: "Werkstoff", line: 7 }),
    );
    expect(md010.check(m)).toEqual([
      {
        code: "C4V-MD-010",
        severity: "info",
        params: {
          data: "data:material.konstruktion",
          attribute: "Werkstoff",
          field: "field:material.werkstoff",
        },
        target: "data:material.konstruktion",
        source: { file: FILE, range: range(2) },
      },
    ]);
  });

  test("reports an entry of the implicit group at the object; names compare normalized", () => {
    const m = model(
      system("erp"),
      masterData("kunde", {
        leading: "erp",
        attributes: ["Kunden-Nummer", "kundennummer", "Branche"],
        line: 1,
      }),
      field("kunde.nummer", { name: "Kundennummer" }),
    );
    // The repeated entry (normalized the same) once, as first written.
    expect(md010.check(m).map((d) => [d.target, d.params])).toEqual([
      [
        "data:kunde",
        { data: "data:kunde", attribute: "Kunden-Nummer", field: "field:kunde.nummer" },
      ],
    ]);
  });

  test("never fires on an object without fields", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { leading: "erp", attributes: ["Kundennummer"] }),
      masterData("lieferant", { leading: "erp", attributes: ["Lieferantennummer"] }),
      field("lieferant.name", { name: "Name" }),
    );
    expect(md010.check(m)).toEqual([]);
  });

  test("compares with display names only, not ids or aliases, and only within the object", () => {
    const m = model(
      system("erp"),
      masterData("kunde", {
        leading: "erp",
        attributes: ["nummer", "Debitorennummer", "Material"],
      }),
      field("kunde.nummer", { name: "Kundennummer", aliases: ["Debitorennummer"] }),
      masterData("material", { leading: "erp" }),
      field("material.name", { name: "Material" }),
    );
    expect(md010.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(md010.check(musterMasterData())).toEqual([]);
  });
});
