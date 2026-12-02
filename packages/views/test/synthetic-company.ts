/**
 * A synthetic manufacturer of a given size: the model of a company in C4visual's target
 * range (200–1500 employees), where the example workspace has 11 systems. Twelve departments at
 * three sites; `systems` systems, about 70 % of them in the catalog and the rest local tools of
 * the departments (shadow IT); an ERP with twelve modules and three containers as the hub of
 * about 2.3 interfaces per system, beside an MES, a data warehouse, a directory service and an
 * integration platform; Stammdaten led by the hubs; external partners; a zone with assets per
 * site. It follows the workspace the release review of 2026-11-14 measured the layout with
 * (137 systems, 325 interfaces), as a generator, so the size is a parameter.
 *
 * Deterministic: a seeded generator (mulberry32) decides everything that varies, so the same size
 * gives the same model on every machine and run.
 */

import type { CompanyModel, ModelElement } from "@c4visual/model";
import {
  asset,
  company,
  container,
  department,
  group,
  iface,
  masterData,
  model,
  module,
  site,
  system,
  zone,
} from "./builders";

const SITES = [
  ["stammwerk", "Stammwerk Heilbronn"],
  ["werk_ost", "Werk Chemnitz"],
  ["werk_cz", "Werk Brno"],
] as const;

/** id, name, the system its local tools take their data from. */
const DEPARTMENTS = [
  ["geschaeftsfuehrung", "Geschäftsführung", "bi"],
  ["vertrieb", "Vertrieb", "crm"],
  ["einkauf", "Einkauf", "erp"],
  ["konstruktion", "Entwicklung & Konstruktion", "plm"],
  ["arbeitsvorbereitung", "Arbeitsvorbereitung", "erp"],
  ["produktion", "Produktion", "mes"],
  ["logistik", "Logistik", "wms"],
  ["qualitaet", "Qualitätsmanagement", "caq"],
  ["service", "Service & After Sales", "crm"],
  ["finanzen", "Finanzen & Controlling", "erp"],
  ["personal", "Personal", "hr"],
  ["it", "IT", "ad"],
] as const;

/** The hubs and the named systems every company of this kind has: id, name, category, owner. */
const CORE = [
  ["erp", "ERP", "erp", "it"],
  ["mes", "MES", "mes", "produktion"],
  ["bi", "Data Warehouse / BI", "bi", "finanzen"],
  ["ad", "Verzeichnisdienst (Entra ID)", "other", "it"],
  ["esb", "Integrationsplattform (ESB)", "edi", "it"],
  ["dms", "DMS", "dms", "it"],
  ["plm", "PLM", "plm", "konstruktion"],
  ["crm", "CRM", "crm", "vertrieb"],
  ["wms", "Lagerverwaltung (LVS)", "wms", "logistik"],
  ["caq", "CAQ / QMS", "qms", "qualitaet"],
  ["hr", "Personalmanagement (HCM)", "hr", "personal"],
] as const;

/** Further catalog systems, taken in this order and numbered once the list is used up. */
const FURTHER = [
  ["cad", "CAD Mechanik", "cad", "konstruktion"],
  ["cpq", "Produktkonfigurator (CPQ)", "crm", "vertrieb"],
  ["webshop", "Ersatzteil-Webshop", "ecommerce", "service"],
  ["tms", "Transportmanagement", "logistics", "logistik"],
  ["scada", "SCADA", "scada", "produktion"],
  ["zeit", "Zeiterfassung", "hr", "personal"],
  ["edi", "EDI-Konverter", "edi", "it"],
  ["aps", "Feinplanung (APS)", "mes", "arbeitsvorbereitung"],
  ["srm", "Lieferantenportal (SRM)", "other", "einkauf"],
  ["planung", "Unternehmensplanung (FP&A)", "bi", "finanzen"],
  ["fsm", "Field Service Management", "crm", "service"],
  ["archiv", "Revisionssicheres Archiv", "dms", "it"],
  ["cmms", "Instandhaltung (CMMS)", "other", "produktion"],
  ["zoll", "Zoll- und Exportabwicklung", "logistics", "logistik"],
  ["audit", "Audit- und Maßnahmenmanagement", "qms", "qualitaet"],
  ["itsm", "IT-Service-Management", "other", "it"],
  ["treasury", "Zahlungsverkehr / Treasury", "other", "finanzen"],
  ["kanban", "E-Kanban", "wms", "logistik"],
  ["techdoc", "Redaktionssystem Technische Doku", "dms", "konstruktion"],
  ["marketing", "Marketing-Automation", "crm", "vertrieb"],
  ["eprocurement", "E-Procurement C-Teile", "ecommerce", "einkauf"],
  ["leitstand", "Fertigungsleitstand", "mes", "produktion"],
  ["bewerber", "Bewerbermanagement", "hr", "personal"],
  ["intranet", "Intranet", "office", "it"],
] as const;

