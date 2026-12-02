import { describe, expect, test } from "vitest";
import { md004 } from "../../../src/rules/md/md-004";
import { group, masterData, model, module, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-004 local leading system", () => {
  test("is a warning", () => {
    expect(md004.code).toBe("C4V-MD-004");
    expect(md004.severity).toBe("warning");
  });

  test("reports a group led by a local system", () => {
    const m = model(
      system("erp"),
      system("einkauf.lieferantenbewertung", { local: true }),
      masterData("lieferant", { line: 3 }),
      group("lieferant.stamm", { leading: "erp", line: 5 }),
      group("lieferant.bewertung", { leading: "einkauf.lieferantenbewertung", line: 9 }),
    );
    expect(md004.check(m)).toEqual([
      {
        code: "C4V-MD-004",
        severity: "warning",
        params: {
          data: "data:lieferant.bewertung",
          system: "element:einkauf.lieferantenbewertung",
        },
        target: "data:lieferant.bewertung",
        source: { file: FILE, range: range(9) },
      },
    ]);
  });

  test("reports the implicit group of an object and modules of local systems", () => {
    const m = model(
      system("produktion.schichtplan", { local: true }),
      module("produktion.schichtplan.kapazitaet", { local: true }),
      masterData("schicht", { leading: "produktion.schichtplan.kapazitaet", line: 4 }),
    );
    expect(md004.check(m)).toEqual([
      {
        code: "C4V-MD-004",
        severity: "warning",
        params: { data: "data:schicht", system: "element:produktion.schichtplan.kapazitaet" },
        target: "data:schicht",
        source: { file: FILE, range: range(4) },
      },
    ]);
  });

  test("reports local master data in a department file as well", () => {
    const m = model(
      system("einkauf.lieferantenbewertung", { local: true }),
      masterData("einkauf.bewertung", { local: true, leading: "einkauf.lieferantenbewertung" }),
    );
    expect(md004.check(m).map((d) => d.source?.file)).toEqual(["departments/einkauf/einkauf.c4v"]);
  });

  test("ignores catalog and unresolved leading systems", () => {
    const m = model(
      system("erp"),
      masterData("lieferant", { leading: "erp" }),
      masterData("kunde", { leading: "einkauf.unbekannt" }),
    );
    expect(md004.check(m)).toEqual([]);
  });

  test("finds nothing in the example (its local systems lead no master data)", () => {
    expect(md004.check(musterMasterData())).toEqual([]);
  });
});
