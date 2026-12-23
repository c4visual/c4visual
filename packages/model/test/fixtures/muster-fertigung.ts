/**
 * `examples/muster-fertigung` rebuilt by hand with the test builders, as far as the process,
 * capability and OT analyses need it: systems and parts, Stammdaten, transaction data, every
 * interface, capabilities, zones, assets, roles and the four active processes. Line numbers follow
 * the example files. Keep it in sync when the example changes; the engine's golden test checks the
 * real files.
 */

import type { CompanyModel, StepSequence } from "@c4visual/model";
import {
  actor,
  asset,
  capability,
  company,
  component,
  container,
  department,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  role,
  site,
  system,
  transactionData,
  zone,
} from "../builders";

/** BPMN order of `processes/order-to-cash.bpmn` (sequence flows from the start event). */
export const O2C_SEQUENCE: StepSequence = {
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
    StartEvent_Anfrage: "Lane_Innendienst",
    Task_Angebot: "Lane_Innendienst",
    Task_Auftrag: "Lane_Innendienst",
    Task_Auftragsbestaetigung: "Lane_Innendienst",
    Task_Rechnung: "Lane_Innendienst",
    EndEvent_Abgeschlossen: "Lane_Innendienst",
    Task_Kommissionieren: "Lane_Versand",
    Task_Versand: "Lane_Versand",
  },
};

export function musterMaschinenbau(): CompanyModel {
  return model(organization(), actors(), systems(), data(), interfaces(), capabilities(), ot(), [
    ...vertrieb(),
    ...einkauf(),
    ...produktion(),
    ...logistik(),
  ]);
}

function organization() {
  return [
    company("muster", { name: "Muster Fertigung GmbH" }),
    site("werk_a", { name: "Werk A" }),
    site("werk_b", { name: "Werk B" }),
    department("geschaeftsfuehrung", { name: "Geschäftsführung" }),
    department("it", { name: "IT", partOf: "geschaeftsfuehrung" }),
    department("konstruktion", { name: "Konstruktion", partOf: "geschaeftsfuehrung" }),
  ];
}

function actors() {
  const file = "catalog/actors.c4v";
  return [
    actor("kunde", { file, line: 3, uses: ["webshop"] }),
    actor("lieferant", { file, line: 8 }),
    actor("spediteur", { file, line: 12, uses: ["speditionsportal"] }),
  ];
}

function systems() {
  return [
    system("erp", {
      line: 3,
      category: "erp",
      owner: "it",
      level: 4,
      sites: ["werk_a", "werk_b"],
      relationships: [{ source: "app", target: "db", label: "liest und schreibt", line: 40 }],
    }),
    module("erp.vertrieb", { line: 18, supports: ["auftragsabwicklung"] }),
    module("erp.einkauf", { line: 21, supports: ["beschaffung", "bestandsfuehrung"] }),
    module("erp.pps", { line: 24, supports: ["produktionsplanung"] }),
    module("erp.fibu", { line: 27, supports: ["finanzbuchhaltung"] }),
    container("erp.app", { line: 32, technology: "Java, On-Premises" }),
    component("erp.app.api", { line: 34, technology: "JSON über HTTPS" }),
    container("erp.db", { line: 38, technology: "Microsoft SQL Server" }),
    system("crm", {
      line: 43,
      category: "crm",
      owner: "vertrieb",
      level: 4,
      supports: ["kundenbetreuung", "angebotserstellung"],
    }),
    system("plm", {
      line: 52,
      category: "plm",
      owner: "konstruktion",
      level: 4,
      supports: ["produktentwicklung", "aenderungswesen"],
    }),
    system("cad", {
      line: 60,
      category: "cad",
      owner: "konstruktion",
      level: 4,
      supports: ["produktentwicklung"],
    }),
    system("mes", {
      line: 67,
      category: "mes",
      owner: "produktion",
      level: 3,
      sites: ["werk_a", "werk_b"],
      supports: ["fertigungssteuerung", "bde_mde"],
    }),
    system("wms", {
      line: 76,
      category: "wms",
      owner: "logistik",
      level: 3,
      sites: ["werk_a"],
      supports: ["bestandsfuehrung", "versandabwicklung"],
    }),
    system("dms", {
      line: 85,
      category: "dms",
      owner: "it",
      level: 4,
      supports: ["archivierung"],
    }),
    system("edi", { line: 93, category: "edi", owner: "it", level: 4 }),
    system("webshop", {
      line: 100,
      category: "ecommerce",
      owner: "vertrieb",
      level: 4,
      supports: ["ersatzteilverkauf"],
    }),
    system("speditionsportal", { line: 108, external: true, category: "logistics" }),
  ];
}

