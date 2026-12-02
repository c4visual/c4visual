import { describe, expect, test } from "vitest";
import { if002 } from "../../../src/rules/if/if-002";
import { iface, model, range } from "../../builders";

describe("C4V-IF-002: manual interface", () => {
  test("protocol manual is an info", () => {
    const manual = iface("erp_webshop_preise", "erp", "webshop", {
      protocol: "manual",
      trigger: "manual",
      carries: ["material.vertrieb"],
      line: 3,
    });
    expect(if002.check(model(manual))).toStrictEqual([
      {
        code: "C4V-IF-002",
        severity: "info",
        params: { interface: "interface:erp_webshop_preise" },
        target: "interface:erp_webshop_preise",
        source: { file: "catalog/interfaces.c4v", range: range(3) },
      },
    ]);
  });

  test("other protocols, a manual trigger alone or no protocol are fine", () => {
    const fine = model(
      iface("erp_mes", "erp", "mes", { protocol: "rest" }),
      iface("erp_dms", "erp", "dms", { protocol: "file", trigger: "manual" }),
      iface("erp_wms", "erp", "wms"),
    );
    expect(if002.check(fine)).toEqual([]);
  });

  test("local manual interfaces are reported too, sorted by source", () => {
    const findings = if002.check(
      model(
        iface("einkauf.erp_bewertung", "erp", "einkauf.bewertung", {
          local: true,
          protocol: "manual",
        }),
        iface("erp_webshop", "erp", "webshop", { protocol: "manual" }),
      ),
    );
    expect(findings.map((d) => d.target)).toEqual([
      "interface:erp_webshop",
      "interface:einkauf.erp_bewertung",
    ]);
  });
});
