import type { CompanyModel, SchemaKey } from "@c4visual/model";
import { columnBusinessName, deriveView, tableBusinessLabel } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  column,
  field,
  masterData,
  model,
  schema,
  system,
  table,
  transactionData,
} from "./builders";
import { exampleModel } from "./example";
import { exportLabelText } from "./export-text";

// The business names of tables and columns in Management mode: one helper for the Datenquellen
// list, the table page, „Was hängt
// an diesem System?“ and the lineage diagram, with the physical name as the fallback.

/** A CRM's customers loaded into a DWH of the BI platform, beside a date and an org table. */
function platform(): CompanyModel {
  return model(
    system("crm", { name: "CRM" }),
    system("bi", { name: "Berichtsplattform" }),
    masterData("kunde", { name: "Kundenstamm", leading: "crm" }),
    field("kunde.nummer", { name: "Kundennummer", key: true }),
    transactionData("rechnung", { name: "Ausgangsrechnung", origin: "crm" }),
    field("rechnung.netto", { name: "Nettowert", type: "amount" }),
    field("rechnung.kunde", { name: "Rechnungsempfänger", references: "kunde" }),
    schema("crm_dbo", { name: "dbo", system: "crm" }),
    table("crm_dbo.account", { name: "ACCOUNT", holds: ["kunde"] }),
    column("crm_dbo.account.nr", { name: "ACCOUNT_NO", key: true, maps: ["field:kunde.nummer"] }),
    table("crm_dbo.log", { name: "AUDIT_LOG" }),
    column("crm_dbo.log.id", { name: "LOG_ID" }),
    schema("lost", { name: "lost", system: "nirgends" }),
    table("lost.kunde", { name: "KUNDE", holds: ["kunde"] }),
    schema("bi_mart", { name: "mart", system: "bi" }),
    table("bi_mart.dim", {
      name: "DIM_CUSTOMER",
      holds: ["kunde"],
      loadsFrom: ["crm_dbo.account"],
    }),
    column("bi_mart.dim.key", { name: "CUSTOMER_KEY", key: true, surrogate: true }),
    column("bi_mart.dim.nr", { name: "CUSTOMER_NO", maps: ["field:kunde.nummer"] }),
    table("bi_mart.fakt", {
      name: "FACT_SALES",
      holds: ["rechnung"],
      loadsFrom: ["crm_dbo.account"],
    }),
    column("bi_mart.fakt.kunde_nr", {
      name: "CUSTOMER_NO",
      maps: ["field:rechnung.kunde", "field:kunde.nummer"],
    }),
    table("bi_mart.datum", { name: "DIM_DATE", kind: "date", loadsFrom: ["crm_dbo.account"] }),
    table("bi_mart.werk", { name: "DIM_SITE", holdsOrg: ["site"], loadsFrom: ["crm_dbo.account"] }),
  );
}

const PLATFORM = platform();
const key = (path: string) => `schema:${path}` as SchemaKey;

