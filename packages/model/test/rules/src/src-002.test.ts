import { describe, expect, test } from "vitest";
import { src002 } from "../../../src/rules/src/src-002";
import {
  column,
  field,
  group,
  masterData,
  model,
  range,
  schema,
  table,
  transactionData,
} from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

// An invoice with lines and a customer with groups (spec 1.1), and the tables that hold them.
const DATA = [
  masterData("kunde"),
  group("kunde.kontakt"),
  field("kunde.nummer", { group: "kontakt", key: true }),
  field("kunde.branche", { group: "kontakt" }),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  schema("erp_dbo", { name: "dbo" }),
];

describe("C4V-SRC-002 a `maps` path that does not start at what the table holds", () => {
  test("is a warning", () => {
    expect(src002.code).toBe("C4V-SRC-002");
    expect(src002.severity).toBe("warning");
  });

  test("reports a path from an object the table does not hold, at the column", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.branche", { name: "BRANCHE", maps: "kunde.branche", line: 7 }),
    );
    expect(src002.check(m)).toEqual([
      {
        code: "C4V-SRC-002",
        severity: "warning",
        params: {
          column: "schema:erp_dbo.kopf.branche",
          start: "data:kunde",
          table: "schema:erp_dbo.kopf",
        },
        target: "schema:erp_dbo.kopf.branche",
        source: { file: "catalog/schemas.c4v", range: range(7) },
      },
    ]);
  });

  test("a held object, a held group's object and a held line's header are starts", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.nummer", { name: "NR", maps: "rechnung.nummer" }),
      column("erp_dbo.kopf.branche", { name: "BR", maps: ["rechnung.kunde", "kunde.branche"] }),
      table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition"] }),
      column("erp_dbo.pos.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      column("erp_dbo.pos.position", { name: "POS", maps: "rechnungsposition.position" }),
      table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde.kontakt"] }),
      column("erp_dbo.kunde.nummer", { name: "NR", maps: "kunde.nummer" }),
    );
    expect(src002.check(m)).toEqual([]);
  });

  test("a header holds no line; a table without holds or of an org dimension starts nowhere", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.position", { name: "POS", maps: "rechnungsposition.position" }),
      table("erp_dbo.ohne", { name: "OHNE" }),
      column("erp_dbo.ohne.nummer", { name: "NR", maps: "rechnung.nummer" }),
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
      column("erp_dbo.werk.nummer", { name: "NR", maps: "rechnung.nummer" }),
    );
    expect(src002.check(m).map((d) => [d.target, d.params.start])).toEqual([
      ["schema:erp_dbo.kopf.position", "data:rechnungsposition"],
      ["schema:erp_dbo.ohne.nummer", "data:rechnung"],
      ["schema:erp_dbo.werk.nummer", "data:rechnung"],
    ]);
  });

  test("a path that does not resolve and a column without maps are not checked", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.fehlt", { name: "F", maps: "lieferung.nummer" }),
      column("erp_dbo.kopf.frei", { name: "FREI" }),
    );
    expect(src002.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src002.check(musterMasterData())).toEqual([]);
  });

  test("a table whose `holds` target does not resolve is not checked", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kopf", { name: "KOPF", holds: ["fehlt"] }),
      column("erp_dbo.kopf.branche", { name: "BRANCHE", maps: "kunde.branche", line: 7 }),
    );
    expect(src002.check(m)).toEqual([]);
  });
});
