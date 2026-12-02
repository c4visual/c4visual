import { describe, expect, test } from "vitest";
import { md001 } from "../../../src/rules/md/md-001";
import { group, masterData, model, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-001 attribute group without leading system", () => {
  test("is an error", () => {
    expect(md001.code).toBe("C4V-MD-001");
    expect(md001.severity).toBe("error");
  });

  test("reports explicit groups without leading, on the group", () => {
    const m = model(
      system("plm"),
      masterData("material", { line: 3 }),
      group("material.konstruktion", { leading: "plm", line: 5 }),
      group("material.dispo", { maintainedBy: ["produktion"], line: 9 }),
    );
    expect(md001.check(m)).toEqual([
      {
        code: "C4V-MD-001",
        severity: "error",
        params: { data: "data:material.dispo" },
        target: "data:material.dispo",
        source: { file: FILE, range: range(9) },
      },
    ]);
  });

  test("reports the implicit group of an object without groups, on the object", () => {
    const m = model(masterData("arbeitsplan", { maintainedBy: ["produktion"], line: 2 }));
    expect(md001.check(m)).toEqual([
      {
        code: "C4V-MD-001",
        severity: "error",
        params: { data: "data:arbeitsplan" },
        target: "data:arbeitsplan",
        source: { file: FILE, range: range(2) },
      },
    ]);
  });

  test("an object with groups needs no leading system of its own", () => {
    const m = model(
      system("erp"),
      masterData("material"),
      group("material.dispo", { leading: "erp" }),
    );
    expect(md001.check(m)).toEqual([]);
  });

  test("an unresolved leading reference still counts (C4V-REF-001 reports it)", () => {
    expect(md001.check(model(masterData("lieferant", { leading: "epr" })))).toEqual([]);
  });

  test("sorts findings by source", () => {
    const m = model(
      masterData("zeta", { line: 1 }),
      masterData("alpha", { line: 20 }),
      masterData("kunde", { line: 10 }),
      group("kunde.kontakt", { line: 12 }),
    );
    expect(md001.check(m).map((d) => d.target)).toEqual([
      "data:zeta",
      "data:kunde.kontakt",
      "data:alpha",
    ]);
  });

  test("finds nothing in the example", () => {
    expect(md001.check(musterMasterData())).toEqual([]);
  });
});
