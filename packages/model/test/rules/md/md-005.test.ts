import { describe, expect, test } from "vitest";
import { md005 } from "../../../src/rules/md/md-005";
import { group, masterData, model, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-005 object-level leading/maintainedBy mixed with groups", () => {
  test("is an error", () => {
    expect(md005.code).toBe("C4V-MD-005");
    expect(md005.severity).toBe("error");
  });

  test("reports object-level leading next to groups, on the object", () => {
    const m = model(
      system("erp"),
      system("plm"),
      masterData("material", { leading: "erp", line: 3 }),
      group("material.konstruktion", { leading: "plm", line: 8 }),
    );
    expect(md005.check(m)).toEqual([
      {
        code: "C4V-MD-005",
        severity: "error",
        params: { data: "data:material" },
        target: "data:material",
        source: { file: FILE, range: range(3) },
      },
    ]);
  });

  test("reports object-level maintainedBy next to groups, once per object", () => {
    const m = model(
      system("erp"),
      masterData("kunde", { leading: "erp", maintainedBy: ["vertrieb"] }),
      group("kunde.kontakt", { leading: "erp" }),
      group("kunde.kaufmaennisch", { leading: "erp" }),
      masterData("lieferant", { maintainedBy: ["einkauf"], line: 9 }),
      group("lieferant.stamm", { leading: "erp" }),
    );
    expect(md005.check(m).map((d) => d.target)).toEqual(["data:kunde", "data:lieferant"]);
  });

  test("allows object-level consumers next to groups and statements without groups", () => {
    const m = model(
      system("erp"),
      system("mes"),
      masterData("material", { consumers: ["mes"] }),
      group("material.dispo", { leading: "erp" }),
      masterData("arbeitsplan", { leading: "erp", maintainedBy: ["produktion"] }),
    );
    expect(md005.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(md005.check(musterMasterData())).toEqual([]);
  });
});
