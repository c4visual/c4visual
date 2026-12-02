import { describe, expect, test } from "vitest";
import { src013 } from "../../../src/rules/src/src-013";
import {
  column,
  field,
  masterData,
  model,
  range,
  schema,
  table,
  transactionData,
} from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const DATA = [
  masterData("kunde"),
  field("kunde.nummer", { key: true }),
  field("kunde.branche"),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  field("rechnung.lieferant", { references: "kunde" }),
  schema("erp_dbo", { name: "dbo" }),
  table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
];

describe("C4V-SRC-013 two columns of one table that map the same field", () => {
  test("is a warning", () => {
    expect(src013.code).toBe("C4V-SRC-013");
    expect(src013.severity).toBe("warning");
  });

  test("reports the later column, with the first and the field", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.kopf.nummer", { name: "NR", maps: "rechnung.nummer", line: 3 }),
      column("erp_dbo.kopf.auch", { name: "NR2", maps: "rechnung.nummer", line: 4 }),
    );
    expect(src013.check(m)).toEqual([
      {
        code: "C4V-SRC-013",
        severity: "warning",
        params: {
          column: "schema:erp_dbo.kopf.auch",
          first: "schema:erp_dbo.kopf.nummer",
          field: "field:rechnung.nummer",
        },
        target: "schema:erp_dbo.kopf.auch",
        source: { file: "catalog/schemas.c4v", range: range(4) },
      },
    ]);
  });

  test("compares identities: a trailing hop to the single key field is the reference field", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.kopf.kunde", { name: "KD", maps: "rechnung.kunde", line: 3 }),
      column("erp_dbo.kopf.kundennr", {
        name: "KDNR",
        maps: ["rechnung.kunde", "kunde.nummer"],
        line: 4,
      }),
    );
    expect(src013.check(m).map((d) => d.params)).toEqual([
      {
        column: "schema:erp_dbo.kopf.kundennr",
        first: "schema:erp_dbo.kopf.kunde",
        field: "field:rechnung.kunde",
      },
    ]);
  });

  test("two roles of one field, two tables and unresolved paths are no finding", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.kopf.branche", { name: "B1", maps: ["rechnung.kunde", "kunde.branche"] }),
      column("erp_dbo.kopf.lbranche", {
        name: "B2",
        maps: ["rechnung.lieferant", "kunde.branche"],
      }),
      column("erp_dbo.kopf.nummer", { name: "NR", maps: "rechnung.nummer" }),
      table("erp_dbo.kopie", { name: "KOPIE", holds: ["rechnung"] }),
      column("erp_dbo.kopie.nummer", { name: "NR", maps: "rechnung.nummer" }),
      column("erp_dbo.kopf.a", { name: "A", maps: "rechnung.fehlt" }),
      column("erp_dbo.kopf.b", { name: "B", maps: "rechnung.fehlt" }),
    );
    expect(src013.check(m)).toEqual([]);
  });

  test("a column with `references` maps a role, not a value: never a second mapping", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.dim", { name: "DIM", holds: ["kunde"] }),
      column("erp_dbo.dim.sk", { name: "SK", key: true, surrogate: true }),
      column("erp_dbo.kopf.kunde_key", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "erp_dbo.dim.sk",
        line: 3,
      }),
      column("erp_dbo.kopf.kunde", { name: "KUNDE_NR", maps: "rechnung.kunde", line: 4 }),
      column("erp_dbo.kopf.kunde_key2", {
        name: "KUNDE_KEY2",
        maps: "rechnung.kunde",
        references: "erp_dbo.dim.sk",
        line: 5,
      }),
    );
    expect(src013.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src013.check(musterMasterData())).toEqual([]);
  });
});
