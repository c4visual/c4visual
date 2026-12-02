import { describe, expect, test } from "vitest";
import { src015 } from "../../../src/rules/src/src-015";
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
  masterData("material"),
  field("material.werk", { key: true }),
  field("material.nummer", { key: true }),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.kunde", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.material", { references: "material" }),
  schema("erp_dbo", { name: "dbo" }),
  table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition"] }),
];

describe("C4V-SRC-015 a `maps` path in a non-canonical form", () => {
  test("is an info", () => {
    expect(src015.code).toBe("C4V-SRC-015");
    expect(src015.severity).toBe("info");
  });

  test("a path through a line's header: the canonical one starts at the header", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.pos.datum", {
        name: "DATUM",
        maps: "rechnung.datum",
        mapsLine: "rechnungsposition",
        line: 5,
      }),
    );
    expect(src015.check(m)).toEqual([
      {
        code: "C4V-SRC-015",
        severity: "info",
        params: { column: "schema:erp_dbo.pos.datum", canonical: "rechnung.datum" },
        target: "schema:erp_dbo.pos.datum",
        source: { file: "catalog/schemas.c4v", range: range(5) },
      },
    ]);
  });

  test("a trailing hop to the single key field: the canonical one ends at the reference", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.pos.kunde", {
        name: "KD",
        maps: ["rechnung.kunde", "kunde.nummer"],
        mapsLine: "rechnungsposition",
      }),
      column("erp_dbo.pos.kunde2", { name: "KD2", maps: ["rechnung.kunde", "kunde.nummer"] }),
    );
    expect(src015.check(m).map((d) => [d.target, d.params.canonical])).toEqual([
      ["schema:erp_dbo.pos.kunde", "rechnung.kunde"],
      ["schema:erp_dbo.pos.kunde2", "rechnung.kunde"],
    ]);
  });

  test("canonical paths, a key of several fields and unresolved paths are no finding", () => {
    const m = model(
      ...DATA,
      column("erp_dbo.pos.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      column("erp_dbo.pos.branche", { name: "BR", maps: ["rechnung.kunde", "kunde.branche"] }),
      column("erp_dbo.pos.material", {
        name: "MAT",
        maps: ["rechnungsposition.material", "material.nummer"],
      }),
      column("erp_dbo.pos.fehlt", { name: "F", maps: ["rechnung.kunde", "kunde.fehlt"] }),
      column("erp_dbo.pos.frei", { name: "FREI" }),
    );
    expect(src015.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src015.check(musterMasterData())).toEqual([]);
  });
});
