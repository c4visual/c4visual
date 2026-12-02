import { describe, expect, test } from "vitest";
import { tableLoads } from "../../src/analysis/table-loads";
import { src005 } from "../../src/rules/src/src-005";
import {
  container,
  field,
  group,
  iface,
  masterData,
  model,
  module,
  schema,
  system,
  table,
  transactionData,
} from "../builders";

// The loads of the physical tables and the interfaces that cover them: the loads
// table of the Architektur tab and C4V-SRC-005 read the same.

const DATA = [
  system("crm"),
  system("erp"),
  container("erp.db"),
  module("erp.fibu"),
  system("bi"),
  container("bi.dwh"),
  system("hub"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm" }),
  group("kunde.finanz", { leading: "erp" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  schema("crm_dbo", { name: "dbo", system: "crm" }),
  table("crm_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  schema("erp_dbo", { name: "dbo", system: "erp.db" }),
  table("erp_dbo.position", { name: "POSITION", holds: ["rechnungsposition"] }),
  table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  schema("bi_mart", { name: "mart", system: "bi.dwh" }),
];

const dimension = table("bi_mart.dim_kunde", {
  name: "DIM_KUNDE",
  holds: ["kunde"],
  loadsFrom: ["erp_dbo.kunde", "crm_dbo.kunde"],
});

const fact = table("bi_mart.fakt", {
  name: "FAKT",
  holds: ["rechnungsposition"],
  loadsFrom: ["erp_dbo.position", "bi_mart.fakt"],
});

describe("tableLoads", () => {
  test("one entry per direct load, by loading table, then source table; a self-load adds nothing", () => {
    expect(
      tableLoads(model(...DATA, fact, dimension)).map((load) => [load.table, load.from]),
    ).toEqual([
      ["schema:bi_mart.dim_kunde", "schema:crm_dbo.kunde"],
      ["schema:bi_mart.dim_kunde", "schema:erp_dbo.kunde"],
      ["schema:bi_mart.fakt", "schema:erp_dbo.position"],
    ]);
  });

  test("the systems at system level, the carried groups and the covering interfaces", () => {
    const m = model(
      ...DATA,
      dimension,
      iface("crm_bi", "crm", "bi.dwh", { carries: ["kunde.kontakt"], trigger: "event" }),
      iface("crm_bi_alt", "crm", "bi", { carries: ["kunde"] }),
      // Another direction, another pair or other data cover nothing.
      iface("bi_crm", "bi", "crm", { carries: ["kunde"] }),
      iface("crm_erp", "crm", "erp", { carries: ["kunde"] }),
    );
    const [fromCrm, fromErp] = tableLoads(m);
    expect(fromCrm).toEqual({
      table: "schema:bi_mart.dim_kunde",
      from: "schema:crm_dbo.kunde",
      system: "element:bi",
      fromSystem: "element:crm",
      data: ["data:kunde.kontakt"],
      interfaces: ["interface:crm_bi", "interface:crm_bi_alt"],
      uncovered: [],
    });
    expect(fromErp).toEqual({
      table: "schema:bi_mart.dim_kunde",
      from: "schema:erp_dbo.kunde",
      system: "element:bi",
      fromSystem: "element:erp",
      data: ["data:kunde.kontakt"],
      interfaces: [],
      uncovered: ["data:kunde.kontakt"],
    });
  });

  test("a bidirectional interface back from its target and a middleware cover the load", () => {
    const covering = (...interfaces: ReturnType<typeof iface>[]) =>
      tableLoads(model(...DATA, dimension, ...interfaces))[0]?.interfaces;
    expect(
      covering(iface("bi_crm", "bi", "crm", { carries: ["kunde"], bidirectional: true })),
    ).toEqual(["interface:bi_crm"]);
    expect(
      covering(iface("crm_hub", "crm", "hub", { carries: ["kunde"], middleware: "bi" })),
    ).toEqual(["interface:crm_hub"]);
  });

  test("an interface carrying a header covers the load of its lines, not the other way round", () => {
    const covered = tableLoads(
      model(...DATA, fact, iface("erp_bi", "erp.fibu", "bi", { carries: ["rechnung"] })),
    );
    expect(covered).toEqual([
      expect.objectContaining({
        data: ["data:rechnungsposition"],
        interfaces: ["interface:erp_bi"],
        uncovered: [],
      }),
    ]);
    const header = tableLoads(
      model(
        ...DATA,
        table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
        table("bi_mart.kopf", { name: "KOPF", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
        iface("erp_bi", "erp", "bi", { carries: ["rechnungsposition"] }),
      ),
    );
    expect(header).toEqual([
      expect.objectContaining({ interfaces: [], uncovered: ["data:rechnung"] }),
    ]);
  });

  test("a load within one system, without a resolving system or without shared data is not checked", () => {
    const loads = tableLoads(
      model(
        ...DATA,
        table("erp_dbo.stage", {
          name: "STAGE",
          holds: ["rechnungsposition"],
          loadsFrom: ["erp_dbo.position"],
        }),
        schema("lose", { name: "lose", system: "fehlt" }),
        table("lose.kunde", { name: "KUNDE", holds: ["kunde"] }),
        table("bi_mart.dim_a", { name: "A", holds: ["kunde"], loadsFrom: ["lose.kunde"] }),
        table("bi_mart.dim_b", {
          name: "B",
          holds: ["kunde.finanz"],
          loadsFrom: ["crm_dbo.kunde"],
        }),
        iface("erp_erp", "erp", "erp.db", { carries: ["rechnung"] }),
      ),
    );
    expect(loads).toEqual([
      {
        table: "schema:bi_mart.dim_a",
        from: "schema:lose.kunde",
        system: "element:bi",
        data: ["data:kunde.kontakt"],
        interfaces: [],
        uncovered: [],
      },
      {
        table: "schema:bi_mart.dim_b",
        from: "schema:crm_dbo.kunde",
        system: "element:bi",
        fromSystem: "element:crm",
        data: [],
        interfaces: [],
        uncovered: [],
      },
      {
        table: "schema:erp_dbo.stage",
        from: "schema:erp_dbo.position",
        system: "element:erp",
        fromSystem: "element:erp",
        data: ["data:rechnungsposition"],
        interfaces: [],
        uncovered: [],
      },
    ]);
  });

  test("its uncovered groups are C4V-SRC-005's findings", () => {
    const m = model(
      ...DATA,
      dimension,
      fact,
      iface("crm_bi", "crm", "bi", { carries: ["kunde.kontakt"] }),
    );
    const uncovered = tableLoads(m).flatMap((load) =>
      load.uncovered.map((data) => ({ table: load.table, from: load.from, data })),
    );
    expect(uncovered).toEqual([
      {
        table: "schema:bi_mart.dim_kunde",
        from: "schema:erp_dbo.kunde",
        data: "data:kunde.kontakt",
      },
      {
        table: "schema:bi_mart.fakt",
        from: "schema:erp_dbo.position",
        data: "data:rechnungsposition",
      },
    ]);
    expect(
      src005.check(m).map(({ params }) => ({
        table: params.table,
        from: params.from,
        data: params.data,
      })),
    ).toEqual(uncovered);
  });
});
