import { describe, expect, test } from "vitest";
import { src004 } from "../../../src/rules/src/src-004";
import {
  column,
  field,
  group,
  masterData,
  model,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const DATA = [
  system("crm"),
  system("erp"),
  system("bi"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  field("kunde.branche", { group: "kontakt" }),
  masterData("preis"),
  field("preis.material", { key: true }),
  field("preis.liste", { key: true }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  schema("crm_dbo", { name: "dbo", system: "crm" }),
  table("crm_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  column("crm_dbo.kunde.nummer", { name: "NR", key: true, maps: "kunde.nummer" }),
  schema("erp_dbo", { name: "dbo", system: "erp" }),
  table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  column("erp_dbo.kunde.id", { name: "ID", key: true }),
  column("erp_dbo.kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
  schema("bi_mart", { name: "mart", system: "bi" }),
];

const params = (m: ReturnType<typeof model>) => src004.check(m).map((d) => d.params);

describe("C4V-SRC-004 a dimension loads from a table without the object's key", () => {
  test("is a warning", () => {
    expect(src004.code).toBe("C4V-SRC-004");
    expect(src004.severity).toBe("warning");
  });

  test("a dimension of two loads, one without a column for the key, is a warning at the dimension", () => {
    const m = model(
      ...DATA,
      table("bi_mart.dim_kunde", {
        name: "DIM_KUNDE",
        holds: ["kunde.kontakt"],
        loadsFrom: ["crm_dbo.kunde", "erp_dbo.kunde"],
        line: 5,
      }),
    );
    expect(src004.check(m)).toEqual([
      {
        code: "C4V-SRC-004",
        severity: "warning",
        params: {
          table: "schema:bi_mart.dim_kunde",
          from: "schema:erp_dbo.kunde",
          data: "data:kunde",
          fields: ["field:kunde.nummer"],
        },
        target: "schema:bi_mart.dim_kunde",
        source: { file: "catalog/schemas.c4v", range: range(5) },
      },
    ]);
  });

  test("one load needs no key to match rows by; a self-load adds nothing", () => {
    const m = model(
      ...DATA,
      table("bi_mart.dim_kunde", {
        name: "DIM_KUNDE",
        holds: ["kunde"],
        loadsFrom: ["erp_dbo.kunde", "bi_mart.dim_kunde"],
      }),
    );
    expect(src004.check(m)).toEqual([]);
  });

  test("a reference to the object carries its single key; a `references` column does not", () => {
    const m = (columns: ReturnType<typeof column>[]) =>
      params(
        model(
          ...DATA,
          table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
          ...columns,
          table("bi_mart.dim_kunde", {
            name: "DIM_KUNDE",
            holds: ["kunde"],
            loadsFrom: ["crm_dbo.kunde", "erp_dbo.kopf"],
          }),
        ),
      );
    expect(m([column("erp_dbo.kopf.kunde", { name: "KUNDE", maps: "rechnung.kunde" })])).toEqual(
      [],
    );
    expect(
      m([
        column("erp_dbo.kopf.kunde", { name: "KUNDE", maps: ["rechnung.kunde", "kunde.nummer"] }),
      ]),
    ).toEqual([]);
    expect(
      m([
        column("erp_dbo.kopf.kunde", {
          name: "KUNDE",
          maps: "kunde.nummer",
          references: "crm_dbo.kunde.nummer",
        }),
      ]),
    ).toEqual([expect.objectContaining({ from: "schema:erp_dbo.kopf" })]);
  });

  test("a field of the object that references the object is a hierarchy, not its key", () => {
    const m = model(
      ...DATA,
      field("kunde.konzern", { references: "kunde", group: "kontakt" }),
      table("erp_dbo.konzern", { name: "KONZERN", holds: ["kunde"] }),
      column("erp_dbo.konzern.konzern", { name: "KONZERN", maps: "kunde.konzern" }),
      table("bi_mart.dim_kunde", {
        name: "DIM_KUNDE",
        holds: ["kunde"],
        loadsFrom: ["crm_dbo.kunde", "erp_dbo.konzern"],
      }),
    );
    expect(params(m)).toEqual([expect.objectContaining({ from: "schema:erp_dbo.konzern" })]);
  });

  test("a composite key needs every key field; missing ones are listed by key", () => {
    const m = model(
      ...DATA,
      table("crm_dbo.preis", { name: "PREIS", holds: ["preis"] }),
      column("crm_dbo.preis.liste", { name: "LISTE", maps: "preis.liste" }),
      table("erp_dbo.preis", { name: "PREIS", holds: ["preis"] }),
      column("erp_dbo.preis.material", { name: "MAT", maps: "preis.material" }),
      column("erp_dbo.preis.liste", { name: "LISTE", maps: "preis.liste" }),
      table("bi_mart.dim_preis", {
        name: "DIM_PREIS",
        holds: ["preis"],
        loadsFrom: ["crm_dbo.preis", "erp_dbo.preis"],
      }),
    );
    expect(params(m)).toEqual([
      {
        table: "schema:bi_mart.dim_preis",
        from: "schema:crm_dbo.preis",
        data: "data:preis",
        fields: ["field:preis.material"],
      },
    ]);
  });

  test("not checked: a fact, an org or date dimension, an object without key fields", () => {
    const m = model(
      ...DATA,
      masterData("ohne"),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      table("bi_mart.fakt", {
        name: "FAKT",
        holds: ["rechnung", "kunde"],
        loadsFrom: ["crm_dbo.kunde", "erp_dbo.kopf"],
      }),
      table("bi_mart.werk", {
        name: "WERK",
        holdsOrg: ["site"],
        loadsFrom: ["crm_dbo.kunde", "erp_dbo.kunde"],
      }),
      table("bi_mart.dim_ohne", {
        name: "OHNE",
        holds: ["ohne"],
        loadsFrom: ["crm_dbo.kunde", "erp_dbo.kunde"],
      }),
    );
    expect(src004.check(m)).toEqual([]);
  });
});
