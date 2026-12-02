import { describe, expect, test } from "vitest";
import { ot001 } from "../../../src/rules/ot/ot-001";
import { asset, iface, model, range, system } from "../../builders";
import { musterMaschinenbau } from "../../fixtures/muster-fertigung";

describe("C4V-OT-001 OT element connected directly to a level-4 system", () => {
  test("is a warning", () => {
    expect(ot001.code).toBe("C4V-OT-001");
    expect(ot001.severity).toBe("warning");
  });

  test("fires exactly for sps_erp_direkt in the example", () => {
    expect(ot001.check(musterMaschinenbau())).toEqual([
      {
        code: "C4V-OT-001",
        severity: "warning",
        params: {
          interface: "interface:sps_erp_direkt",
          element: "element:sps_montage",
          level: 1,
          system: "element:erp",
        },
        target: "interface:sps_erp_direkt",
        source: { file: "catalog/ot.c4v", range: range(77) },
      },
    ]);
  });

  test("uses default levels: a terminal (2) to an ERP (4), not a terminal to an MES (3)", () => {
    const m = model(
      system("erp", { category: "erp" }),
      system("mes", { category: "mes" }),
      asset("bde", { kind: "terminal" }),
      iface("bde_erp", "bde", "erp", { line: 2 }),
      iface("bde_mes", "bde", "mes", { line: 1 }),
    );
    expect(ot001.check(m).map((d) => [d.target, d.params.level])).toEqual([
      ["interface:bde_erp", 2],
    ]);
  });

  test("findings are sorted by source", () => {
    const m = model(
      system("erp", { category: "erp" }),
      asset("a", { kind: "plc" }),
      asset("b", { kind: "sensor" }),
      iface("a_erp", "a", "erp", { line: 9 }),
      iface("b_erp", "b", "erp", { line: 3 }),
    );
    expect(ot001.check(m).map((d) => d.target)).toEqual(["interface:b_erp", "interface:a_erp"]);
  });
});
