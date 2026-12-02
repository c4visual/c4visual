import { describe, expect, test } from "vitest";
import { src019 } from "../../../src/rules/src/src-019";
import {
  column,
  container,
  field,
  masterData,
  model,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const DATA = [
  system("bi"),
  container("bi.dwh"),
  system("erp"),
  masterData("kunde"),
  field("kunde.nummer", { key: true }),
  field("kunde.oberkunde", { references: "kunde" }),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  schema("bi_mart", { name: "mart", system: "bi.dwh" }),
  table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
  column("bi_mart.dim_kunde.sk", { name: "SK", key: true, surrogate: true }),
  column("bi_mart.dim_kunde.nummer", { name: "NR", maps: "kunde.nummer" }),
  table("bi_mart.fakt", { name: "FAKT", holds: ["rechnung"] }),
];

describe("C4V-SRC-019 a `references` target that is not a key column of an allowed table", () => {
  test("is a warning", () => {
    expect(src019.code).toBe("C4V-SRC-019");
    expect(src019.severity).toBe("warning");
  });

  test("a key column of another table of the same system is allowed", () => {
    const m = model(
      ...DATA,
      // Another schema on the system itself: the container counts as its system.
      schema("bi_core", { name: "core", system: "bi" }),
      table("bi_core.fakt", { name: "FAKT", holds: ["rechnung"] }),
      column("bi_mart.fakt.kunde", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.sk",
      }),
      column("bi_core.fakt.kunde", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.sk",
      }),
    );
    expect(src019.check(m)).toEqual([]);
  });

  test("reports a target that is no key column, at the column", () => {
    const m = model(
      ...DATA,
      column("bi_mart.fakt.kunde", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.nummer",
        line: 7,
      }),
    );
    expect(src019.check(m)).toEqual([
      {
        code: "C4V-SRC-019",
        severity: "warning",
        params: {
          column: "schema:bi_mart.fakt.kunde",
          referenced: "schema:bi_mart.dim_kunde.nummer",
        },
        target: "schema:bi_mart.fakt.kunde",
        source: { file: "catalog/schemas.c4v", range: range(7) },
      },
    ]);
  });

  test("reports a key column of another system's table", () => {
    const m = model(
      ...DATA,
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.kunde", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.sk",
      }),
    );
    expect(src019.check(m).map((d) => d.params)).toEqual([
      { column: "schema:erp_dbo.kopf.kunde", referenced: "schema:bi_mart.dim_kunde.sk" },
    ]);
  });

  test("a table the column's table loads into is allowed, also in another system", () => {
    const loads = (loadsFrom: readonly string[]) =>
      model(
        ...DATA.filter((element) => element.key !== "schema:bi_mart.dim_kunde"),
        table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"], loadsFrom }),
        schema("erp_dbo", { name: "dbo", system: "erp" }),
        table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
        table("erp_dbo.stufe", { name: "STUFE", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
        column("erp_dbo.kopf.kunde", {
          name: "KUNDE_KEY",
          maps: "rechnung.kunde",
          references: "bi_mart.dim_kunde.sk",
        }),
      );
    // Directly, and through a table that loads from it (read transitively).
    expect(src019.check(loads(["erp_dbo.kopf"]))).toEqual([]);
    expect(src019.check(loads(["erp_dbo.stufe"]))).toEqual([]);
    // The other way round, a table the column's table loads from, is not allowed.
    const from = model(
      ...DATA,
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.kopf", {
        name: "KOPF",
        holds: ["rechnung"],
        loadsFrom: ["bi_mart.dim_kunde"],
      }),
      column("erp_dbo.kopf.kunde", {
        name: "KUNDE_KEY",
        maps: "rechnung.kunde",
        references: "bi_mart.dim_kunde.sk",
      }),
    );
    expect(src019.check(from).map((d) => d.target)).toEqual(["schema:erp_dbo.kopf.kunde"]);
  });

  test("its own table only for a parent-child hierarchy", () => {
    const m = model(
      ...DATA,
      column("bi_mart.dim_kunde.ober", {
        name: "OBER_KEY",
        maps: "kunde.oberkunde",
        references: "bi_mart.dim_kunde.sk",
      }),
      // A hop to the single key field is the same mapping (canonically `kunde.oberkunde`).
      column("bi_mart.dim_kunde.ober2", {
        name: "OBER_KEY2",
        maps: ["kunde.oberkunde", "kunde.nummer"],
        references: "bi_mart.dim_kunde.sk",
      }),
      column("bi_mart.dim_kunde.selbst", { name: "SELBST", references: "bi_mart.dim_kunde.sk" }),
    );
    expect(src019.check(m).map((d) => d.target)).toEqual(["schema:bi_mart.dim_kunde.selbst"]);
  });

  test("an unresolved target, a table as target or schemas without a system are not checked", () => {
    const m = model(
      ...DATA,
      schema("ohne", { name: "ohne" }),
      table("ohne.t", { name: "T" }),
      column("ohne.t.k", { name: "K", key: true }),
      column("bi_mart.fakt.a", { name: "A", references: "bi_mart.dim_kunde.fehlt" }),
      column("bi_mart.fakt.b", { name: "B", references: "bi_mart.dim_kunde" }),
      column("bi_mart.fakt.c", { name: "C", references: "ohne.t.k" }),
      column("bi_mart.dim_kunde.d", {
        name: "D",
        maps: "kunde.fehlt",
        references: "bi_mart.dim_kunde.sk",
      }),
    );
    expect(src019.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src019.check(musterMasterData())).toEqual([]);
  });
});
