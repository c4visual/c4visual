import {
  DBT_EXPORT_PATH,
  DBT_SUPPORTED_RANGE,
  exportDbt,
  isDbtPrefix,
} from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import type { CompanyModel } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { parseDocument } from "yaml";
import { compiledExample, readDemoCompany } from "./helpers";

// The dbt export's thin slice ("Exports and AI" → dbt; ADR-0042 §11): one
// file `models/_c4visual.yml` for one target DWH system, with the sources of the documented tables,
// their descriptions and `data_tests`. Byte-identical per commit, locale and target (invariant 2);
// read back with a YAML 1.1 reader, as dbt's PyYAML reads it.

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

/** YAML 1.1 reading, failing on any error or warning. */
function read(text: string): Record<string, unknown> {
  const document = parseDocument(text, { version: "1.1" });
  expect(document.errors, text).toEqual([]);
  expect(document.warnings, text).toEqual([]);
  return document.toJS() as Record<string, unknown>;
}

/** The value without its `description`s: what is the same in every locale. */
function withoutDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDescriptions);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "description")
      .map(([key, child]) => [key, withoutDescriptions(child)]),
  );
}

// A small workspace beside the golden example: a PostgreSQL DWH as the target, a landed CRM schema
// whose names PostgreSQL must quote, an operational Oracle schema without landing with a compound
// key, a code list, an owner, Jinja in a description and the target's own schema; orders
// with a KPI and its reports, the target's dbt models beside its tables without a dbt name, the
// shop's own DWH table, and two more CRM schemas, one in the CRM's landing and one in a landing of
// its own.
const FIXTURE = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  [
    "catalog/systems.c4v",
    `system bi "Data Warehouse" {
  container dwh "DWH-Datenbank" { technology "PostgreSQL 16" }
}
system crm "CRM" {}
system shop "Webshop" {
  container db "Shop-Datenbank" { technology "Oracle 19c" }
}
system leer "Leer" {
  container db "Leere Datenbank" { technology "Microsoft SQL Server" }
}
`,
  ],
  [
    "catalog/masterdata.c4v",
    `masterData kunde "Kundenstamm" {
  owner vertrieb
  aliases "Debitor"
  group kontakt "Kontaktdaten" {
    leading crm
    maintainedBy vertrieb
    field nummer "Kundennummer" {
      key
      description "Die Nummer {{ nicht rendern }} aus dem CRM."
    }
    field branche "Branche" {
      type code
      value "MB" "Maschinenbau"
      value "yes"
      caveat "Alte Kunden haben {% keine %} Branche."
    }
  }
  group versand "Versanddaten" {
    leading shop
    field lieferart "Lieferart" {}
  }
}
transactionData auftrag "Auftrag" {
  origin shop
  field nummer "Auftragsnummer" { key }
  field kunde "Besteller" { references kunde }
  field wert "Auftragswert" {
    type amount
    unit "EUR"
  }
}
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  local system liste "Auftragsliste.xlsx" {}
  measure auftragswert "Auftragswert" {
    description "Summe der Auftragswerte."
    from auftrag.wert
    aggregation sum
  }
  report wochenbericht "Wochenbericht Aufträge" {
    description "Die Aufträge {{ der }} Woche."
    aliases "Auftragsreport"
    url "https://bi.example/auftraege"
    system bi
    measures auftragswert
  }
  report liste "Auftragsliste" {
    system liste
    measures auftragswert
  }
  report leer "Ohne Kennzahl" {
    system bi
  }
}
`,
  ],
  [
    "catalog/schemas/schemas.c4v",
    `schema crm_dbo "dbo" {
  description "Das CRM"
  system crm
  landing "BIDW" "raw_crm"
  table kunde "Account Table" {
    holds kunde
    column nummer "ACCOUNT_NO" { key  datatype "VARCHAR(10)"  maps kunde.nummer }
    column branche "segment" { maps kunde.branche }
  }
  table kunde_versand "CUSTOMER_SHIP" {
    holds kunde
    column nummer "ACCOUNT_NO" { key  maps kunde.nummer }
    column art "ship_kind" { maps kunde.lieferart }
  }
  table standort "SITE_TWO_KEYS" {
    holds site
    column eins "CODE_A" { key }
    column zwei "CODE_B" { key }
  }
}

schema shop_app "APP" {
  system shop.db
  database "SHOPDB"
  table bestellung "order_lines" {
    column auftrag "ORDER_NO" { key }
    column zeile "LINE" { key }
  }
  table auftrag "ORDERS" {
    holds auftrag
    column nummer "ORDER_NO" { key  maps auftrag.nummer }
    column kunde "CUSTOMER_NO" { maps auftrag.kunde }
  }
}

schema shop_dwh "DWH" {
  system shop.db
  database "SHOPDB"
  table umsatz "SALES" {
    dbt "fct_shop"
    holds auftrag
    loadsFrom shop_app.auftrag
    column nummer "ORDER_NO" { key  maps auftrag.nummer }
  }
}

schema crm_web "web" {
  system crm
  landing "BIDW" "raw_crm"
  table anfrage "REQUESTS" {
    holds auftrag
    column nummer "REQUEST_NO" { key  maps auftrag.nummer }
    column kunde "ACCOUNT_NO" { maps auftrag.kunde }
  }
}

schema crm_alt "alt" {
  system crm
  landing "BIDW" "raw_crm_alt"
  table anfrage "REQUESTS" {
    holds auftrag
    column nummer "REQUEST_NO" { key  maps auftrag.nummer }
    column kunde "ACCOUNT_NO" { maps auftrag.kunde }
  }
}

schema leer_dbo "dbo" {
  system leer.db
}

schema bi_mart "mart" {
  system bi.dwh
  database "BIDW"
  table fakt "FACT_SALES" {
    column nummer "INVOICE_NO" { key }
  }
  table fakt_auftrag "fact_order" {
    dbt "fct_order"
    holds auftrag
    loadsFrom shop_app.auftrag
    column nummer "order_no" { key  maps auftrag.nummer }
    column kunde_key "customer_key" { references bi_mart.dim_kunde.kunde_key  maps auftrag.kunde }
  }
  table auftrag_stage "order_stage" {
    holds auftrag
    loadsFrom shop_app.auftrag
    column nummer "order_no" { key  maps auftrag.nummer }
    column kunde_key "customer_key" { references bi_mart.dim_kunde.kunde_key  maps auftrag.kunde }
    column branche_key "industry_key" {
      references bi_mart.dim_kunde.kunde_key
      maps auftrag.kunde -> branche
    }
  }
  table dim_kunde "dim_customer" {
    holds kunde
    loadsFrom crm_dbo.kunde
    column kunde_key "customer_key" { key  surrogate }
    column herkunft "source_system" { key }
    column nummer "customer_no" { maps kunde.nummer }
  }
}
`,
  ],
]);

