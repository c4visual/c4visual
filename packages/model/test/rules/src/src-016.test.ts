import { describe, expect, test } from "vitest";
import { src016 } from "../../../src/rules/src/src-016";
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
  system("wms"),
  system("bi"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  field("kunde.branche", { group: "kontakt" }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  schema("erp_dbo", { name: "dbo", system: "erp" }),
  table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  column("erp_dbo.kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
  schema("wms_dbo", { name: "dbo", system: "wms" }),
  table("wms_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  column("wms_dbo.kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
  schema("crm_dbo", { name: "dbo", system: "crm" }),
  table("crm_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  column("crm_dbo.kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
  schema("bi_mart", { name: "mart", system: "bi" }),
];

const dimension = (...loadsFrom: string[]) => [
  table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"], loadsFrom }),
  column("bi_mart.dim_kunde.branche", { name: "BRANCHE", maps: "kunde.branche", line: 4 }),
];

describe("C4V-SRC-016 column lineage ambiguous after the preferences", () => {
  test("is a warning", () => {
    expect(src016.code).toBe("C4V-SRC-016");
    expect(src016.severity).toBe("warning");
  });

  test("two candidates of no leading system, both holding the data: a warning at the column", () => {
    expect(src016.check(model(...DATA, ...dimension("erp_dbo.kunde", "wms_dbo.kunde")))).toEqual([
      {
        code: "C4V-SRC-016",
        severity: "warning",
        params: {
          column: "schema:bi_mart.dim_kunde.branche",
          field: "field:kunde.branche",
          columns: ["schema:erp_dbo.kunde.branche", "schema:wms_dbo.kunde.branche"],
        },
        target: "schema:bi_mart.dim_kunde.branche",
        source: { file: "catalog/schemas.c4v", range: range(4) },
      },
    ]);
  });

  test("the leading system decides; one candidate is no ambiguity", () => {
    expect(
      src016.check(model(...DATA, ...dimension("erp_dbo.kunde", "wms_dbo.kunde", "crm_dbo.kunde"))),
    ).toEqual([]);
    expect(src016.check(model(...DATA, ...dimension("wms_dbo.kunde")))).toEqual([]);
  });

  test("the origin, then the table holding the field's data decide (the header's key)", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.nummer", { name: "NR", key: true, maps: "rechnung.nummer" }),
      table("erp_dbo.position", { name: "POS", holds: ["rechnungsposition"] }),
      column("erp_dbo.position.rechnung", { name: "NR", key: true, maps: "rechnung.nummer" }),
      table("wms_dbo.position", { name: "POS", holds: ["rechnungsposition"] }),
      column("wms_dbo.position.rechnung", { name: "NR", key: true, maps: "rechnung.nummer" }),
      table("bi_mart.fakt", {
        name: "FAKT",
        holds: ["rechnungsposition"],
        loadsFrom: ["erp_dbo.kopf", "erp_dbo.position", "wms_dbo.position"],
      }),
      column("bi_mart.fakt.rechnung", { name: "NR", maps: "rechnung.nummer" }),
    );
    expect(src016.check(m)).toEqual([]);
    // Without the origin's tables two line tables are left: ambiguous.
    const lines = model(
      ...DATA,
      table("wms_dbo.position", { name: "POS", holds: ["rechnungsposition"] }),
      column("wms_dbo.position.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      table("crm_dbo.position", { name: "POS", holds: ["rechnungsposition"] }),
      column("crm_dbo.position.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      table("bi_mart.fakt", {
        name: "FAKT",
        holds: ["rechnungsposition"],
        loadsFrom: ["crm_dbo.position", "wms_dbo.position"],
      }),
      column("bi_mart.fakt.rechnung", { name: "NR", maps: "rechnung.nummer" }),
    );
    expect(src016.check(lines).map((d) => d.target)).toEqual(["schema:bi_mart.fakt.rechnung"]);
  });

  test("the nearest load level with a column decides: a staging chain is no ambiguity", () => {
    const m = model(
      ...DATA,
      table("bi_mart.stage", { name: "STAGE", holds: ["kunde"], loadsFrom: ["wms_dbo.kunde"] }),
      column("bi_mart.stage.branche", { name: "BRANCHE", maps: "kunde.branche" }),
      ...dimension("bi_mart.stage", "erp_dbo.kunde"),
    );
    // The stage and the ERP are one level: two candidates, neither leading nor preferred.
    expect(src016.check(m).map((d) => d.params.columns)).toEqual([
      ["schema:bi_mart.stage.branche", "schema:erp_dbo.kunde.branche"],
    ]);
    const chain = model(
      ...DATA,
      table("bi_mart.stage", { name: "STAGE", holds: ["kunde"], loadsFrom: ["wms_dbo.kunde"] }),
      column("bi_mart.stage.branche", { name: "BRANCHE", maps: "kunde.branche" }),
      ...dimension("bi_mart.stage"),
    );
    expect(src016.check(chain)).toEqual([]);
  });
});
