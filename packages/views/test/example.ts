/**
 * examples/muster-fertigung as a hand-built model (what the engine will compile from it), the
 * expected diagnostics of its README, and the BPMN step order of order-to-cash.bpmn (what
 * `bpmn` computes). The o2c steps carry the names of their BPMN flow nodes, as the engine fills
 * them in. Attributes, properties, URLs and descriptions are left out where no view
 * shows them; the capabilities' `criticality` and the ERP's `lifecycle` and `contract_end` are
 * kept (the heatmap's colour-by properties).
 */

import type { CompanyModel, Diagnostic, ModelElement, StepSequences } from "@c4visual/model";
import {
  actor,
  asset,
  capability,
  column,
  company,
  component,
  container,
  department,
  field,
  finding,
  group,
  iface,
  masterData,
  measure,
  model,
  module,
  process,
  report,
  role,
  schema,
  site,
  system,
  table,
  transactionData,
  withScales,
  zone,
} from "./builders";

export function exampleElements(): ModelElement[] {
  return [
    // catalog/organization.c4v
    company("muster", { name: "Muster Fertigung GmbH" }),
    site("werk_a", { name: "Werk A", properties: { code: "1000" } }),
    site("werk_b", { name: "Werk B", properties: { code: "2000" } }),

    // catalog/capabilities.c4v
    capability("vertrieb_service", { name: "Vertrieb & Service" }),
    capability("kundenbetreuung", { name: "Kundenbetreuung", parent: "vertrieb_service" }),
    capability("angebotserstellung", { name: "Angebotserstellung", parent: "vertrieb_service" }),
    capability("auftragsabwicklung", {
      name: "Auftragsabwicklung",
      parent: "vertrieb_service",
      properties: { criticality: "hoch" },
    }),
    capability("ersatzteilverkauf", {
      name: "Ersatzteilverkauf",
      parent: "vertrieb_service",
      properties: { criticality: "mittel" },
    }),
    capability("entwicklung", { name: "Entwicklung & Konstruktion" }),
    capability("produktentwicklung", { name: "Produktentwicklung", parent: "entwicklung" }),
    capability("aenderungswesen", { name: "Änderungswesen", parent: "entwicklung" }),
    capability("supply_chain", { name: "Supply Chain" }),
    capability("beschaffung", { name: "Beschaffung", parent: "supply_chain" }),
    capability("bestandsfuehrung", {
      name: "Bestandsführung",
      parent: "supply_chain",
      properties: { criticality: "mittel" },
    }),
    capability("versandabwicklung", { name: "Versandabwicklung", parent: "supply_chain" }),
    capability("fertigung", { name: "Produktion" }),
    capability("produktionsplanung", { name: "Produktionsplanung", parent: "fertigung" }),
    capability("fertigungssteuerung", {
      name: "Fertigungssteuerung",
      parent: "fertigung",
      properties: { criticality: "hoch" },
    }),
    capability("bde_mde", { name: "Betriebs- und Maschinendatenerfassung", parent: "fertigung" }),
    capability("qualitaetspruefung", {
      name: "Qualitätsprüfung",
      parent: "fertigung",
      properties: { criticality: "hoch" },
    }),
    capability("finanzen_verwaltung", { name: "Finanzen & Verwaltung" }),
    capability("finanzbuchhaltung", { name: "Finanzbuchhaltung", parent: "finanzen_verwaltung" }),
    capability("archivierung", {
      name: "Dokumentenarchivierung",
      parent: "finanzen_verwaltung",
      properties: { criticality: "niedrig" },
    }),

    // catalog/actors.c4v
    actor("kunde", { name: "Kunde", uses: ["webshop"] }),
    actor("lieferant", { name: "Lieferant" }),
    actor("spediteur", { name: "Spediteur", uses: ["speditionsportal"] }),

    // catalog/systems.c4v
    system("erp", {
      name: "ERP",
      category: "erp",
      vendor: "Beispiel ERP AG",
      owner: "it",
      level: 4,
      sites: ["werk_a", "werk_b"],
      tags: ["geschäftskritisch"],
      properties: { lifecycle: "active", contract_end: "2028-12-31" },
      relationships: [{ source: "app", target: "db", label: "liest und schreibt" }],
    }),
    module("erp.vertrieb", { name: "Vertrieb", supports: ["auftragsabwicklung"] }),
    module("erp.einkauf", {
      name: "Einkauf & Materialwirtschaft",
      supports: ["beschaffung", "bestandsfuehrung"],
    }),
    module("erp.pps", { name: "Produktionsplanung (PPS)", supports: ["produktionsplanung"] }),
    module("erp.fibu", { name: "Finanzbuchhaltung", supports: ["finanzbuchhaltung"] }),
    container("erp.app", { name: "ERP-Applikationsserver", technology: "Java, On-Premises" }),
    component("erp.app.api", { name: "REST-API", technology: "JSON über HTTPS" }),
    container("erp.db", { name: "ERP-Datenbank", technology: "Microsoft SQL Server" }),
    system("crm", {
      name: "CRM",
      category: "crm",
      owner: "vertrieb",
      level: 4,
      supports: ["kundenbetreuung", "angebotserstellung"],
    }),
    system("plm", {
      name: "PLM",
      category: "plm",
      owner: "konstruktion",
      level: 4,
      supports: ["produktentwicklung", "aenderungswesen"],
    }),
    system("cad", {
      name: "CAD",
      category: "cad",
      owner: "konstruktion",
      level: 4,
      supports: ["produktentwicklung"],
    }),
    system("mes", {
      name: "MES",
      category: "mes",
      owner: "produktion",
      level: 3,
      sites: ["werk_a", "werk_b"],
      supports: ["fertigungssteuerung", "bde_mde"],
    }),
    system("wms", {
      name: "Lagerverwaltung (LVS)",
      category: "wms",
      owner: "logistik",
      level: 3,
      sites: ["werk_a"],
      supports: ["bestandsfuehrung", "versandabwicklung"],
    }),
    system("dms", {
      name: "DMS",
      category: "dms",
      owner: "it",
      level: 4,
      supports: ["archivierung"],
    }),
    system("edi", { name: "EDI-Konverter", category: "edi", owner: "it", level: 4 }),
    system("webshop", {
      name: "Ersatzteil-Webshop",
      category: "ecommerce",
      owner: "vertrieb",
      level: 4,
      supports: ["ersatzteilverkauf"],
    }),
    system("speditionsportal", { name: "Speditionsportal", category: "logistics", external: true }),

    // catalog/masterdata.c4v
    masterData("material", {
      name: "Materialstamm",
      owner: "produktion",
      consumers: ["mes", "wms", "webshop"],
    }),
    group("material.konstruktion", {
      name: "Konstruktionsdaten",
      leading: "plm",
      maintainedBy: ["konstruktion"],
      consumers: ["erp"],
    }),
    group("material.dispo", {
      name: "Dispositionsdaten",
      leading: "erp",
      maintainedBy: ["produktion"],
    }),
    group("material.einkauf", { name: "Einkaufsdaten", leading: "erp", maintainedBy: ["einkauf"] }),
    group("material.vertrieb", {
      name: "Vertriebsdaten",
      leading: "erp",
      maintainedBy: ["vertrieb"],
    }),
    masterData("stueckliste", { name: "Stückliste", owner: "konstruktion", consumers: ["mes"] }),
    group("stueckliste.konstruktion", {
      name: "Konstruktionsstückliste",
      leading: "plm",
      maintainedBy: ["konstruktion"],
      consumers: ["erp"],
    }),
    group("stueckliste.fertigung", {
      name: "Fertigungsstückliste",
      leading: "erp",
      maintainedBy: ["produktion"],
    }),
    masterData("arbeitsplan", {
      name: "Arbeitsplan",
      leading: "erp",
      maintainedBy: ["produktion"],
      consumers: ["mes"],
    }),
    masterData("kunde", {
      name: "Kundenstamm",
      owner: "vertrieb",
      consumers: ["webshop"],
      aliases: ["Debitor", "Customer"],
    }),
    group("kunde.kontakt", {
      name: "Kontakt- und Vertriebsdaten",
      leading: "crm",
      maintainedBy: ["vertrieb"],
      consumers: ["erp"],
    }),
    field("kunde.nummer", {
      name: "Kundennummer",
      description: "Eindeutige Nummer des Kunden, vom CRM vergeben.",
      group: "kontakt",
      aliases: ["Debitorennummer"],
      key: true,
      type: "text",
    }),
    field("kunde.branche", {
      name: "Branche",
      group: "kontakt",
      type: "code",
      values: [
        { code: "MB", label: "Maschinenbau" },
        { code: "AU", label: "Automotive" },
        { code: "SO" },
      ],
    }),
    group("kunde.kaufmaennisch", {
      name: "Kaufmännische Daten",
      leading: "erp",
      maintainedBy: ["vertrieb"],
      consumers: ["crm"],
    }),
    masterData("lieferant", {
      name: "Lieferantenstamm",
      leading: "erp",
      maintainedBy: ["einkauf"],
      consumers: ["dms"],
    }),
    transactionData("angebot", { name: "Angebot", origin: "crm" }),
    transactionData("kundenauftrag", { name: "Kundenauftrag", origin: "erp" }),
    transactionData("bestellung", { name: "Bestellung", origin: "erp" }),
    transactionData("fertigungsauftrag", { name: "Fertigungsauftrag", origin: "erp" }),
    transactionData("rueckmeldung", { name: "Rückmeldung", origin: "mes" }),
    transactionData("maschinendaten", { name: "Maschinendaten" }),
    transactionData("wareneingang", { name: "Wareneingang", origin: "wms" }),
    transactionData("lieferschein", { name: "Lieferschein", origin: "wms" }),
    transactionData("rechnung", {
      name: "Ausgangsrechnung",
      origin: "erp",
      aliases: ["Faktura"],
      grain: "Eine Ausgangsrechnung",
    }),
    field("rechnung.nummer", { name: "Rechnungsnummer", key: true }),
    field("rechnung.datum", {
      name: "Rechnungsdatum",
      type: "date",
      caveats: ["Bei Sammelrechnungen das Datum der letzten Lieferung."],
    }),
    field("rechnung.kunde", { name: "Rechnungsempfänger", references: "kunde" }),
    field("rechnung.auftrag", { name: "Kundenauftrag", references: "kundenauftrag" }),
    field("rechnung.werk", { name: "Lieferwerk", type: "site" }),
    field("rechnung.nettowert", { name: "Nettowert", type: "amount", unitField: "waehrung" }),
    field("rechnung.waehrung", { name: "Währung", type: "code" }),
    field("rechnung.gewicht", { name: "Bruttogewicht", type: "quantity", unit: "kg" }),
    transactionData("rechnungsposition", {
      name: "Rechnungsposition",
      partOf: "rechnung",
      grain: "Eine Zeile je Rechnungsposition",
    }),
    field("rechnungsposition.position", { name: "Position", key: true }),
    field("rechnungsposition.material", { name: "Artikel", references: "material" }),
    field("rechnungsposition.menge", {
      name: "Menge",
      type: "quantity",
      unitField: "mengeneinheit",
    }),
    field("rechnungsposition.mengeneinheit", { name: "Mengeneinheit", type: "code" }),
    field("rechnungsposition.nettowert", {
      name: "Nettowert",
      type: "amount",
      unitField: "rechnung.waehrung",
    }),
    transactionData("lagerbestand", {
      name: "Lagerbestand",
      snapshot: "periodic",
      grain: "Bestand je Material und Monatsende",
    }),
    field("lagerbestand.stichtag", { name: "Stichtag", key: true, type: "date" }),
    field("lagerbestand.material", { name: "Artikel", key: true, references: "material" }),
    field("lagerbestand.menge", { name: "Bestandsmenge", type: "quantity", unit: "Stück" }),
    transactionData("eingangsrechnung", { name: "Eingangsrechnung", origin: "erp" }),

    // catalog/interfaces.c4v
    iface("crm_erp_kunde", "crm", "erp", {
      name: "Kundenkontaktdaten",
      protocol: "rest",
      format: "json",
      trigger: "event",
      carries: ["kunde.kontakt"],
      owner: "it",
    }),
    iface("erp_crm_kunde", "erp", "crm", {
      name: "Kaufmännische Kundendaten",
      protocol: "rest",
      format: "json",
      trigger: { schedule: "nächtlich" },
      carries: ["kunde.kaufmaennisch"],
      owner: "it",
    }),
    iface("plm_erp_freigabe", "plm", "erp", {
      name: "Material- und Stücklistenfreigabe",
      protocol: "file",
      format: "xml",
      trigger: "event",
      carries: ["material.konstruktion", "stueckliste.konstruktion"],
      owner: "it",
    }),
    iface("cad_plm", "cad", "plm", {
      name: "CAD-Integration",
      bidirectional: true,
      protocol: "other",
      trigger: "ondemand",
      carries: ["stueckliste.konstruktion"],
      owner: "konstruktion",
    }),
    iface("erp_mes_fa", "erp", "mes", {
      name: "Fertigungsaufträge",
      protocol: "rest",
      format: "json",
      trigger: { schedule: "alle 15 Minuten" },
      carries: ["fertigungsauftrag", "material", "arbeitsplan", "stueckliste.fertigung"],
      owner: "it",
    }),
    iface("mes_erp_rm", "mes", "erp", {
      name: "Rückmeldungen",
      protocol: "rest",
      format: "json",
      trigger: "event",
      carries: ["rueckmeldung"],
      owner: "it",
    }),
    iface("erp_wms", "erp", "wms", {
      name: "Lageraufträge",
      protocol: "db",
      trigger: "event",
      carries: ["kundenauftrag", "bestellung", "material"],
      owner: "it",
    }),
    iface("wms_erp", "wms", "erp", {
      name: "Warenbewegungen",
      protocol: "db",
      trigger: "event",
      carries: ["lieferschein", "wareneingang"],
      owner: "it",
    }),
    iface("erp_edi_bestellung", "erp", "edi", {
      name: "Bestellungen",
      protocol: "file",
      format: "xml",
      trigger: "event",
      carries: ["bestellung"],
      owner: "it",
    }),
    iface("edi_lieferant_bestellung", "edi", "lieferant", {
      name: "Bestellungen (EDIFACT ORDERS)",
      protocol: "as2",
      format: "edifact",
      trigger: "event",
      carries: ["bestellung"],
      owner: "it",
    }),
    iface("erp_kunde_lieferavis", "erp", "kunde", {
      name: "Lieferavis (EDIFACT DESADV)",
      middleware: "edi",
      protocol: "as2",
      format: "edifact",
      trigger: "event",
      carries: ["lieferschein"],
      owner: "it",
    }),
    iface("wms_spedition", "wms", "speditionsportal", {
      name: "Versandaufträge",
      protocol: "rest",
      format: "json",
      trigger: "event",
      carries: ["lieferschein"],
      owner: "logistik",
    }),
    iface("erp_dms_belege", "erp", "dms", {
      name: "Belegarchivierung",
      protocol: "file",
      format: "pdf",
      trigger: "event",
      carries: ["rechnung", "bestellung", "lieferant"],
      owner: "it",
    }),
    iface("erp_webshop_preise", "erp", "webshop", {
      name: "Artikel und Preise (Excel-Export)",
      protocol: "manual",
      format: "xlsx",
      trigger: "manual",
      carries: ["material.vertrieb"],
      owner: "vertrieb",
    }),

    // catalog/ot.c4v
    zone("ot_werk_a", { name: "Fertigungsnetz Werk A", site: "werk_a", level: 2 }),
    zone("ot_werk_b", { name: "Fertigungsnetz Werk B", site: "werk_b", level: 2 }),
    asset("cnc_01", { name: "5-Achs-Fräszentrum", kind: "machine", zone: "ot_werk_b", level: 1 }),
    asset("cnc_02", { name: "Drehzentrum", kind: "machine", zone: "ot_werk_b", level: 1 }),
    asset("edge_werk_b", { name: "Edge-Gateway Werk B", kind: "gateway", zone: "ot_werk_b" }),
    asset("bde_werk_a", { name: "BDE-Terminals Montage", kind: "terminal", zone: "ot_werk_a" }),
    asset("sps_montage", { name: "SPS Montagelinie", kind: "plc", zone: "ot_werk_a", level: 1 }),
    iface("cnc_01_edge", "cnc_01", "edge_werk_b", {
      name: "Maschinendaten",
      protocol: "opcua",
      trigger: "event",
      carries: ["maschinendaten"],
    }),
    iface("cnc_02_edge", "cnc_02", "edge_werk_b", {
      name: "Maschinendaten",
      protocol: "opcua",
      trigger: "event",
      carries: ["maschinendaten"],
    }),
    iface("edge_mes", "edge_werk_b", "mes", {
      name: "Maschinendaten",
      protocol: "mqtt",
      format: "json",
      trigger: "event",
      carries: ["maschinendaten"],
      owner: "produktion",
    }),
    iface("bde_mes", "bde_werk_a", "mes", {
      name: "BDE-Buchungen",
      protocol: "rest",
      format: "json",
      trigger: "event",
      carries: ["rueckmeldung"],
      owner: "produktion",
    }),
    iface("sps_erp_direkt", "sps_montage", "erp", {
      name: "Stückzahlen (Direktzugriff)",
      protocol: "db",
      trigger: { schedule: "stündlich" },
      carries: ["maschinendaten"],
      owner: "produktion",
    }),

    // catalog/schemas/erp.c4v (spec 1.2)
    schema("erp_dbo", {
      name: "dbo",
      system: "erp.db",
      database: "ERPDB",
      landing: ["BIDW", "raw_erp"],
    }),
    table("erp_dbo.rechnungskopf", { name: "RECHNUNGSKOPF", holds: ["data:rechnung"] }),
    column("erp_dbo.rechnungskopf.nummer", {
      name: "RECHNUNG_NR",
      key: true,
      datatype: "NVARCHAR(10)",
      maps: ["field:rechnung.nummer"],
    }),
    column("erp_dbo.rechnungskopf.datum", {
      name: "RECHNUNGSDATUM",
      datatype: "DATE",
      maps: ["field:rechnung.datum"],
    }),
    column("erp_dbo.rechnungskopf.kunde", {
      name: "KUNDEN_NR",
      datatype: "NVARCHAR(10)",
      maps: ["field:rechnung.kunde"],
    }),
    table("erp_dbo.rechnungsposition", {
      name: "RECHNUNGSPOS",
      holds: ["data:rechnungsposition"],
    }),
    column("erp_dbo.rechnungsposition.rechnung", {
      name: "RECHNUNG_NR",
      key: true,
      maps: ["field:rechnung.nummer"],
    }),
    column("erp_dbo.rechnungsposition.position", {
      name: "POS_NR",
      key: true,
      datatype: "INT",
      maps: ["field:rechnungsposition.position"],
    }),
    column("erp_dbo.rechnungsposition.nettowert", {
      name: "NETTO",
      datatype: "DECIMAL(15,2)",
      maps: ["field:rechnungsposition.nettowert"],
    }),
    table("erp_dbo.kunde", { name: "KUNDE", holds: ["data:kunde"] }),
    column("erp_dbo.kunde.nummer", {
      name: "KUNDEN_NR",
      key: true,
      datatype: "NVARCHAR(10)",
      maps: ["field:kunde.nummer"],
    }),
    column("erp_dbo.kunde.branche", {
      name: "BRANCHE",
      datatype: "NCHAR(2)",
      maps: ["field:kunde.branche"],
    }),
    table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
    column("erp_dbo.werk.werk", { name: "WERK_NR", key: true, datatype: "NCHAR(4)" }),
    column("erp_dbo.werk.name", { name: "WERK_NAME", datatype: "NVARCHAR(40)" }),
    schema("erp_report", {
      name: "report",
      description: "Berichtstabellen der Ausgangsrechnung in der ERP-Datenbank",
      system: "erp.db",
      database: "ERPDB",
      caveats: ["Nächtlich geladen: Buchungen des laufenden Tages stehen nur in dbo."],
    }),
    table("erp_report.umsatz", {
      name: "UMSATZ",
      holds: ["data:rechnungsposition"],
      loadsFrom: ["schema:erp_dbo.rechnungsposition", "schema:erp_dbo.rechnungskopf"],
      dbt: "fct_umsatz",
      caveats: ["Gutschriften sind negative Zeilen."],
    }),
    column("erp_report.umsatz.rechnung", {
      name: "RECHNUNG_NR",
      key: true,
      maps: ["field:rechnung.nummer"],
    }),
    column("erp_report.umsatz.position", {
      name: "POS_NR",
      key: true,
      maps: ["field:rechnungsposition.position"],
    }),
    column("erp_report.umsatz.kunde_key", {
      name: "KUNDE_KEY",
      maps: ["field:rechnung.kunde"],
      references: "schema:erp_report.dim_kunde.kunde_key",
    }),
    column("erp_report.umsatz.datum_key", {
      name: "DATUM_KEY",
      maps: ["field:rechnung.datum"],
      references: "schema:erp_report.dim_datum.datum_key",
    }),
    column("erp_report.umsatz.datum", {
      name: "RECHNUNGSDATUM",
      datatype: "DATE",
      maps: ["field:rechnung.datum"],
    }),
    column("erp_report.umsatz.nettowert", {
      name: "NETTO",
      datatype: "DECIMAL(15,2)",
      maps: ["field:rechnungsposition.nettowert"],
      caveats: ["In der Belegwährung der Rechnung, nicht umgerechnet."],
    }),
    table("erp_report.dim_kunde", {
      name: "DIM_KUNDE",
      holds: ["data:kunde"],
      loadsFrom: ["schema:erp_dbo.kunde", "schema:wms_dbo.kunde"],
      dbt: "dim_kunde",
    }),
    column("erp_report.dim_kunde.kunde_key", {
      name: "KUNDE_KEY",
      key: true,
      surrogate: true,
      datatype: "INT",
    }),
    column("erp_report.dim_kunde.nummer", {
      name: "KUNDEN_NR",
      datatype: "NVARCHAR(10)",
      maps: ["field:kunde.nummer"],
    }),
    column("erp_report.dim_kunde.branche", {
      name: "BRANCHE",
      datatype: "NCHAR(2)",
      maps: ["field:kunde.branche"],
    }),
    column("erp_report.dim_kunde.gueltig_ab", {
      name: "GUELTIG_AB",
      datatype: "DATE",
      history: "from",
    }),
    column("erp_report.dim_kunde.gueltig_bis", {
      name: "GUELTIG_BIS",
      datatype: "DATE",
      history: "to",
    }),
    column("erp_report.dim_kunde.aktuell", {
      name: "AKTUELL",
      datatype: "BIT",
      history: "current",
    }),
    table("erp_report.umsatz_tag", {
      name: "UMSATZ_TAG",
      holds: ["data:rechnung"],
      loadsFrom: ["schema:erp_dbo.rechnungskopf"],
    }),
    column("erp_report.umsatz_tag.datum", {
      name: "RECHNUNGSDATUM",
      key: true,
      datatype: "DATE",
      maps: ["field:rechnung.datum"],
    }),
    column("erp_report.umsatz_tag.kunde_key", {
      name: "KUNDE_KEY",
      key: true,
      maps: ["field:rechnung.kunde"],
      references: "schema:erp_report.dim_kunde.kunde_key",
    }),
    column("erp_report.umsatz_tag.werk", {
      name: "WERK_NR",
      key: true,
      datatype: "NCHAR(4)",
      maps: ["field:rechnung.werk"],
    }),
    column("erp_report.umsatz_tag.nettowert", {
      name: "NETTO",
      datatype: "DECIMAL(15,2)",
      maps: ["field:rechnung.nettowert"],
    }),
    table("erp_report.bestand", { name: "BESTAND", holds: ["data:lagerbestand"] }),
    column("erp_report.bestand.stichtag_key", {
      name: "STICHTAG_KEY",
      key: true,
      maps: ["field:lagerbestand.stichtag"],
      references: "schema:erp_report.dim_datum.datum_key",
    }),
    column("erp_report.bestand.material", {
      name: "MATERIAL_NR",
      key: true,
      datatype: "NVARCHAR(18)",
      maps: ["field:lagerbestand.material"],
    }),
    column("erp_report.bestand.menge", {
      name: "MENGE",
      datatype: "DECIMAL(15,3)",
      maps: ["field:lagerbestand.menge"],
    }),
    table("erp_report.dim_datum", { name: "DIM_DATUM", kind: "date" }),
    column("erp_report.dim_datum.datum_key", {
      name: "DATUM_KEY",
      key: true,
      surrogate: true,
      datatype: "INT",
    }),
    column("erp_report.dim_datum.datum", { name: "KALENDERDATUM", datatype: "DATE" }),

    // catalog/schemas/wms.c4v (spec 1.2)
    schema("wms_dbo", {
      name: "dbo",
      description: "Kundenstamm des Lagerverwaltungssystems",
      system: "wms",
      dialect: "tsql",
    }),
    table("wms_dbo.kunde", { name: "KUNDE", holds: ["data:kunde"] }),
    column("wms_dbo.kunde.id", { name: "EMPFAENGER_ID", key: true, datatype: "INT" }),
    column("wms_dbo.kunde.branche", {
      name: "BRANCHE",
      datatype: "NCHAR(2)",
      maps: ["field:kunde.branche"],
    }),

    // departments/geschaeftsfuehrung, it, konstruktion, logistik
    department("geschaeftsfuehrung", { name: "Geschäftsführung", sites: ["werk_a"] }),
    role("geschaeftsfuehrung.gf", { name: "Geschäftsführer/in", count: 2 }),
    measure("nettoumsatz", "geschaeftsfuehrung", {
      name: "Nettoumsatz",
      description: "Fakturierter Nettowert nach Gutschriften.",
      unit: "EUR",
      direction: "up",
      targetValue: "+5 % gegenüber dem Vorjahr",
      aliases: ["Umsatz", "Net sales"],
      caveats: ["Gutschriften mindern den Monat, in dem sie gebucht werden."],
      questions: ["Wie hoch war der Nettoumsatz im letzten Quartal?"],
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: ["field:rechnung.datum"],
      by: [
        ["field:rechnung.kunde", "field:kunde.branche"],
        ["field:rechnungsposition.material"],
        ["field:rechnung.waehrung"],
      ],
      where: [
        {
          path: ["field:rechnung.kunde", "field:kunde.branche"],
          operator: "notIn",
          values: ["SO"],
        },
      ],
    }),
    measure("gutschriftenquote", "geschaeftsfuehrung", {
      name: "Gutschriftenquote",
      description: "Anteil der Gutschriften am Umsatz.",
      unit: "%",
      direction: "down",
      formula: {
        operands: [
          {
            operands: [{ measure: "measure:umsatz" }, { measure: "measure:nettoumsatz" }],
            operators: ["-"],
          },
          { measure: "measure:umsatz" },
          { number: "100" },
        ],
        operators: ["/", "*"],
      },
    }),
    report("monatsbericht", "geschaeftsfuehrung", {
      name: "Monatsbericht Geschäftsführung",
      description: "Umsatz des Vormonats für die Geschäftsführung und den Vertrieb.",
      system: "erp",
      measures: ["nettoumsatz", "umsatz"],
      recipients: ["role:geschaeftsfuehrung.gf", "org:vertrieb"],
      trigger: { schedule: "monatlich, 3. Werktag" },
    }),
    department("it", { name: "IT", partOf: "geschaeftsfuehrung", sites: ["werk_a"] }),
    role("it.administrator", { name: "IT-Administrator/in", count: 4 }),
    department("konstruktion", {
      name: "Konstruktion",
      partOf: "geschaeftsfuehrung",
      sites: ["werk_a"],
    }),
    role("konstruktion.konstrukteur", {
      name: "Konstrukteur/in",
      count: 25,
      uses: ["cad", "plm"],
    }),
    department("logistik", { name: "Logistik", partOf: "geschaeftsfuehrung", sites: ["werk_a"] }),
    role("logistik.lager", { name: "Lagermitarbeiter/in", count: 15, uses: ["wms"] }),
    role("logistik.versand", {
      name: "Versandmitarbeiter/in",
      count: 8,
      uses: ["wms", "speditionsportal"],
    }),
    // Its `time` is the compiled default: the snapshot's only date field.
    measure("bestandsmenge", "logistik", {
      name: "Lagerbestand",
      description: "Bestandsmenge aller Artikel am Monatsende.",
      unit: "Stück",
      from: "field:lagerbestand.menge",
      aggregation: "sum",
      time: ["field:lagerbestand.stichtag"],
      overTime: "last",
    }),

    // departments/einkauf
    department("einkauf", {
      name: "Einkauf",
      partOf: "geschaeftsfuehrung",
      sites: ["werk_a", "werk_b"],
    }),
    role("einkauf.einkaeufer", {
      name: "Einkäufer/in",
      count: 6,
      uses: ["erp.einkauf", "dms", "einkauf.lieferantenbewertung"],
    }),
    system("einkauf.lieferantenbewertung", {
      name: "Lieferantenbewertung.xlsx",
      category: "spreadsheet",
      local: true,
    }),
    iface("einkauf.erp_bewertung", "erp", "einkauf.lieferantenbewertung", {
      name: "Umsätze je Lieferant",
      protocol: "manual",
      format: "xlsx",
      trigger: "manual",
      carries: ["lieferant"],
      local: true,
    }),
    process("p2p", {
      name: "Procure-to-Pay",
      department: "einkauf",
      category: "core",
      capabilities: ["beschaffung"],
      properties: { review_status: "in_review" },
      steps: [
        {
          id: "bedarf",
          name: "Bedarf ermitteln",
          system: "erp.pps",
          reads: ["material"],
          role: "einkauf.einkaeufer",
        },
        {
          id: "bestellen",
          name: "Bestellung anlegen",
          system: "erp.einkauf",
          reads: ["lieferant", "material"],
          writes: ["bestellung"],
          role: "einkauf.einkaeufer",
        },
        {
          id: "freigabe",
          name: "Bestellung freigeben (Unterschrift)",
          manual: true,
          role: "einkauf.einkaeufer",
        },
        {
          id: "versenden",
          name: "Bestellung an Lieferanten senden",
          system: "edi",
          reads: ["bestellung"],
          via: ["erp_edi_bestellung", "edi_lieferant_bestellung"],
        },
        {
          id: "wareneingang",
          name: "Wareneingang buchen",
          system: "wms",
          reads: ["bestellung"],
          writes: ["wareneingang"],
          role: "logistik.lager",
        },
        {
          id: "rechnungspruefung",
          name: "Rechnung prüfen und buchen",
          system: "erp.fibu",
          reads: ["wareneingang", "bestellung"],
          writes: ["eingangsrechnung"],
          role: "einkauf.einkaeufer",
        },
      ],
    }),

    // departments/produktion
    department("produktion", {
      name: "Produktion",
      partOf: "geschaeftsfuehrung",
      sites: ["werk_a", "werk_b"],
    }),
    role("produktion.fertigungsplaner", {
      name: "Fertigungsplaner/in",
      count: 4,
      uses: ["erp.pps", "mes", "produktion.schichtplan"],
    }),
    role("produktion.maschinenbediener", {
      name: "Maschinenbediener/in",
      count: 140,
      uses: ["mes", "bde_werk_a"],
    }),
    system("produktion.schichtplan", {
      name: "Schichtplan.xlsx",
      category: "spreadsheet",
      local: true,
    }),
    process("plan_to_produce", {
      name: "Plan-to-Produce",
      department: "produktion",
      category: "core",
      capabilities: ["produktionsplanung", "fertigungssteuerung", "bde_mde"],
      properties: { review_status: "draft" },
      steps: [
        {
          id: "planen",
          name: "Fertigungsauftrag einplanen",
          system: "erp.pps",
          reads: ["material", "arbeitsplan", "stueckliste"],
          writes: ["fertigungsauftrag"],
          role: "produktion.fertigungsplaner",
        },
        {
          id: "feinplanung",
          name: "Feinplanung und Reihenfolge",
          system: "mes",
          reads: ["fertigungsauftrag"],
          role: "produktion.fertigungsplaner",
        },
        {
          id: "fertigen",
          name: "Fertigen und Rückmelden",
          system: "mes",
          writes: ["rueckmeldung"],
          via: ["edge_mes", "bde_mes"],
          role: "produktion.maschinenbediener",
        },
        {
          id: "abschliessen",
          name: "Auftrag im ERP abschließen",
          system: "erp.pps",
          reads: ["rueckmeldung"],
          role: "produktion.fertigungsplaner",
        },
      ],
    }),
    report("schichtbericht", "produktion", {
      name: "Schichtbericht",
      system: "produktion.schichtplan",
      recipients: ["role:produktion.fertigungsplaner", "org:geschaeftsfuehrung"],
      trigger: { schedule: "wöchentlich" },
    }),

    // departments/vertrieb
    department("vertrieb", {
      name: "Vertrieb",
      partOf: "geschaeftsfuehrung",
      sites: ["werk_a"],
      uses: [{ target: "dms", purpose: "Angebote und Auftragsbestätigungen ablegen" }],
    }),
    role("vertrieb.aussendienst", { name: "Außendienst", count: 10, uses: ["crm"] }),
    measure("umsatz", "vertrieb", { name: "Umsatz" }),
    role("vertrieb.innendienst", {
      name: "Vertriebsinnendienst",
      count: 12,
      uses: ["crm", "erp.vertrieb", "erp.fibu", "dms"],
    }),
    process("o2c", {
      name: "Order-to-Cash",
      department: "vertrieb",
      category: "core",
      bpmn: "departments/vertrieb/processes/order-to-cash.bpmn",
      capabilities: ["angebotserstellung", "auftragsabwicklung", "versandabwicklung"],
      properties: { review_status: "approved" },
      lanes: [
        { id: "Lane_Innendienst", role: "vertrieb.innendienst" },
        { id: "Lane_Versand", role: "logistik.versand" },
      ],
      steps: [
        {
          id: "Task_Angebot",
          name: "Angebot erstellen",
          system: "crm",
          reads: ["kunde"],
          writes: ["angebot"],
        },
        {
          id: "Task_Auftrag",
          name: "Auftrag erfassen",
          system: "erp.vertrieb",
          reads: ["angebot", "kunde"],
          writes: ["kundenauftrag"],
        },
        {
          id: "Task_Auftragsbestaetigung",
          name: "Auftragsbestätigung senden",
          system: "erp.vertrieb",
          reads: ["kundenauftrag"],
        },
        {
          id: "Task_Kommissionieren",
          name: "Kommissionieren",
          system: "wms",
          reads: ["kundenauftrag"],
          writes: ["lieferschein"],
        },
        {
          id: "Task_Versand",
          name: "Versand an Spediteur übergeben",
          system: "wms",
          reads: ["lieferschein"],
          via: ["wms_spedition"],
        },
        {
          id: "Task_Rechnung",
          name: "Rechnung stellen",
          system: "erp.fibu",
          reads: ["lieferschein", "kundenauftrag"],
          writes: ["rechnung"],
          via: ["erp_dms_belege"],
        },
      ],
    }),
    // The archived process (`lifecycle "end_of_life"`, spec 1.3, #272): in the model, left out of
    // the process list, the map, the hand-offs and the matrix.
    process("auftrag_fax", {
      name: "Auftragsannahme per Fax",
      department: "vertrieb",
      category: "core",
      properties: { lifecycle: "end_of_life", lifecycle_until: "2025-12-31" },
      steps: [
        {
          id: "fax_abgleichen",
          name: "Fax mit dem Auftrag abgleichen",
          manual: true,
          reads: ["kundenauftrag"],
        },
      ],
    }),
  ];
}