// The golden example's export for the target crm, in English: one landed ERP schema with a single
// and a compound key and an org dimension table.
const GOLDEN_EN = `# Generated by C4visual from the architecture files. Export it again instead of editing it.
# Commit: 0123456789abcdef0123456789abcdef01234567
# Target system: CRM (element:crm)
# Supported dbt versions: dbt-core >=1.12.0, <1.13.0
# Skipped KPIs (no metric, never exported wrong):
# - measure:bestandsmenge (Lagerbestand): no fact table of the target system with a dbt name holds its data
# - measure:gutschriftenquote (Gutschriftenquote): an operand of its formula has no metric
# - measure:nettoumsatz (Nettoumsatz): no fact table of the target system with a dbt name holds its data
# - measure:umsatz (Umsatz): not linked to data, without aggregation, or a window without a time field
# Source c4v_erp_report reads the DWH tables of ERP (element:erp) where they are, ERPDB.report.
# Source c4v_wms_dbo reads the operational location dbo: the schema schema:wms_dbo has no landing.
version: 2
sources:
  - name: "c4v_erp_dbo"
    description: "Tabellen der Ausgangsrechnung in der ERP-Datenbank"
    database: "BIDW"
    schema: "raw_erp"
    quoting:
      database: false
      schema: false
    config:
      meta:
        c4v_key: "schema:erp_dbo"
    tables:
      - name: "kunde"
        identifier: "KUNDE"
        description: "Holds Kundenstamm. Also called: Debitor, Customer."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_dbo.kunde"
            leading_system: "element:crm"
            owner: "org:vertrieb"
        columns:
          - name: "BRANCHE"
            description: "Branche."
            data_type: "NCHAR(2)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.kunde.branche"
                leading_system: "element:crm"
                owner: "org:vertrieb"
            data_tests:
              - accepted_values:
                  arguments:
                    values:
                      - "MB"
                      - "AU"
                      - "SO"
                  config:
                    severity: warn
          - name: "KUNDEN_NR"
            description: "Kundennummer: Eindeutige Nummer des Kunden, vom CRM vergeben. Also called: Debitorennummer."
            data_type: "NVARCHAR(10)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.kunde.nummer"
                leading_system: "element:crm"
                owner: "org:vertrieb"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
      - name: "rechnungskopf"
        identifier: "RECHNUNGSKOPF"
        description: "Holds Ausgangsrechnung. Also called: Faktura."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_dbo.rechnungskopf"
            leading_system: "element:erp"
        columns:
          - name: "RECHNUNGSDATUM"
            description: "Rechnungsdatum. Caveat: Bei Sammelrechnungen das Datum der letzten Lieferung."
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungskopf.datum"
                leading_system: "element:erp"
          - name: "KUNDEN_NR"
            description: "Rechnungsempfänger."
            data_type: "NVARCHAR(10)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungskopf.kunde"
                leading_system: "element:erp"
            data_tests:
              - relationships:
                  arguments:
                    to: "source('c4v_erp_dbo', 'kunde')"
                    field: "KUNDEN_NR"
                  config:
                    severity: warn
          - name: "RECHNUNG_NR"
            description: "Rechnungsnummer."
            data_type: "NVARCHAR(10)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungskopf.nummer"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
      - name: "rechnungsposition"
        identifier: "RECHNUNGSPOS"
        description: "Holds Rechnungsposition."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_dbo.rechnungsposition"
            leading_system: "element:erp"
        columns:
          - name: "NETTO"
            description: "Nettowert."
            data_type: "DECIMAL(15,2)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungsposition.nettowert"
                leading_system: "element:erp"
          - name: "POS_NR"
            description: "Position."
            data_type: "INT"
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungsposition.position"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
          - name: "RECHNUNG_NR"
            description: "Rechnungsnummer."
            config:
              meta:
                c4v_key: "schema:erp_dbo.rechnungsposition.rechnung"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - relationships:
                  arguments:
                    to: "source('c4v_erp_dbo', 'rechnungskopf')"
                    field: "RECHNUNG_NR"
                  config:
                    severity: warn
      - name: "werk"
        identifier: "WERK"
        description: "Holds sites."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_dbo.werk"
        columns:
          - name: "WERK_NAME"
            data_type: "NVARCHAR(40)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.werk.name"
          - name: "WERK_NR"
            description: "The site's code (its property code)."
            data_type: "NCHAR(4)"
            config:
              meta:
                c4v_key: "schema:erp_dbo.werk.werk"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
  - name: "c4v_erp_report"
    description: "Berichtstabellen der Ausgangsrechnung in der ERP-Datenbank"
    database: "ERPDB"
    schema: "report"
    quoting:
      database: false
      schema: false
    config:
      meta:
        c4v_key: "schema:erp_report"
    tables:
      - name: "bestand"
        identifier: "BESTAND"
        description: "Holds Lagerbestand."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_report.bestand"
        columns:
          - name: "MATERIAL_NR"
            description: "Artikel."
            data_type: "NVARCHAR(18)"
            config:
              meta:
                c4v_key: "schema:erp_report.bestand.material"
            data_tests:
              - not_null:
                  config:
                    severity: warn
          - name: "MENGE"
            description: "Bestandsmenge."
            data_type: "DECIMAL(15,3)"
            config:
              meta:
                c4v_key: "schema:erp_report.bestand.menge"
          - name: "STICHTAG_KEY"
            description: "Stichtag."
            config:
              meta:
                c4v_key: "schema:erp_report.bestand.stichtag_key"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - relationships:
                  arguments:
                    to: "source('c4v_erp_report', 'dim_datum')"
                    field: "DATUM_KEY"
                  config:
                    severity: warn
      - name: "dim_datum"
        identifier: "DIM_DATUM"
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_report.dim_datum"
        columns:
          - name: "KALENDERDATUM"
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_datum.datum"
          - name: "DATUM_KEY"
            data_type: "INT"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_datum.datum_key"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
      - name: "dim_kunde"
        identifier: "DIM_KUNDE"
        description: "Holds Kundenstamm. Also called: Debitor, Customer."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_report.dim_kunde"
            leading_system: "element:crm"
            owner: "org:vertrieb"
        columns:
          - name: "AKTUELL"
            data_type: "BIT"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.aktuell"
          - name: "BRANCHE"
            description: "Branche."
            data_type: "NCHAR(2)"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.branche"
                leading_system: "element:crm"
                owner: "org:vertrieb"
            data_tests:
              - accepted_values:
                  arguments:
                    values:
                      - "MB"
                      - "AU"
                      - "SO"
                  config:
                    severity: warn
          - name: "GUELTIG_AB"
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.gueltig_ab"
          - name: "GUELTIG_BIS"
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.gueltig_bis"
          - name: "KUNDE_KEY"
            data_type: "INT"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.kunde_key"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
          - name: "KUNDEN_NR"
            description: "Kundennummer: Eindeutige Nummer des Kunden, vom CRM vergeben. Also called: Debitorennummer."
            data_type: "NVARCHAR(10)"
            config:
              meta:
                c4v_key: "schema:erp_report.dim_kunde.nummer"
                leading_system: "element:crm"
                owner: "org:vertrieb"
      - name: "umsatz"
        identifier: "UMSATZ"
        description: "Holds Rechnungsposition."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_report.umsatz"
            leading_system: "element:erp"
        columns:
          - name: "RECHNUNGSDATUM"
            description: "Rechnungsdatum. Caveat: Bei Sammelrechnungen das Datum der letzten Lieferung."
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.datum"
                leading_system: "element:erp"
          - name: "DATUM_KEY"
            description: "Rechnungsdatum. Caveat: Bei Sammelrechnungen das Datum der letzten Lieferung."
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.datum_key"
                leading_system: "element:erp"
            data_tests:
              - relationships:
                  arguments:
                    to: "source('c4v_erp_report', 'dim_datum')"
                    field: "DATUM_KEY"
                  config:
                    severity: warn
          - name: "KUNDE_KEY"
            description: "Rechnungsempfänger."
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.kunde_key"
                leading_system: "element:erp"
            data_tests:
              - relationships:
                  arguments:
                    to: "source('c4v_erp_report', 'dim_kunde')"
                    field: "KUNDE_KEY"
                  config:
                    severity: warn
          - name: "NETTO"
            description: "Nettowert."
            data_type: "DECIMAL(15,2)"
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.nettowert"
                leading_system: "element:erp"
          - name: "POS_NR"
            description: "Position."
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.position"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
          - name: "RECHNUNG_NR"
            description: "Rechnungsnummer."
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz.rechnung"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
      - name: "umsatz_tag"
        identifier: "UMSATZ_TAG"
        description: "Holds Ausgangsrechnung. Also called: Faktura."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:erp_report.umsatz_tag"
            leading_system: "element:erp"
        columns:
          - name: "RECHNUNGSDATUM"
            description: "Rechnungsdatum. Caveat: Bei Sammelrechnungen das Datum der letzten Lieferung."
            data_type: "DATE"
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz_tag.datum"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - relationships:
                  arguments:
                    to: "source('c4v_erp_report', 'dim_datum')"
                    field: "KALENDERDATUM"
                  config:
                    severity: warn
          - name: "KUNDE_KEY"
            description: "Rechnungsempfänger."
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz_tag.kunde_key"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - relationships:
                  arguments:
                    to: "source('c4v_erp_report', 'dim_kunde')"
                    field: "KUNDE_KEY"
                  config:
                    severity: warn
          - name: "NETTO"
            description: "Nettowert."
            data_type: "DECIMAL(15,2)"
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz_tag.nettowert"
                leading_system: "element:erp"
          - name: "WERK_NR"
            description: "Lieferwerk."
            data_type: "NCHAR(4)"
            config:
              meta:
                c4v_key: "schema:erp_report.umsatz_tag.werk"
                leading_system: "element:erp"
            data_tests:
              - not_null:
                  config:
                    severity: warn
  - name: "c4v_wms_dbo"
    description: "Kundenstamm des Lagerverwaltungssystems"
    schema: "dbo"
    quoting:
      schema: false
    config:
      meta:
        c4v_key: "schema:wms_dbo"
    tables:
      - name: "kunde"
        identifier: "KUNDE"
        description: "Holds Kundenstamm. Also called: Debitor, Customer."
        quoting:
          identifier: false
        config:
          meta:
            c4v_key: "schema:wms_dbo.kunde"
            leading_system: "element:crm"
            owner: "org:vertrieb"
        columns:
          - name: "BRANCHE"
            description: "Branche."
            data_type: "NCHAR(2)"
            config:
              meta:
                c4v_key: "schema:wms_dbo.kunde.branche"
                leading_system: "element:crm"
                owner: "org:vertrieb"
            data_tests:
              - accepted_values:
                  arguments:
                    values:
                      - "MB"
                      - "AU"
                      - "SO"
                  config:
                    severity: warn
          - name: "EMPFAENGER_ID"
            data_type: "INT"
            config:
              meta:
                c4v_key: "schema:wms_dbo.kunde.id"
            data_tests:
              - not_null:
                  config:
                    severity: warn
              - unique:
                  config:
                    severity: warn
`;