function data() {
  return [
    masterData("material", {
      line: 4,
      businessKey: "Materialnummer",
      owner: "produktion",
      consumers: ["mes", "wms", "webshop"],
    }),
    group("material.konstruktion", {
      line: 9,
      leading: "plm",
      maintainedBy: ["konstruktion"],
      consumers: ["erp"],
    }),
    group("material.dispo", { line: 15, leading: "erp", maintainedBy: ["produktion"] }),
    group("material.einkauf", { line: 20, leading: "erp", maintainedBy: ["einkauf"] }),
    group("material.vertrieb", { line: 24, leading: "erp", maintainedBy: ["vertrieb"] }),
    masterData("stueckliste", { line: 33, owner: "konstruktion", consumers: ["mes"] }),
    group("stueckliste.konstruktion", {
      line: 37,
      leading: "plm",
      maintainedBy: ["konstruktion"],
      consumers: ["erp"],
    }),
    group("stueckliste.fertigung", { line: 42, leading: "erp", maintainedBy: ["produktion"] }),
    masterData("arbeitsplan", {
      line: 51,
      leading: "erp",
      maintainedBy: ["produktion"],
      consumers: ["mes"],
    }),
    masterData("kunde", { line: 58, owner: "vertrieb", consumers: ["webshop"] }),
    group("kunde.kontakt", {
      line: 62,
      leading: "crm",
      maintainedBy: ["vertrieb"],
      consumers: ["erp"],
    }),
    group("kunde.kaufmaennisch", {
      line: 67,
      leading: "erp",
      maintainedBy: ["vertrieb"],
      consumers: ["crm"],
    }),
    masterData("lieferant", {
      line: 78,
      leading: "erp",
      maintainedBy: ["einkauf"],
      consumers: ["dms"],
    }),
    transactionData("angebot", { line: 85, origin: "crm" }),
    transactionData("kundenauftrag", { line: 89, origin: "erp" }),
    transactionData("bestellung", { line: 93, origin: "erp" }),
    transactionData("fertigungsauftrag", { line: 97, origin: "erp" }),
    transactionData("rueckmeldung", { line: 101, origin: "mes" }),
    transactionData("maschinendaten", { line: 106 }),
    transactionData("wareneingang", { line: 110, origin: "wms" }),
    transactionData("lieferschein", { line: 114, origin: "wms" }),
    transactionData("rechnung", { line: 118, origin: "erp" }),
    transactionData("eingangsrechnung", { line: 122, origin: "erp" }),
  ];
}