/**
 * What `bpmn` computes from departments/vertrieb/processes/order-to-cash.bpmn: every flow node in
 * sequence-flow order (`stepOrder`) and the lane of each (`flowNodeRef`).
 */
export function exampleStepSequences(): StepSequences {
  const innendienst = "Lane_Innendienst";
  const versand = "Lane_Versand";
  return {
    "process:o2c": {
      order: [
        "StartEvent_Anfrage",
        "Task_Angebot",
        "Task_Auftrag",
        "Task_Auftragsbestaetigung",
        "Task_Kommissionieren",
        "Task_Versand",
        "Task_Rechnung",
        "EndEvent_Abgeschlossen",
      ],
      lanes: {
        StartEvent_Anfrage: innendienst,
        Task_Angebot: innendienst,
        Task_Auftrag: innendienst,
        Task_Auftragsbestaetigung: innendienst,
        Task_Kommissionieren: versand,
        Task_Versand: versand,
        Task_Rechnung: innendienst,
        EndEvent_Abgeschlossen: innendienst,
      },
    },
  };
}

export function exampleModel(): CompanyModel {
  // catalog/capabilities.c4v: `propertyScale criticality "niedrig", "mittel", "hoch"`.
  return withScales(model(...exampleElements()), { criticality: ["niedrig", "mittel", "hoch"] });
}