let golden: CompanyModel;
let fixture: CompanyModel;

type Source = Record<string, unknown>;

/** A column of a source's table as read back, `{}` when there is none. */
function columnOf(
  sources: readonly Source[],
  source: string,
  table: string,
  column: string,
): Record<string, unknown> {
  const tables = (sources.find((entry) => entry.name === source)?.tables ?? []) as Source[];
  const columns = (tables.find((entry) => entry.name === table)?.columns ?? []) as Source[];
  return columns.find((entry) => entry.name === column) ?? {};
}

// Each workspace is compiled once for the whole file.
beforeAll(async () => {
  ({ model: golden } = await compiledExample());
  ({ model: fixture } = await compile(FIXTURE));
});

describe("the golden example", () => {
  test("the export is byte-identical per commit, locale and target", () => {
    expect(DBT_EXPORT_PATH).toBe("models/_c4visual.yml");
    const en = exportDbt(golden, { system: "element:crm", locale: "en", commit: COMMIT });
    expect(en).toBe(GOLDEN_EN);
    for (const locale of locales) {
      const options = { system: "element:crm", locale, commit: COMMIT } as const;
      // The second run reads a copy of the model: nothing depends on object identity or a cache.
      expect(exportDbt(structuredClone(golden), options)).toBe(exportDbt(golden, options));
    }
    // Another commit changes only its header line; another target is another file.
    const other = exportDbt(golden, { system: "element:crm", locale: "en", commit: "abc" });
    expect(other).toBe(GOLDEN_EN.replace(COMMIT, "abc"));
    const folder = exportDbt(golden, { system: "element:crm", locale: "en" });
    expect(folder).toBe(GOLDEN_EN.replace(`# Commit: ${COMMIT}\n`, ""));
    expect(exportDbt(golden, { system: "element:mes", locale: "en" })).toBe(
      folder.replace("CRM (element:crm)", "MES (element:mes)"),
    );
  });

  test("de and en differ only in the descriptions and the header comment", () => {
    const [de, en] = (["de", "en"] as const).map((locale) =>
      exportDbt(golden, { system: "element:crm", locale, commit: COMMIT }),
    );
    expect(de).not.toBe(en);
    expect(withoutDescriptions(read(de as string))).toEqual(
      withoutDescriptions(read(en as string)),
    );
    expect(de).toContain("# Zielsystem: CRM (element:crm)");
    expect(de).toContain('description: "Enthält Ausgangsrechnung. Auch genannt: Faktura."');
  });

  test("the target's dbt models are no sources, its other tables are", () => {
    // fct_umsatz and dim_kunde are the ERP's dbt models; its source tables and its DWH tables
    // without a dbt name are sources read where they are, the warehouse system's schema too.
    const text = exportDbt(golden, { system: "element:erp", locale: "en" });
    expect(text.split("\nversion: 2\n")[0]).toBe(
      [
        "# Generated by C4visual from the architecture files. Export it again instead of editing it.",
        "# Target system: ERP (element:erp)",
        `# Supported dbt versions: dbt-core ${DBT_SUPPORTED_RANGE}`,
        "# Skipped KPIs (no metric, never exported wrong):",
        // The stock's fact table has no dbt name; the credit-note ratio needs Umsatz, which has no
        // data (ADR-0042 §12: skipped and listed, never exported wrong).
        "# - measure:bestandsmenge (Lagerbestand): no fact table of the target system with a dbt name holds its data",
        "# - measure:gutschriftenquote (Gutschriftenquote): an operand of its formula has no metric",
        "# - measure:umsatz (Umsatz): not linked to data, without aggregation, or a window without a time field",
        "# Source c4v_erp_dbo reads the target system's own tables without a dbt name where they are, ERPDB.dbo.",
        "# Source c4v_erp_report reads the target system's own tables without a dbt name where they are, ERPDB.report.",
        "# Source c4v_wms_dbo reads the operational location dbo: the schema schema:wms_dbo has no landing.",
      ].join("\n"),
    );
    const sources = read(text).sources as { name: string; database: string; schema: string }[];
    expect(sources.map(({ name, database, schema }) => [name, database, schema])).toEqual([
      // Not its landing BIDW.raw_erp: the landing is where loads into another DWH land.
      ["c4v_erp_dbo", "ERPDB", "dbo"],
      ["c4v_erp_report", "ERPDB", "report"],
      ["c4v_wms_dbo", undefined, "dbo"],
    ]);
    const report = sources[1] as unknown as { tables: { name: string }[] };
    expect(report.tables.map((table) => table.name)).toEqual([
      "bestand",
      "dim_datum",
      "umsatz_tag",
    ]);
  });

  test("relationships follow the derived joins within one schema, to a source or a dbt model", () => {
    const sources = read(exportDbt(golden, { system: "element:erp", locale: "en" }))
      .sources as Source[];
    const tests = (source: string, table: string, column: string) =>
      columnOf(sources, source, table, column).data_tests;
    const relationship = (to: string, field: string) => ({
      relationships: { arguments: { to, field }, config: { severity: "warn" } },
    });
    // A line to its header, a header to the customer, on the header's single key field.
    expect(tests("c4v_erp_dbo", "rechnungsposition", "RECHNUNG_NR")).toContainEqual(
      relationship("source('c4v_erp_dbo', 'rechnungskopf')", "RECHNUNG_NR"),
    );
    expect(tests("c4v_erp_dbo", "rechnungskopf", "KUNDEN_NR")).toEqual([
      relationship("source('c4v_erp_dbo', 'kunde')", "KUNDEN_NR"),
    ]);
    // Through a `references` to the target's dbt model, and by date value to the date dimension.
    expect(tests("c4v_erp_report", "umsatz_tag", "KUNDE_KEY")).toContainEqual(
      relationship("ref('dim_kunde')", "KUNDE_KEY"),
    );
    expect(tests("c4v_erp_report", "umsatz_tag", "RECHNUNGSDATUM")).toContainEqual(
      relationship("source('c4v_erp_report', 'dim_datum')", "KALENDERDATUM"),
    );
    // Never across schemas: the plant code of the dbo tables is not in the report schema.
    expect(JSON.stringify(sources)).not.toContain("source('c4v_erp_dbo', 'werk')");
  });

  test("a report whose KPIs reach the target's dbt models is an exposure", () => {
    const exposures = read(exportDbt(golden, { system: "element:erp", locale: "en" })).exposures;
    expect(exposures).toEqual([
      {
        name: "c4v_monatsbericht",
        label: "Monatsbericht Geschäftsführung",
        type: "dashboard",
        owner: { name: "Geschäftsführung" },
        description:
          "Umsatz des Vormonats für die Geschäftsführung und den Vertrieb. Shows Nettoumsatz, Umsatz.",
        depends_on: ["ref('fct_umsatz')"],
        config: { meta: { c4v_key: "report:monatsbericht", owner: "org:geschaeftsfuehrung" } },
      },
    ]);
    // The CRM has no dbt model, so no report depends on it.
    expect(read(exportDbt(golden, { system: "element:crm", locale: "en" }))).not.toHaveProperty(
      "exposures",
    );
  });
});