function interfaces() {
  return [
    iface("crm_erp_kunde", "crm", "erp", {
      line: 2,
      protocol: "rest",
      carries: ["kunde.kontakt"],
      owner: "it",
    }),
    iface("erp_crm_kunde", "erp", "crm", {
      line: 10,
      protocol: "rest",
      carries: ["kunde.kaufmaennisch"],
      owner: "it",
    }),
    iface("plm_erp_freigabe", "plm", "erp", {
      line: 18,
      protocol: "file",
      carries: ["material.konstruktion", "stueckliste.konstruktion"],
      owner: "it",
    }),
    iface("cad_plm", "cad", "plm", {
      line: 28,
      bidirectional: true,
      protocol: "other",
      carries: ["stueckliste.konstruktion"],
      owner: "konstruktion",
    }),
    iface("erp_mes_fa", "erp", "mes", {
      line: 36,
      protocol: "rest",
      carries: ["fertigungsauftrag", "material", "arbeitsplan", "stueckliste.fertigung"],
      owner: "it",
    }),
    iface("mes_erp_rm", "mes", "erp", {
      line: 44,
      protocol: "rest",
      carries: ["rueckmeldung"],
      owner: "it",
    }),
    iface("erp_wms", "erp", "wms", {
      line: 52,
      protocol: "db",
      carries: ["kundenauftrag", "bestellung", "material"],
      owner: "it",
    }),
    iface("wms_erp", "wms", "erp", {
      line: 59,
      protocol: "db",
      carries: ["lieferschein", "wareneingang"],
      owner: "it",
    }),
    iface("erp_edi_bestellung", "erp", "edi", {
      line: 67,
      protocol: "file",
      carries: ["bestellung"],
      owner: "it",
    }),
    iface("edi_lieferant_bestellung", "edi", "element:lieferant", {
      line: 75,
      protocol: "as2",
      carries: ["bestellung"],
      owner: "it",
    }),
    iface("erp_kunde_lieferavis", "erp", "element:kunde", {
      line: 84,
      middleware: "edi",
      protocol: "as2",
      carries: ["lieferschein"],
      owner: "it",
    }),
    iface("wms_spedition", "wms", "speditionsportal", {
      line: 93,
      protocol: "rest",
      carries: ["lieferschein"],
      owner: "logistik",
    }),
    iface("erp_dms_belege", "erp", "dms", {
      line: 101,
      protocol: "file",
      carries: ["rechnung", "bestellung", "lieferant"],
      owner: "it",
    }),
    iface("erp_webshop_preise", "erp", "webshop", {
      line: 110,
      protocol: "manual",
      trigger: "manual",
      carries: ["material.vertrieb"],
      owner: "vertrieb",
    }),
  ];
}

function capabilities() {
  const tree: Readonly<Record<string, readonly string[]>> = {
    vertrieb_service: [
      "kundenbetreuung",
      "angebotserstellung",
      "auftragsabwicklung",
      "ersatzteilverkauf",
    ],
    entwicklung: ["produktentwicklung", "aenderungswesen"],
    supply_chain: ["beschaffung", "bestandsfuehrung", "versandabwicklung"],
    fertigung: ["produktionsplanung", "fertigungssteuerung", "bde_mde", "qualitaetspruefung"],
    finanzen_verwaltung: ["finanzbuchhaltung", "archivierung"],
  };
  let line = 2;
  return Object.entries(tree).flatMap(([parent, children]) => [
    capability(parent, { line: line++ }),
    ...children.map((child) => capability(child, { parent, line: line++ })),
  ]);
}

