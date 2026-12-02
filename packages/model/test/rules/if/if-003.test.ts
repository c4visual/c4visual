import { describe, expect, test } from "vitest";
import { if003 } from "../../../src/rules/if/if-003";
import { iface, model, range } from "../../builders";

describe("C4V-IF-003: interface source and target are the same element", () => {
  test("a self-loop is an error naming the element", () => {
    expect(if003.check(model(iface("erp_erp", "erp", "erp", { line: 1 })))).toStrictEqual([
      {
        code: "C4V-IF-003",
        severity: "error",
        params: { interface: "interface:erp_erp", element: "element:erp" },
        target: "interface:erp_erp",
        source: { file: "catalog/interfaces.c4v", range: range(1) },
      },
    ]);
  });

  test("bidirectional self-loops and parts are compared by key", () => {
    const findings = if003.check(
      model(
        iface("pps_pps", "erp.pps", "erp.pps", { bidirectional: true }),
        iface("erp_pps", "erp", "erp.pps"),
        iface("erp_mes", "erp", "mes"),
      ),
    );
    expect(findings.map((d) => d.params)).toEqual([
      { interface: "interface:pps_pps", element: "element:erp.pps" },
    ]);
  });
});