describe("tableBusinessLabel", () => {
  test("a source table: what it holds and its system, „<Daten> · <System>“", () => {
    expect(tableBusinessLabel(PLATFORM, key("crm_dbo.account"))).toEqual({
      key: "views.lineage.title.source.data",
      params: { data: "Kundenstamm", system: "CRM" },
    });
  });

  test("a DWH table: what it holds and „DWH“; the date dimension and an org table by their kind", () => {
    expect(tableBusinessLabel(PLATFORM, key("bi_mart.dim"))).toEqual({
      key: "views.lineage.title.dwh.data",
      params: { data: "Kundenstamm" },
    });
    expect(tableBusinessLabel(PLATFORM, key("bi_mart.datum"))).toEqual({
      key: "views.lineage.title.dwh.date",
    });
    expect(tableBusinessLabel(PLATFORM, key("bi_mart.werk"))).toEqual({
      key: "views.lineage.title.dwh.site",
    });
  });

  test("none for a table that holds nothing, a source table without a system and a non-table", () => {
    expect(tableBusinessLabel(PLATFORM, key("crm_dbo.log"))).toBeUndefined();
    expect(tableBusinessLabel(PLATFORM, key("lost.kunde"))).toBeUndefined();
    expect(tableBusinessLabel(PLATFORM, key("crm_dbo.account.nr"))).toBeUndefined();
    expect(tableBusinessLabel(PLATFORM, key("crm_dbo.nichtda"))).toBeUndefined();
  });

  test("the example's DWH inside the ERP reads „· DWH“, its source tables „· ERP“", () => {
    const example = exampleModel();
    expect(tableBusinessLabel(example, key("erp_report.umsatz"))).toEqual({
      key: "views.lineage.title.dwh.data",
      params: { data: "Rechnungsposition" },
    });
    expect(tableBusinessLabel(example, key("erp_dbo.rechnungskopf"))).toEqual({
      key: "views.lineage.title.source.data",
      params: { data: "Ausgangsrechnung", system: "ERP" },
    });
  });
  test("reads „<Daten> · <System>“ in de and en, whatever the system's name", () => {
    // „Kundenstamm im Lagerverwaltung (LVS)“ read wrong: no preposition guesses the gender.
    const warehouse = model(
      system("wms", { name: "Lagerverwaltung (LVS)" }),
      masterData("kunde", { name: "Kundenstamm", leading: "wms" }),
      schema("wms_dbo", { name: "dbo", system: "wms" }),
      table("wms_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
    );
    const wms = tableBusinessLabel(warehouse, key("wms_dbo.kunde"));
    const dwh = tableBusinessLabel(exampleModel(), key("erp_report.umsatz"));
    if (wms === undefined || dwh === undefined) throw new Error("no business name");
    expect(exportLabelText("de")(wms)).toBe("Kundenstamm · Lagerverwaltung (LVS)");
    expect(exportLabelText("en")(wms)).toBe("Kundenstamm · Lagerverwaltung (LVS)");
    expect(exportLabelText("de")(dwh)).toBe("Rechnungsposition · DWH");
    expect(exportLabelText("en")(dwh)).toBe("Rechnungsposition · DWH");
    expect(exportLabelText("de")({ key: "views.lineage.title.dwh.date" })).toBe("Kalender · DWH");
    expect(
      exportLabelText("en")({ key: "views.lineage.title.source.site", params: { system: "ERP" } }),
    ).toBe("Sites · ERP");
  });
});

describe("columnBusinessName", () => {
  test("the field a column maps; none for a surrogate key, a column mapping nothing, a non-column", () => {
    expect(columnBusinessName(PLATFORM, key("bi_mart.dim.nr"))).toBe("Kundennummer");
    expect(columnBusinessName(PLATFORM, key("bi_mart.dim.key"))).toBeUndefined();
    expect(columnBusinessName(PLATFORM, key("crm_dbo.log.id"))).toBeUndefined();
    expect(columnBusinessName(PLATFORM, key("bi_mart.dim"))).toBeUndefined();
  });

  test("a mapped path reads its canonical end, as „Bildet ab“: the key of the referenced object is the reference", () => {
    expect(columnBusinessName(PLATFORM, key("bi_mart.fakt.kunde_nr"))).toBe("Rechnungsempfänger");
  });
});

test("the lineage diagram's Management cards carry the helper's names", () => {
  const graph = deriveView(
    exampleModel(),
    {
      type: "lineage",
      ref: "main",
      audience: "management",
      filters: {},
      focus: "measure:nettoumsatz",
    },
    [],
  );
  const tables = graph.nodes.filter((node) => node.kind === "table");
  expect(tables.length).toBeGreaterThan(0);
  for (const node of tables) {
    expect(node.title).toEqual(tableBusinessLabel(exampleModel(), node.element as SchemaKey));
  }
});
