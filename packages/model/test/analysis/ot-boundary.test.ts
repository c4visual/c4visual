import { isaLevelOf, otBoundary } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { actor, asset, iface, model, module, system } from "../builders";
import { musterMaschinenbau } from "../fixtures/muster-fertigung";

describe("isaLevelOf", () => {
  const m = model(
    system("erp", { category: "erp" }),
    module("erp.pps"),
    system("mes", { category: "mes" }),
    system("leitstand", { category: "scada" }),
    asset("sps", { kind: "plc" }),
    asset("terminal", { kind: "terminal" }),
    asset("cell", { kind: "machine", level: 0 }),
    asset("misc", { kind: "other" }),
    actor("kunde"),
  );

  test("uses declared levels and the defaults of spec §7 and §11", () => {
    expect(isaLevelOf(m, "element:erp")).toBe(4);
    expect(isaLevelOf(m, "element:erp.pps")).toBe(4);
    expect(isaLevelOf(m, "element:mes")).toBe(3);
    expect(isaLevelOf(m, "element:leitstand")).toBe(2);
    expect(isaLevelOf(m, "element:sps")).toBe(1);
    expect(isaLevelOf(m, "element:terminal")).toBe(2);
    expect(isaLevelOf(m, "element:cell")).toBe(0);
  });

  test("applies the asset default when the level is missing", () => {
    const { level: _, ...withoutLevel } = asset("sps", { kind: "plc" });
    expect(isaLevelOf(model(withoutLevel), "element:sps")).toBe(1);
  });

  test("has no level for actors, assets without one and unresolved keys", () => {
    expect(isaLevelOf(m, "element:misc")).toBeUndefined();
    expect(isaLevelOf(m, "element:kunde")).toBeUndefined();
    expect(isaLevelOf(m, "element:unknown")).toBeUndefined();
  });
});

describe("otBoundary on the example workspace", () => {
  test("lists the level crossings and flags only the PLC writing into the ERP", () => {
    const crossings = otBoundary(musterMaschinenbau());
    expect(
      crossings.map((c) => [c.interface, c.sourceLevel, c.targetLevel, c.bypass !== undefined]),
    ).toEqual([
      ["interface:bde_mes", 2, 3, false],
      ["interface:cnc_01_edge", 1, 2, false],
      ["interface:cnc_02_edge", 1, 2, false],
      ["interface:edge_mes", 2, 3, false],
      ["interface:erp_mes_fa", 4, 3, false],
      ["interface:erp_wms", 4, 3, false],
      ["interface:mes_erp_rm", 3, 4, false],
      ["interface:sps_erp_direkt", 1, 4, true],
      ["interface:wms_erp", 3, 4, false],
      ["interface:wms_spedition", 3, 4, false],
    ]);
    expect(crossings.find((c) => c.bypass !== undefined)).toEqual({
      interface: "interface:sps_erp_direkt",
      source: "element:sps_montage",
      sourceLevel: 1,
      target: "element:erp",
      targetLevel: 4,
      bypass: { element: "element:sps_montage", level: 1, system: "element:erp" },
    });
  });
});

describe("otBoundary", () => {
  const base = [
    system("erp", { category: "erp" }),
    module("erp.pps"),
    system("mes", { category: "mes" }),
    system("hub", { category: "other" }),
    system("leitstand", { category: "scada" }),
    asset("sps", { kind: "plc" }),
    actor("kunde"),
  ];

  test("flags direct OT ↔ level-4 connections in both directions and at part level", () => {
    const crossings = otBoundary(
      model(
        ...base,
        iface("down", "erp.pps", "sps"),
        iface("scada", "leitstand", "erp"),
        iface("both", "erp", "sps", { bidirectional: true }),
      ),
    );
    expect(crossings.map((c) => [c.interface, c.bypass])).toEqual([
      ["interface:both", { element: "element:sps", level: 1, system: "element:erp" }],
      ["interface:down", { element: "element:sps", level: 1, system: "element:erp" }],
      ["interface:scada", { element: "element:leitstand", level: 2, system: "element:erp" }],
    ]);
  });

  test("a level-3 middleware makes the connection indirect; a level-4 one is the bypassed system", () => {
    const crossings = otBoundary(
      model(
        ...base,
        iface("via_mes", "sps", "erp", { middleware: "mes" }),
        iface("via_hub", "sps", "erp", { middleware: "hub" }),
      ),
    );
    expect(crossings).toEqual([
      {
        interface: "interface:via_hub",
        source: "element:sps",
        sourceLevel: 1,
        target: "element:erp",
        targetLevel: 4,
        middleware: "element:hub",
        middlewareLevel: 4,
        bypass: { element: "element:sps", level: 1, system: "element:hub" },
      },
      {
        interface: "interface:via_mes",
        source: "element:sps",
        sourceLevel: 1,
        target: "element:erp",
        targetLevel: 4,
        middleware: "element:mes",
        middlewareLevel: 3,
      },
    ]);
  });

  test("skips interfaces within one level and interfaces with an end without a level", () => {
    const crossings = otBoundary(
      model(...base, iface("flat", "erp", "hub"), iface("external", "erp", "kunde")),
    );
    expect(crossings).toEqual([]);
  });
});
