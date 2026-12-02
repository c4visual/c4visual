import { describe, expect, test } from "vitest";
import { MAX_ROLES_PER_FACT } from "../../../src/analysis/semantic-model";
import { src010 } from "../../../src/rules/src/src-010";
import {
  column,
  field,
  masterData,
  model,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const DATA = [
  system("erp"),
  system("bi"),
  masterData("kundengruppe"),
  field("kundengruppe.code", { key: true }),
  masterData("kunde"),
  field("kunde.nummer", { key: true }),
  field("kunde.gruppe", { references: "kundengruppe" }),
  masterData("material"),
  field("material.nummer", { key: true }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  field("rechnung.werk", { type: "site" }),
  field("rechnung.datum", { type: "date" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.material", { references: "material" }),
  schema("erp_dbo", { name: "dbo", system: "erp" }),
  table("erp_dbo.position", { name: "POSITION", holds: ["rechnungsposition"] }),
  schema("bi_mart", { name: "mart", system: "bi" }),
  table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
  column("bi_mart.dim_kunde.key", { name: "KEY", key: true, surrogate: true }),
];

const fact = (...columns: ReturnType<typeof column>[]) =>
  model(
    ...DATA,
    table("bi_mart.umsatz", {
      name: "UMSATZ",
      holds: ["rechnungsposition"],
      loadsFrom: ["erp_dbo.position"],
      line: 9,
    }),
    ...columns,
  );

const roles = (m: ReturnType<typeof model>) => src010.check(m).map((d) => d.params.role);

describe("C4V-SRC-010 a fact table has no column for a role of its fact", () => {
  test("is an info", () => {
    expect(src010.code).toBe("C4V-SRC-010");
    expect(src010.severity).toBe("info");
  });

  test("a role without a column is an info at the table; the role behind it is left out", () => {
    const m = fact(
      column("bi_mart.umsatz.kunde", { name: "KUNDE", maps: "rechnung.kunde" }),
      column("bi_mart.umsatz.werk", { name: "WERK", maps: "rechnung.werk" }),
    );
    expect(src010.check(m)).toEqual([
      {
        code: "C4V-SRC-010",
        severity: "info",
        params: {
          table: "schema:bi_mart.umsatz",
          data: "data:rechnungsposition",
          role: "rechnungsposition.material",
        },
        target: "schema:bi_mart.umsatz",
        source: { file: "catalog/schemas.c4v", range: range(9) },
      },
    ]);
    // Without the customer's column the customer is the role reported, not its group behind it.
    expect(roles(fact())).toEqual([
      "rechnung.kunde",
      "rechnung.werk",
      "rechnungsposition.material",
    ]);
  });

  test("a `references` column counts, and a column of the full path or a part of it from the start", () => {
    const m = fact(
      column("bi_mart.umsatz.kunde_key", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.key",
      }),
      column("bi_mart.umsatz.werk", { name: "WERK", maps: "rechnung.werk" }),
      column("bi_mart.umsatz.material", {
        name: "MATERIAL",
        maps: ["rechnungsposition.material", "material.nummer"],
      }),
    );
    expect(roles(m)).toEqual([]);
    // The customer group's column alone covers that role; the customer is still reported.
    const group = fact(
      column("bi_mart.umsatz.gruppe", { name: "GRUPPE", maps: ["rechnung.kunde", "kunde.gruppe"] }),
      column("bi_mart.umsatz.werk", { name: "WERK", maps: "rechnung.werk" }),
      column("bi_mart.umsatz.material", { name: "MAT", maps: "rechnungsposition.material" }),
    );
    expect(roles(group)).toEqual(["rechnung.kunde"]);
  });

  test("only fact tables: a source table and a dimension are not checked", () => {
    const m = model(
      ...DATA,
      table("bi_mart.dim_rechnung", {
        name: "X",
        holds: ["kunde"],
        loadsFrom: ["erp_dbo.position"],
      }),
    );
    expect(src010.check(m)).toEqual([]);
  });

  test("bounded by the derived model's roles per fact", () => {
    const hops = Array.from({ length: MAX_ROLES_PER_FACT + 10 }, (_, i) => `r${i}`);
    const m = model(
      system("bi"),
      masterData("ziel"),
      field("ziel.nummer", { key: true }),
      transactionData("viele"),
      ...hops.map((id) => field(`viele.${id}`, { references: "ziel" })),
      schema("s", { name: "s", system: "bi" }),
      table("s.quelle", { name: "QUELLE" }),
      table("s.fakt", { name: "FAKT", holds: ["viele"], loadsFrom: ["s.quelle"] }),
    );
    expect(src010.check(m)).toHaveLength(MAX_ROLES_PER_FACT);
  });

  test("a 17-deep chain: the root's site is a role of the leaf's fact table", () => {
    const id = (at: number) => `t${String(at).padStart(2, "0")}`;
    const m = model(
      system("erp"),
      system("bi"),
      ...Array.from({ length: 18 }, (_, at) => [
        transactionData(id(at), at === 0 ? { origin: "erp" } : { partOf: id(at - 1) }),
        field(`${id(at)}.nr`, { key: true }),
      ]).flat(),
      field("t00.werk", { type: "site" }),
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.quelle", { name: "QUELLE", holds: ["t17"] }),
      schema("bi_mart", { name: "mart", system: "bi" }),
      table("bi_mart.fakt", { name: "FAKT", holds: ["t17"], loadsFrom: ["erp_dbo.quelle"] }),
    );
    expect(roles(m)).toEqual(["t00.werk"]);
  });
});
