import { describe, expect, test } from "vitest";
import { src005 } from "../../../src/rules/src/src-005";
import {
  container,
  field,
  group,
  iface,
  masterData,
  model,
  module,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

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
  schema("bi_mart", { name: "mart", system: "bi.dwh" }),
];

const dimension = table("bi_mart.dim_kunde", {
  name: "DIM_KUNDE",
  holds: ["kunde"],
  loadsFrom: ["crm_dbo.kunde"],
  line: 3,
});

const params = (m: ReturnType<typeof model>) => src005.check(m).map((d) => d.params);

describe("C4V-SRC-005 a cross-system load without an interface that carries the data", () => {
  test("is a warning", () => {
    expect(src005.code).toBe("C4V-SRC-005");
    expect(src005.severity).toBe("warning");
  });

  test("a load from another system with no interface is a warning at the loading table", () => {
    expect(src005.check(model(...DATA, dimension))).toEqual([
      {
        code: "C4V-SRC-005",
        severity: "warning",
        params: {
          table: "schema:bi_mart.dim_kunde",
          from: "schema:crm_dbo.kunde",
          data: "data:kunde.kontakt",
          fromSystem: "element:crm",
          toSystem: "element:bi",
        },
        target: "schema:bi_mart.dim_kunde",
        source: { file: "catalog/schemas.c4v", range: range(3) },
      },
    ]);
  });

  test("an interface from the source system to the DWH system carrying the group or its object", () => {
    const loaded = (...interfaces: ReturnType<typeof iface>[]) =>
      params(model(...DATA, dimension, ...interfaces));
    expect(loaded(iface("crm_bi", "crm", "bi", { carries: ["kunde.kontakt"] }))).toEqual([]);
    expect(loaded(iface("crm_bi", "crm", "bi", { carries: ["kunde"] }))).toEqual([]);
    // A manual one counts; endpoints compare at system level (the container `bi.dwh`).
    expect(
      loaded(iface("crm_bi", "crm", "bi.dwh", { carries: ["kunde"], protocol: "manual" })),
    ).toEqual([]);
    // Back from the target of a bidirectional interface, and through a middleware.
    expect(
      loaded(iface("bi_crm", "bi", "crm", { carries: ["kunde"], bidirectional: true })),
    ).toEqual([]);
    expect(
      loaded(iface("crm_hub", "crm", "hub", { carries: ["kunde"], middleware: "bi" })),
    ).toEqual([]);
    // Not: the other way round, another group, or another pair of systems.
    expect(loaded(iface("bi_crm", "bi", "crm", { carries: ["kunde"] }))).toHaveLength(1);
    expect(loaded(iface("crm_bi", "crm", "bi", { carries: ["kunde.finanz"] }))).toHaveLength(1);
    expect(loaded(iface("crm_erp", "crm", "erp", { carries: ["kunde"] }))).toHaveLength(1);
  });

  test("an interface carrying a header satisfies the load of its lines", () => {
    const fakt = table("bi_mart.fakt", {
      name: "FAKT",
      holds: ["rechnungsposition"],
      loadsFrom: ["erp_dbo.position"],
    });
    expect(params(model(...DATA, fakt))).toEqual([
      expect.objectContaining({ data: "data:rechnungsposition", fromSystem: "element:erp" }),
    ]);
    expect(
      params(model(...DATA, fakt, iface("erp_bi", "erp.fibu", "bi", { carries: ["rechnung"] }))),
    ).toEqual([]);
    // A line does not carry its header.
    const kopf = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      table("bi_mart.kopf", { name: "KOPF", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
      iface("erp_bi", "erp", "bi", { carries: ["rechnungsposition"] }),
    );
    expect(params(kopf)).toEqual([expect.objectContaining({ data: "data:rechnung" })]);
  });

  test("a load within one system, without a resolving system or without shared data is not checked", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.stage", {
        name: "STAGE",
        holds: ["rechnungsposition"],
        loadsFrom: ["erp_dbo.position"],
      }),
      schema("lose", { name: "lose", system: "fehlt" }),
      table("lose.kunde", { name: "KUNDE", holds: ["kunde"] }),
      table("bi_mart.dim_a", { name: "A", holds: ["kunde"], loadsFrom: ["lose.kunde"] }),
      table("bi_mart.dim_b", { name: "B", holds: ["kunde.finanz"], loadsFrom: ["crm_dbo.kunde"] }),
    );
    expect(src005.check(m)).toEqual([]);
  });
});
