import { describe, expect, test } from "vitest";
import { src003 } from "../../../src/rules/src/src-003";
import {
  column,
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
  system("wms"),
  system("bi"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm", consumers: ["erp"] }),
  group("kunde.finanz", { leading: "erp.fibu" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  field("kunde.zahlungsziel", { group: "finanz" }),
  transactionData("rechnung", { origin: "erp.fibu" }),
  field("rechnung.nummer", { key: true }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  transactionData("lieferung"),
  field("lieferung.nummer", { key: true }),
  schema("bi_mart", { name: "mart", system: "bi" }),
];

/** A source table `<schema>.kunde` holding the customer, and the DWH's dimension loading it. */
function customerLoad(sourceSchema: string, sourceSystem: string) {
  return [
    schema(sourceSchema, { name: "dbo", system: sourceSystem }),
    table(`${sourceSchema}.kunde`, { name: "KUNDE", holds: ["kunde"] }),
    table("bi_mart.dim_kunde", {
      name: "DIM_KUNDE",
      holds: ["kunde"],
      loadsFrom: [`${sourceSchema}.kunde`],
      line: 6,
    }),
  ];
}

const params = (m: ReturnType<typeof model>) =>
  src003.check(m).map((d) => ({ severity: d.severity, ...d.params }));

describe("C4V-SRC-003 a DWH table loads a group from a system without a say in it", () => {
  test("is a warning (an info for a copy)", () => {
    expect(src003.code).toBe("C4V-SRC-003");
    expect(src003.severity).toBe("warning");
  });

  test("a load from a system that neither leads nor receives the group is a warning", () => {
    expect(src003.check(model(...DATA, ...customerLoad("wms_dbo", "wms")))).toEqual([
      {
        code: "C4V-SRC-003",
        severity: "warning",
        params: {
          table: "schema:bi_mart.dim_kunde",
          from: "schema:wms_dbo.kunde",
          data: "data:kunde.kontakt",
          system: "element:wms",
        },
        target: "schema:bi_mart.dim_kunde",
        source: { file: "catalog/schemas.c4v", range: range(6) },
      },
    ]);
  });

  test("the leading system needs nothing; a receiving consumer is an info: a copy", () => {
    expect(src003.check(model(...DATA, ...customerLoad("crm_dbo", "crm")))).toEqual([]);
    const copy = model(
      ...DATA,
      ...customerLoad("erp_dbo", "erp.db"),
      iface("crm_erp", "crm", "erp", { carries: ["kunde.kontakt"] }),
    );
    expect(params(copy)).toEqual([
      {
        severity: "info",
        table: "schema:bi_mart.dim_kunde",
        from: "schema:erp_dbo.kunde",
        data: "data:kunde.kontakt",
        system: "element:erp",
      },
    ]);
    // A declared consumer that no interface delivers to receives nothing: a warning.
    expect(params(model(...DATA, ...customerLoad("erp_dbo", "erp.db")))).toEqual([
      expect.objectContaining({ severity: "warning", system: "element:erp" }),
    ]);
  });

  test("per group the load carries: both tables hold it", () => {
    const m = model(
      ...DATA,
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde.finanz"] }),
      column("erp_dbo.kunde.nummer", { name: "NR", maps: "kunde.nummer" }),
      // The dimension holds the key group; the source table maps the key into it as well, and
      // holds the financial group the ERP leads (no finding for it).
      table("bi_mart.dim_kunde", {
        name: "DIM_KUNDE",
        holds: ["kunde", "kunde.finanz"],
        loadsFrom: ["erp_dbo.kunde"],
      }),
    );
    expect(params(m)).toEqual([
      expect.objectContaining({ severity: "warning", data: "data:kunde.kontakt" }),
    ]);
    // A load whose tables share no group carries nothing the model knows.
    const unrelated = model(
      ...DATA,
      schema("wms_dbo", { name: "dbo", system: "wms" }),
      table("wms_dbo.lager", { name: "LAGER" }),
      table("bi_mart.dim_kunde", { name: "DIM", holds: ["kunde"], loadsFrom: ["wms_dbo.lager"] }),
    );
    expect(src003.check(unrelated)).toEqual([]);
  });

  test("transaction data: the origin (a module rolls up), a receiver is a copy, a header carries its lines", () => {
    const load = (sourceSystem: string, holds: string, ...extra: ReturnType<typeof iface>[]) =>
      params(
        model(
          ...DATA,
          ...extra,
          schema("src_dbo", { name: "dbo", system: sourceSystem }),
          table("src_dbo.t", { name: "T", holds: [holds] }),
          table("bi_mart.fakt", { name: "FAKT", holds: [holds], loadsFrom: ["src_dbo.t"] }),
        ),
      );
    expect(load("erp.db", "rechnung")).toEqual([]);
    expect(load("erp", "rechnungsposition")).toEqual([]);
    expect(load("wms", "rechnungsposition")).toEqual([
      expect.objectContaining({ severity: "warning", data: "data:rechnungsposition" }),
    ]);
    expect(
      load("wms", "rechnungsposition", iface("erp_wms", "erp", "wms", { carries: ["rechnung"] })),
    ).toEqual([expect.objectContaining({ severity: "info", system: "element:wms" })]);
    // Transaction data without an origin is not checked.
    expect(load("wms", "lieferung")).toEqual([]);
  });

  test("only DWH tables loading from source tables; staging is judged at its own load", () => {
    const m = model(
      ...DATA,
      schema("wms_dbo", { name: "dbo", system: "wms" }),
      table("wms_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
      table("bi_mart.stage", { name: "STAGE", holds: ["kunde"], loadsFrom: ["wms_dbo.kunde"] }),
      table("bi_mart.dim_kunde", { name: "DIM", holds: ["kunde"], loadsFrom: ["bi_mart.stage"] }),
      // No system that resolves: not checked.
      schema("lose", { name: "lose", system: "fehlt" }),
      table("lose.kunde", { name: "KUNDE", holds: ["kunde"] }),
      table("bi_mart.dim2", { name: "DIM2", holds: ["kunde"], loadsFrom: ["lose.kunde"] }),
    );
    expect(src003.check(m).map((d) => d.target)).toEqual(["schema:bi_mart.stage"]);
  });

  test("a group without a leading system is not checked; the output is sorted", () => {
    const m = model(
      ...DATA,
      masterData("artikel"),
      field("artikel.nummer", { key: true }),
      schema("wms_dbo", { name: "dbo", system: "wms" }),
      table("wms_dbo.artikel", { name: "ARTIKEL", holds: ["artikel"] }),
      table("wms_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
      table("bi_mart.dim_b", { name: "B", holds: ["kunde"], loadsFrom: ["wms_dbo.kunde"] }),
      table("bi_mart.dim_a", {
        name: "A",
        holds: ["kunde", "artikel"],
        loadsFrom: ["wms_dbo.kunde", "wms_dbo.artikel"],
      }),
    );
    const found = src003.check(m);
    expect(found.map((d) => d.target)).toEqual(["schema:bi_mart.dim_a", "schema:bi_mart.dim_b"]);
    expect(src003.check(m)).toEqual(found);
  });

  test("an origin or leading system that does not resolve (C4V-REF-001) names no one", () => {
    const m = model(
      ...DATA,
      masterData("artikel"),
      group("artikel.basis", { leading: "erpp" }),
      field("artikel.nummer", { key: true, group: "basis" }),
      transactionData("protokoll", { origin: "erpp" }),
      field("protokoll.nummer", { key: true }),
      schema("wms_dbo", { name: "dbo", system: "wms" }),
      table("wms_dbo.artikel", { name: "ARTIKEL", holds: ["artikel.basis"] }),
      table("wms_dbo.protokoll", { name: "PROTOKOLL", holds: ["protokoll"] }),
      table("bi_mart.dim_artikel", {
        name: "DIM_ARTIKEL",
        holds: ["artikel.basis"],
        loadsFrom: ["wms_dbo.artikel"],
      }),
      table("bi_mart.fakt_protokoll", {
        name: "FAKT_PROTOKOLL",
        holds: ["protokoll"],
        loadsFrom: ["wms_dbo.protokoll"],
      }),
    );
    expect(src003.check(m)).toEqual([]);
  });
});
