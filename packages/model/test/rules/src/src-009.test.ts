import type { ModelElement } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { src009 } from "../../../src/rules/src/src-009";
import {
  column,
  container,
  department,
  field,
  group,
  masterData,
  measure,
  model,
  module,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const DATA = [
  department("controlling"),
  system("crm"),
  system("erp"),
  container("erp.db"),
  module("erp.fibu"),
  system("bi"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm" }),
  group("kunde.finanz", { leading: "erp" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  field("kunde.branche", { type: "code", group: "kontakt" }),
  field("kunde.bonitaet", { type: "code", group: "finanz" }),
  transactionData("rechnung", { origin: "erp.fibu", line: 30 }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.kunde", { references: "kunde" }),
  field("rechnung.waehrung", { type: "code" }),
  transactionData("rechnungsposition", { partOf: "rechnung", line: 40 }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.nettowert", { type: "amount" }),
  // The ERP's invoice tables, on its database container.
  schema("erp_dbo", { name: "dbo", system: "erp.db" }),
  table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
  column("erp_dbo.kopf.nummer", { name: "NR", key: true, maps: "rechnung.nummer" }),
  column("erp_dbo.kopf.datum", { name: "DATUM", maps: "rechnung.datum" }),
  column("erp_dbo.kopf.kunde", { name: "KUNDE", maps: "rechnung.kunde" }),
  table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition"] }),
  column("erp_dbo.pos.nummer", { name: "NR", key: true, maps: "rechnung.nummer" }),
  column("erp_dbo.pos.netto", { name: "NETTO", maps: "rechnungsposition.nettowert" }),
];

const UMSATZ = {
  department: "controlling",
  from: "field:rechnungsposition.nettowert",
  aggregation: "sum",
  time: "rechnung.datum",
} as const;

const found = (...extra: ModelElement[]) =>
  src009.check(model(...DATA, ...extra)).map((d) => [d.target, d.params]);

describe("C4V-SRC-009 a field a measure uses has no column in its system", () => {
  test("is an info", () => {
    expect(src009.code).toBe("C4V-SRC-009");
    expect(src009.severity).toBe("info");
  });

  test("every field the measure uses has a column: no finding", () => {
    // `rechnung.kunde -> nummer` ends at the customer's key: the same mapping as `rechnung.kunde`.
    expect(
      found(measure("umsatz", { ...UMSATZ, by: [["rechnung.kunde", "kunde.nummer"]] })),
    ).toEqual([]);
  });

  test("reports a field without a column, at its object, with the measure as a param", () => {
    const m = model(...DATA, measure("umsatz", { ...UMSATZ, by: ["rechnung.waehrung"] }));
    expect(src009.check(m)).toEqual([
      {
        code: "C4V-SRC-009",
        severity: "info",
        params: {
          data: "data:rechnung",
          field: "field:rechnung.waehrung",
          measure: "measure:umsatz",
        },
        target: "data:rechnung",
        source: { file: "catalog/masterdata.c4v", range: range(30) },
      },
    ]);
  });

  test("reads the from field and every field of the time, by, where and unit paths", () => {
    const m = [
      field("rechnungsposition.menge", { type: "quantity" }),
      measure("umsatz", {
        ...UMSATZ,
        from: "field:rechnungsposition.menge",
        time: "rechnung.waehrung",
        where: [{ path: "rechnung.waehrung", values: ["EUR"] }],
        unitPath: "rechnung.waehrung",
      }),
      measure("menge", { ...UMSATZ, from: "field:rechnungsposition.menge" }),
    ];
    expect(found(...m)).toEqual([
      [
        "data:rechnung",
        { data: "data:rechnung", field: "field:rechnung.waehrung", measure: "measure:umsatz" },
      ],
      [
        "data:rechnungsposition",
        {
          data: "data:rechnungsposition",
          field: "field:rechnungsposition.menge",
          measure: "measure:menge",
        },
      ],
      [
        "data:rechnungsposition",
        {
          data: "data:rechnungsposition",
          field: "field:rechnungsposition.menge",
          measure: "measure:umsatz",
        },
      ],
    ]);
  });

  test("only where a table of the field's leading or origin system stores its object", () => {
    const byBranche = measure("umsatz", { ...UMSATZ, by: [["rechnung.kunde", "kunde.branche"]] });
    // The CRM leads the contact group, and no CRM table stores the customer: not reported.
    expect(found(byBranche)).toEqual([]);
    // A table of another system storing the customer changes nothing.
    expect(
      found(
        byBranche,
        schema("bi_mart", { name: "mart", system: "bi" }),
        table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
      ),
    ).toEqual([]);
    // A CRM table storing the customer without the industry: reported.
    const crm = [
      schema("crm_dbo", { name: "dbo", system: "crm" }),
      table("crm_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
      column("crm_dbo.kunde.nummer", { name: "NR", key: true, maps: "kunde.nummer" }),
    ];
    expect(found(byBranche, ...crm)).toEqual([
      [
        "data:kunde",
        { data: "data:kunde", field: "field:kunde.branche", measure: "measure:umsatz" },
      ],
    ]);
    // A column of it in another system's table does not count; one in a CRM table does.
    expect(
      found(
        byBranche,
        ...crm,
        schema("bi_mart", { name: "mart", system: "bi" }),
        table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
        column("bi_mart.dim_kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
      ),
    ).toHaveLength(1);
    expect(
      found(
        byBranche,
        ...crm,
        column("crm_dbo.kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
      ),
    ).toEqual([]);
  });

  test("a group's leading system counts, not the object's other groups'", () => {
    // The ERP leads the financial group and stores the invoices, not the customer.
    const byBonitaet = measure("umsatz", {
      ...UMSATZ,
      by: [["rechnung.kunde", "kunde.bonitaet"]],
    });
    expect(found(byBonitaet)).toEqual([]);
    // Once an ERP table stores the customer, its rating column is missing.
    expect(
      found(byBonitaet, table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde.finanz"] })).map(
        ([, params]) => params,
      ),
    ).toEqual([{ data: "data:kunde", field: "field:kunde.bonitaet", measure: "measure:umsatz" }]);
  });

  test("a references column stores no value", () => {
    expect(
      found(
        measure("umsatz", { ...UMSATZ, by: ["rechnung.waehrung"] }),
        table("erp_dbo.waehrung", { name: "WAEHRUNG", holds: ["rechnung"] }),
        column("erp_dbo.waehrung.nr", { name: "NR", key: true }),
        column("erp_dbo.kopf.waehrung", {
          name: "WAEHRUNG_KEY",
          maps: "rechnung.waehrung",
          references: "erp_dbo.waehrung.nr",
        }),
      ),
    ).toHaveLength(1);
  });

  test("not checked without a leading system or origin, or for a path that does not resolve", () => {
    expect(
      found(
        transactionData("protokoll"),
        field("protokoll.wert", { type: "number" }),
        schema("erp_log", { name: "log", system: "erp" }),
        table("erp_log.protokoll", { name: "PROTOKOLL", holds: ["protokoll"] }),
        measure("werte", { department: "controlling", from: "field:protokoll.wert" }),
        measure("offen", { ...UMSATZ, by: ["rechnung.fehlt"] }),
      ),
    ).toEqual([]);
  });
});