const ERP_MODULES = [
  ["vertrieb", "Vertrieb"],
  ["einkauf", "Einkauf"],
  ["mawi", "Materialwirtschaft"],
  ["pps", "Produktionsplanung"],
  ["fibu", "Finanzbuchhaltung"],
  ["co", "Controlling"],
  ["anlagen", "Anlagenbuchhaltung"],
  ["qm", "Qualitätsmanagement"],
  ["versand", "Versand"],
  ["service", "Service"],
  ["projekte", "Projekte"],
  ["hr", "Personal"],
] as const;

const ERP_CONTAINERS = [
  ["app", "Applikationsserver"],
  ["db", "Datenbank"],
  ["web", "Web-Client"],
] as const;

/** Tools a department keeps beside the catalog: name, category. */
const LOCAL_TOOLS = [
  ["Excel-Auswertung", "office"],
  ["Access-Datenbank", "database"],
  ["Planungstafel", "office"],
  ["Makro-Sammlung", "office"],
  ["Prüfliste", "office"],
] as const;

const PARTNERS = [
  ["bank", "Hausbank"],
  ["steuerberater", "Steuerberater-Portal"],
  ["oem_portal", "Kundenportal OEM"],
  ["spedition", "Speditionsportal"],
  ["lohn", "Lohndienstleister"],
  ["auskunftei", "Wirtschaftsauskunftei"],
] as const;

/** Stammdaten objects with the system that leads each group: object, name, groups. */
const MASTER_DATA = [
  [
    "material",
    "Materialstamm",
    [
      ["grunddaten", "erp.mawi"],
      ["konstruktion", "plm"],
      ["qualitaet", "caq"],
    ],
  ],
  [
    "kunde",
    "Kundenstamm",
    [
      ["kontakt", "crm"],
      ["kaufmaennisch", "erp.vertrieb"],
    ],
  ],
  [
    "lieferant",
    "Lieferantenstamm",
    [
      ["allgemein", "erp.einkauf"],
      ["bank", "erp.fibu"],
    ],
  ],
  [
    "mitarbeiter",
    "Personalstamm",
    [
      ["stammdaten", "hr"],
      ["konten", "ad"],
    ],
  ],
  [
    "arbeitsplan",
    "Arbeitsplan",
    [
      ["vorgaben", "erp.pps"],
      ["feinplanung", "mes"],
    ],
  ],
  ["kostenstelle", "Kostenstellen", [["stamm", "erp.co"]]],
] as const;

