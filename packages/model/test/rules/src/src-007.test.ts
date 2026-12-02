import { describe, expect, test } from "vitest";
import { MAX_FACT_HEADERS, semanticModel } from "../../../src/analysis/semantic-model";
import { src007 } from "../../../src/rules/src/src-007";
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
  masterData("material"),
  field("material.nummer", { key: true }),
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.datum", { type: "date" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.wert", { type: "amount" }),
  transactionData("bestand"),
  field("bestand.stichtag", { key: true, type: "date" }),
  field("bestand.material", { key: true, references: "material" }),
  transactionData("notiz", { origin: "erp" }),
  field("notiz.text"),
  schema("erp_dbo", { name: "dbo", system: "erp" }),
  table("erp_dbo.position", { name: "POSITION", holds: ["rechnungsposition"] }),
  schema("bi_mart", { name: "mart", system: "bi" }),
  table("bi_mart.dim_datum", { name: "DIM_DATUM", kind: "date" }),
  column("bi_mart.dim_datum.key", { name: "KEY", key: true, surrogate: true }),
];

/** A chain of `length` records, `t00` the root (origin erp, a site), each `partOf` the one before. */
function deepChain(length: number) {
  const id = (at: number) => `t${String(at).padStart(2, "0")}`;
  return {
    id,
    elements: Array.from({ length }, (_, at) => [
      transactionData(id(at), at === 0 ? { origin: "erp" } : { partOf: id(at - 1) }),
      field(`${id(at)}.nr`, { key: true }),
    ]).flat(),
  };
}

const params = (m: ReturnType<typeof model>) => src007.check(m).map((d) => d.params);

describe("C4V-SRC-007 a fact table carries fewer key fields than its data", () => {
  test("is an info", () => {
    expect(src007.code).toBe("C4V-SRC-007");
    expect(src007.severity).toBe("info");
  });

  test("a line's fact table without its header's key is aggregated: an info at the table", () => {
    const m = model(
      ...DATA,
      table("bi_mart.umsatz", {
        name: "UMSATZ",
        holds: ["rechnungsposition"],
        loadsFrom: ["erp_dbo.position"],
        line: 7,
      }),
      column("bi_mart.umsatz.position", { name: "POS", maps: "rechnungsposition.position" }),
      column("bi_mart.umsatz.wert", { name: "WERT", maps: "rechnungsposition.wert" }),
    );
    expect(src007.check(m)).toEqual([
      {
        code: "C4V-SRC-007",
        severity: "info",
        params: {
          table: "schema:bi_mart.umsatz",
          data: "data:rechnungsposition",
          fields: ["field:rechnung.nummer"],
        },
        target: "schema:bi_mart.umsatz",
        source: { file: "catalog/schemas.c4v", range: range(7) },
      },
    ]);
  });

  test("the full grain needs no finding: the header's key, a `references` key, a reference written to its key", () => {
    const m = model(
      ...DATA,
      table("bi_mart.umsatz", {
        name: "UMSATZ",
        holds: ["rechnungsposition"],
        loadsFrom: ["erp_dbo.position"],
      }),
      column("bi_mart.umsatz.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      column("bi_mart.umsatz.position", { name: "POS", maps: "rechnungsposition.position" }),
      table("bi_mart.bestand", {
        name: "BESTAND",
        holds: ["bestand"],
        loadsFrom: ["erp_dbo.position"],
      }),
      column("bi_mart.bestand.stichtag", {
        name: "STICHTAG_KEY",
        maps: "bestand.stichtag",
        references: "bi_mart.dim_datum.key",
      }),
      column("bi_mart.bestand.material", {
        name: "MATERIAL",
        maps: ["bestand.material", "material.nummer"],
      }),
    );
    expect(src007.check(m)).toEqual([]);
  });

  test("every missing key field is listed; data without key fields and source tables are not checked", () => {
    const m = model(
      ...DATA,
      table("bi_mart.bestand", {
        name: "BESTAND",
        holds: ["bestand", "notiz"],
        loadsFrom: ["erp_dbo.position"],
      }),
      // A source table that lacks the header's key is no fact table.
      table("erp_dbo.position2", { name: "POSITION2", holds: ["rechnungsposition"] }),
    );
    expect(params(m)).toEqual([
      {
        table: "schema:bi_mart.bestand",
        data: "data:bestand",
        fields: ["field:bestand.material", "field:bestand.stichtag"],
      },
    ]);
  });

  test("a 17-deep chain: the fact table needs every header's key, the root's included", () => {
    const { id, elements } = deepChain(18);
    const leaf = id(17);
    const m = model(
      system("erp"),
      system("bi"),
      ...elements,
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.quelle", { name: "QUELLE", holds: [leaf] }),
      schema("bi_mart", { name: "mart", system: "bi" }),
      table("bi_mart.fakt", { name: "FAKT", holds: [leaf], loadsFrom: ["erp_dbo.quelle"] }),
      column("bi_mart.fakt.nr", { name: "NR", maps: `${leaf}.nr` }),
    );
    const [found] = params(m);
    expect(found?.fields).toHaveLength(17);
    expect(found?.fields).toContain("field:t00.nr");
  });

  test("a chain deeper than MAX_FACT_HEADERS: the grain the derived model reads, no deeper", () => {
    const { id, elements } = deepChain(MAX_FACT_HEADERS + 5);
    const leaf = id(MAX_FACT_HEADERS + 4);
    const m = model(
      system("erp"),
      system("bi"),
      ...elements,
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.quelle", { name: "QUELLE", holds: [leaf] }),
      schema("bi_mart", { name: "mart", system: "bi" }),
      table("bi_mart.fakt", { name: "FAKT", holds: [leaf], loadsFrom: ["erp_dbo.quelle"] }),
      column("bi_mart.fakt.nr", { name: "NR", maps: `${leaf}.nr` }),
    );
    const derived = semanticModel(m).facts.find((f) => f.fact === `data:${leaf}`);
    expect(derived?.headersTruncated).toBe(true);
    const missing = (params(m)[0]?.fields ?? []) as readonly string[];
    expect(missing).toHaveLength(MAX_FACT_HEADERS);
    expect([...missing, `field:${leaf}.nr`].sort()).toEqual([...(derived?.keyFields ?? [])].sort());
  });
});
