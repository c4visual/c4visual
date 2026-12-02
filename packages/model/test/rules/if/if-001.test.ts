import { describe, expect, test } from "vitest";
import { if001 } from "../../../src/rules/if/if-001";
import { iface, model, range } from "../../builders";

describe("C4V-IF-001: interface carries no data", () => {
  test("an interface without carries is a warning", () => {
    expect(if001.check(model(iface("erp_mes", "erp", "mes", { line: 6 })))).toStrictEqual([
      {
        code: "C4V-IF-001",
        severity: "warning",
        params: { interface: "interface:erp_mes" },
        target: "interface:erp_mes",
        source: { file: "catalog/interfaces.c4v", range: range(6) },
      },
    ]);
  });

  test("an interface carrying data is fine", () => {
    const fine = model(iface("erp_mes", "erp", "mes", { carries: ["fertigungsauftrag"] }));
    expect(if001.check(fine)).toEqual([]);
  });

  test("local interfaces are checked too", () => {
    const local = model(iface("einkauf.export", "erp", "einkauf.tool", { local: true }));
    expect(if001.check(local).map((d) => d.target)).toEqual(["interface:einkauf.export"]);
  });
});
