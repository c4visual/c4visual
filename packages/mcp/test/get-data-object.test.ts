import { GetDataObjectOutputSchema } from "@c4visual/mcp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect } from "./helpers";

// get_data_object: an object's record structure, declared meaning and code lists only.
// The example is compiled once for the file before the first test: no test gets a
// higher timeout.
beforeAll(async () => {
  await compiledExample();
});

const session = await connect();
afterAll(() => session.close());

describe("get_data_object", () => {
  test("Kundenstamm: groups with leading systems and consumers, fields with type, key, code list and meaning", async () => {
    const outcome = await session.call("get_data_object", { data: "kunde" });
    expect(outcome.isError, outcome.text).toBe(false);
    const json = GetDataObjectOutputSchema.parse(outcome.json);
    expect(json).toMatchObject({
      object: "data:kunde",
      kind: "masterData",
      aliases: ["Debitor", "Customer"],
      businessKey: "Kundennummer",
      owner: "org:vertrieb",
      consumers: ["element:webshop"],
    });
    expect(json.groups).toEqual([
      {
        data: "data:kunde.kaufmaennisch",
        leading: ["element:erp"],
        maintainedBy: ["org:vertrieb"],
        consumers: ["element:crm"],
      },
      {
        data: "data:kunde.kontakt",
        leading: ["element:crm"],
        maintainedBy: ["org:vertrieb"],
        consumers: ["element:erp"],
      },
    ]);
    expect(json.fields).toEqual([
      {
        field: "field:kunde.branche",
        group: "data:kunde.kontakt",
        type: "code",
        values: [
          { code: "MB", label: "Maschinenbau" },
          { code: "AU", label: "Automotive" },
          { code: "SO" },
        ],
      },
      {
        field: "field:kunde.nummer",
        group: "data:kunde.kontakt",
        type: "text",
        keyField: true,
        description: "Eindeutige Nummer des Kunden, vom CRM vergeben.",
        aliases: ["Debitorennummer"],
      },
    ]);
    expect(json.diagnostics?.map((diagnostic) => diagnostic.code)).toEqual(["C4V-MD-003"]);
    expect(json.names["field:kunde.branche"]).toBe("Branche");
  });

  test("a group: focus, only its group and its fields", async () => {
    const { json } = await session.call("get_data_object", { data: "data:kunde.kontakt" });
    expect(json.focus).toBe("data:kunde.kontakt");
    expect(json.groups.map((group: { data: string }) => group.data)).toEqual([
      "data:kunde.kontakt",
    ]);
    expect(json.fields.map((field: { field: string }) => field.field)).toEqual([
      "field:kunde.branche",
      "field:kunde.nummer",
    ]);
    expect(json).not.toHaveProperty("consumers");
  });

  test("transaction data: origin, grain, its fields with references and units, the KPIs over it", async () => {
    const rechnung = await session.call("get_data_object", { data: "rechnung" });
    expect(rechnung.json).toMatchObject({
      object: "data:rechnung",
      kind: "transactionData",
      origin: "element:erp",
      grain: "Eine Ausgangsrechnung",
      fact: true,
    });
    expect(rechnung.json.fields).toContainEqual({
      field: "field:rechnung.kunde",
      references: "data:kunde",
    });
    expect(rechnung.json.fields).toContainEqual({
      field: "field:rechnung.nettowert",
      type: "amount",
      unitField: "field:rechnung.waehrung",
    });
    const line = await session.call("get_data_object", { data: "rechnungsposition" });
    expect(line.json).toMatchObject({
      partOf: "data:rechnung",
      fact: true,
      measures: ["measure:nettoumsatz"],
    });
    // Transaction data without fields is no fact (get_fact refuses it).
    const angebot = await session.call("get_data_object", { data: "angebot" });
    expect(angebot.json).toMatchObject({ object: "data:angebot", origin: "element:crm" });
    expect(angebot.json).not.toHaveProperty("fact");
    expect(angebot.json).not.toHaveProperty("fields");
  });

  test("another kind is wrong_kind", async () => {
    const outcome = await session.call("get_data_object", { data: "element:erp" });
    expect(outcome.json.error.code).toBe("wrong_kind");
  });

  test("the physical layer: the tables and, per field, the columns that store the data, and their lineage", async () => {
    const outcome = await session.call("get_data_object", { data: "rechnung" });
    const physical = GetDataObjectOutputSchema.parse(outcome.json).physical;
    // The header is stored in its own table, in the lines' table (its key) and in the DWH fact.
    expect(physical?.tables?.map((table) => [table.table, table.role])).toEqual([
      ["schema:erp_dbo.rechnungskopf", "source"],
      ["schema:erp_dbo.rechnungsposition", "source"],
      ["schema:erp_report.umsatz", "fact"],
      ["schema:erp_report.umsatz_tag", "fact"],
    ]);
    const kunde = physical?.fields?.find((entry) => entry.field === "field:rechnung.kunde");
    // UMSATZ.KUNDE_KEY is a references column: a role, never the value.
    expect(kunde?.columns.map((column) => column.column)).toEqual([
      "schema:erp_dbo.rechnungskopf.kunde",
    ]);
    expect(physical?.lineage).toContainEqual({
      column: "schema:erp_report.umsatz.datum",
      table: "schema:erp_report.umsatz",
      field: "field:rechnung.datum",
      sources: ["schema:erp_dbo.rechnungskopf.datum"],
      origins: ["schema:erp_dbo.rechnungskopf.datum"],
    });
    // Master data in the DWH's customer dimension (the ERP leads a group of it) and in the WMS's
    // own copy (C4V-SRC-001). Master data no table stores: nothing.
    const customer = await session.call("get_data_object", { data: "kunde" });
    expect(
      customer.json.physical.tables.map(
        (table: { table: string; physicalName: string; role: string; leading?: true }) => [
          table.table,
          table.physicalName,
          table.role,
          table.leading ?? false,
        ],
      ),
    ).toEqual([
      ["schema:erp_dbo.kunde", "ERPDB.dbo.KUNDE", "source", true],
      ["schema:erp_report.dim_kunde", "ERPDB.report.DIM_KUNDE", "dimension", true],
      ["schema:wms_dbo.kunde", "dbo.KUNDE", "source", false],
    ]);
    const supplier = await session.call("get_data_object", { data: "lieferant" });
    expect(supplier.json).not.toHaveProperty("physical");
  });
});
