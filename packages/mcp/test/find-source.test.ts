import { FindSourceOutputSchema } from "@c4visual/mcp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect } from "./helpers";

// find_source (ADR-0013 update 2026-11-29, ADR-0042 §2, §7): where a field is
// stored, `findSource` of @c4visual/model. The example is compiled once for the file before the
// first test: no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("find_source", () => {
  test("Nettowert: RECHNUNGSPOS.NETTO in the ERP, UMSATZ.NETTO in the DWH and the lineage between them", async () => {
    const outcome = await session.call("find_source", { field: "rechnungsposition.nettowert" });
    expect(outcome.isError, outcome.text).toBe(false);
    const json = FindSourceOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({
      field: "field:rechnungsposition.nettowert",
      sources: [
        {
          column: "schema:erp_dbo.rechnungsposition.nettowert",
          physicalName: "ERPDB.dbo.RECHNUNGSPOS.NETTO",
          sql: "ERPDB.dbo.RECHNUNGSPOS.NETTO",
          table: "schema:erp_dbo.rechnungsposition",
          datatype: "DECIMAL(15,2)",
          system: "element:erp",
          role: "source",
          leading: true,
        },
      ],
      dwh: [
        {
          column: "schema:erp_report.umsatz.nettowert",
          physicalName: "ERPDB.report.UMSATZ.NETTO",
          table: "schema:erp_report.umsatz",
          role: "fact",
        },
      ],
      lineage: [
        {
          column: "schema:erp_report.umsatz.nettowert",
          table: "schema:erp_report.umsatz",
          field: "field:rechnungsposition.nettowert",
          sources: ["schema:erp_dbo.rechnungsposition.nettowert"],
          origins: ["schema:erp_dbo.rechnungsposition.nettowert"],
        },
      ],
    });
    expect(json.lineage?.[0]).not.toHaveProperty("ambiguous");
    expect(json.names).toMatchObject({
      "schema:erp_dbo.rechnungsposition.nettowert": "NETTO",
      "schema:erp_report.umsatz": "UMSATZ",
      "field:rechnungsposition.nettowert": "Nettowert",
    });
  });

  test("a references column is never a source: the customer is stored only in RECHNUNGSKOPF", async () => {
    // UMSATZ.KUNDE_KEY maps rechnung.kunde through its `references`: a role, not the value.
    const { json } = await session.call("find_source", { field: "field:rechnung.kunde" });
    expect(json.sources.map((column: { column: string }) => column.column)).toEqual([
      "schema:erp_dbo.rechnungskopf.kunde",
    ]);
    expect(json).not.toHaveProperty("dwh");
    expect(json).not.toHaveProperty("lineage");
    expect(JSON.stringify(json)).not.toContain("kunde_key");
  });

  test("a field no column stores answers only the field; other kinds are wrong_kind", async () => {
    const { json } = await session.call("find_source", { field: "rechnung.waehrung" });
    expect(Object.keys(json).sort()).toEqual(["commit", "field", "names", "ref"]);
    const wrong = await session.call("find_source", { field: "data:kunde" });
    expect(wrong.json.error.code).toBe("wrong_kind");
    const missing = await session.call("find_source", { field: "kunde.nirgends" });
    expect(missing.json.error.code).toBe("not_found");
  });
});
