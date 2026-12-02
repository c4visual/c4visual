import { GetFactOutputSchema } from "@c4visual/mcp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext } from "./helpers";

// get_fact: one fact of the derived business model (ADR-0040 §7). The example is
// compiled once for the file before the first test: no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("get_fact", () => {
  test("a line: the grain with its header's key, the header's dimensions and the KPIs", async () => {
    const outcome = await session.call("get_fact", { fact: "rechnungsposition" });
    expect(outcome.isError, outcome.text).toBe(false);
    const json = GetFactOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({
      fact: "data:rechnungsposition",
      grain: "Eine Zeile je Rechnungsposition",
      keyFields: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      header: "data:rechnung",
      origin: "element:erp",
      timeRoles: [["field:rechnung.datum"]],
      fiscalYearStart: 1,
      relatedFacts: [{ fact: "data:kundenauftrag", path: ["field:rechnung.auftrag"] }],
      measures: ["measure:nettoumsatz"],
    });
    expect(json.dimensions).toEqual([
      { dimension: "data:kunde", roles: [["field:rechnung.kunde"]], conformed: true },
      { dimension: "data:material", roles: [["field:rechnungsposition.material"]] },
      { dimension: "site", roles: [["field:rechnung.werk"]], conformed: true },
    ]);
    expect(json.writtenBy).toEqual([
      {
        process: "process:o2c",
        step: "Task_Rechnung",
        name: "Rechnung stellen",
        system: "element:erp.fibu",
        data: "data:rechnung",
      },
    ]);
    expect(json.names["field:rechnung.werk"]).toBe("Lieferwerk");
  });

  test("a periodic snapshot", async () => {
    const { json } = await session.call("get_fact", { fact: "data:lagerbestand" });
    expect(json).toMatchObject({
      fact: "data:lagerbestand",
      snapshot: "periodic",
      keyFields: ["field:lagerbestand.material", "field:lagerbestand.stichtag"],
      dimensions: [{ dimension: "data:material", roles: [["field:lagerbestand.material"]] }],
      measures: ["measure:bestandsmenge"],
    });
    expect(json).not.toHaveProperty("header");
  });

  test("transaction data without fields is no fact; master data is wrong_kind", async () => {
    const none = await session.call("get_fact", { fact: "angebot" });
    expect(none.isError).toBe(true);
    expect(none.json.error).toEqual({
      code: "not_found",
      message:
        '"data:angebot" is transaction data without fields of its own, so it is no fact yet; call get_data_object for it.',
    });
    const german = await connect(exampleContext({ locale: "de" }));
    const localized = await german.call("get_fact", { fact: "angebot" });
    await german.close();
    expect(localized.json.error.message).toMatch(/^„data:angebot“ sind Bewegungsdaten/);
    const wrong = await session.call("get_fact", { fact: "kunde" });
    expect(wrong.json.error.code).toBe("wrong_kind");
  });

  test("the physical layer: the tables that store it and their joins per role", async () => {
    const { json } = await session.call("get_fact", { fact: "rechnungsposition" });
    const physical = GetFactOutputSchema.parse(json).physical;
    expect(physical?.tables).toEqual([
      {
        table: "schema:erp_dbo.rechnungsposition",
        physicalName: "ERPDB.dbo.RECHNUNGSPOS",
        sql: "ERPDB.dbo.RECHNUNGSPOS",
        system: "element:erp",
        role: "source",
        leading: true,
      },
      {
        table: "schema:erp_report.umsatz",
        physicalName: "ERPDB.report.UMSATZ",
        sql: "ERPDB.report.UMSATZ",
        system: "element:erp",
        role: "fact",
        leading: true,
      },
    ]);
    const joins = physical?.joins ?? [];
    // Every role in both layers: the source tables and the DWH's.
    expect(new Set(joins.map((join) => join.layer))).toEqual(new Set(["source", "dwh"]));
    expect(
      joins.find((join) => join.layer === "dwh" && join.dimension === "data:kunde"),
    ).toMatchObject({
      table: "schema:erp_report.dim_kunde",
      derivable: true,
      fragments: ["ON f.KUNDE_KEY = d.KUNDE_KEY"],
    });
    expect(
      joins.find((join) => join.layer === "source" && join.dimension === "site"),
    ).toMatchObject({ blocked: "missingPair", missing: ["field:rechnung.werk"] });
    expect(physical).not.toHaveProperty("moreJoins");
    // The month-end stock joins the date dimension only through its date key's `references`.
    const stock = await session.call("get_fact", { fact: "lagerbestand" });
    expect(stock.json.physical.tables.map((table: { table: string }) => table.table)).toEqual([
      "schema:erp_report.bestand",
    ]);
  });
});