function ot() {
  return [
    zone("ot_werk_a", { line: 4, site: "werk_a", level: 2 }),
    zone("ot_werk_b", { line: 10, site: "werk_b", level: 2 }),
    asset("cnc_01", { line: 16, kind: "machine", zone: "ot_werk_b", level: 1 }),
    asset("cnc_02", { line: 23, kind: "machine", zone: "ot_werk_b", level: 1 }),
    asset("edge_werk_b", { line: 29, kind: "gateway", zone: "ot_werk_b", level: 2 }),
    asset("bde_werk_a", { line: 35, kind: "terminal", zone: "ot_werk_a", level: 2 }),
    asset("sps_montage", { line: 41, kind: "plc", zone: "ot_werk_a", level: 1 }),
    iface("cnc_01_edge", "cnc_01", "edge_werk_b", {
      file: "catalog/ot.c4v",
      line: 47,
      protocol: "opcua",
      trigger: "event",
      carries: ["maschinendaten"],
    }),
    iface("cnc_02_edge", "cnc_02", "edge_werk_b", {
      file: "catalog/ot.c4v",
      line: 53,
      protocol: "opcua",
      trigger: "event",
      carries: ["maschinendaten"],
    }),
    iface("edge_mes", "edge_werk_b", "mes", {
      file: "catalog/ot.c4v",
      line: 59,
      protocol: "mqtt",
      carries: ["maschinendaten"],
      owner: "produktion",
    }),
    iface("bde_mes", "bde_werk_a", "mes", {
      file: "catalog/ot.c4v",
      line: 67,
      protocol: "rest",
      carries: ["rueckmeldung"],
      owner: "produktion",
    }),
    iface("sps_erp_direkt", "sps_montage", "erp", {
      file: "catalog/ot.c4v",
      line: 77,
      protocol: "db",
      trigger: { schedule: "stündlich" },
      carries: ["maschinendaten"],
      owner: "produktion",
    }),
  ];
}

function vertrieb() {
  return [
    department("vertrieb", { name: "Vertrieb", partOf: "geschaeftsfuehrung", sites: ["werk_a"] }),
    role("vertrieb.aussendienst", { line: 5, count: 5, uses: ["crm"] }),
    role("vertrieb.innendienst", {
      line: 9,
      count: 7,
      uses: ["crm", "erp.vertrieb", "erp.fibu", "dms"],
    }),
    process("o2c", {
      department: "vertrieb",
      line: 17,
      name: "Order-to-Cash",
      category: "core",
      bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn",
      capabilities: ["angebotserstellung", "auftragsabwicklung", "versandabwicklung"],
      lanes: [
        { id: "Lane_Innendienst", role: "innendienst", line: 26 },
        { id: "Lane_Versand", role: "logistik.versand", line: 27 },
      ],
      steps: [
        { id: "Task_Angebot", line: 29, system: "crm", reads: ["kunde"], writes: ["angebot"] },
        {
          id: "Task_Auftrag",
          line: 36,
          system: "erp.vertrieb",
          reads: ["angebot", "kunde"],
          writes: ["kundenauftrag"],
        },
        {
          id: "Task_Auftragsbestaetigung",
          line: 41,
          system: "erp.vertrieb",
          reads: ["kundenauftrag"],
        },
        {
          id: "Task_Kommissionieren",
          line: 45,
          system: "wms",
          reads: ["kundenauftrag"],
          writes: ["lieferschein"],
        },
        {
          id: "Task_Versand",
          line: 50,
          system: "wms",
          reads: ["lieferschein"],
          via: ["wms_spedition"],
        },
        {
          id: "Task_Rechnung",
          line: 55,
          system: "erp.fibu",
          reads: ["lieferschein", "kundenauftrag"],
          writes: ["rechnung"],
          via: ["erp_dms_belege"],
        },
      ],
    }),
  ];
}

