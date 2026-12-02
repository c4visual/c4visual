import { describe, expect, test } from "vitest";
import { src001 } from "../../../src/rules/src/src-001";
import {
  column,
  container,
  field,
  group,
  iface,
  masterData,
  model,
  module,
  range,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const DATA = [
  system("crm"),
  system("erp"),
  container("erp.db"),
  module("erp.vertrieb"),
  module("erp.fibu"),
  system("bi"),
  system("mes"),
  masterData("kunde"),
  group("kunde.kontakt", { leading: "crm", consumers: ["erp.vertrieb"] }),
  group("kunde.finanz", { leading: "erp.fibu" }),
  field("kunde.nummer", { key: true, group: "kontakt" }),
  field("kunde.zahlungsziel", { group: "finanz" }),
  transactionData("rechnung", { origin: "erp.fibu" }),
  field("rechnung.nummer", { key: true }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  transactionData("angebot", { origin: "crm" }),
];

const params = (m: ReturnType<typeof model>) => src001.check(m).map((d) => d.params);

describe("C4V-SRC-001 a source table holds a group its system has no right to", () => {
  test("is a warning", () => {
    expect(src001.code).toBe("C4V-SRC-001");
    expect(src001.severity).toBe("warning");
  });

  test("a container schema and a module origin roll up to the system", () => {
    const m = model(
      ...DATA,
      // The schema sits on the ERP's database container; the invoices are created in its FiBu
      // module and the customer's financial group is led by it: all compare as the ERP.
      schema("erp_dbo", { name: "dbo", system: "erp.db" }),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde.finanz"] }),
      // A consumer module: the ERP's sales module consumes the CRM's contact group.
      table("erp_dbo.kontakt", { name: "KONTAKT", holds: ["kunde.kontakt"] }),
    );
    expect(src001.check(m)).toEqual([]);
  });

  test("reports a group its system neither leads, consumes nor receives, at the table", () => {
    const m = model(
      ...DATA,
      schema("mes_dbo", { name: "dbo", system: "mes" }),
      table("mes_dbo.kunde", { name: "KUNDE", holds: ["kunde.kontakt"], line: 4 }),
    );
    expect(src001.check(m)).toEqual([
      {
        code: "C4V-SRC-001",
        severity: "warning",
        params: {
          table: "schema:mes_dbo.kunde",
          data: "data:kunde.kontakt",
          system: "element:mes",
        },
        target: "schema:mes_dbo.kunde",
        source: { file: "catalog/schemas.c4v", range: range(4) },
      },
    ]);
  });

  test("checks per group: an object its key group, and the group of each mapped field", () => {
    const m = model(
      ...DATA,
      schema("crm_dbo", { name: "dbo", system: "crm" }),
      // `holds kunde` is its key group (kontakt, which the CRM leads); the column adds finanz.
      table("crm_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
      column("crm_dbo.kunde.ziel", { name: "ZIEL", maps: "kunde.zahlungsziel" }),
    );
    expect(params(m)).toEqual([
      { table: "schema:crm_dbo.kunde", data: "data:kunde.finanz", system: "element:crm" },
    ]);
  });

  test("an interface into the system counts, also one carrying the whole object", () => {
    const stored = (...interfaces: ReturnType<typeof iface>[]) =>
      params(
        model(
          ...DATA,
          ...interfaces,
          schema("crm_dbo", { name: "dbo", system: "crm" }),
          table("crm_dbo.finanz", { name: "FINANZ", holds: ["kunde.finanz"] }),
        ),
      );
    expect(stored()).toHaveLength(1);
    expect(stored(iface("erp_crm", "erp", "crm", { carries: ["kunde.finanz"] }))).toEqual([]);
    expect(stored(iface("erp_crm", "erp", "crm", { carries: ["kunde"] }))).toEqual([]);
    // The source of a bidirectional interface and its middleware receive the data too.
    expect(
      stored(iface("crm_erp", "crm", "erp", { bidirectional: true, carries: ["kunde"] })),
    ).toEqual([]);
    expect(stored(iface("erp_bi", "erp", "bi", { middleware: "crm", carries: ["kunde"] }))).toEqual(
      [],
    );
    // An interface out of the system does not.
    expect(stored(iface("crm_erp", "crm", "erp", { carries: ["kunde"] }))).toHaveLength(1);
  });

  test("transaction data: its origin, else its header's; a header's interface carries its lines", () => {
    const stored = (holds: string, ...interfaces: ReturnType<typeof iface>[]) =>
      params(
        model(
          ...DATA,
          ...interfaces,
          schema("crm_dbo", { name: "dbo", system: "crm" }),
          schema("mes_dbo", { name: "dbo", system: "mes" }),
          table("crm_dbo.daten", { name: "DATEN", holds: [holds] }),
          table("mes_dbo.daten", { name: "DATEN", holds: [holds] }),
        ),
      );
    // Quotes are created in the CRM; the MES has no right to them.
    expect(stored("angebot")).toEqual([
      { table: "schema:mes_dbo.daten", data: "data:angebot", system: "element:mes" },
    ]);
    // The lines are created with their header in the ERP: neither the CRM nor the MES creates
    // them, until an interface carries the header into the MES.
    expect(stored("rechnungsposition")).toEqual([
      { table: "schema:crm_dbo.daten", data: "data:rechnungsposition", system: "element:crm" },
      { table: "schema:mes_dbo.daten", data: "data:rechnungsposition", system: "element:mes" },
    ]);
    expect(
      stored("rechnungsposition", iface("erp_mes", "erp.fibu", "mes", { carries: ["rechnung"] })),
    ).toEqual([
      { table: "schema:crm_dbo.daten", data: "data:rechnungsposition", system: "element:crm" },
    ]);
  });

  test("a DWH table is not checked: its loads are judged by other checks", () => {
    const m = model(
      ...DATA,
      schema("erp_dbo", { name: "dbo", system: "erp.db" }),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      schema("bi_mart", { name: "mart", system: "bi" }),
      table("bi_mart.fakt", { name: "FAKT", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
      table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
    );
    expect(src001.check(m)).toEqual([]);
  });

  test("not checked where the Datenhoheit names no one, or the schema no system", () => {
    const m = model(
      ...DATA,
      masterData("artikel"),
      group("artikel.basis"),
      transactionData("protokoll"),
      schema("mes_dbo", { name: "dbo", system: "mes" }),
      table("mes_dbo.artikel", { name: "ARTIKEL", holds: ["artikel.basis"] }),
      table("mes_dbo.protokoll", { name: "PROTOKOLL", holds: ["protokoll"] }),
      schema("lose", { name: "lose" }),
      schema("fremd", { name: "fremd", system: "fehlt" }),
      table("lose.kunde", { name: "KUNDE", holds: ["kunde.kontakt"] }),
      table("fremd.kunde", { name: "KUNDE", holds: ["kunde.kontakt"] }),
    );
    expect(src001.check(m)).toEqual([]);
  });

  test("an origin or leading system that does not resolve (C4V-REF-001) names no one", () => {
    const m = model(
      ...DATA,
      masterData("artikel"),
      group("artikel.basis", { leading: "erpp" }),
      transactionData("protokoll", { origin: "erpp" }),
      transactionData("protokollzeile", { partOf: "protokoll" }),
      schema("mes_dbo", { name: "dbo", system: "mes" }),
      table("mes_dbo.artikel", { name: "ARTIKEL", holds: ["artikel.basis"] }),
      table("mes_dbo.protokoll", { name: "PROTOKOLL", holds: ["protokoll", "protokollzeile"] }),
    );
    expect(src001.check(m)).toEqual([]);
  });
});