/**
 * The README's expected diagnostics without the four that need the value stream, which this model leaves
 * out (C4V-VS-005, C4V-VS-010 and twice C4V-DOC-006): 0 errors, 15 of the 17 warnings, 11 of the 13
 * infos, with the params the rules
 * of `model` produce (`test/example.test.ts` checks them against `runRules`).
 */
export function exampleDiagnostics(): Diagnostic[] {
  return [
    finding("C4V-PR-003", "warning", "process:o2c", {
      process: "process:o2c",
      data: "data:angebot",
      fromStep: "Task_Angebot",
      fromSystem: "element:crm",
      toStep: "Task_Auftrag",
      toSystem: "element:erp",
    }),
    finding("C4V-MD-003", "warning", "data:kunde", {
      data: "data:kunde",
      consumer: "element:webshop",
    }),
    finding("C4V-OT-001", "warning", "interface:sps_erp_direkt", {
      interface: "interface:sps_erp_direkt",
      element: "element:sps_montage",
      level: 1,
      system: "element:erp",
    }),
    finding("C4V-LOC-001", "warning", "element:einkauf.lieferantenbewertung", {
      element: "element:einkauf.lieferantenbewertung",
      department: "org:einkauf",
    }),
    finding("C4V-LOC-001", "warning", "interface:einkauf.erp_bewertung", {
      element: "interface:einkauf.erp_bewertung",
      department: "org:einkauf",
    }),
    finding("C4V-LOC-001", "warning", "element:produktion.schichtplan", {
      element: "element:produktion.schichtplan",
      department: "org:produktion",
    }),
    finding("C4V-KPI-001", "warning", "measure:umsatz", { measure: "measure:umsatz" }),
    finding("C4V-KPI-008", "warning", "measure:nettoumsatz", {
      measure: "measure:nettoumsatz",
      name: "Umsatz",
      otherMeasure: "measure:umsatz",
      otherDepartment: "org:vertrieb",
    }),
    finding("C4V-KPI-008", "warning", "measure:umsatz", {
      measure: "measure:umsatz",
      name: "Umsatz",
      otherMeasure: "measure:nettoumsatz",
      otherDepartment: "org:geschaeftsfuehrung",
    }),
    finding("C4V-IF-002", "info", "interface:erp_webshop_preise", {
      interface: "interface:erp_webshop_preise",
    }),
    finding("C4V-IF-002", "info", "interface:einkauf.erp_bewertung", {
      interface: "interface:einkauf.erp_bewertung",
    }),
    finding("C4V-CAP-001", "info", "capability:qualitaetspruefung", {
      capability: "capability:qualitaetspruefung",
    }),
    finding("C4V-KPI-002", "info", "measure:umsatz", { measure: "measure:umsatz" }),
    finding("C4V-KPI-010", "info", "report:schichtbericht", {
      report: "report:schichtbericht",
      system: "element:produktion.schichtplan",
    }),
    finding("C4V-SRC-001", "warning", "schema:wms_dbo.kunde", {
      table: "schema:wms_dbo.kunde",
      data: "data:kunde.kontakt",
      system: "element:wms",
    }),
    finding("C4V-SRC-003", "warning", "schema:erp_report.dim_kunde", {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde.kontakt",
      system: "element:wms",
    }),
    finding("C4V-SRC-004", "warning", "schema:erp_report.dim_kunde", {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde",
      fields: ["field:kunde.nummer"],
    }),
    finding("C4V-SRC-005", "warning", "schema:erp_report.dim_kunde", {
      table: "schema:erp_report.dim_kunde",
      from: "schema:wms_dbo.kunde",
      data: "data:kunde.kontakt",
      fromSystem: "element:wms",
      toSystem: "element:erp",
    }),
    finding("C4V-SRC-016", "warning", "schema:erp_report.dim_kunde.branche", {
      column: "schema:erp_report.dim_kunde.branche",
      field: "field:kunde.branche",
      columns: ["schema:erp_dbo.kunde.branche", "schema:wms_dbo.kunde.branche"],
    }),
    finding("C4V-SRC-011", "warning", "schema:erp_report.bestand", {
      table: "schema:erp_report.bestand",
      measure: "measure:bestandsmenge",
      field: "field:lagerbestand.stichtag",
    }),
    finding("C4V-SRC-009", "info", "data:rechnung", {
      data: "data:rechnung",
      field: "field:rechnung.waehrung",
      measure: "measure:nettoumsatz",
    }),
    finding("C4V-SRC-009", "info", "data:rechnungsposition", {
      data: "data:rechnungsposition",
      field: "field:rechnungsposition.material",
      measure: "measure:nettoumsatz",
    }),
    finding("C4V-SRC-003", "info", "schema:erp_report.dim_kunde", {
      table: "schema:erp_report.dim_kunde",
      from: "schema:erp_dbo.kunde",
      data: "data:kunde.kontakt",
      system: "element:erp",
    }),
    finding("C4V-SRC-007", "info", "schema:erp_report.umsatz_tag", {
      table: "schema:erp_report.umsatz_tag",
      data: "data:rechnung",
      fields: ["field:rechnung.nummer"],
    }),
    finding("C4V-SRC-010", "info", "schema:erp_report.umsatz", {
      table: "schema:erp_report.umsatz",
      data: "data:rechnungsposition",
      role: "rechnung.werk",
    }),
    finding("C4V-SRC-010", "info", "schema:erp_report.umsatz", {
      table: "schema:erp_report.umsatz",
      data: "data:rechnungsposition",
      role: "rechnungsposition.material",
    }),
  ];
}