/** mulberry32: the same sequence for the same seed, on every engine. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The model of a manufacturer with `systems` systems (at least 20), catalog and local together. */
export function syntheticCompany(systems: number): CompanyModel {
  const random = generator(20261114);
  const chance = (share: number) => random() < share;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const elements: ModelElement[] = [company("werkzeugbau", { name: "Werkzeugbau Muster AG" })];
  for (const [id, name] of SITES) elements.push(site(id, { name }));

  // The catalog: the core, then further systems, numbered from the second round on.
  const catalogCount = Math.max(CORE.length, Math.round(systems * 0.7));
  const catalog: { id: string; name: string; category: string; owner: string }[] = [];
  for (const [id, name, category, owner] of CORE) catalog.push({ id, name, category, owner });
  for (let i = 0; catalog.length < catalogCount; i++) {
    const [id, name, category, owner] = FURTHER[i % FURTHER.length] as (typeof FURTHER)[number];
    const round = Math.floor(i / FURTHER.length);
    catalog.push(
      round === 0
        ? { id, name, category, owner }
        : { id: `${id}_${round + 1}`, name: `${name} ${round + 1}`, category, owner },
    );
  }
  for (const [i, { id, name, category, owner }] of catalog.entries()) {
    // The hubs run at every site, every third other system at one or two of them.
    const sites =
      id === "erp" || id === "mes"
        ? SITES.map(([key]) => key)
        : i % 3 === 0
          ? SITES.slice(i % SITES.length, (i % SITES.length) + 1 + (i % 2)).map(([key]) => key)
          : [];
    elements.push(system(id, { name, category, owner, sites }));
  }
  for (const [id, name] of ERP_MODULES) elements.push(module(`erp.${id}`, { name }));
  for (const [id, name] of ERP_CONTAINERS) elements.push(container(`erp.${id}`, { name }));
  for (const [id, name] of PARTNERS) elements.push(system(id, { name, external: true }));

  // Local tools, spread over the departments in turn.
  const locals: { path: string; source: string }[] = [];
  for (let i = 0; catalog.length + locals.length < systems; i++) {
    const [dept, , source] = DEPARTMENTS[i % DEPARTMENTS.length] as (typeof DEPARTMENTS)[number];
    const [name, category] = LOCAL_TOOLS[i % LOCAL_TOOLS.length] as (typeof LOCAL_TOOLS)[number];
    const round = Math.floor(i / DEPARTMENTS.length) + 1;
    const path = `${dept}.tool_${round}`;
    elements.push(system(path, { name: `${name} ${round}`, category, local: true }));
    locals.push({ path, source });
  }

  // Interfaces: the ERP's modules with about half the catalog, the other hubs with their share,
  // pairs of other systems, each local tool with the system it copies from, the partners.
  const known = new Set([
    ...catalog.map(({ id }) => id),
    ...ERP_MODULES.map(([id]) => `erp.${id}`),
    ...PARTNERS.map(([id]) => id),
    ...locals.map(({ path }) => path),
  ]);
  const interfaces = new Set<string>();
  const connect = (source: string, target: string, bidirectional = false) => {
    const id = `${source}_${target}`.replaceAll(".", "_");
    if (source === target || interfaces.has(id)) return;
    if (!known.has(source) || !known.has(target)) return;
    interfaces.add(id);
    elements.push(
      iface(id, source, target, { name: `${source} → ${target}`, bidirectional, owner: "it" }),
    );
  };
  const others = catalog.filter(({ id }) => id !== "erp");
  for (const { id, category } of others) {
    const erpModule = `erp.${pick(ERP_MODULES)[0]}`;
    if (chance(0.45)) connect(erpModule, id);
    if (chance(0.3)) connect(id, erpModule);
    if (category === "mes" || category === "scada" || category === "wms") connect(id, "mes");
    if (chance(0.15)) connect(id, "bi");
    if (chance(0.15)) connect("ad", id);
    if (chance(0.1)) connect(id, "dms");
    if (chance(0.1)) connect("esb", id);
  }
  for (let i = 0; i < Math.round(others.length * 0.5); i++) {
    connect(pick(others).id, pick(others).id, chance(0.2));
  }
  for (const { path, source } of locals) {
    connect(source, path);
    if (chance(0.3)) connect(path, "erp");
  }
  connect("erp.fibu", "bank", true);
  connect("erp.fibu", "steuerberater");
  connect("oem_portal", "esb");
  connect("tms", "spedition");
  connect("hr", "lohn");
  connect("crm", "auskunftei");

  // Departments use the systems they own, the hubs and their local tools.
  for (const [i, [id, name]] of DEPARTMENTS.entries()) {
    const owned = catalog.filter(({ owner }) => owner === id).map((entry) => entry.id);
    const shared = others.filter(() => chance(0.06)).map((entry) => entry.id);
    const own = locals.filter(({ path }) => path.startsWith(`${id}.`)).map(({ path }) => path);
    elements.push(
      department(id, {
        name,
        ...(id === "geschaeftsfuehrung" ? {} : { partOf: "geschaeftsfuehrung" }),
        sites: SITES.slice(0, 1 + (i % SITES.length)).map(([key]) => key),
        uses: [...new Set(["erp", ...owned, ...shared, ...own])],
      }),
    );
  }

  for (const [id, name, groups] of MASTER_DATA) {
    elements.push(masterData(id, { name, owner: "it" }));
    for (const [groupId, leading] of groups) {
      elements.push(group(`${id}.${groupId}`, { leading, maintainedBy: ["it"] }));
    }
  }

  // The shop floor: a zone per site with a line of machines and their controllers.
  for (const [siteId, siteName] of SITES) {
    elements.push(zone(`halle_${siteId}`, { name: `Fertigung ${siteName}`, site: siteId }));
    for (let i = 1; i <= 3; i++) {
      elements.push(
        asset(`maschine_${siteId}_${i}`, { kind: "machine", zone: `halle_${siteId}` }),
        asset(`sps_${siteId}_${i}`, { kind: "plc", zone: `halle_${siteId}` }),
      );
    }
  }
  return model(...elements);
}