describe("the demo company", () => {
  let demo: CompanyModel;
  beforeAll(async () => {
    ({ model: demo } = await compile(readDemoCompany()));
  });

  test("its reports are exposures of the facts their KPIs read, its loads have relationships", () => {
    const data = read(exportDbt(demo, { system: "element:bi", locale: "de" }));
    const exposures = data.exposures as Record<string, unknown>[];
    expect(
      exposures.map(({ name, type, owner, depends_on }) => [name, type, owner, depends_on]),
    ).toEqual([
      // Einkauf's report runs in its workbook, but its KPIs read the platform's purchase orders.
      ["c4v_lieferantenbericht", "analysis", { name: "Einkauf" }, ["ref('fct_purchase_orders')"]],
      [
        "c4v_monatsbericht",
        "dashboard",
        { name: "Controlling" },
        [
          "ref('fct_confirmations')",
          "ref('fct_deliveries')",
          "ref('fct_open_items')",
          "ref('fct_orders')",
          "ref('fct_purchase_orders')",
          "ref('fct_sales')",
          "ref('fct_stock')",
        ],
      ],
      [
        "c4v_wochenbericht",
        "dashboard",
        { name: "Vertrieb" },
        ["ref('fct_orders')", "ref('fct_sales')"],
      ],
    ]);
    expect(exposures[2]?.description).toBe(
      "Auftragseingang und Umsatz der Woche je Land, für die Vertriebsrunde am Dienstag. Zeigt Auftragseingang, Umsatz.",
    );
    expect(
      columnOf(data.sources as Source[], "c4v_erp_dbo", "rechnungsposition", "RECHNUNG_NR")
        .data_tests,
    ).toContainEqual({
      relationships: {
        arguments: { to: "source('c4v_erp_dbo', 'rechnungskopf')", field: "RECHNUNG_NR" },
        config: { severity: "warn" },
      },
    });
  });
});

