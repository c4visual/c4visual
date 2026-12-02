import { describe, expect, test } from "vitest";
import { md002 } from "../../../src/rules/md/md-002";
import { group, masterData, model, module, range, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-002 attribute group with more than one leading system", () => {
  test("is an error", () => {
    expect(md002.code).toBe("C4V-MD-002");
    expect(md002.severity).toBe("error");
  });

  test("reports a group with two leading systems, listing them by key", () => {
    const m = model(
      system("erp"),
      system("plm"),
      masterData("material", { line: 3 }),
      group("material.konstruktion", { leading: ["plm", "erp"], line: 8 }),
    );
    expect(md002.check(m)).toEqual([
      {
        code: "C4V-MD-002",
        severity: "error",
        params: {
          data: "data:material.konstruktion",
          systems: ["element:erp", "element:plm"],
        },
        target: "data:material.konstruktion",
        source: { file: FILE, range: range(8) },
      },
    ]);
  });

  test("reports the implicit group of an object without groups", () => {
    const m = model(
      system("erp"),
      system("mes"),
      masterData("arbeitsplan", { leading: ["erp", "mes"], line: 50 }),
    );
    expect(md002.check(m)).toEqual([
      {
        code: "C4V-MD-002",
        severity: "error",
        params: { data: "data:arbeitsplan", systems: ["element:erp", "element:mes"] },
        target: "data:arbeitsplan",
        source: { file: FILE, range: range(50) },
      },
    ]);
  });

  test("a system and one of its modules are two leading systems", () => {
    const m = model(
      system("erp"),
      module("erp.pps"),
      masterData("arbeitsplan", { leading: ["erp", "erp.pps"] }),
    );
    expect(md002.check(m).map((d) => d.params.systems)).toEqual([
      ["element:erp", "element:erp.pps"],
    ]);
  });

  test("repeating the same leading system is no conflict", () => {
    const m = model(system("erp"), masterData("lieferant", { leading: ["erp", "erp"] }));
    expect(md002.check(m)).toEqual([]);
  });

  test("ignores object-level leading next to groups (that is C4V-MD-005)", () => {
    const m = model(
      system("erp"),
      system("plm"),
      masterData("material", { leading: "erp" }),
      group("material.konstruktion", { leading: "plm" }),
    );
    expect(md002.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(md002.check(musterMasterData())).toEqual([]);
  });
});