function einkauf() {
  const file = "departments/einkauf/einkauf.c4v";
  return [
    department("einkauf", {
      name: "Einkauf",
      partOf: "geschaeftsfuehrung",
      sites: ["werk_a", "werk_b"],
    }),
    role("einkauf.einkaeufer", {
      line: 6,
      count: 4,
      uses: ["erp.einkauf", "dms", "einkauf.lieferantenbewertung"],
    }),
    system("einkauf.lieferantenbewertung", { local: true, line: 13, category: "spreadsheet" }),
    iface("einkauf.erp_bewertung", "erp", "einkauf.lieferantenbewertung", {
      local: true,
      file,
      line: 19,
      protocol: "manual",
      trigger: "manual",
      carries: ["lieferant"],
    }),
    process("p2p", {
      department: "einkauf",
      line: 28,
      name: "Procure-to-Pay",
      category: "core",
      capabilities: ["beschaffung"],
      steps: [
        {
          id: "bedarf",
          name: "Bedarf ermitteln",
          line: 32,
          system: "erp.pps",
          reads: ["material"],
          role: "einkaeufer",
        },
        {
          id: "bestellen",
          name: "Bestellung anlegen",
          line: 37,
          system: "erp.einkauf",
          reads: ["lieferant", "material"],
          writes: ["bestellung"],
          role: "einkaeufer",
        },
        {
          id: "freigabe",
          name: "Bestellung freigeben (Unterschrift)",
          line: 43,
          manual: true,
          role: "einkaeufer",
        },
        {
          id: "versenden",
          name: "Bestellung an Lieferanten senden",
          line: 47,
          system: "edi",
          reads: ["bestellung"],
          via: ["erp_edi_bestellung", "edi_lieferant_bestellung"],
        },
        {
          id: "wareneingang",
          name: "Wareneingang buchen",
          line: 52,
          system: "wms",
          reads: ["bestellung"],
          writes: ["wareneingang"],
          role: "logistik.lager",
          calls: "ware_annehmen",
        },
        {
          id: "rechnungspruefung",
          name: "Rechnung prüfen und buchen",
          line: 58,
          system: "erp.fibu",
          reads: ["wareneingang", "bestellung"],
          writes: ["eingangsrechnung"],
          role: "einkaeufer",
        },
      ],
    }),
  ];
}

function produktion() {
  return [
    department("produktion", { name: "Produktion", partOf: "geschaeftsfuehrung" }),
    role("produktion.fertigungsplaner", {
      line: 6,
      count: 3,
      uses: ["erp.pps", "mes", "produktion.schichtplan"],
    }),
    role("produktion.maschinenbediener", { line: 10, count: 85, uses: ["mes", "bde_werk_a"] }),
    system("produktion.schichtplan", { local: true, line: 16, category: "spreadsheet" }),
    process("plan_to_produce", {
      department: "produktion",
      line: 21,
      name: "Plan-to-Produce",
      category: "core",
      capabilities: ["produktionsplanung", "fertigungssteuerung", "bde_mde"],
      steps: [
        {
          id: "planen",
          name: "Fertigungsauftrag einplanen",
          line: 25,
          system: "erp.pps",
          reads: ["material", "arbeitsplan", "stueckliste"],
          writes: ["fertigungsauftrag"],
          role: "fertigungsplaner",
        },
        {
          id: "feinplanung",
          name: "Feinplanung und Reihenfolge",
          line: 31,
          system: "mes",
          reads: ["fertigungsauftrag"],
          role: "fertigungsplaner",
        },
        {
          id: "fertigen",
          name: "Fertigen und Rückmelden",
          line: 36,
          system: "mes",
          writes: ["rueckmeldung"],
          via: ["edge_mes", "bde_mes"],
          role: "maschinenbediener",
        },
        {
          id: "abschliessen",
          name: "Auftrag im ERP abschließen",
          line: 42,
          system: "erp.pps",
          reads: ["rueckmeldung"],
          role: "fertigungsplaner",
        },
      ],
    }),
  ];
}

function logistik() {
  return [
    department("logistik", { name: "Logistik", partOf: "geschaeftsfuehrung", sites: ["werk_a"] }),
    role("logistik.lager", { line: 6, count: 9, uses: ["wms"] }),
    role("logistik.versand", { line: 10, count: 5, uses: ["wms", "speditionsportal"] }),
    process("ware_annehmen", {
      department: "logistik",
      line: 17,
      name: "Ware annehmen und einlagern",
      category: "core",
      steps: [
        {
          id: "annehmen",
          name: "Lieferung annehmen",
          line: 20,
          system: "wms",
          reads: ["bestellung"],
          role: "lager",
        },
        {
          id: "einlagern",
          name: "Ware einlagern",
          line: 25,
          system: "wms",
          writes: ["wareneingang"],
          role: "lager",
        },
      ],
    }),
  ];
}