describe("sources", () => {
  let text: string;
  let sources: Record<string, unknown>[];
  beforeAll(() => {
    text = exportDbt(fixture, { system: "element:bi", locale: "en", commit: COMMIT });
    sources = read(text).sources as Record<string, unknown>[];
  });

  const source = (name: string) => sources.find((entry) => entry.name === name) ?? {};
  const table = (name: string, id: string) =>
    ((source(name).tables as Record<string, unknown>[]) ?? []).find((entry) => entry.name === id) ??
    {};
  const column = (name: string, id: string, column: string) =>
    ((table(name, id).columns as Record<string, unknown>[]) ?? []).find(
      (entry) => entry.name === column,
    ) ?? {};

  test("one prefixed source per schema with tables outside the target's dbt models, by key", () => {
    // Not leer_dbo (no tables); bi_mart with the target's tables without a dbt name.
    const names = ["bi_mart", "crm_alt", "crm_dbo", "crm_web", "shop_app", "shop_dwh"];
    expect(sources.map((entry) => entry.name)).toEqual(names.map((name) => `c4v_${name}`));
    expect((source("c4v_bi_mart").tables as { name: string }[]).map((t) => t.name)).toEqual([
      "auftrag_stage",
      "dim_kunde",
      "fakt",
    ]);
    expect(text).not.toMatch(/^models:/m);
    const acme = read(exportDbt(fixture, { system: "element:bi", locale: "en", prefix: "acme_" }));
    expect((acme.sources as { name: string }[]).map((entry) => entry.name)).toEqual(
      names.map((name) => `acme_${name}`),
    );
    const bare = read(exportDbt(fixture, { system: "element:bi", locale: "en", prefix: "" }));
    expect((bare.sources as { name: string }[]).map((entry) => entry.name)).toEqual(names);
  });

  test("another system's DWH tables are sources where they are, also with a dbt name", () => {
    expect(source("c4v_shop_dwh")).toMatchObject({ database: "SHOPDB", schema: "DWH" });
    expect(table("c4v_shop_dwh", "umsatz")).toMatchObject({ identifier: "SALES" });
    expect(text).toContain(
      "\n# Source c4v_shop_dwh reads the DWH tables of Webshop (element:shop) where they are, SHOPDB.DWH.\n",
    );
    expect(text).toContain(
      "\n# Source c4v_bi_mart reads the target system's own tables without a dbt name where they are, BIDW.mart.\n",
    );
  });

  test("a landed schema is read in the landing, quoted in the target's dialect", () => {
    // The DWH is PostgreSQL: upper-case and spaced names are quoted, plain lower-case ones not.
    expect(source("c4v_crm_dbo")).toMatchObject({
      description: "Das CRM",
      database: "BIDW",
      schema: "raw_crm",
      quoting: { database: true, schema: false },
      config: { meta: { c4v_key: "schema:crm_dbo" } },
    });
    expect(table("c4v_crm_dbo", "kunde")).toMatchObject({
      identifier: "Account Table",
      quoting: { identifier: true },
      config: {
        meta: {
          c4v_key: "schema:crm_dbo.kunde",
          leading_system: "element:crm",
          owner: "org:vertrieb",
        },
      },
    });
    expect(column("c4v_crm_dbo", "kunde", "ACCOUNT_NO")).toMatchObject({ quote: true });
    expect(column("c4v_crm_dbo", "kunde", "segment")).not.toHaveProperty("quote");
  });

  test("a schema without landing reads its operational location, named in the header", () => {
    expect(source("c4v_shop_app")).toMatchObject({
      database: "SHOPDB",
      schema: "APP",
      // Oracle folds to upper case: the lower-case table name is quoted, the others not.
      quoting: { database: false, schema: false },
    });
    expect(table("c4v_shop_app", "bestellung")).toMatchObject({
      identifier: "order_lines",
      quoting: { identifier: true },
    });
    expect(text).toContain(
      "\n# Source c4v_shop_app reads the operational location SHOPDB.APP: the schema schema:shop_app has no landing.\n",
    );
    expect(text).not.toContain("Source c4v_crm_dbo reads");
  });

  test("descriptions come from the business meaning, their Jinja escaped", () => {
    expect(table("c4v_crm_dbo", "kunde").description).toBe(
      "Holds Kundenstamm. Also called: Debitor.",
    );
    // Read back as YAML, a description still holds the escapes dbt's Jinja renders to the text.
    expect(column("c4v_crm_dbo", "kunde", "ACCOUNT_NO").description).toBe(
      "Kundennummer: Die Nummer {{ '{{' }} nicht rendern }} aus dem CRM.",
    );
    expect(column("c4v_crm_dbo", "kunde", "segment").description).toBe(
      "Branche. Caveat: Alte Kunden haben {{ '{%' }} keine %} Branche.",
    );
    expect(column("c4v_shop_app", "bestellung", "LINE")).not.toHaveProperty("description");
  });

  test("data_tests: not_null on keys, unique on a single key, accepted_values from code lists", () => {
    const warn = { config: { severity: "warn" } };
    expect(column("c4v_crm_dbo", "kunde", "ACCOUNT_NO").data_tests).toEqual([
      { not_null: warn },
      { unique: warn },
    ]);
    expect(column("c4v_crm_dbo", "kunde", "segment").data_tests).toEqual([
      { accepted_values: { arguments: { values: ["MB", "yes"] }, ...warn } },
    ]);
    // A compound key: not_null on each column, no unique.
    for (const name of ["ORDER_NO", "LINE"]) {
      expect(column("c4v_shop_app", "bestellung", name).data_tests).toEqual([{ not_null: warn }]);
    }
    // `yes` is a code, written quoted, so YAML 1.1 reads no boolean.
    expect(text).toContain('                    - "yes"\n');
  });

  test("a table that holds groups of two leading systems has no leading_system", () => {
    // Its key group is led by crm, the group of the mapped field lieferart by shop (ADR-0042 §2).
    const meta = (table("c4v_crm_dbo", "kunde_versand").config as { meta: object }).meta;
    expect(meta).not.toHaveProperty("leading_system");
    expect(meta).toHaveProperty("c4v_key", "schema:crm_dbo.kunde_versand");
  });

  test("with two key columns neither is described as the org code", () => {
    for (const name of ["CODE_A", "CODE_B"]) {
      expect(column("c4v_crm_dbo", "standort", name)).not.toHaveProperty("description");
    }
  });

  test("unique on a surrogate in a compound key, no accepted_values on a references column", () => {
    const warn = { config: { severity: "warn" } };
    expect(column("c4v_bi_mart", "dim_kunde", "customer_key").data_tests).toEqual([
      { not_null: warn },
      { unique: warn },
    ]);
    expect(column("c4v_bi_mart", "dim_kunde", "source_system").data_tests).toEqual([
      { not_null: warn },
    ]);
    // It maps the customer's Branche, a code list, as the role it stands for, not as its value.
    expect(column("c4v_bi_mart", "auftrag_stage", "industry_key")).not.toHaveProperty("data_tests");
  });

  test("relationships stay within one schema or landing, quoted where the landing is", () => {
    const relationship = (to: string, field: string) => ({
      relationships: { arguments: { to, field }, config: { severity: "warn" } },
    });
    // The web schema lands where the CRM's does: PostgreSQL quotes the upper-case column.
    expect(column("c4v_crm_web", "anfrage", "ACCOUNT_NO").data_tests).toEqual([
      relationship("source('c4v_crm_dbo', 'kunde')", '"ACCOUNT_NO"'),
      relationship("source('c4v_crm_dbo', 'kunde_versand')", '"ACCOUNT_NO"'),
    ]);
    // The alt schema lands elsewhere.
    expect(column("c4v_crm_alt", "anfrage", "ACCOUNT_NO")).not.toHaveProperty("data_tests");
    // A table of the target's own schema to another without a dbt name.
    expect(column("c4v_bi_mart", "auftrag_stage", "customer_key").data_tests).toEqual([
      relationship("source('c4v_bi_mart', 'dim_kunde')", "customer_key"),
    ]);
  });

  test("exposures: by report, the KPIs' dbt models, dashboard or analysis, prefixed", () => {
    const exposures = read(text).exposures as Record<string, unknown>[];
    // Not the report without KPIs; the local workbook's report is an analysis.
    expect(exposures).toEqual([
      {
        name: "c4v_liste",
        label: "Auftragsliste",
        type: "analysis",
        owner: { name: "Vertrieb" },
        description: "Shows Auftragswert.",
        depends_on: ["ref('fct_order')"],
        config: { meta: { c4v_key: "report:liste", owner: "org:vertrieb" } },
      },
      {
        name: "c4v_wochenbericht",
        label: "Wochenbericht Aufträge",
        type: "dashboard",
        owner: { name: "Vertrieb" },
        // Read back, the description still holds the escape dbt's Jinja renders to the text.
        description:
          "Die Aufträge {{ '{{' }} der }} Woche. Shows Auftragswert. Also called: Auftragsreport.",
        url: "https://bi.example/auftraege",
        depends_on: ["ref('fct_order')"],
        config: { meta: { c4v_key: "report:wochenbericht", owner: "org:vertrieb" } },
      },
    ]);
    const acme = read(exportDbt(fixture, { system: "element:bi", locale: "en", prefix: "acme_" }));
    expect((acme.exposures as { name: string }[]).map((entry) => entry.name)).toEqual([
      "acme_liste",
      "acme_wochenbericht",
    ]);
    // With the shop as the target, its DWH table is its dbt model, which both reports reach.
    const shop = read(exportDbt(fixture, { system: "element:shop", locale: "en" }));
    expect((shop.exposures as { depends_on: string[] }[]).map((e) => e.depends_on)).toEqual([
      ["ref('fct_shop')"],
      ["ref('fct_shop')"],
    ]);
  });

  test("an unknown target or a prefix that is no name start throws", () => {
    expect(() => exportDbt(fixture, { system: "element:nichts", locale: "en" })).toThrow(
      RangeError,
    );
    expect(() => exportDbt(fixture, { system: "element:shop.db", locale: "en" })).toThrow(
      RangeError,
    );
    expect(() => exportDbt(fixture, { system: "element:bi", locale: "en", prefix: "1x" })).toThrow(
      RangeError,
    );
    expect(() => exportDbt(fixture, { system: "element:bi", locale: "en", prefix: "a-b" })).toThrow(
      RangeError,
    );
    // The CLI's check before it compiles is the same rule.
    for (const good of ["", "c4v_", "_x", "Acme9_"]) expect(isDbtPrefix(good), good).toBe(true);
    for (const bad of ["1x", "a-b", "ä_", " c4v_", "c4v_\n"])
      expect(isDbtPrefix(bad), bad).toBe(false);
  });
});

describe("a dbt name on a source table", () => {
  test("is meaningless (C4V-SRC-017): the target's operational table stays a source, never ref()'d", async () => {
    const files = new Map(FIXTURE);
    const path = "catalog/schemas/ops.c4v";
    files.set(
      path,
      `schema bi_ops "ops" {
  system bi.dwh
  landing "BIDW" "raw_ops"
  table vorgang "OPS_CASES" {
    dbt "fct_ops"
    column nummer "CASE_NO" { key }
  }
}
`,
    );
    const { model } = await compile(files);
    const text = exportDbt(model, { system: "element:bi", locale: "en", commit: COMMIT });
    expect(text).not.toContain("ref('fct_ops')");
    const names = ((read(text).sources ?? []) as { name: string; tables?: { name: string }[] }[])
      .flatMap((entry) => entry.tables ?? [])
      .map((entry) => entry.name);
    expect(names).toContain("vorgang");
  });
});
